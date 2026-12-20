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
// half arcs (x >= 0) from CF to a plumb side plane z = zp, and from there to CB, at each height
const planes = [0, 15, 30, 45, 60];
console.log('y    girth | ' + planes.map((z) => `z${z} F/B`).join('   | '));
for (const y of [1240, 1200, 1150, 1095, 1050, 1000, 950, 900, 860, 820]) {
  const loop = torsoLoop(y); if (!loop) { console.log(y, 'none'); continue; }
  // right half: points with x >= 0, ordered along the loop starting at the front crossing
  const n = loop.length; let girth = 0; for (let i = 0; i < n; i++) { const a = loop[i], b = loop[(i + 1) % n]; girth += Math.hypot(b[0] - a[0], b[2] - a[2]); }
  // arc length parameter along the loop
  const cum = [0]; for (let i = 1; i <= n; i++) { const a = loop[i - 1], b = loop[i % n]; cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[2] - a[2])); }
  // find crossings of x=0 (front and back) and plane crossings on x>0 side
  const cross = (f) => { const out = []; for (let i = 0; i < n; i++) { const a = loop[i], b = loop[(i + 1) % n], fa = f(a), fb = f(b); if (fa === 0 || fa * fb < 0) { const u = fa / (fa - fb); out.push({ s: cum[i] + u * (cum[i + 1] - cum[i]), p: a.map((x, k) => x + u * (b[k] - x)) }); } } return out; };
  const x0 = cross((p) => p[0]); if (x0.length < 2) { console.log(y, 'no x0'); continue; }
  const [cfc, cbc] = x0[0].p[2] > x0[1].p[2] ? [x0[0], x0[1]] : [x0[1], x0[0]];
  const L = cum[n];
  const dist = (s0, s1) => { const d = ((s1 - s0) % L + L) % L; return Math.min(d, L - d); };
  const row = planes.map((zp) => {
    const c = cross((p) => p[2] - zp).filter((q) => q.p[0] > 0); if (!c.length) return '   -   ';
    const sp = c[0]; const f = dist(cfc.s, sp.s), b = dist(sp.s, cbc.s); return `${f.toFixed(0)}/${b.toFixed(0)}`;
  });
  const xmax = loop.reduce((m, p) => (p[0] > m[0] ? p : m));
  console.log(`${y} ${girth.toFixed(0)} | ${row.join(' | ')}   widest x ${xmax[0].toFixed(0)} at z ${xmax[2].toFixed(0)}`);
}
