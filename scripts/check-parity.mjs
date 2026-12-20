// ONLINE: whole garments, the browser engine (every patch on) against the local CUDA engine.
// For each pattern file it loads the pattern into the built editor in Chrome, presses Simulate and keeps the scene the
// editor sends to its engine. That scene is draped in the browser's sim worker and by a local CUDA NeDO server, with
// the same step requests (8 fixed steps each, in still air) until both report `settled`, then for two simulated seconds
// more. It compares the results with the Stage 3 acceptance measures and draws them side by side.
//
// Usage (the built site, the test build, and a scratch CUDA server, never the user's own on 4173):
//   npm run build && node scripts/build-tests.mjs
//   node scripts/check-parity.mjs --cuda http://127.0.0.1:4176 name=path/to/pattern.dresser.json[:woven] ...
// `:woven` drapes the pattern with "Woven / knit" physics (fabric.physics = textile). Pattern files are read, never
// written. `--repeat` drapes each garment a second time on CUDA, to show how far two CUDA drapes of one scene differ.
// Writes .build-report/parity/: report.json, <name>.png (front, side and back, browser above, CUDA below) and
// <name>.<engine>.f32 and <name>.<engine>.end.f32 (float32 positions when settled and two seconds later), and
// <name>.scene.json (the editor's scene).
import fs from 'node:fs';
import path from 'node:path';
import { register } from 'node:module';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from './serve-dist.mjs';

register('../tests/offline-loader.mjs', import.meta.url);
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, '.build-report/parity');
fs.mkdirSync(out, { recursive: true });
const build = (file) => import(new URL(`../.test-build/src/${file}`, import.meta.url).href);
const { parseProject } = await build('project/project.js');
const mannequin = await build('mannequin/mannequin.js');
const { prepareCloth, stillAir } = await build('physics/drapeRunner.js');
const { measureEase } = await build('physics/garmentEase.js');
const { measureTrouserDrape } = await build('project/trouserFit.js');
const { garmentOpensLegs } = await build('project/legArrangement.js');

const args = process.argv.slice(2);
const option = (name, fallback) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : fallback; };
const CUDA = option('--cuda', null);
const MAX_SECONDS = Number(option('--max-seconds', '40'));
const AFTER_SECONDS = 2;
const REPEAT = args.includes('--repeat');
const VALUE_OPTIONS = ['--cuda', '--max-seconds'];
const garments = args.filter((arg, index) => arg.includes('=') && !VALUE_OPTIONS.includes(args[index - 1])).map((arg) => {
  const [name, rest] = arg.split(/=(.*)/s);
  const woven = rest.endsWith(':woven');
  return { name, file: woven ? rest.slice(0, -':woven'.length) : rest, woven };
});
if (!garments.length) { console.error('check-parity: name=pattern.dresser.json[:woven] ...'); process.exit(2); }
const worker = fs.readdirSync(path.join(root, 'dist/assets')).find((name) => /^sim-worker-.*\.js$/.test(name));
if (!worker) { console.error('check-parity: dist has no sim worker; run npm run build first.'); process.exit(2); }
const assets = mannequin.parseMannequinAssets(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8')));
const report = { started: new Date().toISOString(), cuda: CUDA, maxSeconds: MAX_SECONDS, garments: [] };
const log = (...parts) => console.log(new Date().toISOString().slice(11, 19), ...parts);

// ---- Geometry -------------------------------------------------------------------------------------------------------
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => Math.hypot(a[0], a[1], a[2]);
const at = (p, i) => [p[3 * i], p[3 * i + 1], p[3 * i + 2]];

/** Closest point on triangle abc to p (Ericson), with the feature it lies on: 'f', or 'e' + edge (0 ab, 1 bc, 2 ca), or 'v' + corner. */
function closest(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return [a, 'v0'];
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return [b, 'v1'];
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return [[a[0] + v * ab[0], a[1] + v * ab[1], a[2] + v * ab[2]], 'e0']; }
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return [c, 'v2'];
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return [[a[0] + w * ac[0], a[1] + w * ac[1], a[2] + w * ac[2]], 'e2']; }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { const w = (d4 - d3) / (d4 - d3 + (d5 - d6)); return [[b[0] + w * (c[0] - b[0]), b[1] + w * (c[1] - b[1]), b[2] + w * (c[2] - b[2])], 'e1']; }
  const denom = 1 / (va + vb + vc), v = vb * denom, w = vc * denom;
  return [[a[0] + ab[0] * v + ac[0] * w, a[1] + ab[1] * v + ac[1] * w, a[2] + ab[2] * v + ac[2] * w], 'f'];
}

/** A uniform grid of a triangle mesh, for nearest-surface queries. */
function meshIndex(positions, triangles, cell) {
  const count = triangles.length / 3, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], positions[i + k]); hi[k] = Math.max(hi[k], positions[i + k]); }
  const size = [0, 1, 2].map((k) => Math.max(1, Math.ceil((hi[k] - lo[k]) / cell) + 1));
  const cells = new Map();
  const key = (x, y, z) => (x * size[1] + y) * size[2] + z;
  const clamp = (value, k) => Math.min(size[k] - 1, Math.max(0, Math.floor((value - lo[k]) / cell)));
  for (let t = 0; t < count; t++) {
    const corners = [0, 1, 2].map((j) => at(positions, triangles[3 * t + j]));
    const from = [0, 1, 2].map((k) => clamp(Math.min(...corners.map((c) => c[k])), k)), to = [0, 1, 2].map((k) => clamp(Math.max(...corners.map((c) => c[k])), k));
    for (let x = from[0]; x <= to[0]; x++) for (let y = from[1]; y <= to[1]; y++) for (let z = from[2]; z <= to[2]; z++) {
      const list = cells.get(key(x, y, z)); if (list) list.push(t); else cells.set(key(x, y, z), [t]);
    }
  }
  /** The nearest point within `reach` metres: { distance, triangle, point, feature }, or null. */
  return (p, reach) => {
    const centre = [0, 1, 2].map((k) => Math.floor((p[k] - lo[k]) / cell));
    let best = null;
    const seen = new Set();
    for (let ring = 0; ring * cell <= reach + cell; ring++) {
      if (best && best.distance < (ring - 1) * cell) break;
      for (let x = centre[0] - ring; x <= centre[0] + ring; x++) for (let y = centre[1] - ring; y <= centre[1] + ring; y++) for (let z = centre[2] - ring; z <= centre[2] + ring; z++) {
        if (Math.max(Math.abs(x - centre[0]), Math.abs(y - centre[1]), Math.abs(z - centre[2])) !== ring) continue;
        if (x < 0 || y < 0 || z < 0 || x >= size[0] || y >= size[1] || z >= size[2]) continue;
        for (const t of cells.get(key(x, y, z)) ?? []) {
          if (seen.has(t)) continue; seen.add(t);
          const [point, feature] = closest(p, at(positions, triangles[3 * t]), at(positions, triangles[3 * t + 1]), at(positions, triangles[3 * t + 2]));
          const distance = norm(sub(p, point));
          if (distance <= reach && (!best || distance < best.distance)) best = { distance, triangle: t, point, feature };
        }
      }
    }
    return best;
  };
}

/** Signed distance to a body mesh with angle-weighted pseudo-normals (negative inside), for points within `reach`. */
function bodySide(positions, triangles) {
  const count = triangles.length / 3, faceNormal = [], vertexNormal = new Float64Array(positions.length), edgeNormal = new Map();
  const edgeKey = (u, v) => (u < v ? `${u},${v}` : `${v},${u}`);
  for (let t = 0; t < count; t++) {
    const ids = [0, 1, 2].map((j) => triangles[3 * t + j]), [a, b, c] = ids.map((i) => at(positions, i));
    const n = cross(sub(b, a), sub(c, a)), length = norm(n) || 1, unit = n.map((value) => value / length);
    faceNormal.push(unit);
    ids.forEach((id, j) => {
      const here = [a, b, c][j], u = sub([a, b, c][(j + 1) % 3], here), w = sub([a, b, c][(j + 2) % 3], here);
      const angle = Math.acos(Math.max(-1, Math.min(1, dot(u, w) / ((norm(u) * norm(w)) || 1))));
      for (let k = 0; k < 3; k++) vertexNormal[3 * id + k] += angle * unit[k];
    });
    for (let j = 0; j < 3; j++) {
      const k = edgeKey(ids[j], ids[(j + 1) % 3]), sum = edgeNormal.get(k) ?? [0, 0, 0];
      edgeNormal.set(k, [sum[0] + unit[0], sum[1] + unit[1], sum[2] + unit[2]]);
    }
  }
  const nearest = meshIndex(positions, triangles, 0.02);
  return (p, reach = 0.05) => {
    const hit = nearest(p, reach);
    if (!hit) return null;
    const ids = [0, 1, 2].map((j) => triangles[3 * hit.triangle + j]);
    const normal = hit.feature === 'f' ? faceNormal[hit.triangle]
      : hit.feature[0] === 'v' ? at(vertexNormal, ids[Number(hit.feature[1])])
        : edgeNormal.get(edgeKey(ids[Number(hit.feature[1])], ids[(Number(hit.feature[1]) + 1) % 3]));
    return dot(sub(p, hit.point), normal) < 0 ? -hit.distance : hit.distance;
  };
}

/** Each vertex's share of the flat pattern's area (a third of each triangle round it). */
function vertexAreas(rest, triangles) {
  const area = new Float64Array(rest.length / 3);
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((j) => at(rest, triangles[t + j]));
    const share = norm(cross(sub(b, a), sub(c, a))) / 6;
    for (let j = 0; j < 3; j++) area[triangles[t + j]] += share;
  }
  return area;
}

/** The area-weighted share of one drape's surface within `limit` of the other's, and its 95th percentile distance. */
function surfaceAgreement(from, to, triangles, areas, limit = 0.01) {
  const nearest = meshIndex(to, triangles, 0.01), distances = [];
  let within = 0, total = 0;
  for (let v = 0; v < from.length / 3; v++) {
    const hit = nearest(at(from, v), 0.1), distance = hit ? hit.distance : 0.1;
    distances.push([distance, areas[v]]); total += areas[v]; if (distance <= limit) within += areas[v];
  }
  distances.sort((a, b) => a[0] - b[0]);
  let running = 0, p95 = distances.at(-1)?.[0] ?? 0;
  for (const [distance, weight] of distances) { running += weight; if (running >= 0.95 * total) { p95 = distance; break; } }
  return { within: within / total, p95Mm: p95 * 1000 };
}

function seamGaps(positions, stitches, ratios) {
  let max = 0, sum = 0;
  for (let s = 0; s < ratios.length; s++) {
    const a = at(positions, stitches[3 * s]), b0 = at(positions, stitches[3 * s + 1]), b1 = at(positions, stitches[3 * s + 2]), r = ratios[s];
    const gap = norm(sub(a, [b0[0] + r * (b1[0] - b0[0]), b0[1] + r * (b1[1] - b0[1]), b0[2] + r * (b1[2] - b0[2])])) * 1000;
    max = Math.max(max, gap); sum += gap;
  }
  return { maxMm: max, meanMm: ratios.length ? sum / ratios.length : 0 };
}

// ---- Drapes ---------------------------------------------------------------------------------------------------------
/** Steps a session until it settles, then AFTER_SECONDS more; returns the frames that matter. Runs in Node or the page. */
async function drapeLoop(step, opened, scene, maxSeconds, afterSeconds) {
  const request = { steps: 8, pins: scene.pins, pinTargets: scene.pinTargets, grab: null, fabric: scene.fabric, windStrength: scene.windStrength };
  let frame = opened.frame, settledAt = null, settledPositions = null, movedAfter = 0, trace = [], lastTrace = -1;
  const started = Date.now();
  while (frame.time < maxSeconds + afterSeconds) {
    frame = await step(request);
    if (frame.time - lastTrace >= 0.5) { lastTrace = frame.time; trace.push({ time: frame.time, maxVelocity: frame.maxVelocity, seamGapMm: frame.maxSeamGapMm, phase: frame.assemblyPhase, timedOut: frame.assemblyTimedOut, stallRescues: frame.stallRescues }); }
    for (let i = 0; i < frame.positions.length; i++) if (!Number.isFinite(frame.positions[i])) return { error: 'non-finite state', time: frame.time, trace };
    if (settledAt === null && frame.settled) { settledAt = frame.time; settledPositions = Array.from(frame.positions); }
    if (settledPositions) {
      for (let v = 0; v < settledPositions.length; v += 3) {
        movedAfter = Math.max(movedAfter, Math.hypot(frame.positions[v] - settledPositions[v], frame.positions[v + 1] - settledPositions[v + 1], frame.positions[v + 2] - settledPositions[v + 2]));
      }
      if (frame.time >= settledAt + afterSeconds) break;
    } else if (frame.time >= maxSeconds) break;
  }
  const { positions, ...last } = frame;
  return { settledAt, movedAfterMm: settledPositions ? movedAfter * 1000 : null, wallMs: Date.now() - started, final: last, trace,
    positions: Array.from(settledPositions ?? positions), endPositions: Array.from(positions) };
}

async function drapeOnline(page, scene) {
  return page.evaluate(async ({ workerUrl, scene, maxSeconds, afterSeconds, loopSource }) => {
    const drapeLoop = new Function(`return (${loopSource})`)();
    const sim = new Worker(workerUrl, { type: 'module', name: 'dresser-sim-parity' });
    let next = 1;
    const waiting = new Map();
    sim.onmessage = (event) => { const reply = event.data, entry = waiting.get(reply.id); if (!entry) return; waiting.delete(reply.id); if (reply.ok) entry.resolve(reply.value); else entry.reject(Object.assign(new Error(reply.message), { code: reply.code })); };
    const call = (method, extra = {}) => new Promise((resolve, reject) => { const id = next++; waiting.set(id, { resolve, reject }); sim.postMessage({ id, method, ...extra }); });
    try {
      const health = await call('health');
      const opened = await call('open', { payload: scene });
      const result = await drapeLoop((request) => call('step', { sessionId: opened.sessionId, payload: request }), opened, scene, maxSeconds, afterSeconds);
      await call('close', { sessionId: opened.sessionId });
      return { engine: health.engineIdentity ?? health.device, ...result };
    } catch (error) {
      return { error: `${error.code ?? ''} ${error.message}` };
    } finally { sim.terminate(); }
  }, { workerUrl: `/assets/${worker}`, scene, maxSeconds: MAX_SECONDS, afterSeconds: AFTER_SECONDS, loopSource: drapeLoop.toString() });
}

async function drapeCuda(scene) {
  const api = async (route, method = 'GET', body) => {
    const response = await fetch(`${CUDA}${route}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const value = response.status === 204 ? null : await response.json();
    if (!response.ok) throw new Error(`${response.status} ${value?.error ?? ''}: ${value?.message ?? ''}`);
    return value;
  };
  let sessionId = null;
  try {
    const health = await api('/api/nedo/health');
    const opened = await api('/api/nedo/sessions', 'POST', scene);
    sessionId = opened.sessionId;
    const result = await drapeLoop((request) => api(`/api/nedo/sessions/${encodeURIComponent(sessionId)}/step`, 'POST', request), opened, scene, MAX_SECONDS, AFTER_SECONDS);
    return { engine: `local CUDA NeDO (${health.device ?? 'CUDA'})`, ...result };
  } catch (error) {
    return { error: error.message };
  } finally {
    if (sessionId) await api(`/api/nedo/sessions/${encodeURIComponent(sessionId)}`, 'DELETE').catch(() => undefined);
  }
}

/** Front, side and back views of each drape, browser engine above and CUDA below, in one PNG. Runs in the page. */
async function renderSideBySide(page, scene, rows) {
  return page.evaluate(({ scene, rows }) => {
    const views = { front: (p) => [p[0], p[1], p[2]], side: (p) => [-p[2], p[1], p[0]], back: (p) => [-p[0], p[1], -p[2]] };
    const W = 360, H = 560, canvas = document.createElement('canvas');
    canvas.width = W * 3; canvas.height = H * rows.length + 28 * rows.length;
    const context = canvas.getContext('2d');
    context.fillStyle = '#f4f1ea'; context.fillRect(0, 0, canvas.width, canvas.height);
    // One frame for every panel, on the first drape's cloth.
    const frameOf = (project) => {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const row of rows) for (let v = 0; v < row.positions.length; v += 3) {
        const [x, y] = project([row.positions[v], row.positions[v + 1], row.positions[v + 2]]);
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
      const pad = 0.12 * Math.max(maxX - minX, maxY - minY);
      return [minX - pad, maxX + pad, minY - pad, maxY + pad];
    };
    rows.forEach((row, r) => {
      context.fillStyle = '#222'; context.font = '15px sans-serif';
      context.fillText(row.label, 10, r * (H + 28) + 19);
      Object.values(views).forEach((project, c) => {
        const [minX, maxX, minY, maxY] = frameOf(project);
        const scale = Math.min((W - 20) / (maxX - minX), (H - 20) / (maxY - minY));
        const meshes = [{ positions: scene.body.positions, triangles: scene.body.triangles, color: [176, 172, 168] }, { positions: row.positions, triangles: scene.triangles, color: [196, 92, 58] }];
        // A depth buffer per panel: the nearest surface wins at every pixel (painter's order let the body show through).
        const panelTop = r * (H + 28) + 28, image = context.createImageData(W, H), depth = new Float32Array(W * H).fill(-Infinity);
        for (let i = 0; i < image.data.length; i += 4) { image.data[i] = 244; image.data[i + 1] = 241; image.data[i + 2] = 234; image.data[i + 3] = 255; }
        const pixel = ([x, y, z]) => [10 + (x - minX) * scale, H - 10 - (y - minY) * scale, z];
        for (const mesh of meshes) {
          for (let t = 0; t < mesh.triangles.length; t += 3) {
            const world = [0, 1, 2].map((k) => { const v = mesh.triangles[t + k]; return project([mesh.positions[3 * v], mesh.positions[3 * v + 1], mesh.positions[3 * v + 2]]); });
            const u = world[1].map((value, axis) => value - world[0][axis]), w = world[2].map((value, axis) => value - world[0][axis]);
            const normal = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
            const shade = 0.35 + 0.65 * Math.abs((normal[0] * 0.3 + normal[1] * 0.5 + normal[2] * 0.81) / (Math.hypot(...normal) || 1));
            const color = mesh.color.map((value) => Math.round(value * shade));
            const [a, b, d] = world.map(pixel);
            const area = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
            if (Math.abs(area) < 1e-12) continue;
            const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], d[0]))), x1 = Math.min(W - 1, Math.ceil(Math.max(a[0], b[0], d[0])));
            const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], d[1]))), y1 = Math.min(H - 1, Math.ceil(Math.max(a[1], b[1], d[1])));
            for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
              const cx = px + 0.5, cy = py + 0.5;
              const wa = ((b[0] - cx) * (d[1] - cy) - (b[1] - cy) * (d[0] - cx)) / area;
              const wb = ((d[0] - cx) * (a[1] - cy) - (d[1] - cy) * (a[0] - cx)) / area;
              const wd = 1 - wa - wb;
              if (wa < -1e-6 || wb < -1e-6 || wd < -1e-6) continue;
              const z = wa * a[2] + wb * b[2] + wd * d[2], at = py * W + px;
              if (z <= depth[at]) continue;
              depth[at] = z; image.data[4 * at] = color[0]; image.data[4 * at + 1] = color[1]; image.data[4 * at + 2] = color[2];
            }
          }
        }
        context.putImageData(image, c * W, panelTop);
      });
    });
    return canvas.toDataURL('image/png');
  }, { scene, rows });
}

// ---- The editor's scene ---------------------------------------------------------------------------------------------
async function captureScene(context, origin, text) {
  const page = await context.newPage();
  try {
    await page.addInitScript(() => {
      const Original = window.Worker;
      window.Worker = class extends Original {
        postMessage(message, ...rest) { if (message?.method === 'open' && !window.__parityScene) window.__parityScene = message.payload; return super.postMessage(message, ...rest); }
      };
    });
    await page.goto(`${origin}/`);
    await page.evaluate((value) => { localStorage.clear(); localStorage.setItem('dresser.autosave.v2', value); }, text);
    await page.reload();
    await page.waitForFunction(() => { const button = document.querySelector('[title="Space to simulate or pause NeDO"]'); return button && !button.disabled; }, null, { timeout: 180000 });
    await page.waitForTimeout(1500);
    await page.getByTitle('Space to simulate or pause NeDO').click();
    await page.waitForFunction(() => !!window.__parityScene, null, { timeout: 120000 });
    return await page.evaluate(() => window.__parityScene);
  } finally {
    await page.close();
  }
}

/** The same cloth built in Node with the editor's modules, for the measures that need its pieces and body. */
function nodeCloth(project) {
  const settings = stillAir(project.simulation);
  const geometry = mannequin.createMannequinGeometry(assets, project.body, project.pose, { openLegs: garmentOpensLegs(project.pieces) });
  const collider = mannequin.buildBodyCollider(geometry);
  const cloth = prepareCloth({ pieces: project.pieces, seamLinks: project.seamLinks, fabric: project.fabric, settings, heightCm: project.body.measurements.heightCm, collider, geometry });
  return { geometry, cloth };
}

const sameArray = (a, b, tolerance = 0) => a.length === b.length && a.every((value, i) => Math.abs(value - b[i]) <= tolerance);
const largestDifferenceMm = (a, b) => a.length !== b.length ? null : 1000 * a.reduce((largest, value, i) => Math.max(largest, Math.abs(value - b[i])), 0);

function measure(drape, scene, project, node) {
  if (drape.error) return { error: drape.error };
  const positions = drape.positions;
  const metas = node.cloth.state.pieceMetas;
  const rings = mannequin.getMannequinMetadata(node.geometry).rings;
  const ease = measureEase(metas, positions, ['bustCm', 'waistCm', 'hipsCm'].map((id) => ({ id, label: id, y: rings.get(id).y, bodyCm: rings.get(id).circumference * 100 })));
  let trouser = null;
  try { trouser = measureTrouserDrape(project.pieces, project.seamLinks, metas, positions, node.geometry); } catch { trouser = null; }
  let hem = Infinity;
  for (let v = 1; v < positions.length; v += 3) hem = Math.min(hem, positions[v]);
  const side = bodySide(scene.body.positions, scene.body.triangles);
  let inside = 0, deepest = 0;
  for (let v = 0; v < positions.length / 3; v++) {
    const distance = side(at(positions, v));
    if (distance !== null && distance < 0) { inside++; deepest = Math.min(deepest, distance); }
  }
  return { settledAt: drape.settledAt, movedAfterMm: drape.movedAfterMm, seams: seamGaps(positions, scene.stitches, scene.stitchRatios), hemMm: hem * 1000,
    ease: ease.map(({ id, easeCm, bridged }) => ({ id, easeMm: easeCm === null ? null : easeCm * 10, bridged })),
    trouser, insideBody: inside, deepestInsideMm: deepest * 1000, simulatedSeconds: drape.final?.time, wallSeconds: drape.wallMs / 1000 };
}

// ---- Run ------------------------------------------------------------------------------------------------------------
const server = createServer({ log: () => undefined });
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
try {
  for (const garment of garments) {
    log(`${garment.name}: loading ${path.basename(garment.file)}${garment.woven ? ' as Woven / knit' : ''}`);
    const source = JSON.parse(fs.readFileSync(garment.file, 'utf8'));
    if (garment.woven) source.fabric = { ...source.fabric, physics: 'textile' };
    source.simulation = { ...source.simulation, windStrength: 0 };            // still air, as Drape sizes
    const text = JSON.stringify(source);
    const project = parseProject(text);
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const record = { name: garment.name, file: path.basename(garment.file), woven: garment.woven, quality: project.simulation.quality };
    report.garments.push(record);
    try {
      const scene = await captureScene(context, origin, text);
      const node = nodeCloth(project);
      fs.writeFileSync(path.join(out, `${garment.name}.scene.json`), JSON.stringify(scene));
      record.vertices = scene.positions.length / 3; record.stitches = scene.stitchRatios.length; record.fabric = scene.fabric;
      record.sameAsNode = { rest: sameArray(scene.rest, node.cloth.scene.rest), triangles: sameArray(scene.triangles, node.cloth.scene.triangles),
        stitches: sameArray(scene.stitches, node.cloth.scene.stitches), bodyMm: largestDifferenceMm(scene.body.positions, node.cloth.scene.body.positions),
        positionsMm: largestDifferenceMm(scene.positions, node.cloth.scene.positions) };
      log(`${garment.name}: ${record.vertices} vertices, ${record.stitches} stitches; the editor's scene equals Node's: ${JSON.stringify(record.sameAsNode)}`);
      const page = await context.newPage();
      await page.goto(`${origin}/`);
      log(`${garment.name}: draping in the browser engine`);
      const online = await drapeOnline(page, scene);
      log(`${garment.name}: browser ${online.error ?? `settled at ${online.settledAt?.toFixed(2) ?? 'never'} s, ${(online.wallMs / 1000).toFixed(0)} s wall`}`);
      const cuda = CUDA ? await drapeCuda(scene) : { error: 'no --cuda server given' };
      log(`${garment.name}: CUDA ${cuda.error ?? `settled at ${cuda.settledAt?.toFixed(2) ?? 'never'} s, ${(cuda.wallMs / 1000).toFixed(0)} s wall`}`);
      record.engines = { browser: online.engine, cuda: cuda.engine };
      const save = (engine, drape) => {
        if (drape.error) return;
        fs.writeFileSync(path.join(out, `${garment.name}.${engine}.f32`), Buffer.from(Float32Array.from(drape.positions).buffer));
        fs.writeFileSync(path.join(out, `${garment.name}.${engine}.end.f32`), Buffer.from(Float32Array.from(drape.endPositions).buffer));
      };
      save('browser', online); save('cuda', cuda);
      const again = REPEAT && CUDA && !cuda.error ? await drapeCuda(scene) : null;
      if (again) {
        save('cuda2', again);
        record.cudaAgain = again.error ? { error: again.error } : measure(again, scene, project, node);
        if (!again.error) {
          const areas = vertexAreas(scene.rest, scene.triangles);
          record.cudaAgain.surface = { toFirst: surfaceAgreement(again.positions, cuda.positions, scene.triangles, areas), fromFirst: surfaceAgreement(cuda.positions, again.positions, scene.triangles, areas) };
        }
        log(`${garment.name}: CUDA again ${again.error ?? `settled at ${again.settledAt?.toFixed(2) ?? 'never'} s; against the first: ${JSON.stringify(record.cudaAgain.surface)}`}`);
      }
      record.browser = measure(online, scene, project, node);
      record.cuda = measure(cuda, scene, project, node);
      record.trace = { browser: online.trace, cuda: cuda.trace };
      if (!online.error && !cuda.error) {
        const areas = vertexAreas(scene.rest, scene.triangles);
        const there = surfaceAgreement(online.positions, cuda.positions, scene.triangles, areas), back = surfaceAgreement(cuda.positions, online.positions, scene.triangles, areas);
        record.surface = { browserToCuda: there, cudaToBrowser: back };
        const easeDiff = record.browser.ease.map((reading, i) => ({ id: reading.id, mm: reading.easeMm === null || record.cuda.ease[i].easeMm === null ? null : Math.abs(reading.easeMm - record.cuda.ease[i].easeMm) }));
        record.acceptance = {
          seamGap4mm: record.browser.seams.maxMm <= 4,
          hem10mm: Math.abs(record.browser.hemMm - record.cuda.hemMm) <= 10,
          ease10mm: easeDiff.every((entry) => entry.mm === null || entry.mm <= 10),
          surface95within10mm: there.within >= 0.95 && back.within >= 0.95,
          noneInsideBody: record.browser.insideBody === 0,
          settledStill: online.settledAt !== null && online.movedAfterMm <= 1,
        };
        record.easeDifferenceMm = easeDiff;
        // With --repeat, the bounds the reference itself meets: a second CUDA drape of the same scene is no closer to the
        // first than this, and CUDA's own drapes move this much after they report settled.
        if (record.cudaAgain?.surface) {
          const spread = Math.min(record.cudaAgain.surface.toFirst.within, record.cudaAgain.surface.fromFirst.within);
          const cudaMoved = Math.max(record.cuda.movedAfterMm ?? 0, record.cudaAgain.movedAfterMm ?? 0);
          record.againstReferenceSpread = {
            surfaceAsCloseAsCudaToItself: Math.min(there.within, back.within) >= Math.min(0.95, spread),
            settledNoLessStillThanCuda: online.settledAt !== null && online.movedAfterMm <= Math.max(1, cudaMoved),
            cudaToItself: spread, cudaMovedAfterMm: cudaMoved,
          };
        }
        const png = await renderSideBySide(page, scene, [
          { label: `${garment.name}: browser engine (patches P1-P6), ${online.settledAt === null ? 'not settled' : `settled at ${online.settledAt.toFixed(1)} s`}`, positions: online.positions },
          { label: `${garment.name}: local CUDA engine, ${cuda.settledAt === null ? 'not settled' : `settled at ${cuda.settledAt.toFixed(1)} s`}`, positions: cuda.positions },
        ]);
        fs.writeFileSync(path.join(out, `${garment.name}.png`), Buffer.from(png.split(',')[1], 'base64'));
      }
      await page.close();
      log(`${garment.name}: ${JSON.stringify(record.acceptance ?? { browser: record.browser.error, cuda: record.cuda.error })}${record.againstReferenceSpread ? ` against CUDA's own spread: ${JSON.stringify(record.againstReferenceSpread)}` : ''}`);
    } catch (error) {
      record.error = error.message;
      log(`${garment.name}: failed: ${error.message}`);
    } finally {
      await context.close();
      fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 1)}\n`);
    }
  }
} finally {
  await browser.close();
  server.close();
}
log(`check-parity: report in ${path.relative(root, out)}`);
