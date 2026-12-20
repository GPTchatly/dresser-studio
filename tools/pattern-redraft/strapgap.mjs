// Gap between cloth and body along each strap (and the front top edge) of a saved drape. Node only, no browser.
// Usage: node strapgap.mjs <drape.f32> [quality]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const url = (p) => pathToFileURL(path.join(root, p)).href;
await import(url('tests/nedo-fixtures.mjs'));
const built = (file) => import(url(`.test-build/src/${file}.js`));
const mannequin = await built('mannequin/mannequin');
const { createProject } = await built('project/project');
const { prepareCloth } = await built('physics/drapeRunner');
const { skinnedCount } = await built('engine/motionBody');
const runSrc = fs.readFileSync(new URL('./run.mjs', import.meta.url), 'utf8');
const helpers = runSrc.slice(runSrc.indexOf('// ---- geometry helpers ----'), runSrc.indexOf('const pct ='));
const { signedGaps } = new Function(`${helpers}; return { signedGaps };`)();

const [file, quality = 'balanced'] = process.argv.slice(2);
const project = createProject();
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
// Front bodice above the bust: median gap (mm) per pattern cell, x across (right half and left half), y up.
{
  const m = metas.find((q) => q.pieceId === 'dress-front');
  const xs = [-280, -240, -200, -160, -120, -80, -40, 0, 40, 80, 120, 160, 200, 240, 280], ys = [1360, 1340, 1320, 1300, 1280, 1260, 1240, 1220, 1200];
  console.log('dress-front gap map (mm, median per 40x20 cell; x = pattern x centre, rows = pattern y top)');
  console.log('   y\\x ' + xs.map((x) => String(x).padStart(5)).join(''));
  for (const y of ys) {
    const row = xs.map((x) => {
      const g = []; for (let l = 0; l < m.vertexCount; l++) { const px = m.materialPositions[3 * l] * 1000, py = m.materialPositions[3 * l + 1] * 1000; if (Math.abs(px - x) <= 20 && py <= y && py > y - 20) g.push(gaps[m.startVertex + l] * 1000); }
      const f = g.filter(Number.isFinite).sort((a, b) => a - b); return f.length ? f[f.length >> 1].toFixed(0).padStart(5) : '    .';
    });
    console.log(String(y).padStart(6) + ' ' + row.join(''));
  }
}
for (const m of metas) {
  if (!/strap/.test(m.pieceId)) continue;
  const ys = []; for (let l = 0; l < m.vertexCount; l++) ys.push(m.materialPositions[3 * l + 1] * 1000);
  const lo = Math.min(...ys), hi = Math.max(...ys), bins = 11;
  console.log(`\n${m.pieceId}: pattern y ${lo.toFixed(0)}..${hi.toFixed(0)} (front end first)`);
  console.log('  t      height  z(front+)  gap mm: median  max   (per bin across the strap width)');
  for (let b = 0; b < bins; b++) {
    const a = lo + (hi - lo) * b / bins, c = lo + (hi - lo) * (b + 1) / bins;
    const ids = []; for (let l = 0; l < m.vertexCount; l++) if (ys[l] >= a && (ys[l] < c || (b === bins - 1 && ys[l] <= c))) ids.push(m.startVertex + l);
    const g = ids.map((v) => gaps[v] * 1000).filter(Number.isFinite).sort((x, y) => x - y);
    const h = ids.reduce((s, v) => s + P[3 * v + 1], 0) / ids.length * 1000, z = ids.reduce((s, v) => s + P[3 * v + 2], 0) / ids.length * 1000;
    console.log(`  ${((a + c) / 2 - lo).toFixed(0).padStart(4)} mm  ${h.toFixed(0).padStart(5)}  ${z.toFixed(0).padStart(6)}     ${(g[g.length >> 1] ?? NaN).toFixed(1).padStart(6)} ${(g[g.length - 1] ?? NaN).toFixed(1).padStart(6)}   (${ids.length} v, ${ids.length - g.length} beyond reach)`);
  }
}
