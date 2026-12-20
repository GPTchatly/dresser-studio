// ONLINE: Dresser's patches as the library's World runs them, in Chrome's WebGPU on this PC's
// GPU. check-patches.mjs runs each patched kernel alone on buffers it packs itself; this check goes through the
// public World API, so it also covers what packs and dispatches them: the step uniforms, the lazily made stall-guard
// and thread resources, the material refresh (threads and hinge weights), the spring and hinge packing. Each patch is run on and off on small
// cloths, and each must change the motion as it should (or leave it exactly alone).
// Stage 4 adds P7 (friction slip on a live World) and P8 (a moving mesh collider: moveMesh and the refit).
// Usage: node scripts/check-world.mjs. Bundles the vendored World with Vite into .build-report/world-check/ (never
// into dist) and writes .build-report/world-check.json. Exits 1 when a check fails.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { chromium } from 'playwright-core';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const bundle = path.join(root, '.build-report/world-check');
await build({ configFile: false, root, logLevel: 'warn', build: {
  outDir: bundle, emptyOutDir: true, minify: false, target: 'es2022',
  lib: { entry: path.join(root, 'scripts/world-check/entry.js'), formats: ['es'], fileName: () => 'world.js' },
} });
fs.copyFileSync(path.join(root, 'vendor/nedo-web-sim/assets/weights/nedo-2026-12-05.fp32.nedw'), path.join(bundle, 'weights.nedw'));

// ---- The page's side: small cloths and one World each. -------------------------------------------------------------
const harness = `
import { createWorld, threadFaces, buildFlatBvh, refitFlatBvh } from './world.js';
const weights = new Uint8Array(await (await fetch('./weights.nedw')).arrayBuffer());
// The learned step size starts at the network's initial scale (float32 at byte 24 of the weights file).
const START_LOG_SCALE = Math.log(new DataView(weights.buffer, weights.byteOffset, weights.byteLength).getFloat32(24, true));
const world = (options = {}) => createWorld({ precision: 'fp32', weights, fixedDt: 1 / 300, gravity: [0, -9.81, 0], ...options });
/** A grid of nx by ny cells of h metres: 'xz' lies flat at the origin's height, 'xy' hangs down from it. */
function sheet(nx, ny, h, plane, [ox, oy, oz], offset = 0) {
  const index = (i, j) => offset + j * (nx + 1) + i;
  const positions = new Float32Array((nx + 1) * (ny + 1) * 3), triangles = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
    const v = 3 * (j * (nx + 1) + i);
    positions.set(plane === 'xz' ? [ox + i * h, oy, oz + j * h] : [ox + i * h, oy - j * h, oz], v);
  }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = index(i, j), b = index(i + 1, j), c = index(i, j + 1), d = index(i + 1, j + 1);
    triangles.push(a, c, b, b, c, d);
  }
  return { positions, triangles, index };
}
const column = (s, i, ny) => Array.from({ length: ny + 1 }, (_, j) => s.index(i, j));
/** The positions with every vertex past x = at (from vertex \`from\` on) turned 90 degrees up about the line x = at. */
function folded(positions, at, from = 0) {
  const out = Float32Array.from(positions);
  for (let v = from; v < out.length / 3; v++) {
    const dx = out[3 * v] - at;
    if (dx > 1e-9) { out[3 * v] = at; out[3 * v + 1] += dx; }
  }
  return out;
}
/** Every vertex of columns 0 to last, held still. */
const held = (s, last, ny) => Array.from({ length: last + 1 }, (_, i) => column(s, i, ny)).flat();
const BENDING_STEPS = 30;
const meanY = (p, ids) => ids.reduce((sum, v) => sum + p[3 * v + 1], 0) / ids.length;
const largestDifference = (a, b) => a.reduce((m, value, i) => Math.max(m, Math.abs(value - b[i])), 0);
async function settle(w, body, steps) { w.step(steps); const positions = await body.readPositions(); const velocities = await body.readVelocities(); return { positions, velocities }; }

window.harness = {
  device: async () => { const a = await navigator.gpu.requestAdapter(); return a.info.description || a.info.vendor; },

  // P6: with the floor above any step size, the guard must fire at every step. The floor itself: before the first step
  // the step size is exactly the initial one, so a floor just above it is met at once and one just below it is not
  // (a floor that did not reach the GPU fails one of the two). Dresser's setting, over more than its 30 steps, must
  // leave a calm cloth alone.
  async stall() {
    const out = { startLogScale: START_LOG_SCALE };
    const runs = [['at every step', 1, 100, [8, 8]], ['just above the start', 1, START_LOG_SCALE + 0.01, [1]], ['just below the start', 1, START_LOG_SCALE - 0.01, [1]],
      ["Dresser's setting", 30, -19.5, [8, 8, 8, 8]], ['off', 0, 0, [8, 8]]];
    for (const [name, steps, floor, batches] of runs) {
      const w = await world(), s = sheet(8, 8, 0.03, 'xz', [0, 1, 0]);
      const body = w.addCloth({ positions: s.positions, triangles: new Uint32Array(s.triangles), pinnedVertices: [s.index(0, 0), s.index(8, 0)], selfContact: false });
      if (steps) w.setStallGuard(steps, floor);
      const counts = [await w.readStallRescues()];
      for (const count of batches) { w.step(count); counts.push(await w.readStallRescues()); }
      out[name] = counts;
      void body; w.dispose();
    }
    return out;
  },

  // P5: a cloth thrown at 20 m/s in still space, with no forces: after one step its speed is the capped one.
  async speed() {
    const out = {};
    for (const [name, limit, frame] of [['capped at 5', 5, [0, 0, 0]], ['off', 0, [0, 0, 0]], ['frame moving along x', 5, [18, 0, 0]], ['frame moving along z', 5, [0, 0, 18]]]) {
      const w = await world({ gravity: [0, 0, 0] }), s = sheet(6, 6, 0.03, 'xz', [0, 1, 0]);
      const velocities = new Float32Array(s.positions.length);
      for (let v = 0; v < velocities.length; v += 3) velocities[v] = 20;
      const body = w.addCloth({ positions: s.positions, triangles: new Uint32Array(s.triangles), initialVelocities: velocities, selfContact: false, material: { dampingRate: 0 } });
      if (limit) w.setSpeedLimit(limit, frame);
      const { velocities: after } = await settle(w, body, 1);
      let fastest = 0, slowest = Infinity, relative = 0;
      for (let v = 0; v < after.length; v += 3) {
        const speed = Math.hypot(after[v], after[v + 1], after[v + 2]);
        fastest = Math.max(fastest, speed); slowest = Math.min(slowest, speed);
        relative = Math.max(relative, Math.hypot(after[v] - frame[0], after[v + 1] - frame[1], after[v + 2] - frame[2]));
      }
      out[name] = { fastest, slowest, relative };
      w.dispose();
    }
    return out;
  },

  // P3: a strip held along its first half; the free half bends down under its weight. Bending damping must reach
  // the solver (the motion changes) and slow the bend, not speed it. Small free cloths like this one, with no
  // self-contact, leave the range NeDO was trained on after about 40 steps (they crumple, with or without the patch),
  // so the comparison is made at 30 steps.
  async damping() {
    const out = {}, kept = {};
    for (const [name, seconds] of [['off', 0], ['0.04 s', 0.04]]) {
      const w = await world(), s = sheet(12, 3, 0.03, 'xz', [0, 1, 0]);
      const body = w.addCloth({ positions: s.positions, triangles: new Uint32Array(s.triangles), pinnedVertices: held(s, 6, 3), selfContact: false, material: { edgeKe: 3e-3 } });
      if (seconds) w.setBendingDamping(seconds);
      const { positions } = await settle(w, body, BENDING_STEPS);
      kept[name] = positions;
      out[name] = { freeEnd: meanY(positions, column(s, 12, 3)) };
      w.dispose();
    }
    out.largestDifference = largestDifference(kept.off, kept['0.04 s']);
    return out;
  },

  // P2: a hanging sheet stretches under its weight; warp and weft threads (warp along the hang) stretch it less.
  // Switching a classic cloth to threads through setMaterial must give the same motion as threads from the start;
  // threads of zero stiffness must leave the classic motion exactly alone.
  async threads() {
    const s = sheet(6, 10, 0.03, 'xy', [0, 1, 0]), triangles = new Uint32Array(s.triangles);
    const faces = threadFaces(s.positions, triangles, new Float32Array(triangles.length / 3));
    const strong = { faces, warp: 2000, weft: 2000, compression: 0.3 }, none = { faces, warp: 0, weft: 0, compression: 0.3 };
    const out = {}, kept = {};
    // 'classic, then threads' switches before the first step (the World packs the threads when it builds the cloth);
    // 'threads from step 30' switches a running cloth (the World repacks them on the material refresh).
    for (const [name, threads, switched, at] of [['classic', null, null, 0], ['threads', strong, null, 0], ['classic, then threads', null, strong, 0], ['threads from step 30', null, strong, 30], ['threads of zero stiffness', none, null, 0]]) {
      const w = await world();
      const body = w.addCloth({ positions: s.positions, triangles, pinnedVertices: Array.from({ length: 7 }, (_, i) => s.index(i, 0)), selfContact: false, material: threads ? { threads } : {} });
      if (at) w.step(at);
      if (switched) body.setMaterial({ threads: switched });
      const { positions } = await settle(w, body, 60 - at);
      kept[name] = positions;
      out[name] = { bottom: meanY(positions, Array.from({ length: 7 }, (_, i) => s.index(i, 10))) };
      w.dispose();
    }
    out.switchedAgainstFromStart = largestDifference(kept['classic, then threads'], kept.threads);
    out.zeroAgainstClassic = largestDifference(kept['threads of zero stiffness'], kept.classic);
    out.laterAgainstClassic = largestDifference(kept['threads from step 30'], kept.classic);
    return out;
  },

  // P4: springs on every vertex of a falling cloth. A lift-only spring below the cloth does nothing; a full spring
  // there pulls it down; a lift-only spring above it lifts it.
  async liftOnly() {
    const out = {}, kept = {};
    for (const [name, target, liftOnly] of [['free', null, false], ['lift-only below', 0.9, true], ['full below', 0.9, false], ['lift-only above', 1.1, true]]) {
      const w = await world(), s = sheet(6, 6, 0.03, 'xz', [0, 1, 0]);
      const body = w.addCloth({ positions: s.positions, triangles: new Uint32Array(s.triangles), selfContact: false });
      if (target !== null) for (let v = 0; v < s.positions.length / 3; v++) w.addSpring({ body, vertexIndex: v, target: [s.positions[3 * v], target, s.positions[3 * v + 2]], stiffness: 5, liftOnly });
      const { positions } = await settle(w, body, 10);
      kept[name] = positions;
      out[name] = { meanY: meanY(positions, Array.from({ length: positions.length / 3 }, (_, v) => v)) };
      w.dispose();
    }
    out.liftBelowAgainstFree = largestDifference(kept['lift-only below'], kept.free);
    return out;
  },

  // P1, on the strip of P3 at 30 steps: a bending weight per hinge (x20) must change the motion and stiffen the bend,
  // and keep doing so after the material is refreshed (the editor refreshes it on every fabric change). Hinges across a
  // seam: two half strips stitched end to end in still space (no gravity), the free one turned up 90 degrees at the
  // seam. Point stitches carry no bending, so without seam hinges nothing moves; with them the free half unfolds, and
  // further when the seam hinges alone weigh 20 times as much.
  async hinges() {
    const out = {}, kept = {};
    const half = BENDING_STEPS / 2;
    for (const [name, scale, refreshed] of [['weight 1', null, false], ['weight 20', 20, false], ['weight 20, material refreshed', 20, true]]) {
      const w = await world(), s = sheet(12, 3, 0.03, 'xz', [0, 1, 0]);
      const body = w.addCloth({ positions: s.positions, triangles: new Uint32Array(s.triangles), pinnedVertices: held(s, 6, 3), selfContact: false, material: { edgeKe: 3e-3 },
        ...(scale ? { hingeWeightScale: (list) => new Float32Array(list.length / 4).fill(scale) } : {}) });
      if (refreshed) { w.step(half); body.setMaterial({ edgeKe: 3e-3 }); }
      const { positions } = await settle(w, body, refreshed ? BENDING_STEPS - half : BENDING_STEPS);
      kept[name] = positions;
      // How far the free half's middle lies below the chord from the hold line to its end: a soft half kinks at the
      // hold line and falls flat; a stiff one swings down straight (its end then falls faster, as a rod pivoting at one end).
      const hold = meanY(positions, column(s, 6, 3)), end = meanY(positions, column(s, 12, 3));
      out[name] = { freeEnd: end, sag: (hold + end) / 2 - meanY(positions, column(s, 9, 3)) };
      w.dispose();
    }
    out.weightDifference = largestDifference(kept['weight 1'], kept['weight 20']);
    out.refreshedAgainstKept = largestDifference(kept['weight 20, material refreshed'], kept['weight 20']);
    for (const [name, sewnHinges, seamScale] of [['seam without hinges', false, 1], ['seam with hinges', true, 1], ['seam hinges weighing 20', true, 20]]) {
      const left = sheet(6, 3, 0.03, 'xz', [0, 1, 0]), right = sheet(6, 3, 0.03, 'xz', [0.18, 1, 0], 7 * 4);
      const positions = new Float32Array([...left.positions, ...right.positions]), triangles = new Uint32Array([...left.triangles, ...right.triangles]);
      const extra = [];
      // Across each seam segment: the left triangle's far corner, the right one's, then the left piece's seam edge.
      for (let j = 0; j < 3; j++) extra.push(left.index(5, j + 1), right.index(1, j), left.index(6, j), left.index(6, j + 1));
      const w = await world({ gravity: [0, 0, 0] });
      // The seam hinges come last in the library's hinge list.
      const seamWeights = (list) => { const scale = new Float32Array(list.length / 4).fill(1); scale.fill(seamScale, scale.length - extra.length / 4); return scale; };
      const body = w.addCloth({ positions, triangles, initialPositions: folded(positions, 0.18, 28), pinnedVertices: held(left, 6, 3), selfContact: false, material: { edgeKe: 3e-3 },
        ...(sewnHinges ? { extraHinges: new Uint32Array(extra), hingeWeightScale: seamWeights } : {}) });
      for (let j = 0; j <= 3; j++) w.addStitch({ bodyA: body, vertexA: left.index(6, j), bodyB: body, edgeVertexB0: right.index(0, j), edgeVertexB1: right.index(0, j), ratio: 0, stiffness: 1e4 });
      const result = await settle(w, body, BENDING_STEPS);
      out[name] = { freeEnd: meanY(result.positions, column(right, 6, 3)) };
      w.dispose();
    }
    return out;
  },

  // Stage 4. P7: a cloth on a floor that gravity tilts (1 m/s² sideways, well within its friction) creeps at up to
  // about half the friction slip speed. The slip set on a live World must act as the one it was made with.
  async frictionSlip() {
    const out = {}, kept = {};
    for (const [name, made, live] of [['made with 0.01', 0.01, null], ['made with 0.0003', 0.0003, null], ['made with 0.01, set to 0.0003', 0.01, 0.0003]]) {
      const w = await world({ gravity: [1, -9.81, 0], contact: { frictionEps: made } }), s = sheet(4, 4, 0.03, 'xz', [-0.06, 1.004, -0.06]);
      w.addCollider({ type: 'trimesh', positions: FLOOR(0), indices: FLOOR_TRIANGLES, friction: 1.5 });
      const body = w.addCloth({ positions: s.positions, triangles: new Uint32Array(s.triangles), selfContact: false });
      if (live) w.setFrictionSlip(live);
      const { positions } = await settle(w, body, 90);
      kept[name] = positions;
      out[name] = { crept: meanX(positions) - meanX(s.positions) };
      if (live) { try { w.setFrictionSlip(0); out.zeroRefused = false; } catch { out.zeroRefused = true; } }
      w.dispose();
    }
    out.liveAgainstMade = largestDifference(kept['made with 0.01, set to 0.0003'], kept['made with 0.0003']);
    out.slipDifference = largestDifference(kept['made with 0.01'], kept['made with 0.0003']);
    return out;
  },

  // P8: a cloth lying on a floor that is carried along x at 0.1 m/s for 60 steps. A mesh moved with moveMesh must
  // carry the cloth as the same floor moved rigidly (setTransform) does; moved without its motion it carries
  // nothing (friction then holds the cloth still in the room, which was the library's behaviour for a deforming
  // mesh); moved in place it changes nothing.
  async movingMesh() {
    const out = {}, kept = {}, speed = 0.1, dt = 1 / 300;
    for (const name of ['rigid', 'moveMesh', 'moveMesh without its motion', 'still', 'moveMesh in place']) {
      const w = await world(), s = sheet(4, 4, 0.03, 'xz', [-0.06, 1.004, -0.06]);
      const floor = w.addCollider({ type: 'trimesh', positions: FLOOR(0), indices: FLOOR_TRIANGLES, friction: 1.5 });
      const body = w.addCloth({ positions: s.positions, triangles: new Uint32Array(s.triangles), selfContact: false });
      w.step(30);
      const start = await body.readPositions();
      for (let k = 0; k < 60; k++) {
        const before = speed * dt * k, after = speed * dt * (k + 1);
        if (name === 'rigid') floor.setTransform([after, 0, 0]);
        else if (name === 'moveMesh') floor.moveMesh(FLOOR(after), FLOOR(before));
        else if (name === 'moveMesh without its motion') floor.moveMesh(FLOOR(after));
        else if (name === 'moveMesh in place') floor.moveMesh(FLOOR(0), FLOOR(0));
        w.step(1);
      }
      const end = await body.readPositions();
      kept[name] = end;
      out[name] = { carried: meanX(end) - meanX(start), floorTravel: speed * dt * 60 };
      w.dispose();
    }
    out.meshAgainstRigid = largestDifference(kept.moveMesh, kept.rigid);
    out.inPlaceAgainstStill = largestDifference(kept['moveMesh in place'], kept.still);
    return out;
  },

  // P8: refitting a tree in place. Unmoved, it is the build bit for bit; moved, every box holds what it should, the
  // vertex records are a fresh build's (positions, pseudo-normals) plus the motion; a refused refit writes nothing.
  refit() {
    const s = sheet(9, 7, 0.05, 'xz', [-0.2, 1, -0.2]), indices = new Uint32Array(s.triangles), out = {};
    const bytes = (a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const same = (a, b) => a.length === b.length && bytes(a).every((value, i) => value === bytes(b)[i]);
    const built = buildFlatBvh(s.positions, indices), again = buildFlatBvh(s.positions, indices);
    refitFlatBvh(again, s.positions, indices);
    out.unmovedIsBuild = same(built.nodes, again.nodes) && same(built.vertPosNorm, again.vertPosNorm) && built.nodeCount > 7;
    const moved = Float32Array.from(s.positions, (value, i) => value + (i % 3 === 1 ? 0.05 * Math.sin(i * 0.7) : 0.02 * Math.cos(i * 1.3)));
    const motion = Float32Array.from(moved, (value, i) => value - s.positions[i]);
    refitFlatBvh(again, moved, indices, motion);
    const links = new Uint32Array(again.nodes.buffer, again.nodes.byteOffset, again.nodeCount * 8), n = again.nodes;
    const inside = (o, x, y, z) => n[o] <= x && x <= n[o + 4] && n[o + 1] <= y && y <= n[o + 5] && n[o + 2] <= z && z <= n[o + 6];
    let boxes = true;
    for (let id = 0; id < again.nodeCount; id++) {
      const o = id * 8, right = links[o + 7];
      if (right & 0x80000000) {
        for (let t = links[o + 3]; t < links[o + 3] + (right & 0x7fffffff); t++) for (let k = 0; k < 3; k++) {
          const p = again.orderedTris[t * 4 + k] * 3;
          boxes &&= inside(o, moved[p], moved[p + 1], moved[p + 2]);
        }
      } else {
        for (const child of [links[o + 3] * 8, right * 8]) boxes &&= inside(o, n[child], n[child + 1], n[child + 2]) && inside(o, n[child + 4], n[child + 5], n[child + 6]);
      }
    }
    out.boxesHold = boxes;
    const fresh = buildFlatBvh(moved, indices);
    let records = true;
    for (let v = 0; v < again.vertCount; v++) {
      for (let k = 0; k < 8; k++) records &&= Object.is(again.vertPosNorm[v * 12 + k], fresh.vertPosNorm[v * 12 + k]);
      for (let k = 0; k < 3; k++) records &&= again.vertPosNorm[v * 12 + 8 + k] === Math.fround(motion[v * 3 + k]);
    }
    out.recordsAreFresh = records && fresh.vertPosNorm.every((value, i) => i % 12 < 8 || value === 0);
    const before = Float32Array.from(again.nodes), beforeRecords = Float32Array.from(again.vertPosNorm);
    let refused = false;
    try { refitFlatBvh(again, moved.map((value, i) => (i === 40 ? NaN : value)), indices); } catch { refused = true; }
    out.refusedWritesNothing = refused && same(before, again.nodes) && same(beforeRecords, again.vertPosNorm);
    return out;
  },
};
/** A 2 m square floor at height 1, facing up, moved dx along x. */
const FLOOR = (dx) => Float32Array.from([-1 + dx, 1, -1, -1 + dx, 1, 1, 1 + dx, 1, 1, 1 + dx, 1, -1]);
const FLOOR_TRIANGLES = new Uint32Array([0, 1, 2, 0, 2, 3]);
const meanX = (p) => { let sum = 0; for (let i = 0; i < p.length; i += 3) sum += p[i]; return sum / (p.length / 3); };
`;
fs.writeFileSync(path.join(bundle, 'harness.js'), harness);

const types = { '.js': 'text/javascript', '.html': 'text/html', '.nedw': 'application/octet-stream' };
const server = http.createServer((request, response) => {
  const name = new URL(request.url, 'http://x').pathname.replace(/^\/+/, '') || 'index.html';
  if (name === 'index.html') { response.writeHead(200, { 'content-type': 'text/html' }); response.end('<!doctype html><title>world check</title><script type="module" src="./harness.js"></script>'); return; }
  const file = path.join(bundle, name);
  if (!file.startsWith(bundle) || !fs.existsSync(file)) { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(response);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} — ${detail}`); };
const mm = (metres) => `${(metres * 1000).toFixed(3)} mm`;
const MOVED = 0.5e-3, CHANGED = 0.1e-3, SAME = 1e-5;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU'] });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => !!window.harness, null, { timeout: 60000 });
  console.log(`GPU: ${await page.evaluate(() => window.harness.device())}`);
  const run = (name) => page.evaluate((scenario) => window.harness[scenario](), name);

  const stall = await run('stall');
  check('P6 the guard runs before every step', stall['at every step'].join() === '0,8,16', `rescues before, after 8 and after 16 steps: ${stall['at every step'].join(', ')}`);
  check('P6 the floor reaches the guard', stall['just above the start'].join() === '0,1' && stall['just below the start'].join() === '0,0', `after one step, floor 0.01 above the initial log scale (${stall.startLogScale.toFixed(3)}): ${stall['just above the start'][1]} rescue; 0.01 below: ${stall['just below the start'][1]}`);
  check("P6 Dresser's setting leaves a calm cloth alone over 32 steps", stall["Dresser's setting"].join() === '0,0,0,0,0', `rescues: ${stall["Dresser's setting"].join(', ')}`);
  check('P6 off by default', stall.off.join() === '0,0,0', `rescues: ${stall.off.join(', ')}`);

  const speed = await run('speed');
  const near = (value, target, share) => Math.abs(value - target) <= share * target;
  check('P5 the speed is capped', near(speed['capped at 5'].fastest, 5, 0.01) && near(speed['capped at 5'].slowest, 5, 0.01), `after one step ${speed['capped at 5'].slowest.toFixed(4)}–${speed['capped at 5'].fastest.toFixed(4)} m/s (thrown at 20, cap 5)`);
  check('P5 off by default', near(speed.off.fastest, 20, 0.01) && near(speed.off.slowest, 20, 0.01), `${speed.off.slowest.toFixed(4)}–${speed.off.fastest.toFixed(4)} m/s`);
  check('P5 a moving frame: speed within the cap of it is kept', near(speed['frame moving along x'].fastest, 20, 0.01) && near(speed['frame moving along x'].slowest, 20, 0.01), `${speed['frame moving along x'].slowest.toFixed(4)}–${speed['frame moving along x'].fastest.toFixed(4)} m/s, ${speed['frame moving along x'].relative.toFixed(4)} m/s relative to a frame at 18 m/s along x`);
  check('P5 a moving frame: the speed relative to it is capped', near(speed['frame moving along z'].relative, 5, 0.01), `${speed['frame moving along z'].relative.toFixed(4)} m/s relative to a frame at 18 m/s along z`);

  const damping = await run('damping');
  check('P3 bending damping reaches the solver', damping.largestDifference > CHANGED, `largest difference with and without it ${mm(damping.largestDifference)} after 30 steps`);
  check('P3 bending damping does not speed the bend', damping['0.04 s'].freeEnd >= damping.off.freeEnd, `free half's edge at ${mm(damping.off.freeEnd)} without, ${mm(damping['0.04 s'].freeEnd)} with 0.04 s`);

  const threads = await run('threads');
  check('P2 threads stretch the hanging sheet less', threads.threads.bottom - threads.classic.bottom > MOVED, `bottom edge ${mm(threads.classic.bottom)} classic, ${mm(threads.threads.bottom)} with threads`);
  check('P2 threads set through setMaterial act as threads from the start', threads.switchedAgainstFromStart <= SAME, `largest difference ${mm(threads.switchedAgainstFromStart)}`);
  check('P2 threads set on a running cloth take effect', threads.laterAgainstClassic > CHANGED && threads['threads from step 30'].bottom > threads.classic.bottom, `largest difference from classic ${mm(threads.laterAgainstClassic)}; bottom edge ${mm(threads['threads from step 30'].bottom)} (classic ${mm(threads.classic.bottom)})`);
  check('P2 threads of zero stiffness change nothing', threads.zeroAgainstClassic <= SAME, `largest difference ${mm(threads.zeroAgainstClassic)}`);

  const lift = await run('liftOnly');
  check('P4 a lift-only spring below the cloth does nothing', lift.liftBelowAgainstFree <= SAME, `largest difference from the free fall ${mm(lift.liftBelowAgainstFree)}`);
  check('P4 a full spring below pulls the cloth down', lift.free.meanY - lift['full below'].meanY > MOVED, `mean height ${mm(lift.free.meanY)} free, ${mm(lift['full below'].meanY)} pulled`);
  check('P4 a lift-only spring above lifts the cloth', lift['lift-only above'].meanY - lift.free.meanY > MOVED, `mean height ${mm(lift.free.meanY)} free, ${mm(lift['lift-only above'].meanY)} lifted`);

  const hinges = await run('hinges');
  check('P1 a bending weight per hinge reaches the solver', hinges.weightDifference > CHANGED, `largest difference between weights 1 and 20 ${mm(hinges.weightDifference)} after 30 steps`);
  check('P1 a heavier weight per hinge keeps the bend straighter', hinges['weight 1'].sag - hinges['weight 20'].sag > MOVED, `the free half's middle ${mm(hinges['weight 1'].sag)} below its chord at weight 1, ${mm(hinges['weight 20'].sag)} at weight 20`);
  check('P1 the weights per hinge survive a material refresh', hinges.refreshedAgainstKept <= SAME, `largest difference from weight 20 throughout ${mm(hinges.refreshedAgainstKept)}`);
  check('P1 without seam hinges a folded seam stays folded', Math.abs(hinges['seam without hinges'].freeEnd - 1.18) <= CHANGED, `free half's edge at ${mm(hinges['seam without hinges'].freeEnd)} (it starts at 1180 mm; the stitches alone move it less than 0.1 mm)`);
  check('P1 hinges across a sewn seam unfold it', 1.18 - hinges['seam with hinges'].freeEnd > MOVED, `free half's edge at ${mm(hinges['seam with hinges'].freeEnd)} with seam hinges (flat is 1000 mm)`);
  check('P1 heavier seam hinges unfold it further', hinges['seam with hinges'].freeEnd - hinges['seam hinges weighing 20'].freeEnd > MOVED, `free half's edge at ${mm(hinges['seam with hinges'].freeEnd)} at weight 1, ${mm(hinges['seam hinges weighing 20'].freeEnd)} at weight 20`);

  // Stage 4: the walk's patches.
  const slip = await run('frictionSlip');
  const crept = (name) => mm(slip[name].crept);
  check('P7 a smaller friction slip lets the cloth creep less', slip['made with 0.01'].crept - slip['made with 0.0003'].crept > MOVED, `crept ${crept('made with 0.01')} at 0.01, ${crept('made with 0.0003')} at 0.0003 (90 steps, pulled sideways at 1 m/s²)`);
  check('P7 a friction slip set on a live World acts as the one it was made with', slip.liveAgainstMade <= SAME, `largest difference ${mm(slip.liveAgainstMade)}`);
  check('P7 a friction slip of 0 is refused', slip.zeroRefused === true, slip.zeroRefused ? 'refused' : 'accepted');

  const moving = await run('movingMesh');
  const travel = moving.rigid.floorTravel, carried = (name) => mm(moving[name].carried);
  check('P8 a floor moved rigidly carries the cloth on it', moving.rigid.carried >= 0.8 * travel, `carried ${carried('rigid')} of the floor's ${mm(travel)}`);
  check('P8 a mesh moved with moveMesh carries the cloth as the rigid move does', moving.meshAgainstRigid <= CHANGED, `carried ${carried('moveMesh')}; largest difference from the rigid move ${mm(moving.meshAgainstRigid)}`);
  check('P8 moved without its motion, the mesh slides under the cloth', moving['moveMesh without its motion'].carried <= 0.2 * travel, `carried ${carried('moveMesh without its motion')} of ${mm(travel)}`);
  check('P8 a mesh moved in place changes nothing', moving.inPlaceAgainstStill <= SAME, `largest difference from a still floor ${mm(moving.inPlaceAgainstStill)}`);

  const refit = await run('refit');
  check('P8 refitting an unmoved tree gives the build bit for bit', refit.unmovedIsBuild, refit.unmovedIsBuild ? 'identical' : 'different');
  check('P8 after a move every box holds its triangles and its children', refit.boxesHold, refit.boxesHold ? 'all hold' : 'a box misses a vertex or a child');
  check('P8 after a move the vertex records are a fresh build\'s, plus the motion', refit.recordsAreFresh, refit.recordsAreFresh ? 'positions and pseudo-normals bit for bit, motion as given' : 'different');
  check('P8 a refused refit leaves the tree as it was', refit.refusedWritesNothing, refit.refusedWritesNothing ? 'refused, nothing written' : 'written or not refused');

  check('no page errors', errors.length === 0, errors.join(' | ') || 'none');
  fs.writeFileSync(path.join(root, '.build-report/world-check.json'), `${JSON.stringify({ when: new Date().toISOString(), results, raw: { stall, speed, damping, threads, lift, hinges, slip, moving, refit } }, null, 1)}\n`);
} finally {
  await browser.close();
  server.close();
}
const failed = results.filter((result) => !result.ok).length;
console.log(`check-world: ${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
