// Close renders around the upper bust / front armhole. Each piece its own colour, the cloth's other side darker.
// Usage: node render3.mjs <out.png> <variant.mjs>:<drape.f32>[:quality] [...]
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url'; import { createRequire } from 'node:module';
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
const { PIECE_INKS: COLORS, OTHER_PIECE, OTHER_SHADE, BODY, pieceKey, OTHER_SHADE_KEY } = await import(new URL('./sheet-style.mjs', import.meta.url).href); // colours and key
const VIEWS = JSON.parse(process.env.VIEWS ?? 'null') ?? [['front', 0, 0, [0.0, 0.24, 1.17, 1.37]], ['3/4', 40, 0, [-0.02, 0.22, 1.17, 1.37]], ['3/4 from above', 40, 30, [-0.02, 0.22, 1.17, 1.37]], ['side', 80, 0, [-0.12, 0.12, 1.17, 1.37]]];
const cells = [];
for (const pair of pairs) {
  const [variantFile, drapeFile, quality = 'balanced'] = pair.split(':');
  const v = await import(pathToFileURL(path.resolve(variantFile)).href);
  const project = createProject();
  project.pieces = v.pieces.map((piece, i) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, i));
  project.seamLinks = v.seamLinks.map((s) => ({ ...s, reverse: s.reverse === true }));
  const assets = mannequin.parseMannequinAssets(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8')));
  const geometry = mannequin.createMannequinGeometry(assets, project.body, project.pose);
  const cloth = prepareCloth({ pieces: project.pieces, seamLinks: project.seamLinks, fabric: project.fabric, settings: { ...project.simulation, quality }, heightCm: 170, collider: mannequin.buildBodyCollider(geometry), geometry });
  const scene = cloth.scene, metas = cloth.state.pieceMetas;
  const P = Array.from(new Float32Array(fs.readFileSync(drapeFile).buffer.slice(0)));
  const pieceOf = []; for (const m of metas) for (let l = 0; l < m.vertexCount; l++) pieceOf[m.startVertex + l] = m.pieceId;
  const bodyPos = geometry.getAttribute('position').array, bodyIdx = geometry.index.array;
  const skinned = skinnedCount(Float32Array.from(scene.body.positions));
  const faces = []; for (let f = 0; f < bodyIdx.length; f += 3) if (bodyIdx[f] < skinned && bodyIdx[f + 1] < skinned && bodyIdx[f + 2] < skinned) faces.push(bodyIdx[f], bodyIdx[f + 1], bodyIdx[f + 2]);
  const B = Array.from(bodyPos.subarray(0, 3 * skinned));
  const cy = 1.27;
  const rot = (A, deg, tilt) => { const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), ct = Math.cos(tilt * Math.PI / 180), st = Math.sin(tilt * Math.PI / 180), o = new Array(A.length); for (let i = 0; i < A.length; i += 3) { const x = A[i] * c - A[i + 2] * s, z = A[i] * s + A[i + 2] * c, y = A[i + 1] - cy; o[i] = x; o[i + 1] = cy + y * ct - z * st; o[i + 2] = y * st + z * ct; } return o; };
  const name = path.basename(variantFile, '.mjs') + (quality === 'balanced' ? '' : ` ${quality}`);
  for (const [label, deg, tilt, box0] of VIEWS) {
    const RP = rot(P, deg, tilt), RB = rot(B, deg, tilt);
    let box = box0; if (process.env.TARGET) { const T = JSON.parse(process.env.TARGET), h = +(process.env.HALF ?? 0.045); const r = rot(T, deg, tilt); box = [r[0] - h, r[0] + h, r[1] - h, r[1] + h]; }
    const tris = Array.from(scene.triangles), triColors = [];
    for (let t = 0; t < tris.length; t += 3) {
      const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
      const u = [0, 1, 2].map((k) => RP[3 * b + k] - RP[3 * a + k]), w = [0, 1, 2].map((k) => RP[3 * c + k] - RP[3 * a + k]);
      const nz = u[0] * w[1] - u[1] * w[0];
      const base = COLORS[pieceOf[a]] ?? OTHER_PIECE;
      triColors.push(nz < 0 ? base : base.map((x) => Math.round(x * OTHER_SHADE)));
    }
    cells.push({ label: `${label} · ${name}`, box, meshes: [{ positions: RB, triangles: faces, color: BODY }, { positions: RP, triangles: tris, triColors }] });
  }
}
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  const png = await page.evaluate(`(${drawSrc})(${JSON.stringify({ cells, columns: VIEWS.length, width: 440, height: 400, key: pieceKey(OTHER_SHADE_KEY) })})`);
  fs.writeFileSync(outFile, Buffer.from(png.split(',')[1], 'base64'));
  console.log('written', outFile);
} finally { await browser.close(); }
