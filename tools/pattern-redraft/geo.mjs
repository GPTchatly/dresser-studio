// Approximate geodesic distances on the default mannequin (vertex-graph Dijkstra, edges + face diagonals).
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const { makeNedoFixture } = await import(pathToFileURL(path.join(root, 'tests/nedo-fixtures.mjs')).href);
const fx = await makeNedoFixture('dress', 'balanced');
const pos = fx.geometry.getAttribute('position').array, index = fx.geometry.index.array, n = pos.length / 3;
const P = (k) => [pos[3 * k] * 1000, pos[3 * k + 1] * 1000, pos[3 * k + 2] * 1000];
const adj = Array.from({ length: n }, () => new Map());
for (let t = 0; t < index.length; t += 3) for (const [a, b] of [[index[t], index[t + 1]], [index[t + 1], index[t + 2]], [index[t + 2], index[t]]]) {
  const pa = P(a), pb = P(b), d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]); adj[a].set(b, d); adj[b].set(a, d);
}
// nearest vertex on the given side (front: max z) to (x, y)
function at(x, y, which = 'front', zPlane = null) {
  let best = Infinity, bi = -1;
  for (let k = 0; k < n; k++) {
    const p = P(k); if (Math.abs(p[0] - x) > 12 || Math.abs(p[1] - y) > 12) continue;
    const score = zPlane !== null ? Math.abs(p[2] - zPlane) + Math.hypot(p[0] - x, p[1] - y) * 0.2 : (which === 'front' ? -p[2] : p[2]) + Math.hypot(p[0] - x, p[1] - y) * 0.5;
    if (score < best) { best = score; bi = k; }
  }
  return bi;
}
// side point: at height y, x>0, the torso vertex with z close to zPlane and largest x below the arm
function side(y, zPlane) {
  let best = -Infinity, bi = -1;
  for (let k = 0; k < n; k++) { const p = P(k); if (Math.abs(p[1] - y) < 9 && Math.abs(p[2] - zPlane) < 25 && p[0] > 0 && p[0] < 175 && p[0] > best) { best = p[0]; bi = k; } }
  return bi;
}
function dijkstra(src) {
  const dist = new Float64Array(n).fill(Infinity); dist[src] = 0;
  const heap = [[0, src]];
  const push = (d, v) => { heap.push([d, v]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  while (heap.length) { const [d, v] = pop(); if (d > dist[v]) continue; for (const [w, l] of adj[v]) if (d + l < dist[w]) { dist[w] = d + l; push(dist[w], w); } }
  return dist;
}
const show = (name, k) => `${name}(${P(k).map((v) => v.toFixed(0)).join(',')})`;
const pts = {
  cf: at(0, 1276), strapIn: at(92, 1335), strapOut: at(124, 1335), strapMid: at(108, 1335), apex: at(108, 1240),
  sideTop35: side(1245, 35), sideBust: side(1219, 45), waistSide: side(1095, 45), waistApexLine: at(108, 1095), cfWaist: at(2, 1095),
  backStrap: at(110, 1268, 'back'), backSideTop: side(1245, 25), shoulder110: at(112, 1419, 'top'),
};
for (const [k, v] of Object.entries(pts)) console.log(show(k, v));
const pairs = [['cf', 'strapIn'], ['strapOut', 'sideTop35'], ['strapMid', 'apex'], ['apex', 'sideBust'], ['apex', 'cf'], ['apex', 'waistApexLine'], ['sideTop35', 'waistSide'], ['cf', 'cfWaist'], ['strapMid', 'waistApexLine'], ['backStrap', 'backSideTop'], ['apex', 'sideTop35'], ['apex', 'strapOut']];
const cache = new Map();
for (const [a, b] of pairs) { if (!cache.has(a)) cache.set(a, dijkstra(pts[a])); const d = cache.get(a)[pts[b]]; const pa = P(pts[a]), pb = P(pts[b]); console.log(`${a} → ${b}: graph ${d.toFixed(0)} mm, chord ${Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2]).toFixed(0)} mm`); }
