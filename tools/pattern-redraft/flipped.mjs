// Triangles of the dress front near the strap / armhole whose outer side faces the body (cloth folded over).
// Usage: node flipped.mjs <variant.mjs> <drape.f32> [quality]
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const url = (p) => pathToFileURL(path.join(root, p)).href;
await import(url('tests/nedo-fixtures.mjs'));
const built = (file) => import(url(`.test-build/src/${file}.js`));
const mannequin = await built('mannequin/mannequin');
const { createProject, validatePiece } = await built('project/project');
const { prepareCloth } = await built('physics/drapeRunner');
const { skinnedCount } = await built('engine/motionBody');
const [variantFile, drapeFile, quality = 'balanced'] = process.argv.slice(2);
const v = await import(pathToFileURL(path.resolve(variantFile)).href);
const project = createProject();
project.pieces = v.pieces.map((piece, i) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, i));
project.seamLinks = v.seamLinks.map((s) => ({ ...s, reverse: s.reverse === true }));
const assets = mannequin.parseMannequinAssets(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8')));
const geometry = mannequin.createMannequinGeometry(assets, project.body, project.pose);
const cloth = prepareCloth({ pieces: project.pieces, seamLinks: project.seamLinks, fabric: project.fabric, settings: { ...project.simulation, quality }, heightCm: 170, collider: mannequin.buildBodyCollider(geometry), geometry });
const P = new Float32Array(fs.readFileSync(drapeFile).buffer.slice(0));
const B = cloth.scene.body.positions, nb = skinnedCount(Float32Array.from(B));
const m = cloth.state.pieceMetas.find((q) => q.pieceId === 'dress-front');
const uv = (l) => [m.localUvs[2 * l] * 420, m.localUvs[2 * l + 1] * 420];
const X = (l) => [P[3 * (m.startVertex + l)], P[3 * (m.startVertex + l) + 1], P[3 * (m.startVertex + l) + 2]];
const nearest = (p) => { let best = Infinity, bi = 0; for (let i = 0; i < nb; i++) { const d = (B[3 * i] - p[0]) ** 2 + (B[3 * i + 1] - p[1]) ** 2 + (B[3 * i + 2] - p[2]) ** 2; if (d < best) { best = d; bi = i; } } return [B[3 * bi], B[3 * bi + 1], B[3 * bi + 2]]; };
const tri = m.indices; let pos = 0, neg = 0; const rows = [];
for (let t = 0; t < tri.length; t += 3) {
  const [a, b, c] = [X(tri[t]), X(tri[t + 1]), X(tri[t + 2])];
  const u = a.map((_, k) => b[k] - a[k]), w = a.map((_, k) => c[k] - a[k]);
  const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; const nl = Math.hypot(...n) || 1;
  const cen = a.map((_, k) => (a[k] + b[k] + c[k]) / 3), q = nearest(cen), out = cen.map((x, k) => x - q[k]); const ol = Math.hypot(...out) || 1;
  const cosv = (n[0] * out[0] + n[1] * out[1] + n[2] * out[2]) / nl / ol;
  const cu = [0, 1].map((k) => (uv(tri[t])[k] + uv(tri[t + 1])[k] + uv(tri[t + 2])[k]) / 3);
  rows.push({ cosv, cu, y: cen[1] }); if (cosv > 0) pos++; else neg++;
}
const sign = pos >= neg ? 1 : -1;
const region = (r) => Math.abs(r.cu[0]) > 95 && Math.abs(r.cu[0]) < 200 && r.cu[1] > 1280;
const flipped = rows.filter((r) => region(r) && sign * r.cosv < -0.2);
const L = flipped.filter((r) => r.cu[0] < 0).length, R = flipped.filter((r) => r.cu[0] > 0).length;
console.log(`${path.basename(variantFile)}: strap/armhole triangles folded over (facing the body): left ${L}, right ${R}` + (flipped.length ? '  at ' + flipped.map((r) => r.cu.map(Math.round).join(',')).join(' ') : ''));
