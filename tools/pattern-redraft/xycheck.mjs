// Front-view (XY) injectivity of the dress front's starting wrap, as tests/material-mesh.test.mjs checks the back bodice:
// reversed triangles and overlapping triangle pairs. Usage: node xycheck.mjs <variant.mjs> <quality> [start.f32]
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const url = (p) => pathToFileURL(path.join(root, p)).href;
await import(url('tests/nedo-fixtures.mjs'));
const built = (file) => import(url(`.test-build/src/${file}.js`));
const mannequin = await built('mannequin/mannequin');
const { createProject, validatePiece } = await built('project/project');
const { prepareCloth } = await built('physics/drapeRunner');
const [variantFile, quality, startFile] = process.argv.slice(2);
const v = await import(pathToFileURL(path.resolve(variantFile)).href);
const project = createProject();
project.pieces = v.pieces.map((piece, i) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, i));
project.seamLinks = v.seamLinks.map((s) => ({ ...s, reverse: s.reverse === true }));
const assets = mannequin.parseMannequinAssets(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8')));
const geometry = mannequin.createMannequinGeometry(assets, project.body, project.pose);
const cloth = prepareCloth({ pieces: project.pieces, seamLinks: project.seamLinks, fabric: project.fabric, settings: { ...project.simulation, quality }, heightCm: 170, collider: mannequin.buildBodyCollider(geometry), geometry });
const P = startFile ? new Float32Array(fs.readFileSync(startFile).buffer.slice(0)) : Float32Array.from(cloth.scene.positions);
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function overlap(first, second) { for (const t of [first, second]) for (let s = 0; s < 3; s++) { const a = t[s], b = t[(s + 1) % 3]; const nx = b[1] - a[1], ny = a[0] - b[0], len = Math.hypot(nx, ny); const A = first.map((p) => p[0] * nx + p[1] * ny), B = second.map((p) => p[0] * nx + p[1] * ny); if (Math.min(Math.max(...A), Math.max(...B)) - Math.max(Math.min(...A), Math.min(...B)) <= 1e-11 * len) return false; } return true; }
for (const id of ['dress-front', 'left-back-skirt', 'right-back-skirt']) {
  const m = cloth.state.pieceMetas.find((q) => q.pieceId === id);
  const pt = (l) => [P[3 * (m.startVertex + l)], P[3 * (m.startVertex + l) + 1]];
  const faces = []; let winding = 0, reversed = 0;
  for (let t = 0; t < m.indices.length; t += 3) { const f = [0, 1, 2].map((k) => pt(m.indices[t + k])); const s = Math.sign(cross(...f)); if (!winding) winding = s; if (s !== winding) reversed++; faces.push(f); }
  let overlaps = 0; const shared = (i, j) => { const a = m.indices.slice(3 * i, 3 * i + 3), b = m.indices.slice(3 * j, 3 * j + 3); return a.some((x) => b.includes(x)); };
  for (let i = 0; i < faces.length; i++) for (let j = i + 1; j < faces.length; j++) if (overlap(faces[i], faces[j])) overlaps++;
  console.log(`${path.basename(variantFile)} ${quality} ${startFile ? path.basename(startFile) : 'current build'} ${id}: reversed ${reversed}, overlapping pairs ${overlaps}`);
}
