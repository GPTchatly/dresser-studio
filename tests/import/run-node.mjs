// NEW: Reproducible, explicit 16-check importer integration runner. Missing dependencies fail; no tests are skipped.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from '../../scripts/vendor/typescript.cjs';
import { installXmlDomAdapter } from './xml-dom-adapter.mjs';
import { installPdfNodePolyfills } from './node-polyfills.mjs';

const projectRoot = fileURLToPath(new URL('../../', import.meta.url));
const requireHere = createRequire(import.meta.url);
const dependencyDirectory = process.env.DRESSER_IMPORT_TEST_DEPS;
let canvas;
try {
  canvas = dependencyDirectory
    ? requireHere(path.join(path.resolve(dependencyDirectory), '@napi-rs/canvas'))
    : createRequire(new URL('./optional/package.json', import.meta.url))('@napi-rs/canvas');
} catch (error) {
  console.error('The importer integration suite requires @napi-rs/canvas 1.2.1 for real PDF rendering. No tests were skipped or reported as passing.');
  console.error('Install it once with: npm install --prefix tests/import/optional --no-audit --no-fund');
  console.error('Then rerun: node tests/import/run-node.mjs');
  console.error('Alternatively set DRESSER_IMPORT_TEST_DEPS to an existing node_modules directory containing @napi-rs/canvas.');
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

installXmlDomAdapter();
installPdfNodePolyfills();
globalThis.DOMMatrix = canvas.DOMMatrix;
globalThis.Path2D = canvas.Path2D;
globalThis.ImageData = canvas.ImageData;
globalThis.document = {
  createElement(type) {
    if (type !== 'canvas') throw new Error(`The test DOM has no ${type} element`);
    return canvas.createCanvas(1, 1);
  },
};
// Use PDF.js's documented CanvasFactory hook so dependencies can live in the optional test folder.
globalThis.dresserImportCanvasFactory = class {
  create(width, height) {
    const target = canvas.createCanvas(width, height);
    return { canvas: target, context: target.getContext('2d') };
  }
  reset(target, width, height) { target.canvas.width = width; target.canvas.height = height; }
  destroy(target) { target.canvas.width = 0; target.canvas.height = 0; target.canvas = null; target.context = null; }
  getNoAlphaContext(target) { return target.getContext('2d', { alpha: false, willReadFrequently: true }); }
};
const originalFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (typeof input === 'string' && input.startsWith('/')) {
    const resolved = path.resolve(projectRoot, `.${input}`);
    if (!resolved.startsWith(`${path.resolve(projectRoot)}${path.sep}`)) throw new Error('Test fixture path is outside the project');
    return new Response(fs.readFileSync(resolved));
  }
  return originalFetch(input, init);
};

const compiledRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'dresser-import-tests-'));
try {
  fs.writeFileSync(path.join(compiledRoot, 'package.json'), '{"type":"module"}\n');
  const pdfModule = pathToFileURL(path.join(projectRoot, '.test-build/vendor/pdfjs/pdf.mjs')).href;
  const pdfWorker = pathToFileURL(path.join(projectRoot, '.test-build/vendor/pdfjs/pdf.worker.mjs')).href;
  const svgLoader = pathToFileURL(path.join(projectRoot, '.test-build/vendor/three/examples/jsm/loaders/SVGLoader.js')).href;
  // The actual bundled PDF.js parser/renderer is used; only its canvas-provider dependency is injected.
  const pdfAdapter = path.join(compiledRoot, 'pdf-adapter.mjs');
  // ONLINE: src/import/pdf.ts no longer names its worker; the harness gives pdf.js the worker file itself.
  fs.writeFileSync(pdfAdapter, `import {getDocument as originalGetDocument, GlobalWorkerOptions} from ${JSON.stringify(pdfModule)};\nGlobalWorkerOptions.workerSrc=${JSON.stringify(pdfWorker)};\nexport * from ${JSON.stringify(pdfModule)};\nexport function getDocument(options) {return originalGetDocument({...options,CanvasFactory:globalThis.dresserImportCanvasFactory});}\n`);
  const files = [
    ...fs.readdirSync(path.join(projectRoot, 'src/import')).filter(file => file.endsWith('.ts')).map(file => `src/import/${file}`),
    'tests/import/browser.test.ts',
  ];
  // ONLINE: the import code has reached into src/project since holes and notches were added, so the
  // modules it imports are followed here instead of being listed by hand.
  for (let i = 0; i < files.length; i++) {
    const text = fs.readFileSync(path.join(projectRoot, files[i]), 'utf8');
    for (const [, specifier] of text.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
      const base = path.posix.join(path.posix.dirname(files[i]), specifier).replace(/\.js$/, '');
      const found = ['.ts', '.tsx'].map(ext => base + ext).find(candidate => fs.existsSync(path.join(projectRoot, candidate)));
      if (found && !files.includes(found)) files.push(found);
    }
  }
  for (const file of files) {
    let source = fs.readFileSync(path.join(projectRoot, file), 'utf8');
    source = source.replaceAll('import.meta.env.BASE_URL', JSON.stringify('/'));
    source = source.replace("import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';", `const pdfWorkerUrl=${JSON.stringify(pdfWorker)};`);
    source = source.replace("from 'pdfjs-dist'", `from ${JSON.stringify(pathToFileURL(pdfAdapter).href)}`);
    source = source.replace("from 'three/examples/jsm/loaders/SVGLoader.js'", `from ${JSON.stringify(svgLoader)}`);
    source = source.replace('const assetBase=`${"/"}vendor/pdfjs/`;', `const assetBase=${JSON.stringify(path.join(projectRoot, '.test-build/vendor/pdfjs/'))};`);
    const result = ts.transpileModule(source, {
      fileName: file,
      reportDiagnostics: true,
      compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX },
    });
    const syntaxErrors = (result.diagnostics ?? []).filter(item => item.category === ts.DiagnosticCategory.Error);
    if (syntaxErrors.length) throw new Error(`${file}: ${syntaxErrors.map(item => ts.flattenDiagnosticMessageText(item.messageText, ' ')).join('; ')}`);
    const compiled = result.outputText.replace(/(from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g,
      (match, before, specifier, after) => before + (specifier.endsWith('.js') ? specifier : `${specifier}.js`) + after);
    const destination = path.join(compiledRoot, file.replace(/\.tsx?$/, '.js'));
    fs.mkdirSync(path.dirname(destination), { recursive: true }); fs.writeFileSync(destination, compiled);
  }
  // ONLINE: the app's file addresses, as main.tsx registers them in a browser; pdf.js in Node reads files.
  const { registerAssetUrls } = await import(pathToFileURL(path.join(compiledRoot, 'src/assets/registry.js')).href);
  registerAssetUrls({ modelParts: [], rig: '', masks: {}, examples: {}, pdfWorkerParts: [], pdfAssetBase: path.join(projectRoot, '.test-build/vendor/pdfjs/') });
  const { runImportTests } = await import(pathToFileURL(path.join(compiledRoot, 'tests/import/browser.test.js')).href);
  const results = await runImportTests();
  const report = {
    environment: 'Node integration: xml-js/sax XML DOM adapter, real bundled Three.js r187 SVGLoader, real bundled PDF.js 6.5.438 and @napi-rs/canvas. This is not browser UI verification.',
    passed: results.filter(result => result.passed).length,
    total: results.length,
    results,
  };
  console.log(JSON.stringify(report, null, 2));
  if (results.length !== 16 || results.some(result => !result.passed)) process.exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.stack : String(error)); process.exitCode = 1;
} finally {
  globalThis.fetch = originalFetch;
  fs.rmSync(compiledRoot, { recursive: true, force: true });
}
