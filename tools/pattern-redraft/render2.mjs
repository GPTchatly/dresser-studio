// Close renders of saved drapes with each piece in its own colour and the cloth's other side darker, to tell a gap
// from cloth seen from inside (colours and key in sheet-style.mjs). Usage: node render2.mjs <out.png> <variant.mjs>:<drape.f32> [...]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const require = createRequire(path.join(root, 'package.json'));
const { chromium } = require('playwright-core');
const url = (p) => pathToFileURL(path.join(root, p)).href;
await import(url('tests/nedo-fixtures.mjs'));
const built = (file) => import(url(`.test-build/src/${file}.js`));
const mannequin = await built('mannequin/mannequin');
const { createProject, validatePiece } = await built('project/project');
const { prepareCloth } = await built('physics/drapeRunner');
const { skinnedCount } = await built('engine/motionBody');
const runSrc = fs.readFileSync(new URL('./run.mjs', import.meta.url), 'utf8');
const drawSrc = runSrc.slice(runSrc.indexOf('function draw('), runSrc.indexOf('// ---- run ----')).trim();
const [outFile, ...pairs] = process.argv.slice(2);
const { PIECE_INKS: COLORS, OTHER_PIECE, OTHER_SHADE, BODY, pieceKey, OTHER_SHADE_KEY } = await import(new URL('./sheet-style.mjs', import.meta.url).href);
const cells = [];
for (const pair of pairs) {
  const [variantFile, drapeFile] = pair.split(':').length > 2 ? [pair.slice(0, pair.lastIndexOf(':', pair.length - 1)), ''] : pair.split(':');
  const v = await import(pathToFileURL(path.resolve(variantFile)).href);
  const project = createProject();
  project.pieces = v.pieces.map((piece, i) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, i));
  project.seamLinks = v.seamLinks.map((s) => ({ ...s, reverse: s.reverse === true }));
  const assets = mannequin.parseMannequinAssets(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8')));
  const geometry = mannequin.createMannequinGeometry(assets, project.body, project.pose);
  const cloth = prepareCloth({ pieces: project.pieces, seamLinks: project.seamLinks, fabric: project.fabric, settings: { ...project.simulation, quality: 'balanced' }, heightCm: 170, collider: mannequin.buildBodyCollider(geometry), geometry });
  const scene = cloth.scene, metas = cloth.state.pieceMetas;
  const P = Array.from(new Float32Array(fs.readFileSync(drapeFile).buffer.slice(0)));
  const pieceOf = []; for (const m of metas) for (let l = 0; l < m.vertexCount; l++) pieceOf[m.startVertex + l] = m.pieceId;
  const bodyPos = geometry.getAttribute('position').array, bodyIdx = geometry.index.array;
  const skinned = skinnedCount(Float32Array.from(scene.body.positions));
  const faces = []; for (let f = 0; f < bodyIdx.length; f += 3) if (bodyIdx[f] < skinned && bodyIdx[f + 1] < skinned && bodyIdx[f + 2] < skinned) faces.push(bodyIdx[f], bodyIdx[f + 1], bodyIdx[f + 2]);
  const B = Array.from(bodyPos.subarray(0, 3 * skinned));
  const rot = (A, deg) => { const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), o = new Array(A.length); for (let i = 0; i < A.length; i += 3) { o[i] = A[i] * c - A[i + 2] * s; o[i + 1] = A[i + 1]; o[i + 2] = A[i] * s + A[i + 2] * c; } return o; };
  const name = path.basename(variantFile, '.mjs');
  for (const [label, deg, box] of [['side, left', 90, [-0.2, 0.12, 1.2, 1.44]], ['3/4 left', 50, [-0.05, 0.27, 1.2, 1.44]], ['side, right', -90, [-0.12, 0.2, 1.2, 1.44]], ['3/4 right', -50, [-0.27, 0.05, 1.2, 1.44]]]) {
    const RP = rot(P, deg), RB = rot(B, deg);
    // per-triangle colour: piece colour, darker when the triangle faces away from the camera (+z after rotation)
    const tris = Array.from(scene.triangles), triColors = [];
    for (let t = 0; t < tris.length; t += 3) {
      const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
      const u = [0, 1, 2].map((k) => RP[3 * b + k] - RP[3 * a + k]), w = [0, 1, 2].map((k) => RP[3 * c + k] - RP[3 * a + k]);
      const nz = u[0] * w[1] - u[1] * w[0];
      const base = COLORS[pieceOf[a]] ?? OTHER_PIECE;
      triColors.push(nz >= 0 ? base : base.map((x) => Math.round(x * OTHER_SHADE)));
    }
    cells.push({ label: `${label} · ${name}`, box, meshes: [{ positions: RB, triangles: faces, color: BODY }, { positions: RP, triangles: tris, triColors }] });
  }
}
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  const png = await page.evaluate(`(${drawSrc})(${JSON.stringify({ cells, columns: 4, width: 420, height: 360, key: pieceKey(OTHER_SHADE_KEY) })})`);
  fs.writeFileSync(outFile, Buffer.from(png.split(',')[1], 'base64'));
  console.log('written', outFile);
} finally { await browser.close(); }
