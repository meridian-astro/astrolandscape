# AstroLandscape

**Mapping the Astronomy Software Ecosystem** · 天文软件生态导航

A curated, health-scored landscape of astronomy software — from observatory and hardware control to astrometry, data reduction, simulation, catalogs/VO and AI4Astronomy.

Site (MVP): https://landscape.huxulm.dev

## Layout

```
data/categories.yaml          two-level taxonomy: 9 categories → subcategories (bilingual)
data/projects/<slug>.yaml     one bilingual file per project
src/content.config.ts         schema — `npm run check` fails on invalid data
src/lib/data.ts               cross-entry validation + grouping
packages/search/              npm: astrolandscape-search (CLI, MCP server, agent skill)
```

## Develop

```sh
npm install
npm run dev
npm run check   # validate data + build
```

## Add a project

Copy `data/projects/astropy.yaml` to `data/projects/<slug>.yaml` and fill it in.
`category` / `subcategory` must be ids from `data/categories.yaml`. `source` is `open` (OSI license),
`available` (source under a non-open license) or `closed`; `license` must be a current SPDX expression
(`GPL-3.0-or-later`, not `GPL-3.0`). Projects without a git repo are listed but not scored.
Run `npm run check`.

## Acknowledgements

Inspired by [ai-native-landscape](https://github.com/rootsongjc/ai-native-landscape).

## License

MIT
