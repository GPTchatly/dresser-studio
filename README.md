# Dresser Studio

[Free dresser app](https://dresser.gptchatly.com/)

A sewing pattern editor and fitting room that runs entirely in the browser. Import or draw pattern pieces, sew their
edges together, choose a fabric and drape the garment on an adjustable mannequin. The cloth is simulated on the
visitor's own graphics card (WebGPU), so the site is a set of static files: no server code, no accounts, no uploads.

- Pattern import from SVG, PDF (vector and scanned) and native pattern and measurement files; darts, holes, notches,
  seam allowances and sewing one edge to several.
- A MakeHuman-based mannequin in body sizes 34 to 54, with appearance settings, a walk and a size comparison.
- Cloth simulation by the vendored [`nedo-web-sim`](https://github.com/scottstts/NeDO-Web-Sim), a WebGPU port of the
  Neural Deformable Optimizer (NeDO), with Dresser's patches (`vendor/nedo-web-sim/PATCHES.md`).
- Fabric prints, GLB and MP4 exports, and the interface in 11 languages.

`DESIGN.md` describes the visual design, `PRODUCT.md` the product, and `LIMITS.md` the limits the site works within.

## Requirements

- Node.js 22.13 or later, with npm.
- To drape: a browser with WebGPU (a recent Chrome or Edge on a computer with a graphics card). Without WebGPU the
  editor still works and says why draping is not available.
- For the browser checks (`check:*` below): an installed Chrome.

## Install and run

```sh
npm ci --ignore-scripts
npm run dev          # http://127.0.0.1:4176
```

Always install with `--ignore-scripts` (`.npmrc` sets it too): no dependency needs an install script, and the exact
versions come from `package-lock.json`.

## Test and build

| Command | What it does |
|---|---|
| `npm test` | Builds the sources for Node (`.test-build/`) and runs the unit tests. |
| `npm run test:imports` | The importer integration tests (`tests/import/README.md`; PDF page rendering needs an optional test-only package). |
| `npm run build` | Type check, Vite build into `dist/`, then `check-build`: the file size cap, the request budgets (`limits/hobby.json`), the service worker's file list, the licence pages, the engine identity and the language pages' heads. |
| `npm run serve:dist` | Serves `dist/` on 127.0.0.1 with the response headers of `vercel.json`. |
| `npm run check:site` | The built site in Chrome: headers, Content Security Policy, the examples, imports, exports and the language pages. |
| `npm run check:limits` | The start-up gate, the usage banners, the service worker and an offline start, in Chrome. |
| `npm run check:engine` | A real drape and a walk on this computer's graphics card, in Chrome. |

`check:patches`, `check:world`, `check:walk` and `check:parity` compare the browser engine with reference results.
They need Chrome with WebGPU; `check:parity` and the `--cuda` part of `check:walk` also need a local CUDA build of
NeDO. Each script's header says what it needs. `tools/reference/` holds the Python scripts that produced the reference
vectors in `tests/fixtures/`.

## The site's address (`SITE_ORIGIN`)

`SITE_ORIGIN` is blank in this repository. With it blank, the build publishes the 11 language pages (English at `/`,
the others at `/es/`, `/pt/`, `/de/`, `/it/`, `/pl/`, `/ru/`, `/ko/`, `/ja/`, `/zh/` and `/fi/`), each with its own
language, title, description and keywords, and a `robots.txt` that lets every crawler in. Canonical and `hreflang`
links and `sitemap.xml` need an absolute address, so the build leaves them out.

To publish them, set your site's address, such as `'https://dresser.example.org'`: `https://`, a host name and
optionally `:<port>`, written as the browser writes an origin (lower case, no `:443`), with no path, trailing slash,
query or fragment. Set it in both of these files, then build again:

- `scripts/site-pages.mjs`: `export const SITE_ORIGIN = '...';`
- `src/i18n/locales.ts`: `export const SITE_ORIGIN = '...';`

The build then writes every page's canonical link and its 12 language links, names the sitemap in `robots.txt` and
publishes `sitemap.xml`. Any other form of address stops the build, and the tests check that both files agree.

## Deploy

`npm run build` writes a complete static site to `dist/`. Serve it from any static host over HTTPS, with:

- the response headers of `vercel.json` (the Content Security Policy and the other security headers, and
  `Cache-Control: no-cache` for the HTML pages and the service worker `/sw.js`);
- a folder answered by its `index.html` (`/es/` serves `/es/index.html`).

On Vercel, `vercel.json` carries everything: the install and build commands, `dist` as the output and the headers. No
environment variable is needed, and the build reads none (`envDir: false`). Import the repository in Vercel, or run
`npx vercel` in the folder (`.vercelignore` keeps `.env` files, local build output and the pattern-redraft tools out of
the upload).

The usage limits that `LIMITS.md` describes are optional. While `SNAPSHOT_URL` in `src/boot/siteConfig.ts` is `null`,
as it is here, the app makes no request outside the site and the usage panel says the figures are unavailable.

Some files use CRLF line endings and others LF. Keep them byte for byte (for example with `git config core.autocrlf
false`): the engine source hash and the vendored library's checksums depend on them.

## The pattern-redraft tools

`tools/pattern-redraft/` holds the Node scripts behind the default dress: the parametric draft, the drape and walk
harness, measurement scripts and the pattern sheet drawings. Its `README.md` explains each one. Most need
`npm run build:tests` first; the drape scripts also need `npm run build`, Chrome and WebGPU.

## Licence

Dresser Studio's own code is source-available under the PolyForm Noncommercial License 1.0.0
(`LICENSE`, `NOTICE`). Users may use, modify and share the code under the terms of that licence.

The third-party software, data and assets it includes keep their own licences: `THIRD_PARTY_NOTICES.md` lists them,
and `docs/VENDOR-PROVENANCE.md` records where each came from. The built site publishes the list at `/licences.html`.

**The NeDO weights are not covered by the code licence.** The cloth simulator runs pretrained weights converted from a
NeDO checkpoint, and NeDO's owner has stated that the checkpoint "should be treated as non-commercial /
research-only" (https://github.com/zhojyu/nedo/issues/3). Whatever you do with the code, use those weights only on
those terms. Commercial use of Dresser Studio requires separate permission for the app code and weights cleared for that use.

## Security

`SECURITY.md` says how to report a vulnerability and what the site's controls cover.
