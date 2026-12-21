// ONLINE: the walk, recorded in the installed Chrome on this computer's graphics card.
//  A. Through the site's production sim worker (dist/assets/sim-worker-*.js, served with vercel.json's headers): the
//     Sample dress drapes until settled, then its walk is recorded three times on that drape: in full, again (the kept
//     lead-in, item 2), and once cancelled at step 1500. Timing, the wait for the first playable frame (item 3), seams,
//     speeds, finite state, frames arriving as Float32Arrays moved from the worker, the drape restored bit for bit after
//     each walk, and draping going on afterwards.
//  B. The speed items against the walk without them (unless --no-fidelity): the engine service bundled with the items
//     switchable, one drape, five walks from it: the reference (the quality's full iterations throughout and the whole
//     lead-in), the reference again (how far two runs of the same walk differ), item 1 alone, the lead-in's early end
//     alone, and both (as shipped); then a sixth, cancelled at step 1500. After each, the drape is read back from the GPU.
//  C. With --trousers <file.dresser.json> (read, never written): that trouser pattern round the opened legs of the size
//     40 body, draped for 23 s and walked with the trousers stance and NeDO's thigh relief. The room between the thighs
//     is measured at every 5th step after the ease-in, with the engine's own relief code and with a closest-point
//     measure of its own, on the walk's collision body. Unless --no-fidelity, the walk is also recorded from one drape
//     (bundled): the reference twice, at the dress's walking count, and as shipped (the trousers' own walking count).
//  D. With --cuda http://127.0.0.1:<port> (a scratch NeDO server, never 4173 or 4174): the same dress scene draped and
//     the same walk recorded by the local CUDA engine over its HTTP motion API, measured as A's, and compared with A's
//     walk (the acceptance's seams against the CUDA reference) and with B's reference.
// Cloth inside the body is measured as the CUDA walk tests measured it (motion-spike/scripts/motion_spike.py): each cloth
// vertex's signed gap to the closest point of the skinned body, along the contact normal, at every recorded frame.
// Usage: npm run build && npm run build:tests && node scripts/check-walk.mjs [--quality balanced|precise]
//   [--no-dress] [--no-fidelity] [--trousers path] [--male] [--cuda http://127.0.0.1:4176]
// Writes report.json and renders under .build-report/walk-check/ or .build-report/male-walk-check/. Exits 1 when a check fails.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { chromium } from 'playwright-core';
import { createServer } from './serve-dist.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const male = process.argv.includes('--male');
const out = path.join(root, male ? '.build-report/male-walk-check' : '.build-report/walk-check'), bundle = path.join(out, 'bundle');
fs.mkdirSync(out, { recursive: true });
const args = process.argv.slice(2);
const option = (name) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
const quality = option('--quality') ?? 'balanced', trousersFile = option('--trousers'), cudaUrl = option('--cuda');
const doDress = !args.includes('--no-dress'), doFidelity = doDress && !args.includes('--no-fidelity');
if (!['preview', 'balanced', 'precise'].includes(quality)) throw new Error('--quality must be preview, balanced or precise.');
// A scratch CUDA server on this computer only; never the user's own editor servers (4173, 4174).
if (cudaUrl && (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(cudaUrl) || ['4173', '4174'].includes(new URL(cudaUrl).port))) throw new Error('--cuda must be http://127.0.0.1:<port> of a scratch NeDO server, not 4173 or 4174.');
const worker = fs.readdirSync(path.join(root, 'dist/assets')).find((name) => /^sim-worker-.*\.js$/.test(name));
if (!worker) { console.error('check-walk: dist has no sim worker; run npm run build first.'); process.exit(1); }

// ---- The walk the page sends, made by the page's own code (the test build). -----------------------------------------
const { makeNedoFixture } = await import('../tests/nedo-fixtures.mjs');   // also registers the test build's loader
const built = (file) => import(`../.test-build/src/${file}.js`);
const mannequin = await built('mannequin/mannequin');
const motionModule = await built('motion/motion');
const { encodeBase64 } = await built('physics/nedoProtocol');
const engineMotion = await built('engine/motionBody');
const { validateMotion } = await built('engine/validation');
const { ITERATIONS, seamGaps } = await built('engine/drape');
const { MotionBody, skinnedCount, gapTo, LEG_RELIEF_CANDIDATES, LEG_RELIEF_RAMP_STEPS, MOTION_RECORD_STEPS, LEAD_IN_REST_STEPS, LEAD_IN_REST_TOLERANCE } = engineMotion;
const stitchesOf = (scene) => ({ indices: Uint32Array.from(scene.stitches), ratios: Float32Array.from(scene.stitchRatios) });
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
const rig = mannequin.parseMannequinRig(readJson('assets/models/makehuman-female-rig.json'));
const assets = mannequin.parseMannequinAssets(readJson('assets/models/makehuman-female.json'));

function walkOf(geometry, trousers, legRelief) {
  const fitted = mannequin.fitMannequinRig(rig, geometry);
  const clip = motionModule.createMotionClip('walk', fitted, { trousers });
  const sampled = motionModule.sampleMotion(fitted, clip);
  const request = { boneCount: sampled.boneCount, steps: sampled.steps, matrices: encodeBase64(sampled.matrices),
    skinIndices: encodeBase64(rig.skinIndices), skinWeights: encodeBase64(rig.skinWeights), ...(legRelief ? { legRelief } : {}) };
  return { clip, request, clipStartStep: Math.round(clip.start / motionModule.MOTION_STEP_SECONDS) };
}
/**
 * The engine's own walking body for a scene and a walk (NeDO's collision copy of the mannequin, slightly rounded by
 * applyBodyCollisionProxy), the same walk on the mannequin as shown (`visible`: same vertices and triangles, as the CUDA
 * tests measured), the body's surface without the floor, and the lead-in's end.
 */
function motionBodyOf(scene, request, geometry) {
  const positions = Float32Array.from(scene.body.positions), triangles = Uint32Array.from(scene.body.triangles);
  const skinned = skinnedCount(positions), valid = validateMotion(request, skinned);
  const body = new MotionBody(valid, { positions, triangles }, skinned, scene.quality);
  const shown = Float32Array.from(positions);
  shown.set(geometry.getAttribute('position').array.subarray(0, 3 * skinned));
  const visible = new MotionBody(valid, { positions: shown, triangles }, skinned, scene.quality);
  const surface = [];
  for (let f = 0; f < triangles.length; f += 3) if (triangles[f] < skinned && triangles[f + 1] < skinned && triangles[f + 2] < skinned) surface.push(triangles[f], triangles[f + 1], triangles[f + 2]);
  const still = body.stillStretch();
  return { body, visible, faces: Uint32Array.from(surface), still, leadInEnd: still ? still[1] - (still[1] % MOTION_RECORD_STEPS) : null };
}

// ---- Cloth inside the body. ----------------------------------------------------------------------------------------
const hit = { x: 0, y: 0, z: 0, u: 0, v: 0, w: 0 };
/** Closest point of triangle abc to p (Ericson, Real-Time Collision Detection 5.1.5), with its barycentrics, into `hit`. */
function closestPoint(ax, ay, az, bx, by, bz, cx, cy, cz, px, py, pz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az, acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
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
  const denominator = 1 / (va + vb + vc), v = vb * denominator, w = vc * denominator;
  return set(1 - v - w, v, w);
}
/** Each cloth vertex's signed gap (m, positive outside) to a body surface, along the contact normal; Infinity past `reach`. */
function signedGaps(cloth, body, faces, reach = 0.03) {
  const normals = new Float64Array(body.length);
  for (let f = 0; f < faces.length; f += 3) {
    const a = 3 * faces[f], b = 3 * faces[f + 1], c = 3 * faces[f + 2];
    const ux = body[b] - body[a], uy = body[b + 1] - body[a + 1], uz = body[b + 2] - body[a + 2], vx = body[c] - body[a], vy = body[c + 1] - body[a + 1], vz = body[c + 2] - body[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) { normals[v] += nx; normals[v + 1] += ny; normals[v + 2] += nz; }
  }
  const cell = (x) => Math.floor(x / reach) + 512, key = (i, j, k) => (i * 1024 + j) * 1024 + k, grid = new Map();
  for (let f = 0; f < faces.length / 3; f++) {
    const corners = [3 * faces[3 * f], 3 * faces[3 * f + 1], 3 * faces[3 * f + 2]];
    const lo = [0, 1, 2].map((d) => cell(Math.min(...corners.map((c) => body[c + d])))), hi = [0, 1, 2].map((d) => cell(Math.max(...corners.map((c) => body[c + d]))));
    for (let i = lo[0]; i <= hi[0]; i++) for (let j = lo[1]; j <= hi[1]; j++) for (let k = lo[2]; k <= hi[2]; k++) {
      const list = grid.get(key(i, j, k)); if (list) list.push(f); else grid.set(key(i, j, k), [f]);
    }
  }
  const gaps = new Float64Array(cloth.length / 3).fill(Infinity), seen = new Int32Array(faces.length / 3).fill(-1);
  for (let q = 0; q < cloth.length / 3; q++) {
    const px = cloth[3 * q], py = cloth[3 * q + 1], pz = cloth[3 * q + 2], ci = cell(px), cj = cell(py), ck = cell(pz);
    let best = reach * reach, found = -1, bx = 0, by = 0, bz = 0, bu = 0, bv = 0, bw = 0;
    for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) for (let k = ck - 1; k <= ck + 1; k++) {
      for (const f of grid.get(key(i, j, k)) ?? []) {
        if (seen[f] === q) continue;
        seen[f] = q;
        const a = 3 * faces[3 * f], b = 3 * faces[3 * f + 1], c = 3 * faces[3 * f + 2];
        closestPoint(body[a], body[a + 1], body[a + 2], body[b], body[b + 1], body[b + 2], body[c], body[c + 1], body[c + 2], px, py, pz);
        const d2 = (px - hit.x) ** 2 + (py - hit.y) ** 2 + (pz - hit.z) ** 2;
        if (d2 < best) { best = d2; found = f; bx = hit.x; by = hit.y; bz = hit.z; bu = hit.u; bv = hit.v; bw = hit.w; }
      }
    }
    if (found < 0) continue;
    const a = 3 * faces[3 * found], b = 3 * faces[3 * found + 1], c = 3 * faces[3 * found + 2];
    const nx = bu * normals[a] + bv * normals[b] + bw * normals[c], ny = bu * normals[a + 1] + bv * normals[b + 1] + bw * normals[c + 1], nz = bu * normals[a + 2] + bv * normals[b + 2] + bw * normals[c + 2];
    gaps[q] = ((px - bx) * nx + (py - by) * ny + (pz - bz) * nz >= 0 ? 1 : -1) * Math.sqrt(best);
  }
  return gaps;
}
/**
 * Cloth inside a walking body and seams, frame by frame, as the CUDA walk tests report them; summed apart for the frames
 * playback shows (from the clip's start) and for the hidden lead-in. `collision`: the body as NeDO collides with it at
 * each step (its collision copy with the trousers' per-step thigh relief); otherwise the skinned body alone (the
 * mannequin as shown, when given the visible walking body).
 */
function frameStats(recording, motionBody, faces, stitches, playedFrom, collision = false) {
  const whole = new Float32Array(motionBody.bind.length + 12), body = whole.subarray(0, motionBody.bind.length);
  const empty = () => ({ frames: 0, framesInside: 0, mostInside: 0, framesInside2mm: 0, mostInside2mm: 0, depthMaxMm: 0, deepestStep: null, deepestVertex: null, seamMaxMm: 0, seamMaxStep: null });
  const stats = { played: empty(), hidden: empty() };
  recording.frameSteps.forEach((step, k) => {
    const part = step >= playedFrom ? stats.played : stats.hidden, frame = recording.frames.subarray(k * recording.size, (k + 1) * recording.size);
    if (collision) motionBody.at(step, whole); else motionBody.skinnedAt(step, body);
    const gaps = signedGaps(frame, body, faces);
    let deepest = 0, deepestVertex = -1, inside = 0, inside2 = 0;
    gaps.forEach((gap, vertex) => { if (gap < 0) { inside++; if (-gap > deepest) { deepest = -gap; deepestVertex = vertex; } } if (gap < -0.002) inside2++; });
    part.frames++;
    if (deepest * 1000 > part.depthMaxMm) { part.depthMaxMm = deepest * 1000; part.deepestStep = step; part.deepestVertex = deepestVertex; }
    if (inside) { part.framesInside++; part.mostInside = Math.max(part.mostInside, inside); }
    if (inside2) { part.framesInside2mm++; part.mostInside2mm = Math.max(part.mostInside2mm, inside2); }
    const seam = 1000 * seamGaps(frame, stitches)[1];
    if (seam > part.seamMaxMm) { part.seamMaxMm = seam; part.seamMaxStep = step; }
  });
  return stats;
}
const insideText = (s) => `${s.framesInside} of ${s.frames} frames with a vertex inside (at most ${s.mostInside}); deepest ${s.depthMaxMm.toFixed(2)} mm${s.deepestStep !== null ? ` (vertex ${s.deepestVertex}, step ${s.deepestStep})` : ''}; with cloth > 2 mm inside: ${s.framesInside2mm}`;
/**
 * The session's rest rule replayed on a recording (the session checks it at the steps frames are recorded at): the step
 * at which the lead-in skips to its end, or null; and the smallest largest-move over 60 steps in the still stretch.
 */
function restReplay(recording, still, leadInEnd) {
  const frame = (k) => recording.frames.subarray(k * recording.size, (k + 1) * recording.size);
  const largestMove = (a, b) => { let m = 0; for (let i = 0; i < a.length; i += 3) m = Math.max(m, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2])); return m; };
  let reference = null, since = 0, skip = null, quietest = Infinity;
  const at = new Map(recording.frameSteps.map((s, k) => [s, k]));
  for (let k = 0; k < recording.frameSteps.length && skip === null; k++) {
    const step = recording.frameSteps[k];
    if (!still || step < still[0] || step >= leadInEnd || step % MOTION_RECORD_STEPS) continue;
    if (reference === null || largestMove(frame(k), reference) > LEAD_IN_REST_TOLERANCE) { reference = frame(k); since = step; }
    else if (step - since >= LEAD_IN_REST_STEPS) skip = step;
    const back = at.get(step - LEAD_IN_REST_STEPS);
    if (back !== undefined && step - LEAD_IN_REST_STEPS >= still[0]) quietest = Math.min(quietest, largestMove(frame(k), frame(back)));
  }
  return { skip, quietestMm: quietest * 1000 };
}
/** Keeps a recording for analysis after the check: frames as float32, its steps, and each part's speed and seams. */
function keep(label, walk, recording) {
  const folder = path.join(out, 'recordings');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, `${label}.f32`), Buffer.from(recording.frames.buffer, recording.frames.byteOffset, recording.frames.byteLength));
  fs.writeFileSync(path.join(folder, `${label}.json`), JSON.stringify({ quality, vertexCount: recording.size / 3, frameSteps: recording.frameSteps, trace: walk.trace }));
}
/** The smallest signed gap between the thighs of a collision body, from each relief vertex to the other leg's nearest triangles. */
function smallestThighGap(relief, positions) {
  const { vertices, faces, leftCount, leftFaceCount } = relief, faceCount = faces.length / 3, k = LEG_RELIEF_CANDIDATES;
  const centres = new Float64Array(faceCount * 3);
  for (let f = 0; f < faceCount; f++) for (let d = 0; d < 3; d++) centres[3 * f + d] = (positions[3 * faces[3 * f] + d] + positions[3 * faces[3 * f + 1] + d] + positions[3 * faces[3 * f + 2] + d]) / 3;
  const near = new Uint32Array(k * 3), best = new Float64Array(k), bestFace = new Int32Array(k);
  let smallest = Infinity;
  for (let at = 0; at < vertices.length; at++) {
    const v = 3 * vertices[at], px = positions[v], py = positions[v + 1], pz = positions[v + 2], left = at < leftCount;
    best.fill(Infinity); bestFace.fill(-1);
    for (let f = 0; f < faceCount; f++) {
      if (left ? f < leftFaceCount : f >= leftFaceCount) continue;
      const distance = (px - centres[3 * f]) ** 2 + (py - centres[3 * f + 1]) ** 2 + (pz - centres[3 * f + 2]) ** 2;
      if (!(distance < best[k - 1])) continue;
      let slot = k - 1;
      while (slot > 0 && distance < best[slot - 1]) { best[slot] = best[slot - 1]; bestFace[slot] = bestFace[slot - 1]; slot--; }
      best[slot] = distance; bestFace[slot] = f;
    }
    let found = 0;
    for (let j = 0; j < k && bestFace[j] >= 0; j++, found++) for (let c = 0; c < 3; c++) near[3 * j + c] = faces[3 * bestFace[j] + c];
    if (found) smallest = Math.min(smallest, gapTo(px, py, pz, positions, near, 0, found));
  }
  return smallest;
}
/**
 * The same room measured without the engine's code: from each relief vertex to every triangle of the other leg (its
 * closest point, unsigned; a triangle holding the vertex itself is skipped), the smallest distance.
 */
function thighDistance(relief, positions) {
  const { vertices, faces, leftCount, leftFaceCount } = relief, faceCount = faces.length / 3;
  let smallest = Infinity;
  for (let at = 0; at < vertices.length; at++) {
    const vertex = vertices[at], v = 3 * vertex, px = positions[v], py = positions[v + 1], pz = positions[v + 2], left = at < leftCount;
    for (let f = left ? leftFaceCount : 0, end = left ? faceCount : leftFaceCount; f < end; f++) {
      if (faces[3 * f] === vertex || faces[3 * f + 1] === vertex || faces[3 * f + 2] === vertex) continue;
      const a = 3 * faces[3 * f], b = 3 * faces[3 * f + 1], c = 3 * faces[3 * f + 2];
      closestPoint(positions[a], positions[a + 1], positions[a + 2], positions[b], positions[b + 1], positions[b + 2], positions[c], positions[c + 1], positions[c + 2], px, py, pz);
      smallest = Math.min(smallest, Math.hypot(px - hit.x, py - hit.y, pz - hit.z));
    }
  }
  return smallest;
}
const decode = (base64) => { const bytes = Buffer.from(base64, 'base64'); return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)); };
const recordingOf = (walk, vertexCount) => ({ frameSteps: walk.frameSteps, frames: decode(walk.frames), size: vertexCount * 3 });
/** Per-vertex distance between two recordings at the steps both recorded, from `from` on: mean and largest, per frame. */
function apart(a, b, from) {
  const at = new Map(b.frameSteps.map((step, k) => [step, k])), rows = [];
  a.frameSteps.forEach((step, k) => {
    const other = at.get(step); if (other === undefined || step < from) return;
    let sum = 0, largest = 0;
    for (let v = 0; v < a.size / 3; v++) {
      const d = Math.hypot(a.frames[k * a.size + 3 * v] - b.frames[other * b.size + 3 * v], a.frames[k * a.size + 3 * v + 1] - b.frames[other * b.size + 3 * v + 1], a.frames[k * a.size + 3 * v + 2] - b.frames[other * b.size + 3 * v + 2]);
      sum += d; largest = Math.max(largest, d);
    }
    rows.push({ step, meanMm: 1000 * sum / (a.size / 3), maxMm: 1000 * largest });
  });
  return rows;
}
/**
 * How a recording holds the garment, from `from` on: each frame's 99th-percentile edge stretch against the drape (the
 * recording's first frame), at its worst, and the largest; and how far the garment's top (its highest vertex) has
 * dropped by the last frame, in mm.
 */
function garmentMeasures(recording, triangles, from) {
  const vertexCount = recording.size / 3, seen = new Set(), edges = [];
  for (let t = 0; t < triangles.length; t += 3) for (const [a, b] of [[triangles[t], triangles[t + 1]], [triangles[t + 1], triangles[t + 2]], [triangles[t + 2], triangles[t]]]) {
    const key = Math.min(a, b) * vertexCount + Math.max(a, b); if (!seen.has(key)) { seen.add(key); edges.push(a, b); }
  }
  const length = (k, a, b) => { const o = k * recording.size; return Math.hypot(recording.frames[o + 3 * a] - recording.frames[o + 3 * b], recording.frames[o + 3 * a + 1] - recording.frames[o + 3 * b + 1], recording.frames[o + 3 * a + 2] - recording.frames[o + 3 * b + 2]); };
  const rest = new Float64Array(edges.length / 2);
  for (let e = 0; e < rest.length; e++) rest[e] = length(0, edges[2 * e], edges[2 * e + 1]);
  const top = (k) => { let y = -Infinity; for (let v = 0; v < vertexCount; v++) y = Math.max(y, recording.frames[k * recording.size + 3 * v + 1]); return y; };
  let p99 = 0, largest = 0;
  const ratios = new Float64Array(rest.length);
  recording.frameSteps.forEach((step, k) => {
    if (step < from) return;
    for (let e = 0; e < rest.length; e++) ratios[e] = rest[e] > 1e-6 ? length(k, edges[2 * e], edges[2 * e + 1]) / rest[e] : 1;
    const sorted = Float64Array.from(ratios).sort();
    p99 = Math.max(p99, sorted[Math.floor(0.99 * (sorted.length - 1))]); largest = Math.max(largest, sorted[sorted.length - 1]);
  });
  return { stretchP99: p99, stretchMax: largest, topDropMm: 1000 * (top(0) - top(recording.frameSteps.length - 1)) };
}
/**
 * Whether a variant's largest seam gap is within 2 mm of the reference's. The reference's own two runs can differ by
 * more than that (the trousers': 1.19 and 4.73 mm), so the nearer of the two counts.
 */
const seamsNear = (variant, reference, again) => Math.min(Math.abs(variant.seamMaxMm - reference.seamMaxMm), Math.abs(variant.seamMaxMm - again.seamMaxMm)) <= 2;
/** Whether a variant's walk stays as close to the reference as the reference again does (mean distance as played, 25% margin). */
const withinNoise = (variant, again) => variant.afterLeadIn && again.afterLeadIn && variant.afterLeadIn.meanMm <= 1.25 * again.afterLeadIn.meanMm;
const summary = (rows) => rows.length ? { frames: rows.length, meanMm: rows.reduce((s, r) => s + r.meanMm, 0) / rows.length, maxMm: Math.max(...rows.map((r) => r.maxMm)), atFirst: rows[0], atLast: rows.at(-1) } : null;

// ---- The page's side. ------------------------------------------------------------------------------------------------
/** Runs in the page: drapes a scene in one session, then records its walks; through the sim worker or the bundled service. */
async function walkSession(spec) {
  const { mode, scene, motion, clipStartStep, drapeSeconds, wallLimitMs, walks } = spec;
  let call, service = null, setSwitches = null, sim = null, shippedInBundle = null;
  if (mode === 'worker') {
    sim = new Worker(spec.workerUrl, { type: 'module', name: 'dresser-walk-check' });
    let next = 1;
    const waiting = new Map();
    sim.onmessage = (event) => {
      const reply = event.data, entry = waiting.get(reply.id);
      if (!entry) return;
      waiting.delete(reply.id);
      if (reply.ok) entry.resolve(reply.value); else entry.reject(Object.assign(new Error(reply.message), { status: reply.status, code: reply.code }));
    };
    sim.onerror = (event) => { for (const entry of waiting.values()) entry.reject(new Error(`the worker failed: ${event.message}`)); waiting.clear(); };
    call = (method, extra = {}) => new Promise((resolve, reject) => { const id = next++; waiting.set(id, { resolve, reject }); sim.postMessage({ id, method, ...extra }); });
  } else {
    const m = await import(spec.moduleUrl);
    service = new m.EngineService({ createWorld: m.createLibraryWorld, probe: m.probeWebGpu });
    setSwitches = m.__setWalkSwitches;
    shippedInBundle = m.__shippedSwitches();
    call = async (method, { sessionId, payload, action } = {}) => {
      if (method === 'health') return service.health();
      if (method === 'open') return service.open(payload);
      if (method === 'step') return service.step(sessionId, payload);
      if (method === 'motion') return service.motion(sessionId, action, payload);
      if (method === 'close') return service.close(sessionId);
      throw new Error(`no method ${method}`);
    };
  }
  const finite = (values) => { for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i])) return false; return true; };
  const same = (a, b) => { if (a.length !== b.length) return false; const x = new Uint32Array(a.buffer, a.byteOffset, a.length), y = new Uint32Array(b.buffer, b.byteOffset, b.length); for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false; return true; };
  const base64 = (f32) => { const bytes = new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength); let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const result = { walks: [] };
  try {
    // "Shipped" names the test build's values (SHIPPED); the bundle is built from src. They must be the same.
    if (shippedInBundle !== null && shippedInBundle !== JSON.stringify(spec.shipped)) throw new Error(`the bundle's shipped switches ${shippedInBundle} are not the test build's ${JSON.stringify(spec.shipped)}: run npm run build:tests`);
    result.health = await call('health');
    const started = performance.now();
    const opened = await call('open', { payload: scene }), sessionId = opened.sessionId;
    let frame = opened.frame;
    const request = { steps: 8, pins: scene.pins, pinTargets: scene.pinTargets, grab: null, fabric: scene.fabric, windStrength: 0 };
    while (!frame.settled && frame.time < drapeSeconds && performance.now() - started < wallLimitMs) {
      frame = await call('step', { sessionId, payload: request });
      if (!finite(frame.positions)) { result.drapeNonFinite = true; break; }
    }
    const drape = Float32Array.from(frame.positions), { positions: _drape, ...drapeStats } = frame;
    result.drape = { ...drapeStats, wallMs: Math.round(performance.now() - started), positions: base64(drape) };
    // The bundled service only: the cloth as it is on the GPU (positions and velocities read back), before the walks
    // and after each, since the frame an ended walk answers with is the session's saved copy, not a reading.
    const onGpu = async () => {
      if (!service) return null;
      const session = service.sessions.get(sessionId).session, positions = new Float32Array(drape.length), velocities = new Float32Array(drape.length);
      await session.cloth.readPositions(positions); await session.cloth.readVelocities(velocities);
      return { positions, velocities };
    };
    const gpuDrape = await onGpu();
    if (gpuDrape) result.gpuDrapeIsFrame = same(gpuDrape.positions, drape);
    for (const plan of walks) {
      if (plan.switches) setSwitches(...plan.switches);
      // A variant must record its own lead-in: the kept one of the walk before is dropped (check only).
      if (plan.dropKeptLeadIn) service.sessions.get(sessionId).session.leadIn = null;
      const t0 = performance.now(), frames = [], frameSteps = [];
      let chunk = await call('motion', { sessionId, action: 'begin', payload: motion });
      const walk = { name: plan.name, parts: 0, headFrames: chunk.frameSteps.length, moved: true, finite: true, seamMaxMm: 0, speedMax: 0, firstPlayableMs: null, cancelled: false, steps: chunk.steps, trace: [] };
      for (;;) {
        walk.parts++;
        walk.trace.push([chunk.step, chunk.maxSpeed, chunk.maxSeamGapMm]);
        walk.moved &&= chunk.frames instanceof Float32Array;
        walk.finite &&= finite(chunk.frames);
        walk.seamMaxMm = Math.max(walk.seamMaxMm, chunk.maxSeamGapMm); walk.speedMax = Math.max(walk.speedMax, chunk.maxSpeed);
        const size = chunk.frames.length / Math.max(1, chunk.frameSteps.length);
        chunk.frameSteps.forEach((step, k) => { frameSteps.push(step); frames.push(chunk.frames.subarray(k * size, (k + 1) * size)); });
        if (walk.firstPlayableMs === null && frameSteps.length && frameSteps[frameSteps.length - 1] >= clipStartStep) walk.firstPlayableMs = Math.round(performance.now() - t0);
        if (chunk.done) break;
        if (plan.cancelAtStep !== undefined && chunk.step >= plan.cancelAtStep) { walk.cancelled = true; break; }
        chunk = await call('motion', { sessionId, action: 'step' });
      }
      walk.recordMs = Math.round(performance.now() - t0);
      const ended = await call('motion', { sessionId, action: 'end' });
      walk.wallMs = Math.round(performance.now() - t0);
      walk.restored = same(ended.positions, drape);
      if (gpuDrape) { const now = await onGpu(); walk.gpuRestored = same(now.positions, gpuDrape.positions) && same(now.velocities, gpuDrape.velocities); }
      walk.frameSteps = frameSteps;
      if (plan.keepFrames) { const joined = new Float32Array(frames.length * frames[0].length); frames.forEach((f, k) => joined.set(f, k * f.length)); walk.frames = base64(joined); }
      result.walks.push(walk);
    }
    if (setSwitches) setSwitches(...spec.shipped);
    const after = await call('step', { sessionId, payload: request });
    result.afterWalks = { finite: finite(after.positions), time: after.time, drapeTime: drapeStats.time };
    await call('close', { sessionId });
  } catch (error) {
    result.error = { message: error.message, status: error.status, code: error.code };
  } finally {
    sim?.terminate();
  }
  return result;
}

/** Runs in the page: orthographic front views (painter's order, two-sided Lambert), side by side, with labels. */
function renderCells({ cells, columns, width, height }) {
  const rows = Math.ceil(cells.length / columns), canvas = document.createElement('canvas');
  canvas.width = columns * width; canvas.height = rows * height;
  const context = canvas.getContext('2d');
  context.fillStyle = '#f4f1ea'; context.fillRect(0, 0, canvas.width, canvas.height);
  cells.forEach((cell, index) => {
    const ox = (index % columns) * width, oy = Math.floor(index / columns) * height, frame = cell.meshes[1].positions;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let v = 0; v < frame.length; v += 3) { minX = Math.min(minX, frame[v]); maxX = Math.max(maxX, frame[v]); minY = Math.min(minY, frame[v + 1]); maxY = Math.max(maxY, frame[v + 1]); }
    const pad = 0.3 * Math.max(maxX - minX, maxY - minY); minX -= pad; maxX += pad; minY -= pad; maxY += pad;
    const scale = Math.min((width - 20) / (maxX - minX), (height - 50) / (maxY - minY)), all = [];
    for (const mesh of cell.meshes) {
      for (let t = 0; t < mesh.triangles.length; t += 3) {
        const corners = [0, 1, 2].map((k) => { const v = mesh.triangles[t + k]; return [mesh.positions[3 * v], mesh.positions[3 * v + 1], mesh.positions[3 * v + 2]]; });
        const u = corners[1].map((value, axis) => value - corners[0][axis]), w = corners[2].map((value, axis) => value - corners[0][axis]);
        const normal = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], length = Math.hypot(...normal) || 1;
        const shade = 0.35 + 0.65 * Math.abs((normal[0] * 0.3 + normal[1] * 0.5 + normal[2] * 0.81) / length);
        all.push({ corners, depth: (corners[0][2] + corners[1][2] + corners[2][2]) / 3, color: mesh.color.map((c) => Math.round(c * shade)) });
      }
    }
    all.sort((a, b) => a.depth - b.depth);
    context.save(); context.beginPath(); context.rect(ox, oy, width, height); context.clip();
    for (const triangle of all) {
      context.beginPath();
      triangle.corners.forEach(([x, y], k) => { const px = ox + 10 + (x - minX) * scale, py = oy + height - 10 - (y - minY) * scale; if (k) context.lineTo(px, py); else context.moveTo(px, py); });
      context.closePath(); context.fillStyle = context.strokeStyle = `rgb(${triangle.color.join(',')})`; context.fill(); context.stroke();
    }
    context.restore();
    context.fillStyle = '#222'; context.font = '15px sans-serif'; context.fillText(cell.label, ox + 10, oy + 22);
  });
  return canvas.toDataURL('image/png');
}

// ---- Running it. ---------------------------------------------------------------------------------------------------
const report = { started: new Date().toISOString(), quality, checks: [], pageErrors: [], offSiteRequests: [] };
let failed = 0;
const check = (name, ok, detail = '') => { report.checks.push({ name, ok, detail }); if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
const servers = [];
const listen = async (server) => { servers.push(server); await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve)); return `http://127.0.0.1:${server.address().port}`; };
const SHIPPED = [engineMotion.WALK_ITERATIONS, engineMotion.LEAD_IN_REST_STEPS, engineMotion.WALK_ITERATIONS_LEGS], NEVER = 1e9;
const DRESS_SKIN = [196, 92, 58], TROUSER_SKIN = [64, 88, 140], BODY_SKIN = [176, 172, 168];
/** Front views of a recording at some steps, with the skinned body. */
async function render(page, file, rows, scene, walking) {
  const bodyPositions = new Float32Array(walking.body.bind.length), cells = [];
  for (const { label, recording, step, color } of rows) {
    const k = recording.frameSteps.indexOf(step);
    if (k < 0) continue;
    walking.body.skinnedAt(step, bodyPositions);
    cells.push({ label, meshes: [{ positions: Array.from(bodyPositions), triangles: Array.from(walking.faces), color: BODY_SKIN },
      { positions: Array.from(recording.frames.subarray(k * recording.size, (k + 1) * recording.size)), triangles: Array.from(scene.triangles), color }] });
  }
  const url = await page.evaluate(renderCells, { cells, columns: 3, width: 420, height: 640 });
  fs.writeFileSync(path.join(out, file), Buffer.from(url.split(',')[1], 'base64'));
}

let bundleOrigin = null;
/** A page on the engine service bundled with the speed items switchable (built once on first use), served from here. */
async function bundledPage() {
  if (!bundleOrigin) {
    const switches = { name: 'walk-check-switches', enforce: 'pre', transform(code, id) {
      if (!id.replace(/\\/g, '/').endsWith('/src/engine/motionBody.ts')) return null;
      let text = code;
      for (const name of ['WALK_ITERATIONS', 'LEAD_IN_REST_STEPS']) {
        const pattern = new RegExp(`export const ${name} = (\\d+);`);
        if (!pattern.test(text)) throw new Error(`check-walk: ${name} is no longer a plain constant in motionBody.ts`);
        text = text.replace(pattern, `export let ${name} = $1;`);
      }
      const legs = 'export const WALK_ITERATIONS_LEGS: Record<Quality, number> = ';
      if (text.split(legs).length !== 2) throw new Error('check-walk: WALK_ITERATIONS_LEGS is no longer a plain table in motionBody.ts');
      text = text.replace(legs, 'export let WALK_ITERATIONS_LEGS: Record<Quality, number> = ');
      // A variant names the walking count for every garment; as shipped, it passes the shipped table for the legs.
      // __shippedSwitches: the values in src as bundled, which must be the test build's SHIPPED (a stale build is refused).
      return `${text}\nconst __shipped = JSON.stringify([WALK_ITERATIONS, LEAD_IN_REST_STEPS, WALK_ITERATIONS_LEGS]);\nexport function __shippedSwitches(): string { return __shipped; }\nexport function __setWalkSwitches(walkIterations: number, restSteps: number, legs?: Record<Quality, number>): void { WALK_ITERATIONS = walkIterations; LEAD_IN_REST_STEPS = restSteps; WALK_ITERATIONS_LEGS = legs ?? { preview: walkIterations, balanced: walkIterations, precise: walkIterations }; }\n`;
    } };
    await build({ configFile: false, root, logLevel: 'error', plugins: [switches], build: {
      outDir: bundle, emptyOutDir: true, minify: false, target: 'es2022',
      lib: { entry: path.join(root, 'scripts/walk-check/entry.js'), formats: ['es'], fileName: () => 'walk.js' } } });
    const types = { '.js': 'text/javascript', '.nedw': 'application/octet-stream', '.wasm': 'application/wasm' };
    bundleOrigin = await listen(http.createServer((request, response) => {
      const name = new URL(request.url, 'http://x').pathname.replace(/^\/+/, '') || 'index.html';
      if (name === 'index.html') { response.writeHead(200, { 'content-type': 'text/html' }); response.end('<!doctype html><title>walk check</title>'); return; }
      const file = path.join(bundle, name);
      if (!file.startsWith(bundle) || !fs.existsSync(file)) { response.writeHead(404); response.end(); return; }
      response.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
      fs.createReadStream(file).pipe(response);
    }));
  }
  const page = await browser.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(`${bundleOrigin}/`);
  return page;
}

/** Records the dress walk in a scratch CUDA NeDO server over HTTP (backend/PROTOCOL.md "Motion"), from its own drape. */
async function walkCuda(scene, motion, vertexCount, drapeSeconds) {
  const api = async (route, method = 'GET', body = undefined) => {
    const response = await fetch(`${cudaUrl}${route}`, { method, headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body, (key, value) => (ArrayBuffer.isView(value) ? Array.from(value) : value)) });
    const value = response.status === 204 ? null : await response.json();
    if (!response.ok) throw new Error(`${response.status} ${value?.error ?? ''}: ${value?.message ?? ''}`);
    return value;
  };
  let sessionId = null;
  try {
    const health = await api('/api/nedo/health');
    // As the editor asks (Viewport3D): motion 1 records walks, motion 2 also the trousers' thigh relief.
    const needs = motion.legRelief ? 2 : 1;
    if (!((health.motion ?? 0) >= needs)) throw new Error(`this NeDO server's motion protocol is ${health.motion ?? 'none'}; this walk needs ${needs}`);
    const opened = await api('/api/nedo/sessions', 'POST', scene);
    sessionId = opened.sessionId;
    const session = (route = '') => `/api/nedo/sessions/${encodeURIComponent(sessionId)}${route}`;
    const request = { steps: 8, pins: scene.pins, pinTargets: scene.pinTargets, grab: null, fabric: scene.fabric, windStrength: 0 };
    let frame = opened.frame;
    const started = Date.now();
    while (!frame.settled && frame.time < drapeSeconds) frame = await api(session('/step'), 'POST', request);
    const drape = Float32Array.from(frame.positions), { positions: _drape, ...drapeStats } = frame;
    const recordStart = Date.now(), frames = [], frameSteps = [];
    let seamMaxMm = 0, speedMax = 0, chunk = await api(session('/motion'), 'POST', motion);
    for (;;) {
      const part = decode(chunk.frames), size = 3 * vertexCount;
      chunk.frameSteps.forEach((step, k) => { frameSteps.push(step); frames.push(part.subarray(k * size, (k + 1) * size)); });
      seamMaxMm = Math.max(seamMaxMm, chunk.maxSeamGapMm); speedMax = Math.max(speedMax, chunk.maxSpeed ?? 0);
      if (chunk.done) break;
      chunk = await api(session('/motion/step'), 'POST', {});
    }
    const recordMs = Date.now() - recordStart, ended = await api(session('/motion'), 'DELETE');
    const restored = ended.positions.length === drape.length && ended.positions.every((value, i) => Math.fround(value) === drape[i]);
    const joined = new Float32Array(frames.length * 3 * vertexCount);
    frames.forEach((f, k) => joined.set(f, k * 3 * vertexCount));
    return { device: health.device ?? 'CUDA', drape: { ...drapeStats, wallMs: recordStart - started }, recordMs, seamMaxMm, speedMax, restored, recording: { frameSteps, frames: joined, size: 3 * vertexCount } };
  } catch (error) {
    return { error: error.message };
  } finally {
    if (sessionId) await api(`/api/nedo/sessions/${encodeURIComponent(sessionId)}`, 'DELETE').catch(() => undefined);
  }
}
const browserWalks = { shipped: null, reference: null };

try {
  // ---- A and B: the Sample dress. ----
  if (doDress) {
    const { prepared, geometry } = await makeNedoFixture('sewn', quality, male ? mannequin.DEFAULT_MALE_BODY_SETTINGS : undefined);
    const scene = prepared.scene, walk = walkOf(geometry, false), walking = motionBodyOf(scene, walk.request, geometry);
    geometry.dispose();
    const vertexCount = scene.positions.length / 3, J = walking.leadInEnd, steps = walk.request.steps;
    console.log(`dress: ${vertexCount} vertices, ${quality}; walk ${steps} steps (${seconds(steps * 1000 / 300)}), playback from step ${walk.clipStartStep}, lead-in to step ${J}`);
    report.dress = { vertexCount, steps, leadInEnd: J, clipStartStep: walk.clipStartStep };

    const origin = await listen(createServer({ log: () => {} }));
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.route('**/*', (route) => { const url = route.request().url(); if (url.startsWith(origin) || url.startsWith('blob:') || url.startsWith('data:')) return route.continue(); report.offSiteRequests.push(url); return route.abort(); });
    const page = await context.newPage();
    page.on('pageerror', (error) => report.pageErrors.push(error.message));
    await page.goto(`${origin}/`);
    const a = await page.evaluate(walkSession, { mode: 'worker', workerUrl: `/assets/${worker}`, scene, motion: walk.request, clipStartStep: walk.clipStartStep,
      drapeSeconds: 30, wallLimitMs: 600_000, walks: [{ name: 'first', keepFrames: true }, { name: 'repeat', keepFrames: true }, { name: 'cancelled', cancelAtStep: 1500 }] });
    if (a.error) check('A: the walks run through the production worker', false, `${a.error.code}: ${a.error.message}`);
    else {
      const [first, repeat, cancelled] = a.walks, recFirst = recordingOf(first, vertexCount), recRepeat = recordingOf(repeat, vertexCount);
      browserWalks.shipped = recFirst;
      keep(`dress-${quality}-worker-first`, first, recFirst); keep(`dress-${quality}-worker-repeat`, repeat, recRepeat);
      report.dress.workerWalks = a.walks.map(({ frames: _f, frameSteps, trace: _t, ...rest }) => ({ ...rest, frameStepCount: frameSteps.length, jumps: frameSteps.flatMap((s, k) => (k && s - frameSteps[k - 1] > MOTION_RECORD_STEPS ? [[frameSteps[k - 1], s]] : [])) }));
      report.dress.drape = { ...a.drape, positions: undefined };
      check('A: the engine is ready on this GPU', a.health?.ready === true, a.health?.device ?? a.health?.reason ?? '');
      check('A: the dress drapes to settled before its walk', a.drape.settled === true, `${a.drape.time.toFixed(2)} s simulated in ${seconds(a.drape.wallMs)}; seams ${a.drape.maxSeamGapMm.toFixed(2)} mm`);
      const whole = (w) => !w.cancelled && w.finite && w.frameSteps.at(-1) === steps;
      check('A: the walk records whole, every frame finite', whole(first) && whole(repeat), `first ${seconds(first.recordMs)} (${first.parts} parts), repeat ${seconds(repeat.recordMs)} (${repeat.parts} parts)`);
      check('A: the frames arrive as Float32Arrays (that the worker moves them is engine-worker\'s test)', a.walks.every((w) => w.moved));
      const jump = report.dress.workerWalks[0].jumps[0] ?? null, replay = restReplay(recFirst, walking.still, J);
      report.dress.rest = { jump, replay };
      check('A: the lead-in ends early exactly when the cloth has come to rest (item 2)', jump ? jump[0] === replay.skip && jump[1] === J : replay.skip === null,
        jump ? `at rest by step ${jump[0]} (${(jump[0] / 300).toFixed(2)} s), skipped to ${J}: ${J - jump[0]} of ${J} lead-in steps`
          : `the cloth never came to rest while the body stood still (steps ${walking.still[0]}–${walking.still[1]}): over any 60 steps some vertex moved at least ${replay.quietestMm.toFixed(1)} mm (rest: ${(LEAD_IN_REST_TOLERANCE * 1000).toFixed(0)} mm); the lead-in ran to step ${J}`);
      const headSteps = repeat.frameSteps.slice(0, repeat.headFrames);
      let keptSame = repeat.headFrames > 1 && headSteps.at(-1) === J;
      for (let k = 0; keptSame && k < repeat.headFrames; k++) {
        const other = first.frameSteps.indexOf(repeat.frameSteps[k]);
        keptSame = other >= 0 && Buffer.compare(Buffer.from(recRepeat.frames.buffer, k * recRepeat.size * 4, recRepeat.size * 4), Buffer.from(recFirst.frames.buffer, other * recFirst.size * 4, recFirst.size * 4)) === 0;
      }
      check('A: a second walk of the same drape starts from its kept lead-in, frame for frame (item 2)', keptSame, `${repeat.headFrames} frames to step ${headSteps.at(-1)} in the first reply`);
      const afterLead = summary(apart(recRepeat, recFirst, J + 1));
      check('A: the second walk is faster than the first', repeat.recordMs < first.recordMs, `${seconds(repeat.recordMs)} against ${seconds(first.recordMs)}; after the lead-in the two walks differ by ${afterLead?.meanMm.toFixed(3)} mm on average, ${afterLead?.maxMm.toFixed(3)} mm at most`);
      check('A: the walk can be played before it is recorded whole (item 3)', first.firstPlayableMs !== null && first.firstPlayableMs < first.recordMs && repeat.firstPlayableMs < repeat.recordMs,
        `playable after ${seconds(first.firstPlayableMs)} of ${seconds(first.recordMs)} (first), ${seconds(repeat.firstPlayableMs)} of ${seconds(repeat.recordMs)} (repeat)`);
      check('A: each ended walk answers with the saved drape, bit for bit (read back from the GPU in B)', a.walks.every((w) => w.restored), a.walks.map((w) => `${w.name} ${w.restored ? 'same' : 'DIFFERENT'}`).join(', '));
      check('A: a walk cancelled at step 1500 stops there and answers with the saved drape, bit for bit (read back from the GPU in B)', cancelled.cancelled && cancelled.restored && cancelled.frameSteps.at(-1) < steps, `last recorded step ${cancelled.frameSteps.at(-1)}, ${seconds(cancelled.wallMs)}`);
      check('A: draping goes on after the walks', a.afterWalks.finite && a.afterWalks.time > a.afterWalks.drapeTime, `${a.afterWalks.drapeTime.toFixed(3)} s → ${a.afterWalks.time.toFixed(3)} s`);
      const shown = frameStats(recFirst, walking.visible, walking.faces, stitchesOf(scene), walk.clipStartStep), copy = frameStats(recFirst, walking.body, walking.faces, stitchesOf(scene), walk.clipStartStep, true);
      report.dress.framesFirst = { shown, collisionCopy: copy };
      check('A: seams stay within 2 mm in the walk as played (CUDA reference still to compare)', shown.played.seamMaxMm <= 2,
        `played ${shown.played.seamMaxMm.toFixed(2)} mm (step ${shown.played.seamMaxStep}); hidden lead-in ${shown.hidden.seamMaxMm.toFixed(2)} mm (step ${shown.hidden.seamMaxStep}); speed at most ${first.speedMax.toFixed(2)} m/s`);
      check('A: no frame of the walk as played has cloth inside the body (the mannequin as shown)', shown.played.framesInside === 0,
        `played: ${insideText(shown.played)}`);
      check('A: no recorded frame, the hidden lead-in\'s included, has cloth inside the body (Stage 4 acceptance as written)', shown.played.framesInside === 0 && shown.hidden.framesInside === 0,
        `hidden lead-in: ${insideText(shown.hidden)}`);
      console.log(`     against NeDO's slightly rounded collision copy: played: ${insideText(copy.played)}. Hidden lead-in: ${insideText(copy.hidden)}`);
      const t = walk.clip, playback = (s) => Math.min(steps, Math.round(s * 300));
      await render(page, `walk-dress-${quality}.png`, [t.start + 1.0, t.start + 2.6, t.duration].map((time) => ({ label: `shipped walk, ${time.toFixed(1)} s`, recording: recFirst, step: playback(time) - (playback(time) % 10), color: DRESS_SKIN })), scene, walking);
    }
    await context.close();

    // B: the items against the walk without them, all from one drape, in the bundled service.
    if (doFidelity) {
      const page = await bundledPage();
      const full = ITERATIONS[quality];
      const variants = [['reference', [full, NEVER]], ['reference again', [full, NEVER]], ['item 1 alone', [SHIPPED[0], NEVER]], ['early lead-in end alone', [full, SHIPPED[1]]], ['both items (shipped)', SHIPPED]];
      const b = await page.evaluate(walkSession, { mode: 'service', moduleUrl: '/walk.js', scene, motion: walk.request, clipStartStep: walk.clipStartStep, drapeSeconds: 30, wallLimitMs: 600_000, shipped: SHIPPED,
        walks: [...variants.map(([name, values]) => ({ name, switches: values, dropKeptLeadIn: true, keepFrames: true })), { name: 'cancelled', switches: SHIPPED, dropKeptLeadIn: true, cancelAtStep: 1500 },
          // After the cancelled walk, which passed the lead-in's end and kept it: a walk that starts from the kept lead-in.
          { name: 'from the kept lead-in', switches: SHIPPED }] });
      if (b.error) check('B: the variants run in the bundled service', false, `${b.error.code}: ${b.error.message}`);
      else {
        const fromKept = b.walks.pop(), cancelled = b.walks.pop();
        const recordings = new Map(b.walks.map((w) => [w.name, recordingOf(w, vertexCount)])), reference = recordings.get('reference');
        browserWalks.reference = reference;
        check('B: every variant records whole and finite from the same drape, which is back on the GPU after each, bit for bit', b.gpuDrapeIsFrame === true && b.walks.every((w) => !w.cancelled && w.finite && w.restored && w.gpuRestored === true && w.frameSteps.at(-1) === steps),
          b.walks.map((w) => `${w.name}: ${w.gpuRestored ? 'same' : 'DIFFERENT'}`).join(', '));
        check('B: a walk cancelled at step 1500 stops there, and the drape is back on the GPU, bit for bit (positions and velocities read back)', cancelled.cancelled && cancelled.gpuRestored === true && cancelled.frameSteps.at(-1) < steps,
          `last recorded step ${cancelled.frameSteps.at(-1)}`);
        check('B: a walk that starts from the kept lead-in records whole, and the drape is back on the GPU, bit for bit (positions and velocities read back)',
          fromKept.headFrames > 1 && fromKept.frameSteps[fromKept.headFrames - 1] === J && !fromKept.cancelled && fromKept.finite && fromKept.restored && fromKept.gpuRestored === true && fromKept.frameSteps.at(-1) === steps,
          `${fromKept.headFrames} kept frames to step ${fromKept.frameSteps[fromKept.headFrames - 1]}; drape on the GPU afterwards ${fromKept.gpuRestored ? 'same' : 'DIFFERENT'}`);
        const rows = b.walks.map((w) => {
          const recording = recordings.get(w.name), atJ = apart(recording, reference, J)[0], walking_ = summary(apart(recording, reference, J + 1));
          keep(`dress-${quality}-${w.name.replace(/[^a-z0-9]+/gi, '-').replace(/-+$/, '')}`, w, recording);
          const shown = frameStats(recording, walking.visible, walking.faces, stitchesOf(scene), walk.clipStartStep);
          return { name: w.name, seconds: w.recordMs / 1000, seamMaxMm: shown.played.seamMaxMm, hiddenSeamMaxMm: shown.hidden.seamMaxMm, speedMax: w.speedMax, inside: shown.played, hidden: shown.hidden,
            insideCollisionCopy: frameStats(recording, walking.body, walking.faces, stitchesOf(scene), walk.clipStartStep, true).played, rest: restReplay(recording, walking.still, J),
            jump: w.frameSteps.flatMap((s, k) => (k && s - w.frameSteps[k - 1] > MOTION_RECORD_STEPS ? [[w.frameSteps[k - 1], s]] : []))[0] ?? null, atLeadInEnd: atJ, afterLeadIn: walking_,
            ...garmentMeasures(recording, scene.triangles, walk.clipStartStep) };
        });
        report.dress.fidelity = rows;
        console.log('variant (played frames)  time    seams   inside shown / copy (frames, deepest)   at lead-in end (mean/max)  walk vs reference (mean/max, last frame mean)');
        for (const r of rows) console.log(`${r.name.padEnd(24)} ${r.seconds.toFixed(1).padStart(5)} s ${r.seamMaxMm.toFixed(2).padStart(5)} mm  ${String(r.inside.framesInside).padStart(3)}, ${r.inside.depthMaxMm.toFixed(2)} mm / ${String(r.insideCollisionCopy.framesInside).padStart(3)}, ${r.insideCollisionCopy.depthMaxMm.toFixed(2)} mm   ${r.atLeadInEnd ? `${r.atLeadInEnd.meanMm.toFixed(3)}/${r.atLeadInEnd.maxMm.toFixed(2)} mm` : '-'}             ${r.afterLeadIn ? `${r.afterLeadIn.meanMm.toFixed(2)}/${r.afterLeadIn.maxMm.toFixed(1)} mm, ${r.afterLeadIn.atLast.meanMm.toFixed(2)} mm` : '-'}${r.jump ? `   (rest by step ${r.jump[0]})` : ''}`);
        const shipped = rows.at(-1), ref = rows[0], again = rows[1];
        for (const r of rows) console.log(`     ${r.name}: stretch p99 ${r.stretchP99.toFixed(3)}, largest ${r.stretchMax.toFixed(3)}; top dropped ${r.topDropMm.toFixed(0)} mm; hidden lead-in seams ${r.hiddenSeamMaxMm.toFixed(2)} mm, ${insideText(r.hidden)}`);
        check('B: the shipped walk stays as close to the reference as the reference does to itself (mean after the lead-in, 25% margin)', withinNoise(shipped, again),
          `shipped ${shipped.afterLeadIn?.meanMm.toFixed(2)} mm, reference again ${again.afterLeadIn?.meanMm.toFixed(2)} mm`);
        check('B: the lead-in ends early exactly when the cloth has come to rest, in every variant that may end it', rows.every((r, k) => (variants[k][1][1] === NEVER ? r.jump === null : (r.jump ? r.jump[0] === r.rest.skip : r.rest.skip === null))),
          rows.map((r) => `${r.name}: ${r.jump ? `skipped at ${r.jump[0]}` : `quietest 60 steps ${r.rest.quietestMm.toFixed(1)} mm`}`).join('; '));
        check('B: the shipped items keep the seams within 2 mm of the reference (walk as played; the nearer of its two runs)', seamsNear(shipped, ref, again),
          `${shipped.seamMaxMm.toFixed(2)} mm against ${ref.seamMaxMm.toFixed(2)} and ${again.seamMaxMm.toFixed(2)} mm`);
        check('B: the shipped items put no cloth inside the body in the walk as played (the mannequin as shown)', shipped.inside.framesInside === 0, `${insideText(shipped.inside)}; reference: ${insideText(ref.inside)}`);
        check('B: the shipped items are faster', shipped.seconds < ref.seconds, `${shipped.seconds.toFixed(1)} s against ${ref.seconds.toFixed(1)} s`);
        report.dress.noiseFloor = again.afterLeadIn;
        const t = walk.clip, playback = (s) => Math.min(steps, Math.round(s * 300)), times = [t.start + 1.0, t.start + 2.6, t.duration];
        await render(page, `walk-dress-${quality}-items.png`, [...times.map((time) => ({ label: `reference (${full} it., whole lead-in), ${time.toFixed(1)} s`, recording: reference, step: playback(time) - (playback(time) % 10), color: DRESS_SKIN })),
          ...times.map((time) => ({ label: `both items (shipped), ${time.toFixed(1)} s`, recording: recordings.get('both items (shipped)'), step: playback(time) - (playback(time) % 10), color: DRESS_SKIN }))], scene, walking);
      }
      await page.close();
    }

    // D: the same walk in the local CUDA engine, from its own drape of the same scene.
    if (cudaUrl) {
      const d = await walkCuda(scene, walk.request, vertexCount, 30);
      if (d.error) check('D: the local CUDA engine records the same walk', false, d.error);
      else {
        keep(`dress-${quality}-cuda`, { trace: [] }, d.recording);
        const stitches = stitchesOf(scene), shown = frameStats(d.recording, walking.visible, walking.faces, stitches, walk.clipStartStep);
        const copy = frameStats(d.recording, walking.body, walking.faces, stitches, walk.clipStartStep, true), rest = restReplay(d.recording, walking.still, J);
        const against = (recording) => (recording ? summary(apart(recording, d.recording, walk.clipStartStep)) : null);
        report.dress.cuda = { device: d.device, drape: d.drape, recordMs: d.recordMs, speedMax: d.speedMax, restored: d.restored, shown, collisionCopy: copy, rest,
          browserShipped: against(browserWalks.shipped), browserReference: against(browserWalks.reference) };
        check('D: the local CUDA engine drapes the dress and records the same walk whole, its drape back afterwards', d.drape.settled === true && d.recording.frameSteps.at(-1) === steps && d.restored,
          `${d.device}: drape ${d.drape.time.toFixed(2)} s simulated in ${seconds(d.drape.wallMs)}, seams ${d.drape.maxSeamGapMm?.toFixed(2)} mm; walk ${seconds(d.recordMs)}`);
        const ours = report.dress.framesFirst?.shown;
        check('D: the largest seam gap of the walk as played is within 2 mm of the CUDA reference (Stage 4 acceptance)', ours !== undefined && Math.abs(ours.played.seamMaxMm - shown.played.seamMaxMm) <= 2,
          `browser (as shipped) ${ours?.played.seamMaxMm.toFixed(2)} mm, CUDA ${shown.played.seamMaxMm.toFixed(2)} mm; hidden lead-in: browser ${ours?.hidden.seamMaxMm.toFixed(2)} mm, CUDA ${shown.hidden.seamMaxMm.toFixed(2)} mm`);
        console.log(`     CUDA, cloth inside the mannequin as shown: played: ${insideText(shown.played)}. Hidden lead-in: ${insideText(shown.hidden)}`);
        console.log(`     CUDA, against the body it collides with: played: ${insideText(copy.played)}. Hidden lead-in: ${insideText(copy.hidden)}`);
        console.log(`     CUDA, the body's still stretch (steps ${walking.still[0]}–${walking.still[1]}): ${rest.skip === null ? `the cloth never came to rest; over any 60 steps some vertex moved at least ${rest.quietestMm.toFixed(1)} mm` : `at rest by step ${rest.skip}`}; speed at most ${d.speedMax.toFixed(2)} m/s`);
        for (const [name, s] of [['as shipped', report.dress.cuda.browserShipped], ['reference (no items)', report.dress.cuda.browserReference]]) {
          if (s) console.log(`     the walk as played, browser ${name} against CUDA: ${s.meanMm.toFixed(2)} mm mean, ${s.maxMm.toFixed(1)} mm at most (last frame ${s.atLast.meanMm.toFixed(2)} mm mean)`);
        }
        const page = await browser.newPage(), t = walk.clip, playback = (s) => Math.min(steps, Math.round(s * 300)), times = [t.start + 1.0, t.start + 2.6, t.duration];
        await render(page, `walk-dress-${quality}-cuda.png`, [...times.map((time) => ({ label: `browser (shipped), ${time.toFixed(1)} s`, recording: browserWalks.shipped, step: playback(time) - (playback(time) % 10), color: DRESS_SKIN })),
          ...times.map((time) => ({ label: `CUDA, ${time.toFixed(1)} s`, recording: d.recording, step: playback(time) - (playback(time) % 10), color: DRESS_SKIN }))].filter((row) => row.recording), scene, walking);
        await page.close();
      }
    }
  }

  // ---- C: trousers, size 40. ----
  if (trousersFile) {
    const legs = await built('project/legArrangement'), arrangement = await built('project/bodyArrangement'), sizes = await built('project/bodySizes');
    const { prepareCloth } = await built('physics/drapeRunner'), proxy = await built('physics/bodyProxy');
    const project = JSON.parse(fs.readFileSync(trousersFile, 'utf8'));
    if (!project.pieces.some((piece) => legs.looksLikeLegPiece(piece))) throw new Error(`${trousersFile} has no trouser leg pieces.`);
    const fit = male ? 'male' : '40';
    const body = male ? mannequin.DEFAULT_MALE_BODY_SETTINGS : sizes.bodyWithShape(mannequin.DEFAULT_BODY_SETTINGS, '40', sizes.chartShape('40'));
    const geometry = mannequin.createMannequinGeometry(assets, body, project.pose ?? 'A-pose', { openLegs: true });
    // Align at Legs, as TROUSERS.md's CUDA results were made (and as the trousers test places them).
    const pieces = arrangement.arrangePiecesOnBody(project.pieces, arrangement.createBodyArrangementContext(geometry), { targetIds: project.pieces.map((piece) => piece.id), anchor: 'legs', seams: project.seamLinks }).pieces;
    if (!legs.garmentOpensLegs(pieces)) throw new Error(`${trousersFile}: Align at Legs did not put the pieces round the legs.`);
    const collider = mannequin.buildBodyCollider(geometry, body, project.pose ?? 'A-pose');
    const { scene } = prepareCloth({ pieces, seamLinks: project.seamLinks, fabric: project.fabric, settings: { ...project.simulation, quality }, heightCm: body.measurements.heightCm, collider, geometry });
    const walk = walkOf(geometry, true, proxy.legReliefVertices(geometry)), walking = motionBodyOf(scene, walk.request, geometry), steps = walk.request.steps;
    geometry.dispose();
    const vertexCount = scene.positions.length / 3, trouserWalks = { shipped: null, reference: null };
    console.log(`trousers: ${vertexCount} vertices, ${quality}, ${male ? "male" : "size 40"}; walk ${steps} steps with thigh relief (${walk.request.legRelief.left.length} + ${walk.request.legRelief.right.length} vertices)`);
    // The room the engine keeps, measured with its own code on the walk's collision bodies after the ease-in.
    const relief = walking.body.relief, collision = new Float32Array(walking.body.bind.length + 12);
    // Every 5th step: the steps the relief is worked out at (multiples of 10) and the blended ones between.
    let smallest = Infinity, smallestAt = -1, smallestRaw = Infinity, nearest = Infinity, nearestAt = -1;
    const plain = new Float32Array(walking.body.bind.length);
    for (let step = LEG_RELIEF_RAMP_STEPS; step <= steps; step += MOTION_RECORD_STEPS / 2) {
      walking.body.at(step, collision);
      const gap = smallestThighGap(relief, collision), distance = thighDistance(relief, collision);
      if (gap < smallest) { smallest = gap; smallestAt = step; }
      if (distance < nearest) { nearest = distance; nearestAt = step; }
      smallestRaw = Math.min(smallestRaw, smallestThighGap(relief, walking.body.skinnedAt(step, plain)));
    }
    report.trousers = { vertexCount, steps, thighRoomMm: smallest * 1000, thighRoomAtStep: smallestAt, thighDistanceMm: nearest * 1000, thighDistanceAtStep: nearestAt, withoutReliefMm: smallestRaw * 1000, roomNeededMm: relief.room * 1000 };
    check('C: the trouser walk keeps room between the thighs (the engine\'s gap, and the closest points measured apart from it)', smallest >= relief.room && nearest >= relief.room,
      `after the ease-in, every 5th step: the engine's gap ${(smallest * 1000).toFixed(1)} mm at step ${smallestAt}, closest points ${(nearest * 1000).toFixed(1)} mm at step ${nearestAt} (needs ${(relief.room * 1000).toFixed(1)} mm); without the relief ${(smallestRaw * 1000).toFixed(1)} mm`);

    const origin = await listen(createServer({ log: () => {} }));
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await context.route('**/*', (route) => { const url = route.request().url(); if (url.startsWith(origin) || url.startsWith('blob:') || url.startsWith('data:')) return route.continue(); report.offSiteRequests.push(url); return route.abort(); });
    const page = await context.newPage();
    page.on('pageerror', (error) => report.pageErrors.push(error.message));
    await page.goto(`${origin}/`);
    const c = await page.evaluate(walkSession, { mode: 'worker', workerUrl: `/assets/${worker}`, scene, motion: walk.request, clipStartStep: walk.clipStartStep,
      drapeSeconds: 23, wallLimitMs: 900_000, walks: [{ name: 'trousers', keepFrames: true }] });
    if (c.error) check('C: the trouser walk runs through the production worker', false, `${c.error.code}: ${c.error.message}`);
    else {
      const [w] = c.walks, recording = recordingOf(w, vertexCount), shown = frameStats(recording, walking.visible, walking.faces, stitchesOf(scene), walk.clipStartStep);
      trouserWalks.shipped = recording;
      keep(`trousers-${fit}-${quality}`, w, recording);
      report.trousers.drape = { ...c.drape, positions: undefined };
      const collisionCopy = frameStats(recording, walking.body, walking.faces, stitchesOf(scene), walk.clipStartStep, true);
      report.trousers.walk = { ...w, frames: undefined, frameSteps: undefined, trace: undefined, shown, collisionCopy };
      check('C: the trousers drape (23 s) and walk whole, every frame finite, the drape back afterwards', !w.cancelled && w.finite && w.restored && w.frameSteps.at(-1) === steps,
        `drape ${c.drape.time.toFixed(1)} s in ${seconds(c.drape.wallMs)} (seams ${c.drape.maxSeamGapMm.toFixed(2)} mm); walk ${seconds(w.recordMs)}; seams played ${shown.played.seamMaxMm.toFixed(2)} mm, hidden lead-in ${shown.hidden.seamMaxMm.toFixed(2)} mm`);
      console.log(`     trousers, cloth inside the mannequin as shown, as played: ${insideText(shown.played)}. Hidden lead-in: ${insideText(shown.hidden)}. (CUDA, precise, all frames: 12–14 of 274 frames with cloth > 2 mm inside, at most 2 vertices, 2.3–4.4 mm)`);
      console.log(`     against the body NeDO collides with (thighs relieved): played: ${insideText(collisionCopy.played)}. Hidden lead-in: ${insideText(collisionCopy.hidden)}`);
      // Between the thighs the relieved collision body lies inside the mannequin as shown, by design, so cloth resting
      // there is "inside" the shown body. The body NeDO collides with is the one the contact must hold against.
      check('C: no recorded frame has cloth more than 2 mm inside the body NeDO collides with (thighs relieved; the CUDA tests\' measure)', collisionCopy.played.framesInside2mm === 0 && collisionCopy.hidden.framesInside2mm === 0,
        `played: ${collisionCopy.played.framesInside2mm} frames, deepest ${collisionCopy.played.depthMaxMm.toFixed(2)} mm; hidden lead-in: ${collisionCopy.hidden.framesInside2mm} frames, deepest ${collisionCopy.hidden.depthMaxMm.toFixed(2)} mm`);
      const t = walk.clip, playback = (s) => Math.min(steps, Math.round(s * 300));
      await render(page, `walk-trousers-${fit}-${quality}.png`, [t.start + 1.0, t.start + 2.6, t.duration].map((time) => ({ label: `trousers ${fit}, ${time.toFixed(1)} s`, recording, step: playback(time) - (playback(time) % 10), color: TROUSER_SKIN })), scene, walking);
    }
    await context.close();

    // The speed items on the trousers: the walk without them and as shipped, from one drape, in the bundled service.
    if (!args.includes('--no-fidelity')) {
      const page = await bundledPage(), full = ITERATIONS[quality];
      const variants = [['reference', [full, NEVER]], ['reference again', [full, NEVER]], [`walking at ${SHIPPED[0]} iterations, as the dress`, [SHIPPED[0], SHIPPED[1]]],
        [`both items (shipped: walking at ${Math.min(full, SHIPPED[2][quality])})`, SHIPPED]];
      const f = await page.evaluate(walkSession, { mode: 'service', moduleUrl: '/walk.js', scene, motion: walk.request, clipStartStep: walk.clipStartStep, drapeSeconds: 23, wallLimitMs: 1_500_000, shipped: SHIPPED,
        walks: variants.map(([name, values]) => ({ name, switches: values, dropKeptLeadIn: true, keepFrames: true })) });
      if (f.error) check('C: the trouser walk with and without the items runs in the bundled service', false, `${f.error.code}: ${f.error.message}`);
      else {
        const recordings = f.walks.map((w) => recordingOf(w, vertexCount));
        trouserWalks.reference = recordings[0];
        const rows = f.walks.map((w, k) => {
          keep(`trousers-${fit}-${quality}-${w.name.replace(/[^a-z0-9]+/gi, '-').replace(/-+$/, '')}`, w, recordings[k]);
          const shown = frameStats(recordings[k], walking.visible, walking.faces, stitchesOf(scene), walk.clipStartStep);
          const copy = frameStats(recordings[k], walking.body, walking.faces, stitchesOf(scene), walk.clipStartStep, true);
          return { name: w.name, seconds: w.recordMs / 1000, whole: !w.cancelled && w.finite && w.restored && w.gpuRestored === true && w.frameSteps.at(-1) === steps, seamMaxMm: shown.played.seamMaxMm, seamMaxStep: shown.played.seamMaxStep,
            hiddenSeamMaxMm: shown.hidden.seamMaxMm, speedMax: w.speedMax, inside: shown.played, insideCollision: copy.played, afterLeadIn: summary(apart(recordings[k], recordings[0], walk.clipStartStep)),
            ...garmentMeasures(recordings[k], scene.triangles, walk.clipStartStep),
            jump: w.frameSteps.flatMap((s, i) => (i && s - w.frameSteps[i - 1] > MOTION_RECORD_STEPS ? [[w.frameSteps[i - 1], s]] : []))[0] ?? null };
        });
        report.trousers.fidelity = { drape: { ...f.drape, positions: undefined }, rows };
        for (const r of rows) {
          console.log(`     trousers ${r.name}: ${r.seconds.toFixed(1)} s${r.jump ? ` (lead-in at rest by step ${r.jump[0]})` : ''}; against the reference ${r.afterLeadIn.meanMm.toFixed(2)} mm mean, ${r.afterLeadIn.maxMm.toFixed(0)} mm at most; stretch p99 ${r.stretchP99.toFixed(3)}, largest ${r.stretchMax.toFixed(3)}; top dropped ${r.topDropMm.toFixed(0)} mm`);
          console.log(`        seams played ${r.seamMaxMm.toFixed(2)} mm (step ${r.seamMaxStep}), hidden ${r.hiddenSeamMaxMm.toFixed(2)} mm; inside as shown: ${insideText(r.inside)}; inside the collision body: ${insideText(r.insideCollision)}`);
        }
        const [ref, again, , shipped] = rows;
        check('C: every trouser variant walks whole from one drape, which is back on the GPU after each, bit for bit', f.gpuDrapeIsFrame === true && rows.every((r) => r.whole), `drape ${f.drape.time.toFixed(1)} s, seams ${f.drape.maxSeamGapMm.toFixed(2)} mm`);
        check('C: the shipped items keep the trouser seams within 2 mm of the reference (walk as played; the nearer of its two runs)', seamsNear(shipped, ref, again),
          `${shipped.seamMaxMm.toFixed(2)} mm against ${ref.seamMaxMm.toFixed(2)} and ${again.seamMaxMm.toFixed(2)} mm`);
        check('C: the shipped trouser walk stays as close to the reference as the reference does to itself (mean as played, 25% margin)', withinNoise(shipped, again),
          `shipped ${shipped.afterLeadIn.meanMm.toFixed(2)} mm, reference again ${again.afterLeadIn.meanMm.toFixed(2)} mm`);
      }
      await page.close();
    }

    // The same trouser walk in the local CUDA engine, from its own 23 s drape of the same scene.
    if (cudaUrl) {
      const d = await walkCuda(scene, walk.request, vertexCount, 23);
      if (d.error) check('C: the local CUDA engine records the same trouser walk', false, d.error);
      else {
        keep(`trousers-${fit}-${quality}-cuda`, { trace: [] }, d.recording);
        const stitches = stitchesOf(scene), shown = frameStats(d.recording, walking.visible, walking.faces, stitches, walk.clipStartStep);
        const copy = frameStats(d.recording, walking.body, walking.faces, stitches, walk.clipStartStep, true), measures = garmentMeasures(d.recording, scene.triangles, walk.clipStartStep);
        const against = (recording) => (recording ? summary(apart(recording, d.recording, walk.clipStartStep)) : null);
        report.trousers.cuda = { device: d.device, drape: d.drape, recordMs: d.recordMs, speedMax: d.speedMax, restored: d.restored, shown, collisionCopy: copy, ...measures,
          browserShipped: against(trouserWalks.shipped), browserReference: against(trouserWalks.reference) };
        check('C: the local CUDA engine drapes the trousers 23 s and records the same walk whole, its drape back afterwards', (d.drape.settled === true || d.drape.time >= 23) && d.recording.frameSteps.at(-1) === steps && d.restored,
          `${d.device}: drape ${d.drape.time.toFixed(2)} s simulated in ${seconds(d.drape.wallMs)}, seams ${d.drape.maxSeamGapMm?.toFixed(2)} mm; walk ${seconds(d.recordMs)}`);
        const ours = report.trousers.walk?.shown;
        check('C: the trouser walk\'s largest seam gap as played is within 2 mm of CUDA\'s', ours !== undefined && Math.abs(ours.played.seamMaxMm - shown.played.seamMaxMm) <= 2,
          `browser (as shipped) ${ours?.played.seamMaxMm.toFixed(2)} mm, CUDA ${shown.played.seamMaxMm.toFixed(2)} mm (step ${shown.played.seamMaxStep})`);
        console.log(`     CUDA trousers: stretch p99 ${measures.stretchP99.toFixed(3)}, largest ${measures.stretchMax.toFixed(3)}; top dropped ${measures.topDropMm.toFixed(0)} mm; speed at most ${d.speedMax.toFixed(2)} m/s`);
        console.log(`     CUDA trousers, cloth inside the mannequin as shown: played: ${insideText(shown.played)}. Hidden lead-in: ${insideText(shown.hidden)}`);
        console.log(`     CUDA trousers, against the body it collides with (thighs relieved): played: ${insideText(copy.played)}. Hidden lead-in: ${insideText(copy.hidden)}`);
        for (const [name, s] of [['as shipped', report.trousers.cuda.browserShipped], ['reference (no items)', report.trousers.cuda.browserReference]]) {
          if (s) console.log(`     the trouser walk as played, browser ${name} against CUDA: ${s.meanMm.toFixed(2)} mm mean, ${s.maxMm.toFixed(0)} mm at most (last frame ${s.atLast.meanMm.toFixed(2)} mm mean)`);
        }
        const page = await browser.newPage(), t = walk.clip, playback = (s) => Math.min(steps, Math.round(s * 300)), times = [t.start + 1.0, t.start + 2.6, t.duration];
        await render(page, `walk-trousers-${fit}-${quality}-cuda.png`, [...times.map((time) => ({ label: `browser (shipped), ${time.toFixed(1)} s`, recording: trouserWalks.shipped, step: playback(time) - (playback(time) % 10), color: TROUSER_SKIN })),
          ...times.map((time) => ({ label: `CUDA, ${time.toFixed(1)} s`, recording: d.recording, step: playback(time) - (playback(time) % 10), color: TROUSER_SKIN }))].filter((row) => row.recording), scene, walking);
        await page.close();
      }
    }
  }
  check('no page errors', report.pageErrors.length === 0, report.pageErrors.join(' | ') || 'none');
  check('no request left this computer', report.offSiteRequests.length === 0, report.offSiteRequests.join(', ') || 'none');
} finally {
  await browser.close();
  for (const server of servers) server.close();
}
fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 1)}\n`);
console.log(`check-walk: ${report.checks.length - failed}/${report.checks.length} checks passed; report and renders in ${path.relative(root, out)}.`);
process.exitCode = failed ? 1 : 0;
