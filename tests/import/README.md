# Reproducible importer integration tests

The explicit importer suite runs **16 checks** against the application source. It covers formula parsing, native pattern and measurement files, SVG physical units/transforms, actual vector PDF extraction, repeated PDF page visits, and actual scanned-PDF rendering. It never silently skips tests. A missing dependency, missing fixture, unexpected check count, or failed assertion produces a nonzero exit code.

This suite is separate from the main `npm test` command. Run both to cover the core simulator/project tests and the importer integration checks. Passing the Node suite does **not** establish that the modal, browser DOM, canvas interaction, or file chooser was tested in a browser.

## Run all 16 checks

Use Node.js 22.13 or newer (Node 24 recommended). The app, TypeScript compiler, XML parser and fixtures are included in this repository. Install the pinned application dependencies and prepare the test build before running the suite. The one optional prerequisite is the platform-specific native canvas engine used to render PDF pages in Node.

From the Dresser project directory, prepare the build and install that test-only prerequisite once:

```sh
npm ci --ignore-scripts
npm run build:tests
npm install --prefix tests/import/optional --ignore-scripts --no-audit --no-fund
```

Then run:

```sh
node tests/import/run-node.mjs
```

When the package script is present, the equivalent is:

```sh
npm run test:imports
```

The install uses the separately pinned `tests/import/optional/package.json` (`@napi-rs/canvas` 1.2.1). It does not install or change the app's dependency tree. Internet access is needed for this one-time native dependency installation; subsequent test runs are local. The app itself does not need this dependency. Native packages must match the computer running the tests, so a Linux binary is not distributed as if it would work on Windows.

If the optional canvas engine is absent, the runner prints the install command, reports that no tests were skipped or counted as passing, and exits with status 1.

### Reuse an existing installation

If `@napi-rs/canvas` is already installed elsewhere, set `DRESSER_IMPORT_TEST_DEPS` to the **node_modules directory containing its `@napi-rs/canvas` folder**.

PowerShell:

```powershell
$env:DRESSER_IMPORT_TEST_DEPS = 'C:\path\to\node_modules'
node tests/import/run-node.mjs
```

Bash:

```sh
DRESSER_IMPORT_TEST_DEPS=/path/to/node_modules node tests/import/run-node.mjs
```

There are no environment-specific absolute paths in the runner. It locates the project through its own module URL, compiles source into a fresh OS temporary directory, and removes only that directory when finished. It reads fixture files directly, without starting a server.

## What the runner uses

- **Actual application TypeScript:** transpiled with `scripts/vendor/typescript.cjs`; syntax diagnostics fail the run.
- **Native XML and SVG DOM adapter:** `xml-dom-adapter.mjs` delegates XML parsing to exact bundled `xml-js` 1.6.11 and `sax` 1.6.1. It implements only the DOM/selector operations needed by these fixture tests. It is not a full browser DOM implementation.
- **Actual Three.js SVGLoader:** `.test-build/vendor/three/examples/jsm/loaders/SVGLoader.js`, copied from the installed three.js package.
- **Actual PDF.js:** the same `.test-build/vendor/pdfjs/pdf.mjs` and worker copied from the installed PDF.js package used by the app. A small test adapter injects PDF.js's documented `CanvasFactory` option to use the optional canvas engine.
- **Node compatibility:** `node-polyfills.mjs` supplies modern Map and typed-array helpers needed by the standard PDF.js build on older Node versions. It does not mock parsing, geometry, or rendering results.

The standard PDF.js module may print “Please use the legacy build in Node.js environments.” This runner intentionally tests the bundled browser distribution with the specified Node compatibility helpers and real canvas provider; the warning is not a passed or failed assertion.

Vendored XML dependency licenses and exact versions are documented in `vendor/NOTICE.md`. Preserve `tests/import/vendor/node_modules/` when packaging the project: it is a small, deliberately included test dependency subtree, not a local application installation.

## Assertions

| Check | Evidence |
| --- | --- |
| Arithmetic grammar | Precedence, exponent associativity, signs, functions, and measurement references |
| Formula rejection | Code-like input, property access, unknown functions/variables, and non-finite arithmetic fail |
| XML rejection | DTD/entity declarations and malformed XML fail |
| Measurement mapping | Named body fields and derived auxiliary measurements resolve correctly |
| Inch conversion | 30 inches becomes 76.2 cm |
| Multisize disclosure | Base value is used and the lack of grading is explicitly reported |
| Valentina draft | Companion measurements, construction points, modeling nodes, cubic curve, and 250 × 600 mm dimensions |
| Seamly draft | Current native piece structure with the same verified 250 × 600 mm dimensions |
| Missing measurements | No invented panel; unresolved measurement is identified |
| Unsupported construction | No partial or guessed panel; named warning |
| SVG geometry | viewBox conversion, group transform, 100 × 200 mm test rectangle, 175 × 550 mm panels, excluded page frame |
| Accepted panel | Scale, body placement metadata, supports, crossing-outline rejection, and the shared 4 metre maximum |
| Vector PDF | Real PDF.js extraction, A4 dimensions, 100 × 200 mm panel, rotated page transform, and repeat page visit |
| Raster PDF | Actual PNG page preview, no invented vectors, explicit tracing guidance |

## Browser variant

`browser.test.ts` exports `runImportTests()` and can also run in a real browser with the original DOM implementation. It needs the application import map/bundler, compiled module URLs, `/examples/` fixtures, and the two fixtures under `/tests/import/`. The source's PDF worker URL must be resolved by Vite or the bundled offline compiler.

A browser harness should call that function from its own page and render the returned results. For modal UI testing, additionally exercise file selection, changing PDF pages, zooming, clicking trace/calibration points, changing scale, reviewing dimensions, confirming import, and invalid-import recovery. Those interactions are beyond what the Node integration results claim.
