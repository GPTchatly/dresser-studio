# Third-party notices

Dresser Studio publishes the components below with the site. The site's own licences page, `/licences.html`, names each one at the version the build used and links to its full licence text, which the build copies byte for byte from the installed package or the vendored source (`scripts/site-notices.mjs`; `scripts/check-build.mjs` fails a build whose page or texts are missing, stale or incomplete). These notices identify third-party material. Dresser Studio's own code is licensed under the PolyForm Noncommercial License 1.0.0 (`LICENSE`, `NOTICE`); these notices do not license it, and nothing here licenses what a visitor makes or opens.

## Published to visitors

| Component | Version | Licence | Licence text in this repository |
| --- | --- | --- | --- |
| React, React DOM, Scheduler | 19.3.1, 19.3.1, 0.28.0 | MIT | `node_modules/react/LICENSE`, `node_modules/react-dom/LICENSE`, `node_modules/scheduler/LICENSE` |
| three.js | 0.187.0 | MIT | `node_modules/three/LICENSE` |
| Lucide icons (`lucide-react`) | 1.88.0 | ISC; the icons derived from Feather, MIT (Cole Bemis) | `node_modules/lucide-react/LICENSE` |
| PDF.js (`pdfjs-dist`) | 6.5.438 | Apache License 2.0 | `node_modules/pdfjs-dist/LICENSE` |
| PDF.js character maps (Adobe) | with PDF.js | Adobe's redistribution terms | `node_modules/pdfjs-dist/cmaps/LICENSE` |
| PDF.js standard fonts: Foxit (PDFium) and Liberation Sans | with PDF.js | PDFium's BSD-style terms; SIL Open Font License 1.1 | `node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT`, `LICENSE_LIBERATION` |
| PDF.js decoders: OpenJPEG, qcms, JBIG2 (PDFium), with their PDF.js integration notices | with PDF.js | BSD 2-Clause; MIT; PDFium's terms; integration under BSD 2-Clause or Apache 2.0 | `node_modules/pdfjs-dist/wasm/LICENSE_*` (six files) |
| Tailwind CSS, the generated stylesheet | 4.3.5 | MIT | `node_modules/tailwindcss/LICENSE` |
| Vite's module preload helper | 8.4.1 | MIT | the "Vite core license" part of `node_modules/vite/LICENSE.md` |
| Rolldown's module helpers | 1.3.4 | MIT | `node_modules/rolldown/LICENSE` |
| `nedo-web-sim`, the cloth simulator, vendored with Dresser's patches | 0.6.1 (tag `v0.6.1`, commit `574f9d9`) | Apache License 2.0, with its NOTICE | `vendor/nedo-web-sim/LICENSE`, `vendor/nedo-web-sim/NOTICE` |
| MakeHuman female and male mannequins (meshes, targets, skeleton, weights), converted and adapted | source commit `a8bc2d54ff0ac92e78ff71431b1023eda42bf482` | CC0 1.0 Universal | `assets/models/LICENSE.CC0.txt`; provenance in `assets/models/SOURCE.md` |

PDF.js's colour profiles (`iccs/`) are not published, so their notice is not either.

### nedo-web-sim and the NeDO weights

`vendor/nedo-web-sim` is the upstream source at one commit, kept byte for byte except where Dresser's patches change it. `vendor/nedo-web-sim/PATCHES.md` lists each patch and the files it touches, and every changed line carries a `PATCH P<n>` comment, as section 4(b) of the Apache License asks. `vendor/nedo-web-sim/UPSTREAM.sha256` records every upstream file's hash, and `docs/VENDOR-PROVENANCE.md` records where everything came from.

The library's NOTICE credits the Neural Deformable Optimizer (NeDO; Jingyu Zhou, Chenyang Zhou, Junjie Cao, Miles Macklin, Anka He Chen; `github.com/zhojyu/nedo`, commit `df8f8945dabcc45cb35e5b664cddb71f00b40c61`) and code from the Newton physics engine (The Newton Developers), and lists the weights under the Apache License 2.0. The site publishes only the deformable weights converted from NeDO checkpoint `2026-12-05.pt`: `vendor/nedo-web-sim/assets/weights/nedo-2026-12-05.fp32.nedw` (published as `assets/nedo-<hash>.nedw`), SHA-256 `3e6d141a712e698187c412a0b49b60dcc3007f7c4baed737f2a97cc9f780df56`. NeDO's owner said on 2026-12-08 (`github.com/zhojyu/nedo/issues/3`) that the checkpoint "should be treated as non-commercial / research-only". The site uses the weights on those terms: it is free and non-commercial, with no payments, adverts or donations. Commercial use of Dresser Studio requires separate permission for the app code and weights cleared for that use.

## Used only to build and check the site (not published)

TypeScript 7.0.2 (Apache-2.0), Vite 8.4.1 and Rolldown 1.3.4 (MIT), `@vitejs/plugin-react` 6.3.1 (MIT), `@tailwindcss/vite` 4.3.5 (MIT), the `@types/*` packages (MIT), and `playwright-core` 1.65.1 (Apache-2.0, for the browser checks). Their transitive packages are pinned in `package-lock.json` and installed with `npm ci --ignore-scripts`. Each carries its own licence in `node_modules`.

Kept for the type check without network (`scripts/typecheck/check.cjs`), and not published: the TypeScript 5.6.3 compiler, `scripts/vendor/typescript.cjs` (Apache-2.0, Microsoft; `scripts/vendor/LICENSE.TYPESCRIPT.txt`, `scripts/vendor/THIRD_PARTY_NOTICES.TYPESCRIPT.txt`), and type declarations copied from TypeScript, React, Lucide, PDF.js and csstype in `scripts/typecheck/declarations/`, whose sources `scripts/typecheck/SOURCES.json` names.

The Node test runtime in `tests/runtime-vendor/` includes the adapted React runtime and Lucide icon nodes, with MIT/ISC notices for React, generated Vite and Rolldown helpers, and Lucide. The test-only XML adapters retain their dependency notices in `tests/import/vendor/NOTICE.md`.
