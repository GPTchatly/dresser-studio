// NEW: Load the production TypeScript cloth mesh against the same vendored Three.js used by the app.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('../scripts/vendor/typescript.cjs');

// NEW: compile the cloth mesh's real source graph, including seam-allowance geometry,
// instead of substituting a fake geometry module or depending on built dist files.
const compiledModules = new Map();
async function compiledSourceUrl(sourceUrl) {
  if (compiledModules.has(sourceUrl.href)) return compiledModules.get(sourceUrl.href);
  const pending = (async () => {
    const source = await readFile(sourceUrl, 'utf8');
    const result = ts.transpileModule(source, {
      fileName: sourceUrl.pathname,
      reportDiagnostics: true,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    });
    const errors = (result.diagnostics ?? []).filter((item) => item.category === ts.DiagnosticCategory.Error);
    if (errors.length) throw new Error(errors.map((item) => ts.flattenDiagnosticMessageText(item.messageText, '\n')).join('\n'));
    let compiled = result.outputText;
    for (const match of [...compiled.matchAll(/\bfrom\s+(['"])([^'"]+)\1/g)]) {
      const specifier = match[2];
      const sourcePath = /\.tsx?$/.test(specifier) ? specifier : /\.js$/.test(specifier) ? specifier.replace(/\.js$/, '.ts') : `${specifier}.ts`;
      const target = specifier === 'three'
        ? new URL('../.test-build/vendor/three/three.module.js', import.meta.url).href
        : specifier.startsWith('.') ? await compiledSourceUrl(new URL(sourcePath, sourceUrl)) : specifier;
      compiled = compiled.replace(match[0], `from ${JSON.stringify(target)}`);
    }
    return `data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`;
  })();
  compiledModules.set(sourceUrl.href, pending);
  return pending;
}
async function importTypeScript(relativePath) {
  return import(await compiledSourceUrl(new URL(relativePath, import.meta.url)));
}

export const solver = await importTypeScript('../src/physics/clothMesh.ts');
export const { GARMENT_TEMPLATES, FABRIC_PRESETS } = await importTypeScript('../src/data/templates.ts');
export const noBody = { project: () => false };
export const point = (x, y, z) => ({ x, y, z, clone() { return point(this.x, this.y, this.z); } });

export function rectangle(id, x = 0, y = 1100, z = 220, pinTop = false) {
  return {
    id, name: id, side: 'front', color: '#ffffff', seamAllowanceMm: 10,
    arrangement: 'flat', pinTop,
    points: [{ x: -100, y: -150 }, { x: 100, y: -150 }, { x: 100, y: 150 }, { x: -100, y: 150 }],
    placement3D: { positionMm: [x, y, z], rotationDeg: [0, 0, 0], curvature: { axis: 'x', amount: 0 } },
  };
}
