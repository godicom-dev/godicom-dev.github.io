# godicom-dev.github.io

Documentation site for the [godicom-dev](https://github.com/godicom-dev)
organisation — DICOM for Go. Built with [Astro](https://astro.build) and
[Starlight](https://starlight.astro.build), and deployed to GitHub Pages by
[`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) on every push to
`main`.

Published at <https://godicom-dev.github.io>.

## Local development

```bash
npm install
npm run dev     # http://localhost:4321
npm run build   # writes the static site to dist/
npm run check   # build, then check links, fragments and the en/zh mirror
npm run preview # preview the built site
```

Run `npm run check` before opening a PR. Astro builds the site without
validating links, so the post-build checker is what catches a dead internal
link, a missing `#fragment`, or a translation that has drifted out of step.

## Layout

The site is bilingual. English is served from the root and Simplified Chinese
from `/zh/`; English was never placed under `/en/`, so adding the second locale
moved no URL.

```
astro.config.mjs           # locales, sidebar, heading-anchor remark plugin
src/content.config.ts      # Starlight's docs collection
src/content/docs/
  index.md                 # home
  ecosystem.md             # how the modules fit together
  guide/getting-started.md
  godicom/                 # datasets, diagnostics, pixel data, JSON, logging, CLI
  gonetdicom/              # DIMSE SCU/SCP, DICOMweb
  goopenjpeg/              # JPEG 2000, HTJ2K
  golibjpeg/               # JPEG, JPEG-LS
  gorle/                   # RLE Lossless
  zh/                      # the same tree, translated
src/styles/custom.css      # brand colours and typography
scripts/check-i18n.cjs     # link, fragment and mirror check over dist/
```

Every module of the organisation gets its own sidebar section, in both languages.
The sidebar lives in `astro.config.mjs`: each entry carries a `label` and a
`translations` map, so one tree serves both locales. When a module is added, add
a directory under `src/content/docs/`, the mirror under `src/content/docs/zh/`,
and a group in that one `sidebar` array.

### Translating

Two rules keep the pair usable:

- **Every page exists in both trees.** Starlight's language switcher links to the
  mirrored path, so a missing translation is a 404 rather than a gap.
- **Every heading in `src/content/docs/zh` carries an explicit `{#anchor}`** equal
  to the anchor its English counterpart generates —
  `## 生态总览 {#the-ecosystem}`. Starlight also uses the anchor to build the
  "On this page" outline. That way a cross-page link keeps one fragment in both
  languages, and the outline and deep links do not drift apart.

Prose is translated; code, identifiers, comments inside samples, and shell
commands are not.

`npm run check` fails on a violation of either rule, so neither depends on
anyone remembering it.

## What this site is, and is not

It is a guide: what each module is for, how the pieces fit, and runnable
examples. It is not generated API reference —
[pkg.go.dev](https://pkg.go.dev/github.com/godicom-dev/godicom) is authoritative
for signatures, and wins wherever the two disagree.

## Contributing

Prose is British-English and plain. Code samples should compile against the
released versions of the modules they use; if you change one, check it. Changing
a page under `src/content/docs/` means changing its `src/content/docs/zh/`
counterpart in the same commit.
Each page has an "Edit this page on GitHub" link at the bottom that lands on the
right file.

## Licence

MIT.
