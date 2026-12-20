// NEW: exercise the production export code against the bundled renderer without a browser.
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('../scripts/vendor/typescript.cjs');
const threeUrl = new URL('../.test-build/vendor/three/three.module.js', import.meta.url).href;
const cache = new Map();
async function compiledUrl(sourceUrl) {
  if (cache.has(sourceUrl.href)) return cache.get(sourceUrl.href);
  const pending = (async () => {
    const source = await readFile(sourceUrl, 'utf8');
    let output = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext }, fileName: sourceUrl.pathname }).outputText;
    for (const match of [...output.matchAll(/\bfrom\s+(['"])([^'"]+)\1/g)]) {
      const specifier = match[2];
      const target = specifier === 'three' ? threeUrl
        : specifier.startsWith('three/') ? new URL(`../.test-build/vendor/three/${specifier.slice(6)}`, import.meta.url).href
        : specifier.startsWith('.') ? await compiledUrl(new URL(`${specifier}.ts`, sourceUrl)) : specifier;
      output = output.replace(match[0], `from ${JSON.stringify(target)}`);
    }
    return `data:text/javascript;base64,${Buffer.from(output).toString('base64')}`;
  })();
  cache.set(sourceUrl.href, pending);
  return pending;
}
// GLTFExporter uses FileReader only to encode Blob bytes when no image textures are requested.
class NodeFileReader {
  result = null;
  error = null;
  onloadend = null;
  onerror = null;
  readAsArrayBuffer(blob) { void blob.arrayBuffer().then((result) => { this.result = result; this.onloadend?.(); }).catch((error) => { this.error = error; this.onerror?.(error); }); }
  readAsDataURL(blob) { void blob.arrayBuffer().then((result) => { this.result = `data:${blob.type};base64,${Buffer.from(result).toString('base64')}`; this.onloadend?.(); }).catch((error) => { this.error = error; this.onerror?.(error); }); }
}
if (!globalThis.FileReader) globalThis.FileReader = NodeFileReader;
export const THREE = await import(threeUrl);
export const exporter = await import(await compiledUrl(new URL('../src/export/modelExporter.ts', import.meta.url)));
export function parseGlb(buffer) {
  const view = new DataView(buffer);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== buffer.byteLength) throw new Error('Invalid GLB header');
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLength)).trim());
  const binaryStart = 20 + jsonLength;
  const binary = new Uint8Array(buffer, binaryStart + 8, view.getUint32(binaryStart, true));
  return { json, binary };
}
export function positionsFromGlb(parsed, meshIndex) {
  const accessor = parsed.json.accessors[parsed.json.meshes[meshIndex].primitives[0].attributes.POSITION];
  const bufferView = parsed.json.bufferViews[accessor.bufferView];
  const byteOffset = parsed.binary.byteOffset + (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
  const stride = bufferView.byteStride ?? 12;
  const result = [];
  const view = new DataView(parsed.binary.buffer);
  for (let i = 0; i < accessor.count; i++) for (let axis = 0; axis < 3; axis++) result.push(view.getFloat32(byteOffset + i * stride + axis * 4, true));
  return result;
}
