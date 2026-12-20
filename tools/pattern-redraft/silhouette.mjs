// How far strap / front-bodice points near the strap stand in front of the body's side outline (mm): positive values
// are background showing between strap and chest in a side view. Usage: node silhouette.mjs <variant.mjs> <drape.f32>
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
const [variantFile, drapeFile] = process.argv.slice(2);
const v = await import(pathToFileURL(path.resolve(variantFile)).href);
const project = createProject();
project.pieces = v.pieces.map((piece, i) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, i));
project.seamLinks = v.seamLinks.map((s) => ({ ...s, reverse: s.reverse === true }));
const assets = mannequin.parseMannequinAssets(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8')));
const geometry = mannequin.createMannequinGeometry(assets, project.body, project.pose);
const cloth = prepareCloth({ pieces: project.pieces, seamLinks: project.seamLinks, fabric: project.fabric, settings: { ...project.simulation, quality: 'balanced' }, heightCm: 170, collider: mannequin.buildBodyCollider(geometry), geometry });
const P = new Float32Array(fs.readFileSync(drapeFile).buffer.slice(0));
const B = geometry.getAttribute('position').array;
const frontMax = (y, side) => { let z = -Infinity; for (let i = 0; i < B.length; i += 3) if (Math.abs(B[i + 1] * 1000 - y) < 6 && side * B[i] >= -0.02 && Math.abs(B[i]) < 0.2) z = Math.max(z, B[i + 2] * 1000); return z; };
for (const [label, side] of [['right', 1], ['left', -1]]) {
  const rows = [];
  for (const m of cloth.state.pieceMetas) {
    if (!['dress-front', `${side > 0 ? 'right' : 'left'}-strap`].includes(m.pieceId)) continue;
    for (let l = 0; l < m.vertexCount; l++) {
      const k = 3 * (m.startVertex + l), x = P[k] * 1000, y = P[k + 1] * 1000, z = P[k + 2] * 1000;
      if (side * x < 80 || side * x > 175 || y < 1270 || y > 1400) continue;
      rows.push({ piece: m.pieceId, x, y, z, ahead: z - frontMax(y, side) });
    }
  }
  rows.sort((a, b) => b.ahead - a.ahead);
  console.log(`${label}: worst points in front of the side outline (mm ahead | piece | 3D x,y,z)`);
  for (const r of rows.slice(0, 4)) console.log(`  ${r.ahead.toFixed(1).padStart(5)} | ${r.piece} | ${r.x.toFixed(0)},${r.y.toFixed(0)},${r.z.toFixed(0)}`);
}
