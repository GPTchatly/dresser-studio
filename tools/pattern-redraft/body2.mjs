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
console.log('y | half-front arc (CF→side) | half-back arc (side→CB) | side point (x,z) | half girth');
const sideLine = [];
for (let y = 860; y <= 1280; y += 20) {
  const loop = torsoLoop(y); if (!loop) { console.log(y, 'none'); continue; }
  // right half x>=0: find side point = max x; split arc
  const half = []; // ordered points with x >= 0 from front CF to back CB
  let best = -1, bi = 0; loop.forEach((p, i) => { if (p[0] > best) { best = p[0]; bi = i; } });
  const side = loop[bi];
  // walk from side point both ways until x crosses 0
  const n = loop.length, walk = (step) => { let s = 0, i = bi, z = null; for (let k = 0; k < n; k++) { const j = (i + step + n) % n; if (loop[j][0] < 0) { const a = loop[i], b = loop[j], u = a[0] / (a[0] - b[0]); s += Math.hypot(u * (b[0] - a[0]), u * (b[1] - a[1]), u * (b[2] - a[2])); z = a[2] + u * (b[2] - a[2]); break; } s += Math.hypot(loop[j][0] - loop[i][0], loop[j][1] - loop[i][1], loop[j][2] - loop[i][2]); i = j; } return [s, z]; };
  const [a1, z1] = walk(1), [a2, z2] = walk(-1);
  const [front, back] = z1 > z2 ? [a1, a2] : [a2, a1];
  sideLine.push([y, side[0], side[2]]);
  console.log(y, front.toFixed(0), back.toFixed(0), side[0].toFixed(0), side[2].toFixed(0), (front + back).toFixed(0));
}
// sagittal outlines at x = 90..130 between y 1250..1450 (shoulder top path, strap)
for (const x of []) {
  const ls = chains(slice([1, 0, 0], x)).filter((l) => l.length > 10).sort((a, b) => len(b) - len(a));
  const loop = ls[0];
  // keep points with y >= 1240 forming the upper arc: find front point at y≈Yf and back point at y≈Yb
  const upper = loop.filter((p) => p[1] > 1200);
  const top = upper.reduce((m, p) => (p[1] > m[1] ? p : m));
  console.log(`x=${x}: top of shoulder y ${top[1].toFixed(0)} z ${top[2].toFixed(0)}`);
  // arc length from the top to each y level on front (z > top z) and back
  const ti = loop.indexOf(top), n = loop.length;
  for (const dir of [1, -1]) {
    let s = 0, i = ti, marks = [];
    for (let k = 0; k < n && marks.length < 12; k++) {
      const j = (i + dir + n) % n; s += Math.hypot(loop[j][0] - loop[i][0], loop[j][1] - loop[i][1], loop[j][2] - loop[i][2]); i = j;
      const levels = [1400, 1380, 1360, 1340, 1320, 1300, 1280, 1260, 1240, 1220];
      for (const L of levels) if (!marks.find((m) => m[0] === L) && loop[j][1] <= L && marks.every((m) => m[0] > L)) marks.push([L, s, loop[j][2]]);
      if (loop[j][1] < 1200) break;
    }
    console.log(`   ${loop[(ti + dir + n) % n][2] > top[2] ? 'front' : 'back '}: ${marks.map(([L, s, z]) => `${L}:${s.toFixed(0)}(z${z.toFixed(0)})`).join(' ')}`);
  }
}
// vertical surface lengths on the front at x = 0, 50, 90, 108, 125 between y 1340 and 1090 (front surface: max z)
for (const x of [5, 50, 90, 108, 125]) {
  const ls = chains(slice([1, 0, 0], x)).filter((l) => l.length > 10).sort((a, b) => len(b) - len(a));
  const loop = ls[0], front = loop.filter((p) => p[2] > 40 && p[1] > 1000 && p[1] < 1360).sort((a, b) => b[1] - a[1]);
  // keep only the frontmost point per 2 mm band
  const bands = new Map(); for (const p of front) { const k = Math.round(p[1] / 2); if (!bands.has(k) || bands.get(k)[2] < p[2]) bands.set(k, p); }
  const line = [...bands.values()].sort((a, b) => b[1] - a[1]);
  const at = (Y) => { let s = 0; for (let i = 1; i < line.length; i++) { if (line[i][1] < Y) return s; s += Math.hypot(line[i][1] - line[i - 1][1], line[i][2] - line[i - 1][2]); } return s; };
  console.log(`front surface x=${x}: from 1340: to 1300 ${at(1300).toFixed(0)}, 1240 ${at(1240).toFixed(0)}, 1200 ${at(1200).toFixed(0)}, 1150 ${at(1150).toFixed(0)}, 1090 ${at(1090).toFixed(0)}; z@1340 ${line[0][2].toFixed(0)} z@1240 ${(line.find((p) => p[1] < 1240) ?? [0, 0, 0])[2].toFixed(0)}`);
}

for (const ZS of [30, 45]) {
  console.log(`split at plumb plane z=${ZS}: y front-half back-half`);
  for (let y = 840; y <= 1280; y += 20) {
    const loop = torsoLoop(y); if (!loop) continue;
    let f = 0, b = 0;
    for (let i = 0; i < loop.length - 1; i++) { const p = loop[i], q = loop[i + 1]; if ((p[0] + q[0]) / 2 < 0) continue; const l = Math.hypot(q[0] - p[0], q[2] - p[2]); if ((p[2] + q[2]) / 2 > ZS) f += l; else b += l; }
    const pxs = loop.filter((p) => p[0] > 0 && Math.abs(p[2] - ZS) < 6).map((p) => p[0]);
    console.log(y, f.toFixed(0), b.toFixed(0), 'side x', pxs.length ? Math.max(...pxs).toFixed(0) : '-');
  }
}
console.log('side line', JSON.stringify(sideLine.map((r) => r.map((v) => Math.round(v)))));
