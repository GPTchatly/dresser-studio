// Scratch harness: drape (and optionally walk) a dress variant on the default body through the site's production sim
// worker in headless Chrome (throwaway profile), with fit measures and renders. Never touches the user's 4176 tab.
// Usage: node run.mjs <variant.mjs|current> [--quality balanced] [--walk] [--tag name] [--physics textile]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const require = createRequire(path.join(root, 'package.json'));
const { chromium } = require('playwright-core');
const url = (p) => pathToFileURL(path.join(root, p)).href;
const { createServer } = await import(url('scripts/serve-dist.mjs'));
await import(url('tests/nedo-fixtures.mjs'));   // registers the test build's loader
const built = (file) => import(url(`.test-build/src/${file}.js`));
const mannequin = await built('mannequin/mannequin');
const { createProject, validatePiece } = await built('project/project');
const { prepareCloth } = await built('physics/drapeRunner');
const motionModule = await built('motion/motion');
const { encodeBase64 } = await built('physics/nedoProtocol');
const engineMotion = await built('engine/motionBody');
const { validateMotion } = await built('engine/validation');
const { seamGaps } = await built('engine/drape');
const { MotionBody, skinnedCount, MOTION_RECORD_STEPS } = engineMotion;

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const variantArg = args[0], quality = opt('--quality', 'balanced'), doWalk = args.includes('--walk'), physics = opt('--physics', null);
const tag = opt('--tag', path.basename(variantArg).replace(/\.mjs$/, '')) + `-${quality}${physics ? '-' + physics : ''}`;
const out = path.join(here, 'out'); fs.mkdirSync(out, { recursive: true });

const project = createProject();
let edgeSets = null;
if (variantArg !== 'current') {
  const v = await import(pathToFileURL(path.resolve(variantArg)).href);
  edgeSets = v.edges ?? null; if (v.info) console.log('draft', JSON.stringify(v.info, (k, x) => typeof x === 'number' ? +x.toFixed(1) : x));
  project.pieces = v.pieces.map((piece, i) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, i));
  project.seamLinks = v.seamLinks.map((s) => ({ ...s, reverse: s.reverse === true }));
}
if (physics) project.fabric = { ...project.fabric, physics };
const assets = mannequin.parseMannequinAssets(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8')));
const geometry = mannequin.createMannequinGeometry(assets, project.body, project.pose);
const collider = mannequin.buildBodyCollider(geometry);
const cloth = prepareCloth({ pieces: project.pieces, seamLinks: project.seamLinks, fabric: project.fabric, settings: { ...project.simulation, quality }, heightCm: project.body.measurements.heightCm, collider, geometry });
const scene = cloth.scene, metas = cloth.state.pieceMetas;
const vertexCount = scene.positions.length / 3;
const pieceOf = new Array(vertexCount); const pattern = new Float32Array(vertexCount * 2);
for (const m of metas) for (let l = 0; l < m.vertexCount; l++) { pieceOf[m.startVertex + l] = m.pieceId; pattern[2 * (m.startVertex + l)] = m.materialPositions[3 * l] * 1000; pattern[2 * (m.startVertex + l) + 1] = m.materialPositions[3 * l + 1] * 1000; }
console.log(`${tag}: ${vertexCount} vertices, ${scene.triangles.length / 3} triangles, ${scene.stitches.length / 2} stitches; separated ${cloth.separatedPieceIds.join(',') || 'none'}`);
const bodyPos = geometry.getAttribute('position').array, bodyIdx = geometry.index.array;
const skinned = skinnedCount(Float32Array.from(scene.body.positions));
const faces = []; for (let f = 0; f < bodyIdx.length; f += 3) if (bodyIdx[f] < skinned && bodyIdx[f + 1] < skinned && bodyIdx[f + 2] < skinned) faces.push(bodyIdx[f], bodyIdx[f + 1], bodyIdx[f + 2]);
const bodyFaces = Uint32Array.from(faces);

// ---- geometry helpers ----
const hit = { x: 0, y: 0, z: 0, u: 0, v: 0, w: 0 };
function closestPoint(ax, ay, az, bx, by, bz, cx, cy, cz, px, py, pz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az, apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  const set = (u, v, w) => { hit.u = u; hit.v = v; hit.w = w; hit.x = ax + v * abx + w * acx; hit.y = ay + v * aby + w * acy; hit.z = az + v * abz + w * acz; };
  if (d1 <= 0 && d2 <= 0) return set(1, 0, 0);
  const bpx = px - bx, bpy = py - by, bpz = pz - bz, d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return set(0, 1, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return set(1 - v, v, 0); }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz, d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return set(0, 0, 1);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return set(1 - w, 0, w); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / ((d4 - d3) + (d5 - d6)); return set(0, 1 - w, w); }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den; return set(1 - v - w, v, w);
}
/** Signed gap (m) of each cloth vertex to the body surface (positive outside), Infinity beyond reach. */
function signedGaps(clothP, body, faces, reach = 0.12) {
  const normals = new Float64Array(body.length);
  for (let f = 0; f < faces.length; f += 3) {
    const a = 3 * faces[f], b = 3 * faces[f + 1], c = 3 * faces[f + 2];
    const ux = body[b] - body[a], uy = body[b + 1] - body[a + 1], uz = body[b + 2] - body[a + 2], vx = body[c] - body[a], vy = body[c + 1] - body[a + 1], vz = body[c + 2] - body[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) { normals[v] += nx; normals[v + 1] += ny; normals[v + 2] += nz; }
  }
  const cs = 0.03, cell = (x) => Math.floor(x / cs) + 512, key = (i, j, k) => (i * 1024 + j) * 1024 + k, grid = new Map();
  for (let f = 0; f < faces.length / 3; f++) {
    const co = [3 * faces[3 * f], 3 * faces[3 * f + 1], 3 * faces[3 * f + 2]];
    const lo = [0, 1, 2].map((d) => cell(Math.min(...co.map((c) => body[c + d])))), hi = [0, 1, 2].map((d) => cell(Math.max(...co.map((c) => body[c + d]))));
    for (let i = lo[0]; i <= hi[0]; i++) for (let j = lo[1]; j <= hi[1]; j++) for (let k = lo[2]; k <= hi[2]; k++) { const l = grid.get(key(i, j, k)); if (l) l.push(f); else grid.set(key(i, j, k), [f]); }
  }
  const R = Math.ceil(reach / cs), gaps = new Float64Array(clothP.length / 3).fill(Infinity), seen = new Int32Array(faces.length / 3).fill(-1);
  for (let q = 0; q < clothP.length / 3; q++) {
    const px = clothP[3 * q], py = clothP[3 * q + 1], pz = clothP[3 * q + 2], ci = cell(px), cj = cell(py), ck = cell(pz);
    let best = reach * reach, found = -1, bx = 0, by = 0, bz = 0, bu = 0, bv = 0, bw = 0;
    for (let r = 1; r <= R && found < 0; r++) {
      for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) for (let k = ck - r; k <= ck + r; k++) {
        for (const f of grid.get(key(i, j, k)) ?? []) {
          if (seen[f] === q) continue; seen[f] = q;
          const a = 3 * faces[3 * f], b = 3 * faces[3 * f + 1], c = 3 * faces[3 * f + 2];
          closestPoint(body[a], body[a + 1], body[a + 2], body[b], body[b + 1], body[b + 2], body[c], body[c + 1], body[c + 2], px, py, pz);
          const d2 = (px - hit.x) ** 2 + (py - hit.y) ** 2 + (pz - hit.z) ** 2;
          if (d2 < best) { best = d2; found = f; bx = hit.x; by = hit.y; bz = hit.z; bu = hit.u; bv = hit.v; bw = hit.w; }
        }
      }
    }
    if (found < 0) continue;
    const a = 3 * faces[3 * found], b = 3 * faces[3 * found + 1], c = 3 * faces[3 * found + 2];
    const nx = bu * normals[a] + bv * normals[b] + bw * normals[c], ny = bu * normals[a + 1] + bv * normals[b + 1] + bw * normals[c + 1], nz = bu * normals[a + 2] + bv * normals[b + 2] + bw * normals[c + 2];
    gaps[q] = ((px - bx) * nx + (py - by) * ny + (pz - bz) * nz >= 0 ? 1 : -1) * Math.sqrt(best);
  }
  return gaps;
}
const pct = (arr, p) => { const s = Float64Array.from(arr.filter(Number.isFinite)).sort(); return s.length ? s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))] : NaN; };

// Fit measures of one cloth state against a body state (positions in m).
function fitMeasures(P, body) {
  const gaps = signedGaps(P, body, bodyFaces);
  const regions = {};
  const add = (name, g) => { (regions[name] ??= []).push(g * 1000); };
  for (let v = 0; v < vertexCount; v++) {
    const x = P[3 * v] * 1000, y = P[3 * v + 1] * 1000, z = P[3 * v + 2] * 1000, id = pieceOf[v];
    if (/strap/.test(id)) { if (y > 1380) add('strap-top', gaps[v]); continue; }
    const theta = Math.atan2(Math.abs(x), z - 60) * 180 / Math.PI; // 0 front, 90 side, 180 back
    const band = y >= 1240 ? 'upper' : y >= 1150 ? 'bust' : y >= 1040 ? 'waist' : y >= 880 ? 'hip' : null;
    if (!band) continue;
    const sector = theta < 50 ? 'front' : theta < 130 ? 'side' : 'back';
    add(`${band}-${sector}`, gaps[v]);
  }
  const summary = {};
  for (const [k, list] of Object.entries(regions)) summary[k] = { n: list.length, p50: pct(list, 0.5), p90: pct(list, 0.9), max: Math.max(...list.filter(Number.isFinite)), far: list.filter((g) => !Number.isFinite(g)).length };
  return { gaps, summary };
}
function edgeStretch(P) {
  const seen = new Set(), ratios = [];
  const T = scene.triangles;
  for (let t = 0; t < T.length; t += 3) for (const [a, b] of [[T[t], T[t + 1]], [T[t + 1], T[t + 2]], [T[t + 2], T[t]]]) {
    const k = Math.min(a, b) * vertexCount + Math.max(a, b); if (seen.has(k)) continue; seen.add(k);
    const r = Math.hypot(scene.rest[3 * a] - scene.rest[3 * b], scene.rest[3 * a + 1] - scene.rest[3 * b + 1], scene.rest[3 * a + 2] - scene.rest[3 * b + 2]);
    if (r < 1e-6) continue;
    const l = Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
    ratios.push({ r: l / r, y: (P[3 * a + 1] + P[3 * b + 1]) * 500, id: pieceOf[a] });
  }
  const all = ratios.map((x) => x.r);
  const byPiece = {}; for (const x of ratios) (byPiece[x.id] ??= []).push(x.r);
  return { p50: pct(all, 0.5), p95: pct(all, 0.95), p99: pct(all, 0.99), max: Math.max(...all), byPiece: Object.fromEntries(Object.entries(byPiece).map(([k, l]) => [k, { p95: +pct(l, 0.95).toFixed(3), p99: +pct(l, 0.99).toFixed(3) }])) };
}
// Horizontal slices (top view) of body and cloth for the slice plot.
function sliceSegments(P, tris, yMm) {
  const y = yMm / 1000, segs = [];
  for (let t = 0; t < tris.length; t += 3) {
    const pts = [];
    for (const [a, b] of [[tris[t], tris[t + 1]], [tris[t + 1], tris[t + 2]], [tris[t + 2], tris[t]]]) {
      const ya = P[3 * a + 1], yb = P[3 * b + 1];
      if ((ya - y) * (yb - y) < 0) { const s = (y - ya) / (yb - ya); pts.push([(P[3 * a] + s * (P[3 * b] - P[3 * a])) * 1000, (P[3 * a + 2] + s * (P[3 * b + 2] - P[3 * a + 2])) * 1000]); }
    }
    if (pts.length === 2) segs.push(pts);
  }
  return segs;
}

// ---- page-side functions ----
async function session(spec) {
  const { scene, motion, drapeSeconds, wallLimitMs } = spec;
  const sim = new Worker(spec.workerUrl, { type: 'module', name: 'cami' });
  let next = 1; const waiting = new Map();
  sim.onmessage = (e) => { const r = e.data, w = waiting.get(r.id); if (!w) return; waiting.delete(r.id); if (r.ok) w.resolve(r.value); else w.reject(Object.assign(new Error(r.message), { code: r.code })); };
  sim.onerror = (e) => { for (const w of waiting.values()) w.reject(new Error(`worker failed: ${e.message}`)); waiting.clear(); };
  const call = (method, extra = {}) => new Promise((resolve, reject) => { const id = next++; waiting.set(id, { resolve, reject }); sim.postMessage({ id, method, ...extra }); });
  const base64 = (f32) => { const bytes = new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength); let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const result = {};
  try {
    result.health = await call('health');
    const started = performance.now();
    const opened = await call('open', { payload: scene }), sessionId = opened.sessionId;
    let frame = opened.frame; const trace = [];
    const request = { steps: 8, pins: scene.pins, pinTargets: scene.pinTargets, grab: null, fabric: scene.fabric, windStrength: 0 };
    while (!frame.settled && frame.time < drapeSeconds && performance.now() - started < wallLimitMs) {
      frame = await call('step', { sessionId, payload: request });
      if (trace.length === 0 || frame.time - trace[trace.length - 1][0] >= 1) trace.push([frame.time, frame.maxSpeed ?? null, frame.maxSeamGapMm ?? null]);
    }
    const { positions, ...stats } = frame;
    result.drape = { ...stats, wallMs: Math.round(performance.now() - started), positions: base64(Float32Array.from(positions)), trace };
    // keep draping 2 s more past "settled" to see if it still creeps
    const extra = [];
    if (spec.after) { const t0 = frame.time; while (frame.time < t0 + spec.after) frame = await call('step', { sessionId, payload: request }); result.after = { time: frame.time, positions: base64(Float32Array.from(frame.positions)) }; }
    if (motion) {
      const t0 = performance.now(), frames = [], frameSteps = [];
      let chunk = await call('motion', { sessionId, action: 'begin', payload: motion });
      let seamMax = 0;
      for (;;) {
        seamMax = Math.max(seamMax, chunk.maxSeamGapMm);
        const size = chunk.frames.length / Math.max(1, chunk.frameSteps.length);
        chunk.frameSteps.forEach((s, k) => { frameSteps.push(s); frames.push(chunk.frames.slice(k * size, (k + 1) * size)); });
        if (chunk.done) break;
        chunk = await call('motion', { sessionId, action: 'step' });
      }
      await call('motion', { sessionId, action: 'end' });
      const joined = new Float32Array(frames.length * frames[0].length); frames.forEach((f, k) => joined.set(f, k * f.length));
      result.walk = { recordMs: Math.round(performance.now() - t0), seamMax, frameSteps, frames: base64(joined) };
    }
    await call('close', { sessionId });
  } catch (error) { result.error = { message: error.message, code: error.code }; }
  finally { sim.terminate(); }
  return result;
}
function draw({ cells, columns, width, height, key }) {
  // The Pattern Sheet look (sheet-style.mjs): renders on the fitting room's blue-grey, flat drawings (cell.grid) on the
  // sheet with its grid, a white label card in each cell, 1px rules between cells, an optional key along the bottom.
  const SANS = '"Segoe UI", system-ui, sans-serif', KEY_H = key ? 34 : 0, rows = Math.ceil(cells.length / columns), canvas = document.createElement('canvas');
  canvas.width = columns * width; canvas.height = rows * height + KEY_H;
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#eef1f4'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  cells.forEach((cell, index) => {
    const ox = (index % columns) * width, oy = Math.floor(index / columns) * height;
    const [minX, maxX, minY, maxY] = cell.box, scale = Math.min((width - 20) / (maxX - minX), (height - 40) / (maxY - minY));
    const map = (x, y) => [ox + 10 + (x - minX) * scale, oy + height - 10 - (y - minY) * scale];
    ctx.save(); ctx.beginPath(); ctx.rect(ox, oy, width, height); ctx.clip();
    if (cell.grid) { // the sheet and its grid (cell.grid = step in data units): ink blue at 6%, every fifth line at 15%
      ctx.fillStyle = '#fdfdfb'; ctx.fillRect(ox, oy, width, height);
      const step = cell.grid, x0 = minX - 10 / scale, x1 = minX + (width - 10) / scale, y0 = minY - 10 / scale, y1 = minY + (height - 10) / scale;
      for (let k = Math.ceil(x0 / step); k * step <= x1; k++) { ctx.fillStyle = k % 5 ? 'rgba(18,53,91,0.06)' : 'rgba(18,53,91,0.15)'; ctx.fillRect(Math.round(map(k * step, 0)[0]), oy, 1, height); }
      for (let k = Math.ceil(y0 / step); k * step <= y1; k++) { ctx.fillStyle = k % 5 ? 'rgba(18,53,91,0.06)' : 'rgba(18,53,91,0.15)'; ctx.fillRect(ox, Math.round(map(0, k * step)[1]), width, 1); }
    }
    if (cell.meshes) {
      const all = [];
      for (const mesh of cell.meshes) for (let t = 0; t < mesh.triangles.length; t += 3) {
        const c = [0, 1, 2].map((k) => { const v = mesh.triangles[t + k]; return [mesh.positions[3 * v], mesh.positions[3 * v + 1], mesh.positions[3 * v + 2]]; });
        const u = c[1].map((val, a) => val - c[0][a]), w = c[2].map((val, a) => val - c[0][a]);
        const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], len = Math.hypot(...n) || 1;
        const shade = 0.3 + 0.7 * Math.abs((n[0] * 0.35 + n[1] * 0.45 + n[2] * 0.82) / len);
        const base = mesh.triColors ? mesh.triColors[t / 3] : mesh.color;
        all.push({ c, depth: (c[0][2] + c[1][2] + c[2][2]) / 3, color: base.map((x) => Math.round(x * (mesh.triColors ? 0.55 + 0.45 * shade : shade))) });
      }
      all.sort((a, b) => a.depth - b.depth);
      for (const tri of all) { ctx.beginPath(); tri.c.forEach(([x, y], k) => { const [px, py] = map(x, y); if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py); }); ctx.closePath(); ctx.fillStyle = ctx.strokeStyle = `rgb(${tri.color.join(',')})`; ctx.fill(); ctx.stroke(); }
    }
    if (cell.segments) for (const group of cell.segments) {
      ctx.strokeStyle = group.color; ctx.lineWidth = group.width ?? 1.5; ctx.setLineDash(group.dash ?? []); ctx.beginPath();
      for (const [[ax, ay], [bx, by]] of group.segs) { const a = map(ax, ay), b = map(bx, by); ctx.moveTo(...a); ctx.lineTo(...b); }
      ctx.stroke();
    }
    ctx.restore();
    ctx.fillStyle = '#c9d3de'; if (index % columns) ctx.fillRect(ox, oy, 1, height); if (index >= columns) ctx.fillRect(ox, oy, width, 1);
    const label = cell.label.charAt(0).toUpperCase() + cell.label.slice(1); // sentence case
    ctx.font = `600 12px ${SANS}`; ctx.textBaseline = 'middle'; const labelW = Math.ceil(ctx.measureText(label).width) + 14;
    ctx.beginPath(); ctx.roundRect(ox + 6.5, oy + 4.5, labelW, 18, 3); ctx.fillStyle = '#ffffff'; ctx.fill(); ctx.strokeStyle = '#c9d3de'; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = '#14202e'; ctx.fillText(label, ox + 13.5, oy + 14);
  });
  if (key) { // like the key under the app's pattern table: each item's chip or line sample (item.line), then its name
    const ky = rows * height, mid = ky + KEY_H / 2; let x = 12;
    ctx.fillStyle = '#fdfdfb'; ctx.fillRect(0, ky, canvas.width, KEY_H); ctx.fillStyle = '#c9d3de'; ctx.fillRect(0, ky, canvas.width, 1);
    ctx.font = `12px ${SANS}`; ctx.textBaseline = 'middle';
    for (const item of key) {
      if (item.line) { ctx.strokeStyle = item.color; ctx.lineWidth = item.width ?? 2; ctx.setLineDash(item.dash ?? []); ctx.beginPath(); ctx.moveTo(x, mid + 0.5); ctx.lineTo(x + 22, mid + 0.5); ctx.stroke(); ctx.setLineDash([]); x += 29; }
      else if (item.color) { ctx.fillStyle = item.color; ctx.beginPath(); ctx.roundRect(x, mid - 5, 10, 10, 2); ctx.fill(); x += 17; }
      ctx.fillStyle = '#556474'; ctx.fillText(item.label, x, mid + 1); x += ctx.measureText(item.label).width + 20;
    }
  }
  return canvas.toDataURL('image/png');
}

// ---- run ----
const worker = fs.readdirSync(path.join(root, 'dist/assets')).find((n) => /^sim-worker-.*\.js$/.test(n));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
const server = createServer({ log: () => {} }); await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const report = { tag, quality, vertexCount };
try {
  const context = await browser.newContext();
  await context.route('**/*', (route) => { const u = route.request().url(); return u.startsWith(origin) || u.startsWith('blob:') || u.startsWith('data:') ? route.continue() : route.abort(); });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto(`${origin}/`);
  let walk = null, walking = null;
  if (doWalk) {
    const fitted = mannequin.fitMannequinRig(mannequin.parseMannequinRig(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female-rig.json'), 'utf8'))), geometry);
    const rig = mannequin.parseMannequinRig(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female-rig.json'), 'utf8')));
    const clip = motionModule.createMotionClip('walk', fitted, { trousers: false });
    const sampled = motionModule.sampleMotion(fitted, clip);
    const request = { boneCount: sampled.boneCount, steps: sampled.steps, matrices: encodeBase64(sampled.matrices), skinIndices: encodeBase64(rig.skinIndices), skinWeights: encodeBase64(rig.skinWeights) };
    walk = { clip, request, clipStartStep: Math.round(clip.start / motionModule.MOTION_STEP_SECONDS) };
    const positions = Float32Array.from(scene.body.positions), triangles = Uint32Array.from(scene.body.triangles);
    const valid = validateMotion(request, skinned);
    const shown = Float32Array.from(positions); shown.set(bodyPos.subarray(0, 3 * skinned));
    walking = new MotionBody(valid, { positions: shown, triangles }, skinned, scene.quality);
  }
  const fromTag = opt('--from', null);
  const res = fromTag ? { drape: { settled: true, time: 0, wallMs: 0, maxSeamGapMm: 0, positions: fs.readFileSync(path.join(out, `${fromTag}.drape.f32`)).toString('base64') } } : await page.evaluate(session, { workerUrl: `/assets/${worker}`, scene, motion: walk?.request ?? null, drapeSeconds: Number(opt('--drape', 30)), wallLimitMs: 900_000, after: Number(opt('--after', 0)) });
  if (res.error) throw new Error(`session: ${res.error.code}: ${res.error.message}`);
  const decode = (b64) => { const b = Buffer.from(b64, 'base64'); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
  const drape = decode(res.drape.positions);
  fs.writeFileSync(path.join(out, `${tag}.drape.f32`), Buffer.from(drape.buffer));
  const restBody = Float32Array.from(bodyPos.subarray(0, 3 * skinned));
  const fit = fitMeasures(drape, restBody), st = edgeStretch(drape);
  report.drape = { settled: res.drape.settled, time: res.drape.time, wallMs: res.drape.wallMs, seamMm: res.drape.maxSeamGapMm, trace: res.drape.trace, fit: fit.summary, stretch: st };
  if (edgeSets) {
    const segDist = (q, line) => { let best = Infinity; for (let i = 1; i < line.length; i++) { const a = line[i - 1], b = line[i], dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((q[0] - a.x) * dx + (q[1] - a.y) * dy) / (dx * dx + dy * dy || 1))); best = Math.min(best, Math.hypot(q[0] - a.x - t * dx, q[1] - a.y - t * dy)); } return best; };
    report.drape.edges = {};
    for (const [name, { piece, lines, trace }] of Object.entries(edgeSets)) {
      if (trace) {
        const bins = new Map();
        for (let v = 0; v < vertexCount; v++) if (pieceOf[v] === piece && lines.some((line) => segDist([pattern[2 * v], pattern[2 * v + 1]], line) < 2)) {
          const y = drape[3 * v + 1] * 1000, b = Math.round(y / 50) * 50; if (!bins.has(b)) bins.set(b, []); bins.get(b).push([drape[3 * v] * 1000, drape[3 * v + 2] * 1000]);
        }
        const rows = [...bins.entries()].sort((a, b) => b[0] - a[0]).map(([b, l]) => `${b}:z${(l.reduce((s, q) => s + q[1], 0) / l.length).toFixed(0)}`);
        console.log(`  trace ${name}: ${rows.join(' ')}`); report.drape.sideTrace = rows; continue;
      }
      const g = [];
      for (let v = 0; v < vertexCount; v++) if (pieceOf[v] === piece && lines.some((line) => segDist([pattern[2 * v], pattern[2 * v + 1]], line) < 2)) g.push(fit.gaps[v] * 1000);
      report.drape.edges[name] = { n: g.length, p50: pct(g, 0.5), p90: pct(g, 0.9), max: Math.max(...g.filter(Number.isFinite)) };
      console.log(`  edge ${name.padEnd(15)} n${String(g.length).padStart(4)}  gap p50 ${pct(g, 0.5).toFixed(1)}  p90 ${pct(g, 0.9).toFixed(1)}  max ${Math.max(...g.filter(Number.isFinite)).toFixed(1)} mm`);
    }
  }
  const insideDrape = [...fit.gaps].filter((g) => g < -0.002).length;
  console.log(`drape: settled ${res.drape.settled} at ${res.drape.time.toFixed(2)} s (${(res.drape.wallMs / 1000).toFixed(0)} s wall), seams ${res.drape.maxSeamGapMm?.toFixed(2)} mm, cloth >2 mm inside: ${insideDrape}`);
  console.log(`stretch p50 ${st.p50.toFixed(3)} p95 ${st.p95.toFixed(3)} p99 ${st.p99.toFixed(3)} max ${st.max.toFixed(3)}  ${JSON.stringify(st.byPiece)}`);
  console.log('region gaps mm (p50 / p90 / max, far=beyond 120 mm):');
  for (const k of Object.keys(fit.summary).sort()) { const s = fit.summary[k]; console.log(`  ${k.padEnd(14)} n${String(s.n).padStart(5)}  ${s.p50.toFixed(1).padStart(6)} ${s.p90.toFixed(1).padStart(6)} ${s.max.toFixed(1).padStart(6)}${s.far ? `  far ${s.far}` : ''}`); }
  if (res.after) {
    const after = decode(res.after.positions); let m = 0; for (let i = 0; i < after.length; i += 3) m = Math.max(m, Math.hypot(after[i] - drape[i], after[i + 1] - drape[i + 1], after[i + 2] - drape[i + 2]));
    console.log(`after +${opt('--after')} s past settled: largest move ${(m * 1000).toFixed(1)} mm`);
  }
  // strap position on the shoulder
  const strapInfo = (P) => {
    const out = {};
    for (const side of ['left', 'right']) {
      let n = 0, sx = 0, sy = 0, sz = 0, top = -Infinity;
      for (let v = 0; v < vertexCount; v++) if (pieceOf[v] === `${side}-strap`) { const y = P[3 * v + 1]; if (y > top) top = y; }
      for (let v = 0; v < vertexCount; v++) if (pieceOf[v] === `${side}-strap` && P[3 * v + 1] > top - 0.015) { n++; sx += P[3 * v]; sy += P[3 * v + 1]; sz += P[3 * v + 2]; }
      out[side] = n ? [sx / n * 1000, sy / n * 1000, sz / n * 1000] : null;
    }
    return out;
  };
  const straps = strapInfo(drape); report.drape.straps = straps;
  const anchors = {};
  for (const side of ['left', 'right']) {
    let lo = Infinity, hi = -Infinity; const ids = [];
    for (let v = 0; v < vertexCount; v++) if (pieceOf[v] === `${side}-strap`) { ids.push(v); lo = Math.min(lo, pattern[2 * v + 1]); hi = Math.max(hi, pattern[2 * v + 1]); }
    const mean = (sel) => { let x = 0, y = 0, z = 0; for (const v of sel) { x += drape[3 * v]; y += drape[3 * v + 1]; z += drape[3 * v + 2]; } return [x, y, z].map((t) => +(t / sel.length * 1000).toFixed(0)); };
    anchors[side] = { front: mean(ids.filter((v) => pattern[2 * v + 1] < lo + 3)), back: mean(ids.filter((v) => pattern[2 * v + 1] > hi - 3)) };
  }
  report.drape.anchors = anchors;
  console.log(`strap anchors (x,y,z mm): ${JSON.stringify(anchors)}`);
  console.log(`strap tops (x,y,z mm): ${Object.entries(straps).map(([k, s]) => `${k} ${s ? s.map((v) => v.toFixed(0)).join(',') : '-'}`).join('  ')}`);

  // renders
  // Cloth in a light tone of the app's ink blue against the warm grey body. Strain runs from a hue-neutral grey towards
  // back red where stretched and ink blue where compressed.
  const BODY = [176, 172, 168], CLOTH = [104, 140, 184], NEUTRAL = [200, 204, 209], STRETCHED = [212, 43, 58], COMPRESSED = [38, 86, 145];
  const ramp = (red, blue) => (red > blue ? STRETCHED : COMPRESSED).map((end, k) => Math.round(NEUTRAL[k] + (end - NEUTRAL[k]) * Math.max(red, blue)));
  const rgb = (c) => `rgb(${c.join(',')})`, DRAPE_KEY = [{ label: 'Cloth', color: rgb(CLOTH) }, { label: 'Body', color: rgb(BODY) }];
  const strainKey = (compressed) => [{ label: 'Stretched more than 1%', color: rgb(STRETCHED) }, { label: compressed === '1%' ? 'Within ±1%' : `Within +1% / −${compressed}`, color: rgb(NEUTRAL) }, { label: `Compressed more than ${compressed}`, color: rgb(COMPRESSED) }, { label: 'Body', color: rgb(BODY) }];
  const rot = (P, deg) => { const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), o = new Array(P.length); for (let i = 0; i < P.length; i += 3) { o[i] = P[i] * c - P[i + 2] * s; o[i + 1] = P[i + 1]; o[i + 2] = P[i] * s + P[i + 2] * c; } return o; };
  const centre = (B) => { let x = 0, z = 0, n = 0; for (let i = 0; i < B.length; i += 3) if (B[i + 1] > 0.9 && B[i + 1] < 1.3 && Math.abs(B[i]) < 0.25) { x += B[i]; z += B[i + 2]; n++; } return [x / n, z / n]; };
  const REST_CENTRE = centre(restBody);
  const shift = (P, c) => { const o = Float32Array.from(P); for (let i = 0; i < o.length; i += 3) { o[i] -= c[0] - REST_CENTRE[0]; o[i + 2] -= c[1] - REST_CENTRE[1]; } return o; };
  const view = (label, clothP, bodyP, deg, box) => { const c = centre(bodyP); return { label, box, meshes: [{ positions: rot(Array.from(shift(bodyP, c)), deg), triangles: Array.from(bodyFaces), color: BODY }, { positions: rot(Array.from(shift(clothP, c)), deg), triangles: Array.from(scene.triangles), color: CLOTH }] }; };
  const upper = [-0.36, 0.36, 0.95, 1.5], whole = [-0.6, 0.6, 0.15, 1.5];
  const views = (P, B, what) => [view(`front · ${what}`, P, B, 0, upper), view(`side (wearer's left) · ${what}`, P, B, 90, upper), view(`back · ${what}`, P, B, 180, upper), view(`3/4 · ${what}`, P, B, 40, upper)];
  const close = [-0.24, 0.24, 1.08, 1.46];
  let png = await page.evaluate(draw, { cells: [...views(drape, restBody, tag), view('whole front', drape, restBody, 0, whole), view('whole side', drape, restBody, 90, whole),
    view('close front', drape, restBody, 0, close), view('close side (left)', drape, restBody, 90, close), view('close 3/4 right', drape, restBody, -40, close), view('close back', drape, restBody, 180, close), view('close side (right)', drape, restBody, -90, close), view('whole back', drape, restBody, 180, whole),
    view('hem front', drape, restBody, 0, [-0.5, 0.5, -0.02, 0.6]), view('hem side', drape, restBody, 90, [-0.5, 0.5, -0.02, 0.6]), view('hem back', drape, restBody, 180, [-0.5, 0.5, -0.02, 0.6])], columns: 3, width: 460, height: 560, key: DRAPE_KEY });
  { let lo = Infinity; for (let v = 0; v < vertexCount; v++) lo = Math.min(lo, drape[3 * v + 1]); console.log(`hem lowest point ${(lo * 1000).toFixed(0)} mm above the floor`); report.drape.hemLowMm = lo * 1000; }
  fs.writeFileSync(path.join(out, `${tag}.drape.png`), Buffer.from(png.split(',')[1], 'base64'));
  const dirColors = (P, axis) => {
    const T = scene.triangles, R = scene.rest, out = [];
    for (let t = 0; t < T.length; t += 3) {
      const [a, b, c] = [T[t], T[t + 1], T[t + 2]];
      const e1 = [R[3 * b] - R[3 * a], R[3 * b + 1] - R[3 * a + 1]], e2 = [R[3 * c] - R[3 * a], R[3 * c + 1] - R[3 * a + 1]];
      const f1 = [P[3 * b] - P[3 * a], P[3 * b + 1] - P[3 * a + 1], P[3 * b + 2] - P[3 * a + 2]], f2 = [P[3 * c] - P[3 * a], P[3 * c + 1] - P[3 * a + 1], P[3 * c + 2] - P[3 * a + 2]];
      const det = e1[0] * e2[1] - e1[1] * e2[0]; if (Math.abs(det) < 1e-12) { out.push([200, 200, 200]); continue; }
      const inv = [[e2[1] / det, -e2[0] / det], [-e1[1] / det, e1[0] / det]];
      const col = [0, 1, 2].map((k) => f1[k] * inv[0][axis] + f2[k] * inv[1][axis]);
      const sDir = Math.hypot(...col);
      const red = Math.min(1, Math.max(0, (sDir - 1.01) / 0.05)), blue = Math.min(1, Math.max(0, (0.99 - sDir) / 0.05));
      out.push(ramp(red, blue));
    }
    return out;
  };
  const strainColors = (P) => {
    const T = scene.triangles, R = scene.rest, out = [];
    for (let t = 0; t < T.length; t += 3) {
      const [a, b, c] = [T[t], T[t + 1], T[t + 2]];
      const e1 = [R[3 * b] - R[3 * a], R[3 * b + 1] - R[3 * a + 1]], e2 = [R[3 * c] - R[3 * a], R[3 * c + 1] - R[3 * a + 1]];
      const f1 = [P[3 * b] - P[3 * a], P[3 * b + 1] - P[3 * a + 1], P[3 * b + 2] - P[3 * a + 2]], f2 = [P[3 * c] - P[3 * a], P[3 * c + 1] - P[3 * a + 1], P[3 * c + 2] - P[3 * a + 2]];
      const det = e1[0] * e2[1] - e1[1] * e2[0]; if (Math.abs(det) < 1e-12) { out.push([200, 200, 200]); continue; }
      // F = [f1 f2] * inv([e1 e2]); C = F^T F (2x2)
      const inv = [[e2[1] / det, -e2[0] / det], [-e1[1] / det, e1[0] / det]];
      const Fc = [0, 1].map((j) => [0, 1, 2].map((k) => f1[k] * inv[0][j] + f2[k] * inv[1][j]));
      const c11 = Fc[0].reduce((s, v) => s + v * v, 0), c22 = Fc[1].reduce((s, v) => s + v * v, 0), c12 = Fc[0].reduce((s, v, k) => s + v * Fc[1][k], 0);
      const tr = c11 + c22, dd = Math.sqrt(Math.max(0, (c11 - c22) ** 2 / 4 + c12 * c12));
      const s1 = Math.sqrt(tr / 2 + dd), s2 = Math.sqrt(Math.max(0, tr / 2 - dd));
      const red = Math.min(1, Math.max(0, (s1 - 1.01) / 0.06)), blue = Math.min(1, Math.max(0, (0.985 - s2) / 0.06));
      out.push([Math.round(225 - 30 * blue), Math.round(225 - 200 * red - 60 * blue), Math.round(225 - 200 * red)].map((v) => Math.max(0, v)));
      out[out.length - 1] = ramp(red, blue);
    }
    return out;
  };
  {
    const colors = strainColors(drape);
    const strainView = (label, deg, box) => { const v = view(label, drape, restBody, deg, box); v.meshes[1].triColors = colors; return v; };
    png = await page.evaluate(draw, { cells: [strainView('strain front', 0, whole), strainView('strain side', 90, whole), strainView('strain back', 180, whole), strainView('strain close front', 0, close), strainView('strain close 3/4', -40, close), strainView('strain close back', 180, close)], columns: 3, width: 460, height: 560, key: strainKey('1.5%') });
    fs.writeFileSync(path.join(out, `${tag}.strain.png`), Buffer.from(png.split(',')[1], 'base64'));
    const hx = dirColors(drape, 0), vy = dirColors(drape, 1);
    const dv = (label, cols, deg, box) => { const v = view(label, drape, restBody, deg, box); v.meshes[1].triColors = cols; return v; };
    png = await page.evaluate(draw, { cells: [dv('across (pattern x) front', hx, 0, whole), dv('across side', hx, 90, whole), dv('across back', hx, 180, whole), dv('along (pattern y) front', vy, 0, whole), dv('along side', vy, 90, whole), dv('along back', vy, 180, whole)], columns: 3, width: 460, height: 560, key: strainKey('1%') });
    fs.writeFileSync(path.join(out, `${tag}.strain-dir.png`), Buffer.from(png.split(',')[1], 'base64'));
  }
  const sliceCell = (y, P, B) => ({ label: `slice y=${y} mm (top view, front down)`, box: [-300, 300, -150, 250], grid: 10,
    segments: [{ color: '#8795a5', segs: sliceSegments(B, bodyFaces, y).map(([a, b]) => [[a[0], -a[1] + 100], [b[0], -b[1] + 100]]) }, { color: '#12355b', width: 2, segs: sliceSegments(P, scene.triangles, y).map(([a, b]) => [[a[0], -a[1] + 100], [b[0], -b[1] + 100]]) }] });
  png = await page.evaluate(draw, { cells: [1300, 1270, 1240, 1200, 1150, 1090, 950, 850, 600, 400, 300, 250].map((y) => sliceCell(y, drape, restBody)), columns: 4, width: 360, height: 300,
    key: [{ label: 'Cloth', color: '#12355b', line: true, width: 2 }, { label: 'Body', color: '#8795a5', line: true, width: 1.5 }, { label: 'Grid 10 mm' }] });
  fs.writeFileSync(path.join(out, `${tag}.slices.png`), Buffer.from(png.split(',')[1], 'base64'));

  if (doWalk) {
    const frames = decode(res.walk.frames), steps = res.walk.frameSteps, size = 3 * vertexCount;
    const B = new Float32Array(walking.bind.length);
    // Landmarks: body vertices nearest each strap's top centre and the front-top centre at the drape.
    const nearestBody = (p) => { let best = Infinity, bi = -1; for (let i = 0; i < skinned; i++) { const d = (restBody[3 * i] - p[0]) ** 2 + (restBody[3 * i + 1] - p[1]) ** 2 + (restBody[3 * i + 2] - p[2]) ** 2; if (d < best) { best = d; bi = i; } } return bi; };
    // strap vertex sets near their top at the drape
    const sets = {};
    for (const side of ['left', 'right']) { const s = straps[side]; if (!s) continue; const ids = []; for (let v = 0; v < vertexCount; v++) if (pieceOf[v] === `${side}-strap` && Math.hypot(drape[3 * v] * 1000 - s[0], drape[3 * v + 1] * 1000 - s[1], drape[3 * v + 2] * 1000 - s[2]) < 30) ids.push(v); sets[side] = { ids, body: nearestBody(s.map((x) => x / 1000)) }; }
    // garment top vertices: highest y of front piece near x=0 and the back piece top centre
    const topOf = (pred) => { let best = -Infinity, bi = -1; for (let v = 0; v < vertexCount; v++) if (pred(v) && Math.abs(drape[3 * v]) < 0.03 && drape[3 * v + 1] > best) { best = drape[3 * v + 1]; bi = v; } return bi; };
    const frontTop = topOf((v) => pieceOf[v] === project.pieces[0].id), backTop = topOf((v) => metas.find((m) => m.pieceId === pieceOf[v])?.side === 'back' && drape[3 * v + 1] > 1.0);
    const lm = { frontTop: [frontTop, nearestBody([drape[3 * frontTop], drape[3 * frontTop + 1], drape[3 * frontTop + 2]])], backTop: backTop >= 0 ? [backTop, nearestBody([drape[3 * backTop], drape[3 * backTop + 1], drape[3 * backTop + 2]])] : null };
    const rel = (k, ids, bi) => { let x = 0, y = 0, z = 0; for (const v of ids) { x += frames[k * size + 3 * v]; y += frames[k * size + 3 * v + 1]; z += frames[k * size + 3 * v + 2]; } const n = ids.length; return [(x / n - B[3 * bi]) * 1000, (y / n - B[3 * bi + 1]) * 1000, (z / n - B[3 * bi + 2]) * 1000]; };
    const track = { left: [], right: [], frontTop: [], backTop: [] };
    let inside2 = 0, deepest = 0, seamPlayed = 0;
    const stitches = { indices: Uint32Array.from(scene.stitches), ratios: Float32Array.from(scene.stitchRatios) };
    const gapsAt = [];
    steps.forEach((step, k) => {
      walking.skinnedAt(step, B);
      for (const side of ['left', 'right']) if (sets[side]) track[side].push([step, ...rel(k, sets[side].ids, sets[side].body)]);
      track.frontTop.push([step, ...rel(k, [lm.frontTop[0]], lm.frontTop[1])]);
      if (lm.backTop) track.backTop.push([step, ...rel(k, [lm.backTop[0]], lm.backTop[1])]);
      if (step >= walk.clipStartStep && k % 3 === 0) {
        const frame = frames.subarray(k * size, (k + 1) * size), g = signedGaps(frame, B, bodyFaces, 0.03);
        let fr = 0; g.forEach((x) => { if (x < -0.002) fr++; if (-x > deepest) deepest = -x; }); if (fr) inside2++;
        seamPlayed = Math.max(seamPlayed, 1000 * seamGaps(frame, stitches)[1]);
      }
    });
    const first = (arr) => arr.find((r) => r[0] >= walk.clipStartStep) ?? arr[0];
    const drift = (arr) => { const base = first(arr); const played = arr.filter((r) => r[0] >= walk.clipStartStep); return { maxLateral: Math.max(...played.map((r) => Math.abs(Math.abs(r[1]) - Math.abs(base[1])))), maxDown: Math.max(...played.map((r) => base[2] - r[2])), endDown: base[2] - played.at(-1)[2], end: played.at(-1).slice(1).map((x) => +x.toFixed(1)), start: base.slice(1).map((x) => +x.toFixed(1)) }; };
    report.walk = { recordMs: res.walk.recordMs, seamMax: res.walk.seamMax, seamPlayed, framesInside2mmOfSampled: inside2, deepestMm: deepest * 1000, left: sets.left && drift(track.left), right: sets.right && drift(track.right), frontTop: drift(track.frontTop), backTop: lm.backTop && drift(track.backTop) };
    console.log(`walk: ${(res.walk.recordMs / 1000).toFixed(0)} s, seams ${res.walk.seamMax.toFixed(2)} mm (played ${seamPlayed.toFixed(2)}), sampled played frames with cloth >2 mm inside: ${inside2}, deepest ${(deepest * 1000).toFixed(1)} mm`);
    for (const k of ['left', 'right', 'frontTop', 'backTop']) { const d = report.walk[k]; if (d) console.log(`  ${k.padEnd(9)} vs body: start ${JSON.stringify(d.start)} end ${JSON.stringify(d.end)}; lateral drift max ${d.maxLateral.toFixed(1)} mm, drop max ${d.maxDown.toFixed(1)} mm, at end ${d.endDown.toFixed(1)} mm`); }
    // height (y vs its body landmark) through the whole recording, lead-in included, to see whether a drop levels off
    for (const k of ['frontTop', 'backTop']) { const arr = track[k]; if (!arr.length) continue; const pick = [...Array(13).keys()].map((i) => arr[Math.round(i * (arr.length - 1) / 12)]); console.log(`  ${k.padEnd(9)} y over time (step:y mm, clip starts at step ${walk.clipStartStep}): ${pick.map((r) => `${r[0]}:${r[2].toFixed(1)}`).join(' ')}`); }
    // render walk frames
    const t = walk.clip, at = (sec) => { const s = Math.min(walk.request.steps, Math.round(sec * 300)); return s - (s % MOTION_RECORD_STEPS); };
    const cells = [];
    for (const sec of [t.start + 1.0, t.start + 2.0, t.start + 3.0, t.duration]) {
      const step = at(sec), k = steps.indexOf(step); if (k < 0) continue;
      walking.skinnedAt(step, B); const P = frames.slice(k * size, (k + 1) * size);
      cells.push(view(`walk ${sec.toFixed(1)} s front`, P, B, 0, whole), view(`walk ${sec.toFixed(1)} s side`, P, B, 90, whole));
    }
    png = await page.evaluate(draw, { cells, columns: 4, width: 380, height: 520, key: DRAPE_KEY });
    fs.writeFileSync(path.join(out, `${tag}.walk.png`), Buffer.from(png.split(',')[1], 'base64'));
    const cells2 = [];
    for (const sec of [t.start + 1.5, t.duration]) {
      const step = at(sec), k = steps.indexOf(step); if (k < 0) continue;
      walking.skinnedAt(step, B); const P = frames.slice(k * size, (k + 1) * size);
      cells2.push(view(`walk ${sec.toFixed(1)} s front`, P, B, 0, upper), view(`walk ${sec.toFixed(1)} s side`, P, B, 90, upper), view(`walk ${sec.toFixed(1)} s back`, P, B, 180, upper));
    }
    png = await page.evaluate(draw, { cells: cells2, columns: 3, width: 460, height: 560, key: DRAPE_KEY });
    fs.writeFileSync(path.join(out, `${tag}.walk-upper.png`), Buffer.from(png.split(',')[1], 'base64'));
  }
  await context.close();
} finally {
  fs.writeFileSync(path.join(out, `${tag}.json`), JSON.stringify(report, null, 1));
  await browser.close(); server.close();
}
