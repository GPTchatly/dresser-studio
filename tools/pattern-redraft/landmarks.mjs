// Where pattern landmarks of the front land in a saved drape (3D mm), against the body's bust tip (108,1240,170).
// Usage: node landmarks.mjs <variant.mjs> <drape.f32> [quality]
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
const [variantFile, file, quality = 'balanced'] = process.argv.slice(2);
const v = await import(pathToFileURL(path.resolve(variantFile)).href);
const project = createProject();
project.pieces = v.pieces.map((piece, i) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, i));
project.seamLinks = v.seamLinks.map((s) => ({ ...s, reverse: s.reverse === true }));
const assets = mannequin.parseMannequinAssets(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8')));
const geometry = mannequin.createMannequinGeometry(assets, project.body, project.pose);
const cloth = prepareCloth({ pieces: project.pieces, seamLinks: project.seamLinks, fabric: project.fabric, settings: { ...project.simulation, quality }, heightCm: project.body.measurements.heightCm, collider: mannequin.buildBodyCollider(geometry), geometry });
const P = new Float32Array(fs.readFileSync(file).buffer.slice(0));
const show = (pieceId, label, px, py) => {
  const m = cloth.state.pieceMetas.find((q) => q.pieceId === pieceId); let best = -1, d = Infinity;
  for (let l = 0; l < m.vertexCount; l++) { const e = Math.hypot(m.materialPositions[3 * l] * 1000 - px, m.materialPositions[3 * l + 1] * 1000 - py); if (e < d) { d = e; best = l; } }
  const q = [0, 1, 2].map((k) => P[3 * (m.startVertex + best) + k] * 1000);
  console.log(`${label.padEnd(26)} pattern ${px},${py} (nearest mesh point ${d.toFixed(0)} mm off) -> 3D ${q.map((x) => x.toFixed(0)).join(',')}`);
};
show('dress-front', 'bust point R', 112, 1240); show('dress-front', 'bust point L', -112, 1240);
show('dress-front', 'CF top', 0, 1272); show('dress-front', 'strap corner R inner', 86, 1351); show('dress-front', 'strap corner R outer', 124, 1351);
show('dress-front', 'waist side R', 216, 1095); show('dress-front', 'CF waist level', 0, 1095);
show('back-bodice', 'CB top', 0, 1252); show('back-bodice', 'CB waist', 0, 1095);
