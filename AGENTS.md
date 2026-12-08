# AGENTS.md

This file provides guidance to AI coding agents (Claude Code, Codex, Cursor, etc.) when working with code in this repository.

## What this is

AstroLandscape — "Mapping the Astronomy Software Ecosystem" (天文软件生态导航). A static, bilingual (en/zh) landscape of astronomy software, modeled on rootsongjc/ai-native-landscape. Built with Astro 7, deployed as a static site at https://landscape.huxulm.dev. GitHub: https://github.com/meridian-astro/astrolandscape; npm: `astrolandscape-search`.

Naming rules: the "Astro" prefix collides with the Astro web framework, so user-facing text (titles, meta description, keywords) must say "astronomy software" explicitly. Keep the project brand separate from the author's Rust project Astraea, which is a different project.

## Commands

```sh
npm install
npm run dev      # local dev server
npm run check    # astro sync + astro build — this IS the data validator and the CI gate
npm run preview  # serve dist/
npm run deploy   # check + `wrangler pages deploy` to production (needs CLOUDFLARE_API_TOKEN in env)
npm run seed     # candidate discovery → scripts/out/{candidates,shortlist}.json (needs GITHUB_TOKEN or `gh` login)
npm run metrics  # refetch raw health metrics → data/metrics/<slug>.json (`-- <slug>…` for a subset)
npm run logos    # download data/logos.yaml entries → public/logos/<slug>.(svg|webp) (`-- <slug>…` for a subset)
npm run logos:candidates  # curation aid: scrape homepage/README logo candidates → scripts/out/logos/index.html contact sheet
npm test         # node:test suites in src/lib/ and packages/search/src/ (via tsx); one file: node --import tsx --test src/lib/score.test.ts
```

## Health scoring

The pipeline has two stages, so changing the formula never needs a refetch:
1. `scripts/metrics/fetch.ts` writes **raw** metrics per GitHub-hosted project, using batched GraphQL plus a REST call for contributors. Issue and PR samples come from search (`created:<14 days ago`), so very active repos still get mature samples. Issue response time only counts issues filed by outsiders, meaning `authorAssociation` is not OWNER, MEMBER or COLLABORATOR, because maintainers' own tracking issues are never "answered". A close also counts as a response.
2. `scoreProject()` in `src/lib/score.ts` is a pure function that turns those metrics into five 0–100 dimensions: activity .30, community .20, adoption .20, sustainability .20, academic .10. A dimension with no data is dropped and the remaining weights are renormalized. Stars are log-compressed and are only part of adoption. Academic is bonus-only (an ASCL entry). Projects that are stale (no push in 2+ years) or archived are flagged and capped at 30. `src/lib/score.test.ts` pins the intended ordering. Update it when you change weights.

`loadValidated()` attaches `score` to each project, or `null` for closed-source projects, projects not on GitHub, or projects with no metrics file. It also fails the build if a metrics file has no matching project. `.github/workflows/metrics.yml` refreshes metrics daily, commits them, and redeploys. A repo that is not found or has moved (GraphQL follows renames, so `nameWithOwner` differs from the yaml) doesn't fail the run: it is listed in the job summary and in one tracking issue, "metrics: unreachable or moved repositories", which the workflow updates and closes once the list is empty. A project whose repo is not found keeps its last metrics file. It needs the `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` secrets once the repo is on GitHub.

## Candidate seeding (`scripts/seed/`)

`run.ts` collects hits from `sources/*` (ASCL JSON export, Astropy affiliated registry, GitHub topic search, awesome-* READMEs, and the hand-kept `manual.yaml`). It merges them by `repoKey()` (`github:owner/repo` or `url:host/path`), enriches GitHub repos through batched GraphQL (`enrich.ts`), folds renamed repos together, then excludes and ranks. Raw responses are cached for 24h under `scripts/out/cache/` (gitignored), so reruns are cheap.

The ranking is only for building the shortlist. It is not the health score. Every exclusion has a named reason in `candidates.json` (`stale`, `fork`, `general-purpose`, `off-topic`, …). When a well-known project is missing, check whether a source simply doesn't link its repo before loosening a filter, and add it to `manual.yaml` if so. `manual.yaml` entries are always shortlisted, but GitHub ones still fail as `repo-not-found` if the name is wrong.

## Deployment

Cloudflare Pages project `astrolandscape` (config in `wrangler.jsonc`) uses **direct upload, not Git integration**, so Cloudflare never builds from the repo. Production is https://landscape.huxulm.dev, served through a proxied CNAME to `astrolandscape.pages.dev` in the `huxulm.dev` zone. Every deploy, by hand or from CI, is `npm run deploy`.

The project already exists, so don't pass `--force` to wrangler pages commands. That flag was only needed once, at creation, because wrangler 4.x refuses to delegate Pages-to-Workers at an npm-workspaces root. Two workflows deploy, both in the `production` environment and the shared `production-deploy` concurrency group so two deploys never overlap: the `deploy` job in `ci.yml` after each green push to main, and the `deploy` job in `metrics.yml` after it commits new metrics (a push made with `GITHUB_TOKEN` doesn't trigger CI, so metrics deploys itself).

There is no linter yet. CI (`.github/workflows/ci.yml`, Node 24) runs `npm ci && npm run check && npm test`, then builds the search package. Check and test run under `scripts/offline-guard.mjs` (preloaded through `NODE_OPTIONS=--import`, adapted from ai-native-landscape under Apache-2.0), which fails the step on any network request that leaves the machine: the build and tests must stay offline. `ASTRO_TELEMETRY_DISABLED=1` is set because Astro's telemetry is such a request. To reproduce locally on Windows, pass the guard as a `file:///` URL.

## Architecture

Data is the code. Content lives in `data/` and is loaded through Astro content collections defined in `src/content.config.ts`:

- `categories`: the `file()` loader reads `data/categories.yaml`. It is a two-level taxonomy: 9 categories, each with `subcategories`, and every name/description is an `{ en, zh }` object. The tree follows the astronomy software stack (core libs → ephemeris → observatory → reduction → inference → simulation → data access → visualization → AI/ML), not programming language. Wavelength, audience, language, standards and platforms are orthogonal tags on each project, not branches of the tree. Don't add categories for them.
- `projects`: the `glob()` loader reads `data/projects/<slug>.yaml`. There is one bilingual file per project, and the entry id is the slug. Localized fields such as `description` are `{ en, zh }` objects in the same file.
  - `source: open | available | closed`. `open` means an OSI license, `available` means the source is published under a non-open license (SPICE), and `closed` means no source. `repo` is optional for every state; tarball-only projects like WCSLIB are `open` with just a `homepage`. Only projects with a git repo can be scored, so closed and repo-less projects are listed unscored. `languages` is required unless the project is `closed`.
  - `license` must be a current SPDX expression for `open`/`available` (validated against `spdx-license-ids`). Deprecated ids like `GPL-3.0` fail the build: use `-only`/`-or-later`. `open` may not use `LicenseRef-*`. `closed` must be `Proprietary`, `Freeware` or `LicenseRef-*`. The logic lives in `licenseProblems()` in `src/content.config.ts`.

Validation happens in two layers. Both make `npm run check` exit non-zero:
1. The zod schema in `src/content.config.ts` checks field shapes, enum tags (`AUDIENCES`, `WAVELENGTHS`, `PLATFORMS`), and the source/license rules.
2. `loadValidated()` in `src/lib/data.ts` does the cross-entry checks: the category must exist, the subcategory must belong to that category, and no two projects may share a repo URL. `loadLandscape(lang)` then groups projects by category → subcategory for one language.

Pages: every route under `src/pages/` is a thin wrapper that passes a `lang` prop to a page component in `src/components/pages/` (`HomePage`, `ProjectPage`, `CategoryPage`, `MethodologyPage`, `AboutPage`). The zh routes mirror the en ones under `src/pages/zh/`. Routes are `/`, `/p/<slug>/`, `/c/<category>/`, `/methodology/` (scoring, weights read from `WEIGHTS`) and `/about/`, each with a `/zh/` twin. i18n is configured in `astro.config.mjs` with default locale `en`. All UI strings live in `src/i18n.ts`; add a key to both `en` and `zh` there.

Pages read data only through `loadLandscape()`, which returns language-neutral `ProjectView`/`CategoryView` records (localized fields stay `{ en, zh }`) with projects sorted by health. Categories keep their `data/categories.yaml` order, which is the stack order. The same records back the static exports `/api/projects.json`, `/api/projects.csv` and `/api/categories.json`. `projects.json` is the data source for `packages/search`, so treat its shape as a public API.

`SearchDialog.astro` is the site-wide search (Ctrl/⌘K or `/`): it fetches `/api/projects.json` on first open and ranks with `packages/search/src/rank.ts`. Logo plates and generated tiles share one markup function, `plateHtml()` in `src/lib/plate.ts`, styled by `.plate` in global.css, so build-time pages and the search dialog render them identically.

Logos: `data/logos.yaml` maps a slug to the official logo's source URL on the project's own website, docs or repo. `npm run logos` downloads it into `public/logos/`: SVG is kept but stripped of scripts, and raster images are trimmed and converted to 192px WebP. Both the manifest and the files are committed. The build fails if an entry has no project or no file. Projects without an entry get a generated tile: a tint from `tileHue(name)`, the same celestial-sphere line drawing on every tile, and a monogram (`src/lib/monogram.ts`, `src/lib/plate.ts`). On the landscape map the generated tile is the same 66px plate as a logo and shows the full name instead of the monogram (`fitName()` in `src/lib/tilename.ts`). It uses one line, or two when that gives a clearly bigger size, and a third only when two lines would fall below 10px. The size runs from 15px down to 10px, measured at build time from a glyph-width table of the UI font. Longer names end in an ellipsis. If the UI font changes, remeasure that table. Night vision forces every tile to red through `--tile-hue`. Prefer a project's own logo when available, falling back to its GitHub organization avatar; don't use personal GitHub avatars, default GitHub identicons, or icons under about 64px. To find candidates for new projects, run `npm run logos:candidates -- <slug>` and review the contact sheet.

## Design

### Principles

The site is a quiet, data-first research tool: a landscape map in the style of landscape.cncf.io / landscape2, on neutral surfaces and cards with one instrument-blue accent. Three themes swap the CSS variables in `src/styles/global.css`: light (default, no attribute), `data-theme="dark"` (neutral dark) and `data-theme="night"` (red night vision, for use at the telescope without losing dark adaptation).

- Colors live only in those variables, and every new surface gets a value in all three themes.
- The accent marks links, focus, active or selected state and data bars; everything else stays neutral.
- Flat surfaces use `--shadow-1`, which is `none` in dark and night, where borders carry the depth. `--shadow-2` is for floating layers (menus, hover card, search dialog) and the hover lift of linked cards and tiles.
- Night vision shows only reds: logos render as red monochrome and generated tiles go red through `--tile-hue`. Check every new element in night.
- Status pairs color with shape: the health dot's red ring, the dashed frame (see Tiles & plates).
- Interactivity is vanilla JS inside Astro components; MiniSearch is the only client library.
- Every UI string has an `en` and a `zh` value in `src/i18n.ts`.

### Type

IBM Plex Sans for text and UI, IBM Plex Mono for numbers, counts and metadata (`.num`), and Barlow Semi Condensed 600 only for names on generated tiles (`--tile-font`). All are self-hosted through `@fontsource`.

### Header

`Layout.astro`: a sticky bar with the constellation mark, nav tabs (landscape, radar, scoring, about), a search-field-shaped button that opens the search dialog, a language menu, a theme menu (`localStorage.theme` = auto | day | dark | night; auto follows `prefers-color-scheme` between day and dark and never picks night) and a GitHub link (`REPO_URL` in `src/i18n.ts`). Below 760px the nav folds into a menu. The mark is also the favicon: `public/favicon.svg` follows it by hand, and `favicon.ico` and `apple-touch-icon.png` are rendered from it with sharp, so redo all three when the mark changes.

### Home map

`Explorer.astro` holds the toolbar (search, filters, Map/List switch), the map (`LandscapeGrid.astro`) and the `ProjectRow` list view. The map has one card per category in stack order with a horizontal title row, one framed box per subcategory, and one tile per project.

- Lines: from 1440px up the map is a 12-column grid where two neighbouring cards may share a line. `mapLines()` in `src/lib/layout.ts` walks the stack order (never reordering it) and picks lines of one card, or two split 4/8…8/4, to make the map shortest. It runs for two tiers: a 1440px window (`--span-lg`) and 112rem, where the page reaches its max width (`--span-xl`). `layout.test.ts` pins the pairings each tier gives today. Cards on a line share its height, and a card under 34rem folds its category link to the arrow (container query).
- Boxes: `bandColumns()` picks each box's starting width in tiles for the shortest band, never under 3 tiles, and lets boxes wrap onto more lines. It runs per tier: `--cols-xl` (112rem), `--cols-lg` (1440px) and `--cols-md` (1024px). Boxes share a line's spare width by column count, at most two extra columns each.
- Measurements: the px and tile-width constants in `layout.ts` were measured in Chrome. When band or box padding, gaps or the tile size change, re-measure them and update `layout.test.ts`.

### Tiles & plates

Tiles have one fixed size and hold only a 66px plate with no caption: the logo, or for projects without one the full name (see Logos); both content areas are about 55px square. The dot in a tile's corner is the health score: bigger means healthier, a red ring means stale or archived. Non-open-source projects get a dashed frame.

### Interaction

Tiles are plain links to `/p/<slug>/`. On hover or keyboard focus, a hover card (a manual popover filled from the page's embedded JSON) shows the tile's summary, health dimensions and links; touch screens get no card, and a tap opens the page. Filtering dims non-matching tiles instead of removing them, so the map keeps its shape. The client searches with MiniSearch, and the state lives in the URL query string.

## Search package (`packages/search/`, npm `astrolandscape-search`)

The package is a CLI, an MCP server (`astrolandscape-search mcp`, over stdio, with the tools `search_projects`, `get_project` and `list_categories`), and an agent skill (`SKILL.md`, installed by `astrolandscape-search install`). It reads the site's `/api/projects.json` and `/api/categories.json`, caches them in the OS cache dir and revalidates them with ETag. `ASTROLANDSCAPE_URL` can point it at a local `dist/`, for example: `ASTROLANDSCAPE_URL=./dist node packages/search/dist/cli.js "guiding"`.

`src/rank.ts` is the shared search core: the MiniSearch options, the tokenizer (one token per Han character, so Chinese queries match), query stopwords, filters, and a ranking where matches on every term come first and partial matches follow when there are fewer than 3. The site's explorer imports `createIndex` from it, so the website and the CLI tokenize the same way. Keep it browser-safe, with no Node imports. `src/rank.test.ts` checks the ranking against the built catalogue in `dist/`, so run `npm run check` before `npm test`. CI runs them in that order.

Build with `npm run build -w astrolandscape-search` (tsc → `packages/search/dist/`, gitignored). Publishing to npm is a manual step that needs the maintainer's confirmation: bump `version`, then run `npm publish -w astrolandscape-search`. The published version is still the 0.0.0 placeholder. The local version is 0.1.0. The CLI's default source, https://landscape.huxulm.dev/api/projects.json, only exists once the site has been redeployed with the API routes.

## Curation (`/landscape-add`)

The maintainer skill `.claude/skills/landscape-add/SKILL.md` holds the accept/reject criteria, classification rules, description style and batch-review format. Its mechanical half is `npm run curate -- next|draft|reject|gap|status` (`scripts/curate.ts`). Rejections and taxonomy gaps are committed data in `data/curation/{rejected,taxonomy-gaps}.yaml`, so later batches skip decided candidates. When a taxonomy revision covers a gap, mark the gap entry `resolved: <what changed>` instead of deleting it. That puts the candidate back in the queue and takes it out of the gap ratio. (Taxonomy v2.1 added `reduction/high-energy`, `reduction/gravitational-waves` and `simulation/relativity`, and renamed `orbital-dynamics` to "Orbital & Galactic Dynamics" with the same id. v2.2 added `observatory/planning` and `ai-ml/toolkits`, and renamed `core/frameworks` to "General & Domain Frameworks". v2.3 added `simulation/image-simulation` and renamed `n-body-cosmology` to "N-body & Large-scale Structure". v2.4 renamed `core/wcs` to "WCS & Sky Geometry" with the same id, so HEALPix, MOC and sky-region/polygon libraries belong there. v2.5 added `reduction/pulsars` for pulsar search and timing (PRESTO, PINT, TEMPO2). v2.6 added `simulation/microphysics` for nuclear networks, atomic data, opacities and EOS (pynucastro, ChiantiPy).) Drafts carry `__TODO__` placeholders, and `npm run check` fails until they are filled in.

## Adding a project

Create `data/projects/<slug>.yaml`, using `data/projects/astropy.yaml` as the template. Fields: `name, category, subcategory, source, repo?, homepage?, license, languages, platforms?, standards?, ascl?, tags.{audience, wavelength}?, description.{en, zh}, archived?`. `category`/`subcategory` must match ids in `data/categories.yaml`. Run `npm run check`, then confirm the project appears in `dist/index.html` and `dist/zh/index.html`.

The implementation roadmap (seeding, health scoring, UI, search package, maintainer skills) is phased P0–P6. Taxonomy v2 is provisional until candidate seeding has run a coverage check: if more than 10% of seed projects don't fit a subcategory cleanly, revise the tree.
