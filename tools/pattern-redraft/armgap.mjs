// Gap (mm) point by point along a variant's front underarm edge (strap corner -> side seam) in a saved drape.
// Usage: node armgap.mjs <variant.mjs> <drape.f32> [quality]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const url = (p) => pathToFileURL(path.join(root, p)).href;
await import(url('tests/nedo-fixtures.mjs'));
const built = (file) => import(url(`.test-build/src/${file}.js`));
const mannequin = await built('mannequin/mannequin');
const { createProject, validatePiece } = await built('project/project');
const { prepareCloth } = await built('physics/drapeRunner');
const { skinnedCount } = await built('engine/motionBody');
const runSrc = fs.readFileSync(new URL('./run.mjs', import.meta.url), 'utf8');
const helpers = runSrc.slice(runSrc.indexOf('// ---- geometry helpers ----'), runSrc.indexOf('const pct ='));
const { signedGaps } = new Function(`${helpers}; return { signedGaps };`)();

const [variantFile, file, quality = 'balanced'] = process.argv.slice(2);
const v = await import(pathToFileURL(path.resolve(variantFile)).href);
const project = createProject();
project.pieces = v.pieces.map((piece, i) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, i));
project.seamLinks = v.seamLinks.map((s) => ({ ...s, reverse: s.reverse === true }));
const assets = mannequin.parseMannequinAssets(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8')));
const geometry = mannequin.createMannequinGeometry(assets, project.body, project.pose);
const collider = mannequin.buildBodyCollider(geometry);
const cloth = prepareCloth({ pieces: project.pieces, seamLinks: project.seamLinks, fabric: project.fabric, settings: { ...project.simulation, quality }, heightCm: project.body.measurements.heightCm, collider, geometry });
const scene = cloth.scene, metas = cloth.state.pieceMetas, n = scene.positions.length / 3;
const bodyPos = geometry.getAttribute('position').array, bodyIdx = geometry.index.array;
const skinned = skinnedCount(Float32Array.from(scene.body.positions));
const faces = []; for (let f = 0; f < bodyIdx.length; f += 3) if (bodyIdx[f] < skinned && bodyIdx[f + 1] < skinned && bodyIdx[f + 2] < skinned) faces.push(bodyIdx[f], bodyIdx[f + 1], bodyIdx[f + 2]);
const P = new Float32Array(fs.readFileSync(file).buffer.slice(0));
if (P.length !== 3 * n) throw new Error(`drape has ${P.length / 3} vertices, scene ${n}`);
const gaps = signedGaps(P, Float32Array.from(bodyPos.subarray(0, 3 * skinned)), Uint32Array.from(faces), 0.15);
// The engine's padded collision copy of the body (breasts inflated and capped): 6.5 mm off it = touching at balanced.
const proxyGaps = signedGaps(P, Float32Array.from(scene.body.positions.slice(0, 3 * skinned)), Uint32Array.from(faces), 0.15);
const m = metas.find((q) => q.pieceId === 'dress-front');
for (const [name, side] of [['right', 0], ['left', 1]]) {
  const line = v.edges['front underarm'].lines[side];
  const rows = [];
  for (let l = 0; l < m.vertexCount; l++) {
    const x = m.materialPositions[3 * l] * 1000, y = m.materialPositions[3 * l + 1] * 1000;
    let best = Infinity, along = 0, acc = 0;
    for (let i = 1; i < line.length; i++) {
      const a = line[i - 1], b = line[i], dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (L * L)));
      const d = Math.hypot(x - a.x - t * dx, y - a.y - t * dy); if (d < best) { best = d; along = acc + t * L; } acc += L;
    }
    if (best < 3) rows.push({ along, x, y, gap: gaps[m.startVertex + l] * 1000, proxy: proxyGaps[m.startVertex + l] * 1000, p: [0, 1, 2].map((k) => P[3 * (m.startVertex + l) + k] * 1000) });
  }
  rows.sort((a, b) => a.along - b.along);
  console.log(`${name} front underarm edge (strap corner first): along mm | pattern x,y | gap to skin | gap to padded body | 3D x,y,z`);
  for (const r of rows) console.log(`  ${r.along.toFixed(0).padStart(4)} | ${r.x.toFixed(0)},${r.y.toFixed(0)} | ${r.gap.toFixed(1).padStart(5)} | ${r.proxy.toFixed(1).padStart(5)} | ${r.p.map((q) => q.toFixed(0)).join(',')}`);
  const worst = Math.max(...rows.map((r) => r.proxy)); console.log(`  worst gap to padded body: ${worst.toFixed(1)} mm`);
}
console.log('info', JSON.stringify(v.info, (k, x) => typeof x === 'number' ? +x.toFixed(1) : x));
