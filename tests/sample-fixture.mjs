// NEW: Import the unedited, physical-size sample SVG through the production parser.
// This helper recreates the front and a back half plus its reflected copy; it does
// not replace the source geometry with a hand-drawn approximation.
import { readFile } from 'node:fs/promises';
import { createRequire, register } from 'node:module';
import { installXmlDomAdapter } from './import/xml-dom-adapter.mjs';

register('./offline-loader.mjs', import.meta.url);
installXmlDomAdapter();
const require = createRequire(import.meta.url);
const ts = require('../scripts/vendor/typescript.cjs');
const compiledModules = new Map();
export async function sampleSourceModule(relativePath) {
  const compile = async (url) => {
    if (compiledModules.has(url.href)) return compiledModules.get(url.href);
    const pending = (async () => {
      const source = await readFile(url, 'utf8');
      const result = ts.transpileModule(source, {
        fileName: url.pathname,
        reportDiagnostics: true,
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
      });
      const errors = (result.diagnostics ?? []).filter((item) => item.category === ts.DiagnosticCategory.Error);
      if (errors.length) throw new Error(errors.map((item) => ts.flattenDiagnosticMessageText(item.messageText, '\n')).join('\n'));
      let output = result.outputText;
      for (const match of [...output.matchAll(/\bfrom\s+(['"])([^'"]+)\1/g)]) {
        const specifier = match[2];
        const resolved = specifier.startsWith('.')
          ? await compile(new URL(/\.tsx?$/.test(specifier) ? specifier : `${specifier.replace(/\.js$/, '')}.ts`, url))
          : specifier === 'three' ? new URL('../.test-build/vendor/three/three.module.js', import.meta.url).href
          : specifier.startsWith('three/') ? new URL(`../.test-build/vendor/${specifier}`, import.meta.url).href : specifier;
        output = output.replace(match[0], `from ${JSON.stringify(resolved)}`);
      }
      return `data:text/javascript;base64,${Buffer.from(output).toString('base64')}`;
    })();
    compiledModules.set(url.href, pending);
    return pending;
  };
  return import(await compile(new URL(relativePath, import.meta.url)));
}

const { parseSvg } = await sampleSourceModule('../src/import/svg.ts');
const { contourToPiece, bounds, signedArea } = await sampleSourceModule('../src/import/geometry.ts');
const { createMirroredCopy } = await sampleSourceModule('../src/project/patternTransforms.ts');
export const sampleSvg = await readFile(new URL('./fixtures/sample-pattern.svg', import.meta.url), 'utf8');
export const samplePreview = parseSvg(sampleSvg, 'sample-pattern.svg');

export function createSamplePieces({ pinTop = true, arrangeBackHalves = false } = {}) {
  // NEW: SVG compound subpaths alternate stitching and allowance outlines. The
  // user's screenshot selects Outline 1 (front) and Outline 3 (half back).
  const frontContour = samplePreview.contours[0], backContour = samplePreview.contours[2];
  if (frontContour?.name !== 'Outline 1' || backContour?.name !== 'Outline 3') throw new Error('The Sample fixture contours have changed.');
  const front = { ...contourToPiece(frontContour, 0, 1, 'front', pinTop), id: 'sample-front', name: 'Sample front', seamAllowanceMode: 'none' };
  const back = { ...contourToPiece(backContour, 1, 1, 'back', pinTop), id: 'sample-back', name: 'Sample back half', seamAllowanceMode: 'none' };
  const mirroredBack = createMirroredCopy(back, 'horizontal', 'sample-back-mirrored');
  // NEW: The default preserves the actual import/copy behavior (both halves at
  // x=0). This optional arrangement places their straight center-back edges at
  // x=0 below the waist, for tests that distinguish arrangement errors from sewing failures.
  if (arrangeBackHalves) {
    const centerBackX = back.points[11].x;
    back.placement3D.positionMm[0] = centerBackX;
    mirroredBack.placement3D.positionMm[0] = -centerBackX;
  }
  return [front, back, mirroredBack];
}

export function sampleGeometryReport() {
  return {
    source: 'tests/fixtures/sample-pattern.svg',
    scale: 1,
    pageMm: { width: samplePreview.widthMm, height: samplePreview.heightMm },
    warnings: samplePreview.warnings,
    contours: samplePreview.contours.map((contour, index) => ({ index, name: contour.name, points: contour.points.length, bounds: bounds(contour.points), areaMm2: Math.abs(signedArea(contour.points)) })),
    pieces: createSamplePieces().map((piece) => ({
      ...piece,
      edges: piece.points.map((a, index) => {
        const b = piece.points[(index + 1) % piece.points.length];
        const c = piece.points[(index + 2) % piece.points.length];
        const lengthMm = Math.hypot(b.x - a.x, b.y - a.y);
        const turnDeg = Math.atan2((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x), (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)) * 180 / Math.PI;
        return { index, a, b, lengthMm, turnAtNextDeg: turnDeg };
      }),
    })),
  };
}
