/**
 * Fetch raw health metrics for every project with a GitHub repo.
 *   npm run metrics            → data/metrics/<slug>.json (one file per project)
 *   npm run metrics -- <slug>  → only those slugs
 * Repos that are not found or have moved are reported, not fatal: as ::warning:: lines, in the
 * job summary ($GITHUB_STEP_SUMMARY), and as a Markdown report at $METRICS_REPORT when set
 * (the metrics workflow keeps one tracking issue from it).
 * Needs GITHUB_TOKEN or a `gh` login. Scores are computed at build time from these files
 * (src/lib/score.ts), so changing the formula never requires a refetch.
 */
import { appendFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';
import { githubSlug, githubToken, repoKey, sleep } from '../seed/lib.ts';
import type { RawMetrics } from '../../src/lib/score.ts';

const OUT = 'data/metrics';
const BATCH = 5; // repos per GraphQL query; each pulls 30 issues + 30 PRs, keep the query cost modest
const DAY = 24 * 3600_000;
const SAMPLE_MIN_AGE_DAYS = 14; // ignore issues/PRs too young to have been answered or merged
const UNANSWERED_PENALTY_DAYS = 60; // an issue never answered counts as this slow

const repoFields = (since90: string, since365: string) => `
  nameWithOwner stargazerCount forkCount isArchived pushedAt createdAt owner { __typename login }
  defaultBranchRef { target { ... on Commit {
    h90: history(since: "${since90}") { totalCount }
    h365: history(since: "${since365}") { totalCount }
  } } }
  releases(first: 1, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { publishedAt createdAt } }
  refs(refPrefix: "refs/tags/", first: 1, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) {
    nodes { target { ... on Commit { committedDate } ... on Tag { target { ... on Commit { committedDate } } } } }
  }`;

/**
 * Issue/PR samples come from search, so we get the latest 30 that are at least
 * SAMPLE_MIN_AGE_DAYS old. Very busy repos (Astropy) would otherwise have only fresh items.
 */
const sampleFields = (j: number, gh: string, before: string) => `
  i${j}: search(type: ISSUE, first: 30, query: "repo:${gh} is:issue created:<${before} sort:created-desc") {
    nodes { ... on Issue { createdAt closedAt authorAssociation author { login }
      comments(first: 5) { nodes { createdAt author { login } } } } }
  }
  p${j}: search(type: ISSUE, first: 30, query: "repo:${gh} is:pr created:<${before} sort:created-desc") {
    nodes { ... on PullRequest { createdAt state mergedAt } }
  }`;

// Maintainers file tracking issues they never "answer"; response time is about outside reporters.
const INSIDERS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

const median = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round = (x: number | null, d = 2) => (x === null ? null : Math.round(x * 10 ** d) / 10 ** d);

/** GitHub-hosted projects: slug → "owner/repo". */
function githubProjects(only: string[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const f of readdirSync('data/projects').filter((f) => f.endsWith('.yaml'))) {
    const slug = f.replace(/\.yaml$/, '');
    if (only.length && !only.includes(slug)) continue;
    const p = parse(readFileSync(`data/projects/${f}`, 'utf8'));
    const gh = p.repo && githubSlug(repoKey(p.repo) ?? '');
    if (gh && !p.archived) m.set(slug, gh);
  }
  return m;
}

async function rest(path: string, token: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`https://api.github.com${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' },
    });
    if (res.status === 202) {
      await sleep(2000); // stats being computed
      continue;
    }
    return res;
  }
  throw new Error(`${path}: still 202 after retries`);
}

/** Contributor count (via the Link header's last page) and the top contributor's commit share. */
async function contributors(gh: string, token: string) {
  const res = await rest(`/repos/${gh}/contributors?per_page=100&anon=false`, token);
  if (res.status === 204 || !res.ok) return { contributors: null, topContributorShare: null };
  const list = (await res.json()) as Array<{ contributions: number }>;
  let count = list.length;
  const last = res.headers.get('link')?.match(/[?&]page=(\d+)>; rel="last"/);
  if (last) count = (Number(last[1]) - 1) * 100 + 1; // lower bound; exact count isn't needed beyond 100s
  const total = list.reduce((s, c) => s + c.contributions, 0);
  return { contributors: count, topContributorShare: total ? round(list[0].contributions / total, 3) : null };
}

function summarize(r: any, s: any, now: number): Omit<RawMetrics, 'slug' | 'repo' | 'fetchedAt' | 'contributors' | 'topContributorShare'> {
  const commit = r.defaultBranchRef?.target;
  const rel = r.releases.nodes[0];
  const tag = r.refs.nodes[0]?.target;
  const tagDate = tag?.committedDate ?? tag?.target?.committedDate ?? null;
  const lastReleaseAt = rel?.publishedAt ?? rel?.createdAt ?? tagDate ?? null;

  const issueDays: number[] = [];
  for (const i of s.issues.nodes) {
    if (!i.createdAt || INSIDERS.has(i.authorAssociation)) continue;
    const created = Date.parse(i.createdAt);
    const reply = i.comments.nodes.find((c: any) => c.author?.login && c.author.login !== i.author?.login);
    // A reply, or closing the issue, both count as the maintainers handling it.
    const handledAt = [reply && Date.parse(reply.createdAt), i.closedAt && Date.parse(i.closedAt)].filter(Boolean) as number[];
    issueDays.push(handledAt.length ? (Math.min(...handledAt) - created) / DAY : UNANSWERED_PENALTY_DAYS);
  }
  const prs = s.prs.nodes.filter((p: any) => p.createdAt);
  const merged = prs.filter((p: any) => p.mergedAt);

  return {
    stars: r.stargazerCount,
    forks: r.forkCount,
    archived: r.isArchived,
    pushedAt: r.pushedAt,
    createdAt: r.createdAt,
    ownerType: r.owner.__typename,
    commits90: commit?.h90?.totalCount ?? 0,
    commits365: commit?.h365?.totalCount ?? 0,
    lastReleaseAt,
    issuesSampled: issueDays.length,
    issueResponseDays: round(median(issueDays)),
    prsSampled: prs.length,
    prMergeRate: prs.length ? round(merged.length / prs.length, 3) : null,
    prMedianMergeDays: round(median(merged.map((p: any) => (Date.parse(p.mergedAt) - Date.parse(p.createdAt)) / DAY))),
  };
}

async function main() {
  const only = process.argv.slice(2);
  const projects = githubProjects(only);
  const token = githubToken();
  const now = Date.now();
  const since90 = new Date(now - 90 * DAY).toISOString();
  const since365 = new Date(now - 365 * DAY).toISOString();
  const sampleBefore = new Date(now - SAMPLE_MIN_AGE_DAYS * DAY).toISOString().slice(0, 10);
  mkdirSync(OUT, { recursive: true });

  const entries = [...projects.entries()];
  let ok = 0;
  const failed: string[] = [];
  const moved: string[] = [];
  for (let i = 0; i < entries.length; i += BATCH) {
    const batch = entries.slice(i, i + BATCH);
    const query =
      '{' +
      batch
        .map(([, gh], j) => {
          const [owner, name] = gh.split('/');
          return (
            `r${j}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${repoFields(since90, since365)} }\n` +
            sampleFields(j, gh, sampleBefore)
          );
        })
        .join('\n') +
      '}';
    const res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    if (!res.ok) throw new Error(`GraphQL HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const { data, errors } = (await res.json()) as { data: Record<string, any> | null; errors?: { message: string }[] };
    if (errors?.length && !data) throw new Error(`GraphQL: ${errors.map((e) => e.message).join('; ')}`);

    for (const [j, [slug, gh]] of batch.entries()) {
      const r = data?.[`r${j}`];
      if (!r) {
        failed.push(`${slug} (${gh})`);
        continue;
      }
      // GraphQL follows renames and transfers; the yaml still names the old repo.
      if (r.nameWithOwner.toLowerCase() !== gh.toLowerCase()) moved.push(`${slug}: ${gh} → ${r.nameWithOwner}`);
      const metrics: RawMetrics = {
        slug,
        repo: gh,
        fetchedAt: new Date(now).toISOString(),
        ...summarize(r, { issues: data![`i${j}`] ?? { nodes: [] }, prs: data![`p${j}`] ?? { nodes: [] } }, now),
        ...(await contributors(gh, token)),
      };
      writeFileSync(`${OUT}/${slug}.json`, JSON.stringify(metrics, null, 2) + '\n');
      ok++;
    }
    process.stdout.write(`\r  ${Math.min(i + BATCH, entries.length)}/${entries.length}`);
    await sleep(300);
  }
  process.stdout.write('\n');

  // Drop metrics of projects that were removed or are no longer on GitHub.
  if (!only.length) {
    for (const f of readdirSync(OUT).filter((f) => f.endsWith('.json'))) {
      if (!projects.has(f.replace(/\.json$/, ''))) rmSync(`${OUT}/${f}`);
    }
  }
  console.log(`metrics written: ${ok}; not found: ${failed.length}; moved: ${moved.length}`);
  for (const f of failed) console.log(`::warning::repository not found: ${f}`);
  for (const m of moved) console.log(`::warning::repository moved: ${m}`);
  report(ok, failed, moved);
}

/** Not-found and moved repos go to the job summary and, if any, to the tracking-issue report. */
function report(ok: number, failed: string[], moved: string[]) {
  const list = (title: string, xs: string[]) => (xs.length ? [`### ${title}`, '', ...xs.map((x) => `- ${x}`), ''] : []);
  const sections = [
    ...list('Not found (deleted, private or suspended)', failed),
    ...list('Moved (update `repo:` in data/projects/<slug>.yaml)', moved),
  ];
  const summary = ['## Metrics', '', '| written | not found | moved |', '|---|---|---|', `| ${ok} | ${failed.length} | ${moved.length} |`, '', ...sections];
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary.join('\n') + '\n');
  const out = process.env.METRICS_REPORT;
  if (out && sections.length) {
    const head = [
      'The daily metrics refresh could not use these repositories as listed. Projects not found keep their last metrics file until fixed.',
      '',
      'This issue is updated by the `Metrics` workflow and closed once the list is empty.',
      '',
    ];
    writeFileSync(out, [...head, ...sections].join('\n') + '\n');
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
