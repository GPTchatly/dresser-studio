# Test-only vendored dependencies

These unchanged dependency files support the portable importer test adapter. They are not loaded by the application.

| Package | Exact version | License | Upstream |
| --- | --- | --- | --- |
| xml-js | 1.6.11 | MIT | https://github.com/nashwaan/xml-js |
| sax | 1.6.1 | Blue Oak Model License 1.0.0 | https://github.com/isaacs/sax-js |

Only package metadata, runtime source, and licenses are included. Each package's license is beside its source under `node_modules/`. The TypeScript compiler is vendored; Three.js SVGLoader and PDF.js come from the pinned application dependencies copied by the test build. Their original licenses are retained.

The full importer suite additionally needs `@napi-rs/canvas` 1.2.1 (MIT). Its platform-specific native binaries are installed explicitly in `../optional/`, rather than shipping a Linux-only binary to Windows users. See `../README.md`.
