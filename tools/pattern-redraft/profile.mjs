// Front profile of the default mannequin (A-pose): forward-most z (mm) per height, in vertical slabs x = const.
// Also the engine's padded copy, and the breast tips.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const url = (p) => pathToFileURL(path.join(root, p)).href;
await import(url('tests/nedo-fixtures.mjs'));
const built = (file) => import(url(`.test-build/src/${file}.js`));
const mannequin = await built('mannequin/mannequin');
const { createProject } = await built('project/project');
const { applyBodyCollisionProxy } = await built('physics/bodyProxy');
const project = createProject();
const assets = mannequin.parseMannequinAssets(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8')));
const g = mannequin.createMannequinGeometry(assets, project.body, project.pose);
const pos = Array.from(g.getAttribute('position').array), tri = Array.from(g.getIndex().array);
const proxy = pos.slice(); applyBodyCollisionProxy(g, proxy, tri, 'balanced');
const meta = mannequin.getMannequinMetadata ? mannequin.getMannequinMetadata(g) : null;
const arms = new Float64Array(pos.length / 3);
if (meta) for (const n of ['arm.L', 'arm.R', 'upperArm.L', 'upperArm.R']) { const w = meta.limbWeights.get(n); if (w) for (let i = 0; i < arms.length; i++) arms[i] += w[i]; }
for (const s of ['L', 'R']) { const b = meta?.limbWeights.get(`breast.${s}`); if (!b) continue; let t = -1; for (let i = 0; i < arms.length; i++) if (b[i] > 0.5 && (t < 0 || pos[3 * i + 2] > pos[3 * t + 2])) t = i; console.log(`breast tip ${s}: ${[0, 1, 2].map((k) => (pos[3 * t + k] * 1000).toFixed(0)).join(',')}`); }
// Torso-only slab profile: max z of triangles' centroids... use vertices plus edge midpoints for density.
const pts = (P) => { const out = []; for (let i = 0; i < arms.length; i++) out.push([P[3 * i] * 1000, P[3 * i + 1] * 1000, P[3 * i + 2] * 1000]);
  for (let f = 0; f < tri.length; f += 3) { const [a, b, c] = [tri[f], tri[f + 1], tri[f + 2]]; for (const [u, v] of [[a, b], [b, c], [c, a]]) out.push([0, 1, 2].map((k) => (P[3 * u + k] + P[3 * v + k]) * 500)); } return out; };
const sets = { skin: pts(pos), padded: pts(proxy) };
const ys = []; for (let y = 1440; y >= 1200; y -= 15) ys.push(y);
const xs = [70, 90, 110, 130, 150];
for (const [name, S] of Object.entries(sets)) {
  console.log(`\n${name}: forward-most z (mm) by height (rows) and x (columns, right side, |dx|<8 mm, arm excluded)`);
  console.log('    y ' + xs.map((x) => `x=${x}`.padStart(7)).join(''));
  for (const y of ys) console.log(String(y).padStart(5) + ' ' + xs.map((x) => { let z = -Infinity; for (const p of S) if (Math.abs(p[0] - x) < 8 && Math.abs(p[1] - y) < 7.5) z = Math.max(z, p[2]); return (Number.isFinite(z) ? z.toFixed(0) : '.').padStart(7); }).join(''));
}
