// Drafting measurements of the default mannequin: half arcs front/back split at the side line, sagittal outlines.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const { makeNedoFixture } = await import(pathToFileURL(path.join(root, 'tests/nedo-fixtures.mjs')).href);
const fx = await makeNedoFixture('dress', 'balanced');
const pos = fx.geometry.getAttribute('position').array, index = fx.geometry.index.array;
const P = (k) => [pos[3 * k] * 1000, pos[3 * k + 1] * 1000, pos[3 * k + 2] * 1000];
// generic plane slice: plane n·p = d; returns segments as 3D point pairs
function slice(n, d) {
  const segs = [];
  for (let t = 0; t < index.length; t += 3) {
    const v = [P(index[t]), P(index[t + 1]), P(index[t + 2])], s = v.map((p) => p[0] * n[0] + p[1] * n[1] + p[2] * n[2] - d), pts = [];
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) if (s[a] * s[b] < 0) { const u = s[a] / (s[a] - s[b]); pts.push(v[a].map((x, i) => x + u * (v[b][i] - x))); }
    if (pts.length === 2) segs.push(pts);
  }
  return segs;
}
// chain segments into polylines
function chains(segs) {
  const key = (p) => p.map((x) => Math.round(x * 100)).join(',');
  const adj = new Map(); segs.forEach((s, i) => s.forEach((p, e) => { const k = key(p); if (!adj.has(k)) adj.set(k, []); adj.get(k).push([i, e]); }));
  const used = new Uint8Array(segs.length), out = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue; used[i] = 1; const line = [segs[i][0], segs[i][1]];
    for (const dir of [1, 0]) {
      for (;;) {
        const end = dir ? line[line.length - 1] : line[0], nb = (adj.get(key(end)) ?? []).find(([j]) => !used[j]);
        if (!nb) break; used[nb[0]] = 1; const other = segs[nb[0]][1 - nb[1]];
        if (dir) line.push(other); else line.unshift(other);
      }
    }
    out.push(line);
  }
  return out;
}
const len = (line) => line.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - line[i][0], p[1] - line[i][1], p[2] - line[i][2]), 0);
// torso loop at height y (the chain crossing x=0 near front, closed)
function torsoLoop(y) {
  const ls = chains(slice([0, 1, 0], y)).filter((l) => l.length > 10);
  return ls.find((l) => l.some((p) => p[0] < -20) && l.some((p) => p[0] > 20) && Math.min(...l.map((p) => Math.abs(p[0]))) < 5);
}
const sideLine = [];
// convex hull of the whole horizontal body slice (torso + legs, arms excluded by |x| < 230) at each height
function hull(pts) {
  pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (const p of pts.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  return lo.slice(0, -1).concat(up.slice(0, -1));
}
const planes = [30, 40, 50];
console.log('y   hullGirth | ' + planes.map((z) => `z${z} F/B`).join(' | ') + ' | widest');
for (let y = 1100; y >= 700; y -= 25) {
  const segs = slice([0, 1, 0], y), pts = [];
  for (const s of segs) for (const p of s) if (Math.abs(p[0]) < 230 && (y < 1000 || Math.abs(p[0]) < 175)) pts.push([p[0], p[2]]);
  const H = hull(pts), n = H.length; let girth = 0; for (let i = 0; i < n; i++) girth += Math.hypot(H[(i + 1) % n][0] - H[i][0], H[(i + 1) % n][1] - H[i][1]);
  // right half: from front x=0 crossing to the plane, and plane to back x=0
  const cum = [0]; for (let i = 1; i <= n; i++) cum.push(cum[i - 1] + Math.hypot(H[i % n][0] - H[i - 1][0], H[i % n][1] - H[i - 1][1]));
  const cross = (f) => { const out = []; for (let i = 0; i < n; i++) { const a = H[i], b = H[(i + 1) % n], fa = f(a), fb = f(b); if (fa === 0 || fa * fb < 0) { const u = fa / (fa - fb); out.push({ s: cum[i] + u * (cum[i + 1] - cum[i]), p: [a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1])] }); } } return out; };
  const x0 = cross((p) => p[0]); const [cf, cb] = x0[0].p[1] > x0[1].p[1] ? [x0[0], x0[1]] : [x0[1], x0[0]];
  const L = cum[n], dist = (a, b) => { const d = ((b - a) % L + L) % L; return Math.min(d, L - d); };
  const row = planes.map((zp) => { const c = cross((p) => p[1] - zp).filter((q) => q.p[0] > 0)[0]; return c ? `${dist(cf.s, c.s).toFixed(0)}/${dist(c.s, cb.s).toFixed(0)}` : '-'; });
  const w = H.reduce((m, p) => (p[0] > m[0] ? p : m));
  console.log(`${y} ${girth.toFixed(0)} | ${row.join(' | ')} | x ${w[0].toFixed(0)} z ${w[1].toFixed(0)}  CF z ${cf.p[1].toFixed(0)} CB z ${cb.p[1].toFixed(0)}`);
}
