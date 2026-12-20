// ONLINE: transpiles src and tests for the Node unit tests into .test-build/, never into dist/.
// The deployed site is built by Vite (npm run build); this script only feeds the tests, so running
// the tests can never change the files that are deployed.
// Libraries come from node_modules at the exact versions of package-lock.json. React and the icon set
// for the tests are the production runtime the local app's tests have always used (tests/runtime-vendor).
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const ts = require('./vendor/typescript.cjs');
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, '.test-build');
function files(folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? files(path.join(folder, entry.name)) : [path.join(folder, entry.name)]);
}
const srcFiles = files(path.join(root, 'src')).filter((file) => /\.tsx?$/.test(file) && !/\.d\.ts$/.test(file));
const testFiles = files(path.join(root, 'tests')).filter((file) => /\.tsx?$/.test(file) && !file.includes(`${path.sep}node_modules${path.sep}`));
let errors = 0;
const compiled = [];
for (const filename of [...srcFiles, ...testFiles]) {
  const source = fs.readFileSync(filename, 'utf8');
  const result = ts.transpileModule(source, { fileName: filename, reportDiagnostics: true, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX,
    isolatedModules: true, verbatimModuleSyntax: true, sourceMap: true, inlineSources: true,
  } });
  for (const diagnostic of result.diagnostics ?? []) {
    if (diagnostic.category !== ts.DiagnosticCategory.Error) continue;
    errors++;
    const position = diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
    process.stderr.write(`${path.relative(root, filename)}:${(position?.line ?? 0) + 1} ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}\n`);
  }
  let code = result.outputText;
  code = code.replace(/^import\s+["'][^"']+\.css["'];?\s*$/gm, '');
  const modulePath = (specifier) => {
    if (!specifier.startsWith('.')) return specifier;
    if (/\.tsx?$/.test(specifier)) return specifier.replace(/\.tsx?$/, '.js');
    if (!path.posix.extname(specifier)) return `${specifier}.js`;
    return specifier;
  };
  code = code.replace(/(\bfrom\s*["'])([^"']+)(["'])/g, (_, a, b, c) => a + modulePath(b) + c);
  code = code.replace(/(\bimport\(\s*["'])([^"']+)(["']\s*\))/g, (_, a, b, c) => a + modulePath(b) + c);
  code = code.replace(/import\.meta\.env\.BASE_URL/g, 'new URL("./", document.baseURI).href');
  code = code.replace(/import\.meta\.env\.DEV/g, 'false');
  compiled.push({ filename, code, sourceMap: result.sourceMapText });
}
if (errors) { process.stderr.write(`Test build stopped: ${errors} syntax diagnostics.\n`); process.exit(1); }
fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
const copy = (from, to) => fs.cpSync(path.join(root, from), path.join(out, to), { recursive: true });
// The libraries, laid out as the local app's public/vendor folder was, so the tests read them unchanged.
copy('node_modules/three/build/three.module.js', 'vendor/three/three.module.js');
copy('node_modules/three/build/three.core.js', 'vendor/three/three.core.js');
copy('node_modules/three/examples/jsm', 'vendor/three/examples/jsm');
for (const part of ['build/pdf.mjs', 'build/pdf.worker.mjs', 'cmaps', 'standard_fonts', 'wasm']) copy(`node_modules/pdfjs-dist/${part}`, `vendor/pdfjs/${path.basename(part)}`);
copy('tests/runtime-vendor', 'vendor');
fs.writeFileSync(path.join(out, 'vendor/pdfjs/worker-url.mjs'), 'export default new URL("./pdf.worker.mjs", import.meta.url).href;\n');
copy('assets/models', 'models');
copy('examples', 'examples');
for (const { filename, code, sourceMap } of compiled) {
  const dest = path.join(out, path.relative(root, filename)).replace(/\.tsx?$/, '.js');
  fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, code);
  if (sourceMap) fs.writeFileSync(`${dest}.map`, sourceMap);
}
for (const filename of files(path.join(root, 'tests')).filter((file) => /\.(svg|val|sm2d|vit|pdf|json)$/.test(file) && !file.includes(`${path.sep}node_modules${path.sep}`))) {
  const dest = path.join(out, path.relative(root, filename)); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.copyFileSync(filename, dest);
}
// A page for the browser import checks (tests/import/browser.test.ts), served from .test-build.
const importMap = { imports: {
  'react': './vendor/react.mjs', 'react/jsx-runtime': './vendor/react-jsx-runtime.mjs', 'react-dom/client': './vendor/react-dom-client.mjs',
  'three': './vendor/three/three.module.js', 'three/': './vendor/three/', 'lucide-react': './vendor/lucide-react.mjs',
  'pdfjs-dist': './vendor/pdfjs/pdf.mjs', 'pdfjs-dist/build/pdf.worker.min.mjs?url': './vendor/pdfjs/worker-url.mjs',
} };
fs.writeFileSync(path.join(out, 'tests.html'), `<!doctype html>\n<html lang="en"><head><meta charset="UTF-8"/><title>Dresser import regression checks</title><script type="importmap">${JSON.stringify(importMap)}</script></head><body><div id="root"></div><script type="module">import { runImportTests } from "./tests/import/browser.test.js"; window.importTestResults = await runImportTests(); document.querySelector("#root").innerHTML = "<pre></pre>"; document.querySelector("pre").textContent=JSON.stringify(window.importTestResults,null,2);</script></body></html>\n`);
process.stdout.write(`Test build: ${compiled.length} TypeScript modules into .test-build (the deployed dist folder is not touched).\n`);
