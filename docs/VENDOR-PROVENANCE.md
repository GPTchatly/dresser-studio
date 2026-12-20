# Vendor provenance

This source distribution builds a static browser application with Vite from the versions pinned in `package-lock.json`. `THIRD_PARTY_NOTICES.md` lists the published dependencies, data, assets and their licences. The build copies the required licence texts into `dist/licences/` and generates `dist/licences.html`.

## Browser dependencies

The production build obtains React, React DOM, Scheduler, three.js, Lucide, PDF.js, Tailwind CSS and the build helpers from the installed packages. Their exact versions and tarball integrity hashes are recorded in the lockfile. Install them with `npm ci --ignore-scripts`. The site publishes only the PDF.js character maps, standard fonts, image decoders and colour conversion files it needs, together with the parser and worker. The PDF viewer and scripting sandbox are not used.

## Vendored cloth simulator

`vendor/nedo-web-sim/` contains source from [nedo-web-sim v0.6.1](https://github.com/scottstts/NeDO-Web-Sim/tree/v0.6.1), commit `574f9d99c3f1283480f7e383a054dbe2345ba957`. Its Apache-2.0 licence and original NOTICE are retained. The vendored files, upstream checksums, retained weight files and the modifications are documented in `vendor/nedo-web-sim/PATCHES.md` and `vendor/nedo-web-sim/UPSTREAM.sha256`. The vendor test checks that every changed file is accounted for by a patch.

The deformable weight file `vendor/nedo-web-sim/assets/weights/nedo-2026-12-05.fp32.nedw` was converted by upstream from the Neural Deformable Optimizer checkpoint `2026-12-05.pt` at [NeDO commit `df8f8945dabcc45cb35e5b664cddb71f00b40c61`](https://github.com/zhojyu/nedo/tree/df8f8945dabcc45cb35e5b664cddb71f00b40c61). Its manifest identifies the source checkpoint and architecture. The original checkpoint is not included in this distribution. The maintainer states that the pretrained checkpoint should be treated as non-commercial and research-only ([upstream clarification](https://github.com/zhojyu/nedo/issues/3)). The Apache-2.0 licence for Dresser Studio's own code does not grant additional rights to these weights.

## MakeHuman assets

The mannequin, rig and masks in `assets/models/` are derived from MakeHuman's CC0 graphical assets at commit `a8bc2d54ff0ac92e78ff71431b1023eda42bf482`. The pinned upstream links, transformations, runtime checksums and retained licence are in [the model source document](../assets/models/SOURCE.md). The distribution includes the derived assets; the original assets are available from the linked upstream repository.

## Test and verification dependencies

- `tests/runtime-vendor/react-runtime.mjs` is an adapted React 19.3.1 production runtime, including React DOM, Scheduler, JSX runtime and generated module helpers. It was extracted from a production build, with the application bootstrap and module-preload polyfill removed. The local ESM adapters are `react.mjs`, `react-dom-client.mjs` and `react-jsx-runtime.mjs`. It is used by Node tests. The React, Vite and Rolldown MIT notices for the extracted runtime and generated helpers are retained in `tests/runtime-vendor/LICENSE.REACT.txt`, `LICENSE.VITE.txt` and `LICENSE.ROLLDOWN.txt`.
- `tests/runtime-vendor/lucide-react.mjs` contains Lucide icon nodes originally taken from `lucide` 1.8.0 and a local React renderer. Its ISC and Feather MIT notices are retained in `tests/runtime-vendor/LICENSE.LUCIDE`. This test adapter is distinct from the installed `lucide-react` production dependency.
- `tests/import/vendor/` retains exact test-only XML parser dependencies under their own licences. See [their notices](../tests/import/vendor/NOTICE.md).
- `scripts/vendor/typescript.cjs` is the TypeScript 5.6.3 compiler from [the official tag](https://github.com/microsoft/TypeScript/tree/v5.6.3), renamed to `.cjs`. Its original Git blob SHA-1 is `0c2c66fb524e13da65b1328ee489bc410dffccf4`. The licence and third-party notices are alongside it. `scripts/typecheck/SOURCES.json` identifies the retained declaration files and their SHA-256 checksums, with licences in `scripts/typecheck/licenses/`.

## Included-file checksums

| File | SHA-256 |
| --- | --- |
| `tests/runtime-vendor/react-runtime.mjs` | `9ba159aea044b078f8054a80834b64e6d798cd4c0ae363753489523893eeee9c` |
| `tests/runtime-vendor/react.mjs` | `166dfaa88bc43d7ff93315deffc99a3c935c27bc4a0d4785aa73f3687ebdc651` |
| `tests/runtime-vendor/react-dom-client.mjs` | `abdbaecf86a882caf44e5e1c90d6a1ce7c4ea7e4c06e114b8af0926871a40cdb` |
| `tests/runtime-vendor/react-jsx-runtime.mjs` | `00d277d5bd1772d99bee2d326384db91629ef7753a53e5a0bcdec84d920c72d3` |
| `tests/runtime-vendor/lucide-react.mjs` | `180bfb231b4c9e91c0e8703220b5a2f805b10c72ec741b8245af6485266df65d` |
| `scripts/vendor/typescript.cjs` | `f316520790d4db220a10d890c5f85310e26a1bd3c104b8d3b5eb62ba0491651b` |
| `vendor/nedo-web-sim/assets/weights/nedo-2026-12-05.fp32.nedw` | `3e6d141a712e698187c412a0b49b60dcc3007f7c4baed737f2a97cc9f780df56` |

Use `sha256sum` on Unix-like systems or `Get-FileHash -Algorithm SHA256` on PowerShell to check an individual file. Retain the applicable licence texts during redistribution.
