// NEW (i18n, plan M1): a language's messages (src/i18n/messages/<code>.ts) as plain data, for the browser checks
// (check-site, check-limits), so they compare the page with the catalog itself. The catalog is TypeScript and Node 22.13
// (package.json "engines") cannot import it without a flag: it is transpiled here with the compiler scripts/build-tests.mjs
// uses, and the result, pure data with no imports left, is loaded from a data: URL.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** The messages of the language `code`, read from its catalog file. */
export async function readCatalog(code) {
  const ts = require('./vendor/typescript.cjs');
  const file = path.join(root, 'src/i18n/messages', `${code}.ts`);
  const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, isolatedModules: true, verbatimModuleSyntax: true,
  } });
  return (await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)).default;
}
