// NEW: exercise the authored mannequin against the app's bundled Three.js.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('../scripts/vendor/typescript.cjs');
const modules = new Map();
async function compiledUrl(sourceUrl) {
  if (modules.has(sourceUrl.href)) return modules.get(sourceUrl.href);
  const result = (async () => {
    const source = await readFile(sourceUrl, 'utf8');
    let output = ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      fileName: sourceUrl.pathname,
    }).outputText;
    const imports = [...output.matchAll(/\bfrom\s+(['"])([^'"]+)\1/g)];
    for (const match of imports) {
      const specifier = match[2];
      const target = specifier === 'three'
        ? new URL('../.test-build/vendor/three/three.module.js', import.meta.url).href
        : specifier.startsWith('.') ? await compiledUrl(new URL(`${specifier}.ts`, sourceUrl)) : specifier;
      output = output.replace(match[0], `from ${JSON.stringify(target)}`);
    }
    return `data:text/javascript;base64,${Buffer.from(output).toString('base64')}`;
  })();
  modules.set(sourceUrl.href, result);
  return result;
}
export const mannequin = await import(await compiledUrl(new URL('../src/mannequin/mannequin.ts', import.meta.url)));
export const assets = mannequin.parseMannequinAssets(JSON.parse(await readFile(new URL('../assets/models/makehuman-female.json', import.meta.url), 'utf8')));
// NEW (appearance): other source modules compiled the same way, e.g. compileSource('../src/appearance/renderBody.ts').
export const compileSource = async (relative) => import(await compiledUrl(new URL(relative, import.meta.url)));
