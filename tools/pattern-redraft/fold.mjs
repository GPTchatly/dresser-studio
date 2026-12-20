// Sharp creases in a saved drape: dihedral angle of each interior edge, with pattern coordinates.
// Usage: node fold.mjs <variant.mjs> <drape.f32> [quality] [minDeg]
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const url = (p) => pathToFileURL(path.join(root, p)).href;
await import(url('tests/nedo-fixtures.mjs'));
const built = (file) => import(url(`.test-build/src/${file}.js`));
const mannequin = await built('mannequin/mannequin');
const { createProject, validatePiece } = await built('project/project');
const { prepareCloth } = await built('physics/drapeRunner');
const [variantFile, drapeFile, quality = 'balanced', minDegArg = '45'] = process.argv.slice(2);
const v = await import(pathToFileURL(path.resolve(variantFile)).href);
const project = createProject();
project.pieces = v.pieces.map((piece, i) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, i));
project.seamLinks = v.seamLinks.map((s) => ({ ...s, reverse: s.reverse === true }));
const assets = mannequin.parseMannequinAssets(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8')));
const geometry = mannequin.createMannequinGeometry(assets, project.body, project.pose);
const smoothMods = { ...(await built('physics/clothMesh')), ...(await built('physics/nedoScene')), ...(await built('physics/drapeRunner')) };
const { prepareSmooth } = await import('./smoothstart.mjs');
const cloth = (drapeFile === 'init-ss' ? (input) => prepareSmooth(smoothMods, input) : prepareCloth)({ pieces: project.pieces, seamLinks: project.seamLinks, fabric: project.fabric, settings: { ...project.simulation, quality }, heightCm: 170, collider: mannequin.buildBodyCollider(geometry), geometry });
const P = drapeFile.startsWith('init') ? Float32Array.from(cloth.scene.positions) : new Float32Array(fs.readFileSync(drapeFile).buffer.slice(0));
const metas = cloth.state.pieceMetas;
const out = [];
for (const m of metas) {
  const uv = (l) => [m.localUvs[2 * l] * 420, m.localUvs[2 * l + 1] * 420];
  const X = (l) => [P[3 * (m.startVertex + l)], P[3 * (m.startVertex + l) + 1], P[3 * (m.startVertex + l) + 2]];
  const tri = m.indices; const edges = new Map();
  const normal = (t) => { const [a, b, c] = [X(tri[t]), X(tri[t + 1]), X(tri[t + 2])]; const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]; const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]; const l = Math.hypot(...n) || 1; return n.map((x) => x / l); };
  for (let t = 0; t < tri.length; t += 3) for (const [a, b] of [[tri[t], tri[t + 1]], [tri[t + 1], tri[t + 2]], [tri[t + 2], tri[t]]]) { const k = a < b ? `${a}_${b}` : `${b}_${a}`; (edges.get(k) ?? edges.set(k, []).get(k)).push(t); }
  for (const [k, ts] of edges) {
    if (ts.length !== 2) continue;
    const n1 = normal(ts[0]), n2 = normal(ts[1]);
    const deg = Math.acos(Math.max(-1, Math.min(1, n1[0] * n2[0] + n1[1] * n2[1] + n1[2] * n2[2]))) * 180 / Math.PI;
    if (deg < +minDegArg) continue;
    const [a, b] = k.split('_').map(Number); const ua = uv(a), ub = uv(b), xa = X(a), xb = X(b);
    out.push({ piece: m.pieceId, deg: Math.round(deg), uv: [Math.round((ua[0] + ub[0]) / 2), Math.round((ua[1] + ub[1]) / 2)], y3: Math.round(500 * (xa[1] + xb[1])), x3: Math.round(500 * (xa[0] + xb[0])), z3: Math.round(500 * (xa[2] + xb[2])), len: Math.round(Math.hypot(ua[0] - ub[0], ua[1] - ub[1])) });
  }
}
out.sort((p, q) => q.deg - p.deg);
console.log('vertices', P.length / 3, 'creases >=', minDegArg, 'deg:', out.length);
for (const o of out.filter((o) => o.y3 > +(process.env.YMIN ?? 1100)).slice(0, +(process.env.LIMIT ?? 60))) console.log(JSON.stringify(o));
