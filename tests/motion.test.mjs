// NEW: the recorded walk: the clip the engine receives, the client that records it, and playback.
// The transport is mocked here; backend/gpu_smoke.py records a real motion on the CUDA solver.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);
const mannequin = await import('../.test-build/src/mannequin/mannequin.js');
const motion = await import('../.test-build/src/motion/motion.js');
const { livePlaybackClock } = await import('../.test-build/src/motion/livePlayback.js');
const { NedoClient } = await import('../.test-build/src/physics/nedoClient.js');
const { httpTransport } = await import('../.test-build/src/physics/sim/httpTransport.dev.js');
const { decodeBase64, encodeBase64 } = await import('../.test-build/src/physics/nedoProtocol.js');

const read = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const assets = mannequin.parseMannequinAssets(await read('../assets/models/makehuman-female.json'));
const rig = mannequin.parseMannequinRig(await read('../assets/models/makehuman-female-rig.json'));
const fitted = mannequin.fitMannequinRig(rig, mannequin.createMannequinGeometry(assets, mannequin.DEFAULT_BODY_SETTINGS, 'A-pose'));
const clip = motion.createWalkClip(fitted);
const head = (time) => { const world = mannequin.poseRig(fitted, clip.pose(time)); return (name) => { const e = world[rig.bones.findIndex((bone) => bone.name === name)].elements; return [e[12], e[13], e[14]]; }; };
const angle = (a, b) => Math.acos(Math.min(1, a.reduce((sum, value, axis) => sum + value * b[axis], 0) / Math.hypot(...a) / Math.hypot(...b)));

test('the walk starts in the draped pose, and playback opens on the body standing at ease', () => {
  const bind = fitted.bindPositions, draped = mannequin.skinMannequin(fitted, clip.pose(0));
  for (let index = 0; index < bind.length; index++) assert.ok(Math.abs(draped[index] - bind[index]) < 1e-6, 'the first pose must be the draped body');
  // Playback starts after the lead-in: feet under the hips, arms hanging, and the body has been still.
  const at = head(clip.start);
  for (const side of ['L', 'R']) {
    const hip = at(`upperleg01.${side}`), ankle = at(`foot.${side}`), shoulder = at(`upperarm01.${side}`), elbow = at(`lowerarm01.${side}`), wrist = at(`wrist.${side}`);
    assert.ok(Math.abs(ankle[0]) > 0.04 && Math.abs(ankle[0]) < Math.abs(hip[0]), `the ${side} foot stands under the hip, not out to the side`);
    assert.ok(Math.atan2(Math.hypot(elbow[0] - shoulder[0], elbow[2] - shoulder[2]), shoulder[1] - elbow[1]) < 0.2, `the ${side} upper arm hangs`);
    assert.ok(angle(elbow.map((value, axis) => value - shoulder[axis]), wrist.map((value, axis) => value - elbow[axis])) < 0.3, `the ${side} elbow is relaxed`);
  }
  const before = mannequin.skinMannequin(fitted, clip.pose(clip.start - 0.5)), shown = mannequin.skinMannequin(fitted, clip.pose(clip.start));
  for (let index = 0; index < shown.length; index++) assert.ok(Math.abs(before[index] - shown[index]) < 1e-9, 'the garment settles on a still body before playback starts');
});

test('the walk steps on planted feet, swings the arms against the legs and stops at ease', () => {
  const feet = ['L', 'R'].map((side) => {
    const foot = rig.bones.findIndex((item) => item.name === `foot.${side}`), list = [];
    for (let vertex = 0; vertex < rig.vertexCount; vertex++) {
      let total = 0;
      for (let k = 4 * vertex; k < 4 * vertex + 4; k++) {
        const index = rig.skinIndices[k];
        if (index === foot || rig.bones[index].parent === foot) total += rig.skinWeights[k];
      }
      if (total > 0.5) list.push(vertex);
    }
    return list;
  });
  const heels = feet.map((list) => {
    const back = Math.min(...list.map((v) => fitted.bindPositions[3 * v + 2]));
    return list.filter((v) => fitted.bindPositions[3 * v + 2] < back + 0.04);
  });
  const steps = [];
  let previous = null, lowest = Infinity, slide = 0, airborne = [0, 0], samples = 0;
  for (let time = clip.start; time <= clip.duration; time += 1 / 60) {
    const body = mannequin.skinMannequin(fitted, clip.pose(time)); samples++;
    for (let index = 1; index < body.length; index += 3) lowest = Math.min(lowest, body[index]);
    const contact = feet.map((list, foot) => { const touching = list.filter((vertex) => body[vertex * 3 + 1] < 0.003); if (!touching.length) airborne[foot]++; return touching; });
    assert.ok(contact.some((list) => list.length), `no flight phase at ${time} s`);
    for (let foot = 0; foot < 2; foot++) {
      if (previous?.contact[foot].length && !contact[foot].length) steps.push(foot);
      const heel = Math.min(...heels[foot].map((v) => body[3 * v + 1]));
      if (time > clip.start + 0.6 && time < clip.duration - 1.65) {
        assert.ok(heel > 0.04, `the heel stays up through support at ${time} s (${heel} m)`);
      }
      if (!previous || time > clip.duration - 1) assert.ok(heel < 0.003, 'flat stance before and after the walk');
    }
    // A vertex resting on the floor in two samples 1/60 s apart has not slid: the feet do not glide.
    if (previous) for (let foot = 0; foot < 2; foot++) for (const vertex of contact[foot]) if (previous.contact[foot].includes(vertex))
      slide = Math.max(slide, Math.hypot(body[vertex * 3] - previous.body[vertex * 3], body[vertex * 3 + 2] - previous.body[vertex * 3 + 2]));
    previous = { body, contact };
  }
  assert.ok(lowest > -0.001, `nothing goes through the floor (lowest ${lowest} m)`);
  assert.ok(slide < 0.002, `a foot on the floor slid ${slide} m in 1/60 s`);
  assert.deepEqual(steps, [1, 0, 1, 0, 1, 0, 1, 0], 'four distinct swings per foot, right first');
  for (const count of airborne) assert.ok(count > samples * 0.15 && count < samples * 0.5, 'each foot spends part of the walk in the air');
  // The legs alternate and the opposite arm swings forward with each leg.
  const lead = (time) => head(time)('foot.R')[2] - head(time)('foot.L')[2];
  let rightAhead = -Infinity, leftAhead = Infinity, rightTime = 0, leftTime = 0;
  for (let time = clip.start; time <= clip.duration; time += 1 / 60) { const value = lead(time); if (value > rightAhead) { rightAhead = value; rightTime = time; } if (value < leftAhead) { leftAhead = value; leftTime = time; } }
  assert.ok(rightAhead > 0.3 && leftAhead < -0.3, `steps of a natural length (${rightAhead}, ${leftAhead} m)`);
  const wristLead = (time) => head(time)('wrist.L')[2] - head(time)('wrist.R')[2];
  assert.ok(wristLead(rightTime) > 0.05 && wristLead(leftTime) < -0.05, 'the left arm swings forward with the right leg, and the other way round');
  const travel = clip.anchor(clip.duration).z - clip.anchor(0).z;
  assert.ok(travel > 3.5 && travel < 4.2, `travelled ${travel} m`);
  const end = head(clip.duration);
  assert.ok(Math.abs(end('foot.L')[2] - end('foot.R')[2]) < 0.01, 'the feet close side by side');
  const settled = mannequin.skinMannequin(fitted, clip.pose(clip.duration - 1)), last = mannequin.skinMannequin(fitted, clip.pose(clip.duration));
  for (let index = 0; index < last.length; index++) assert.ok(Math.abs(settled[index] - last[index]) < 1e-9, 'the body stands still at the end');
});

test('the runway stride rolls over the toe joints, clears the passing foot and keeps the head steady', () => {
  const index = (name) => rig.bones.findIndex((bone) => bone.name === name);
  const pitch = (matrix) => Math.atan2(matrix.elements[6], matrix.elements[5]);
  const landings = [];
  let high = 0, rolled = 0, lastZ = -Infinity, passing = 0, sway = 0;
  for (let frame = 0; frame <= 360; frame++) {
    const time = clip.start + 1.15 + frame / 120;
    const pose = clip.pose(time), world = mannequin.poseRig(fitted, pose);
    const skin = mannequin.skinningMatrices(fitted, pose);
    const foot = world[index('foot.R')].elements, other = world[index('foot.L')].elements;
    const heelPitch = pitch(skin[index('foot.R')]), toePitch = pitch(skin[index('toe1-1.R')]);
    if (foot[14] - lastZ < 0.0001 && foot[14] > other[14] && Math.abs(foot[12]) < 0.02) {
      if (!landings.length || time - landings.at(-1) > 0.8) landings.push(time);
      if (heelPitch > 0.3 && Math.abs(toePitch) < 0.12) rolled++;
    }
    if (Math.abs(foot[14] - other[14]) < 0.02) {
      assert.ok(Math.abs(foot[12] - other[12]) > 0.09, 'the swinging ankle moves around its partner');
      passing++;
    }
    high = Math.max(high, heelPitch);
    sway = Math.max(sway, Math.abs(world[index('head')].elements[12]));
    lastZ = foot[14];
  }
  assert.ok(rolled > 10 && high > 1.1, 'toe pads stay down under load and the heel peels up behind the knee');
  assert.ok(passing > 0 && sway < 0.016, 'the head stays centred through the weight transfer');
  assert.ok(landings.length >= 2 && Math.abs(landings[1] - landings[0] - 1.2) < 0.06, 'about 36 frames per stride at 30 fps');
});

test('weight shifts before the first step, each landing flows on and the hips rise and fall without a jolt', () => {
  const dt = 1 / 120, sides = ['L', 'R'];
  const heights = [], speedUps = [0, 0], resting = [true, true];
  const ready = head(clip.start + 0.3);
  assert.ok((ready('upperleg01.L')[0] + ready('upperleg01.R')[0]) / 2 > 0.02, 'load the left leg before travelling');
  assert.equal(clip.anchor(clip.start + 0.3).z, clip.anchor(clip.start).z);
  let previous = null, jolt = 0;
  for (let time = clip.start; time <= clip.duration; time += dt) {
    const at = head(time), ankles = sides.map((side) => at(`foot.${side}`));
    heights.push((at('upperleg01.L')[1] + at('upperleg01.R')[1]) / 2);
    if (heights.length > 2) jolt = Math.max(jolt, Math.abs(heights.at(-1) - 2 * heights.at(-2) + heights.at(-3)) / dt / dt);
    ankles.forEach((ankle, foot) => {
      if (!previous) return;
      // The ankle stays high throughout support. Count distinct accelerations
      // independently of the four swings measured at the soles above.
      const speed = Math.hypot(...ankle.map((value, axis) => (value - previous[foot][axis]) / dt));
      if (resting[foot] && speed > 0.25) { speedUps[foot]++; resting[foot] = false; } else if (!resting[foot] && speed < 0.12) resting[foot] = true;
    });
    previous = ankles;
  }
  assert.deepEqual(speedUps, [4, 4], 'each foot moves off from rest once per step');
  assert.ok(jolt < 9, `the hips rise and fall without a jolt (${jolt} m/s²)`);
});

test('the elbow follows through after the upper arm reverses and the same pose can be scrubbed', () => {
  const samples = [];
  for (let frame = 0; frame < 140; frame++) {
    const time = clip.start + 1.5 + frame / 120, at = head(time);
    const shoulder = at('upperarm01.L'), elbow = at('lowerarm01.L'), wrist = at('wrist.L');
    const upper = elbow.map((x, axis) => x - shoulder[axis]);
    const forearm = wrist.map((x, axis) => x - elbow[axis]);
    samples.push({ time, swing: upper[2], bend: angle(upper, forearm) });
  }
  const peak = (key) => samples.reduce((a, b) => a[key] > b[key] ? a : b).time;
  const lag = peak('bend') - peak('swing');
  assert.ok(lag > 0.04 && lag < 0.18, `elbow follows the arm by ${lag} s`);
  const forward = clip.pose(peak('swing'));
  clip.pose(clip.duration);
  assert.deepEqual(clip.pose(peak('swing')), forward);
});

test('short legs take shorter steps without jolting the pelvis in the wider trouser stance', () => {
  const measurements = { ...mannequin.DEFAULT_BODY_SETTINGS.measurements, heightCm: 145, inseamCm: 62 };
  const geometry = mannequin.createMannequinGeometry(assets, { ...mannequin.DEFAULT_BODY_SETTINGS, measurements }, 'A-pose', { openLegs: true });
  const short = mannequin.fitMannequinRig(rig, geometry);
  const walk = motion.createWalkClip(short, { trousers: true });
  const travel = (c) => c.anchor(c.duration).z - c.anchor(0).z;
  assert.ok(travel(walk) < travel(clip) && travel(walk) > 3);
  const hips = ['L', 'R'].map((side) => rig.bones.findIndex((bone) => bone.name === `upperleg01.${side}`));
  const heights = [];
  for (let time = walk.start; time < walk.duration; time += 1 / 120) {
    const world = mannequin.poseRig(short, walk.pose(time));
    heights.push((world[hips[0]].elements[13] + world[hips[1]].elements[13]) / 2);
  }
  const acceleration = heights.slice(2).map((y, i) => Math.abs(y - 2 * heights[i + 1] + heights[i]) * 120 ** 2);
  assert.ok(Math.max(...acceleration) < 9, `peak hip acceleration ${Math.max(...acceleration)} m/s²`);
});

test('the sampled walk gives NeDO one smooth body pose per fixed step', () => {
  const { boneCount, steps, matrices } = motion.sampleMotion(fitted, clip);
  assert.equal(boneCount, rig.bones.length); assert.equal(steps, Math.round(clip.duration * 300)); assert.equal(matrices.length, (steps + 1) * boneCount * 12);
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
  for (let index = 0; index < boneCount * 12; index++) assert.ok(Math.abs(matrices[index] - identity[index % 12]) < 1e-6);
  // Every 20th body vertex: no position jumps, so no contact impulse on the cloth from the body itself.
  const bind = fitted.bindPositions, dt = 1 / 300;
  const at = (step, vertex, out) => {
    out.fill(0);
    for (let k = 0; k < 4; k++) {
      const weight = rig.skinWeights[vertex * 4 + k], m = (step * boneCount + rig.skinIndices[vertex * 4 + k]) * 12;
      for (let row = 0; row < 3; row++) out[row] += weight * (matrices[m + row * 4] * bind[vertex * 3] + matrices[m + row * 4 + 1] * bind[vertex * 3 + 1] + matrices[m + row * 4 + 2] * bind[vertex * 3 + 2] + matrices[m + row * 4 + 3]);
    }
    return out;
  };
  let speed = 0, acceleration = 0;
  for (let vertex = 0; vertex < rig.vertexCount; vertex += 20) {
    let a = at(0, vertex, [0, 0, 0]), b = at(1, vertex, [0, 0, 0]);
    for (let step = 2; step <= steps; step++) {
      const c = at(step, vertex, [0, 0, 0]);
      speed = Math.max(speed, Math.hypot(...c.map((value, axis) => (value - b[axis]) / dt)));
      acceleration = Math.max(acceleration, Math.hypot(...c.map((value, axis) => (value - 2 * b[axis] + a[axis]) / dt / dt)));
      a = b; b = c;
    }
  }
  assert.ok(speed < 7, `fastest body point ${speed} m/s`);
  assert.ok(acceleration < 60, `largest body acceleration ${acceleration} m/s²`);
});

test('live playback absorbs bursts of NeDO frames without speeding through the buffer or passing the last frame', () => {
  const clock = livePlaybackClock(0, 0);
  let time = 0, edge = 0, peak = 0;
  for (let i = 1; i <= 600; i++) {
    // Two 100 ms chunks arrive almost together every second.
    if (i % 60 === 1 || i % 60 === 2) {
      edge += 0.1;
      clock.observe(edge, i / 60);
    }
    const next = clock.advance(time, edge, 1 / 60);
    assert.ok(next >= time && next <= edge);
    peak = Math.max(peak, (next - time) * 60);
    time = next;
  }
  assert.ok(peak < 0.35 && time > 1.65, `preview covered ${time} s with a peak rate of ${peak}`);
  for (let i = 0; i < 120; i++) time = clock.advance(time, edge, 1 / 60);
  assert.ok(time <= edge && time > edge - 0.001);
  // Scrubbing back leaves enough recorded material to play at normal speed.
  time = 0;
  for (let i = 0; i < 60; i++) time = clock.advance(time, edge, 1 / 60);
  assert.ok(time > 0.7 && time <= 1);
});

test('playback blends the recorded cloth between frames and holds the ends', () => {
  const recording = { steps: 20, vertexCount: 1, frameSteps: [0, 10, 20], frames: new Float32Array([0, 0, 0, 1, 2, 3, 3, 2, 1]), maxSeamGapMm: 0 };
  const out = new Float32Array(3);
  motion.recordedClothAt(recording, 5 / 300, out); assert.deepEqual([...out], [0.5, 1, 1.5]);
  motion.recordedClothAt(recording, 15 / 300, out); assert.deepEqual([...out], [2, 2, 2]);
  motion.recordedClothAt(recording, 1, out); assert.deepEqual([...out], [3, 2, 1]);
  motion.recordedClothAt(recording, -1, out); assert.deepEqual([...out], [0, 0, 0]);
  const bytes = new Uint8Array([0, 1, 2, 250, 255, 128]);
  assert.deepEqual([...decodeBase64(encodeBase64(bytes))], [...bytes]);
});

// ---------------------------------------------------------------------------------------------
const sessionId = 'motion_session_1234567890';
const vertices = [0, 1, .3, .1, 1, .3, 0, 1.1, .3];
const scene = { protocol: 1, rest: [0, 0, 0, .1, 0, 0, 0, .1, 0], positions: vertices, triangles: [0, 1, 2], stitches: [], stitchRatios: [],
  pins: [], pinTargets: [], grab: null, fabric: { weightGsm: 180, drapeStiffness: .4 }, windStrength: 0, assemblyAnchors: [], assemblyHold: [],
  body: { positions: [], triangles: [] }, quality: 'balanced', pieces: [{ id: 'panel', startVertex: 0, vertexCount: 3 }] };
const frame = (steps) => ({ positions: vertices, time: steps / 300, fixedSteps: steps, maxVelocity: 0, rmsVelocity: 0, settled: true, sewingFraction: 1 });
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const packedFrames = (steps) => encodeBase64(new Float32Array(steps.flatMap((step) => vertices.map((value, index) => index % 3 === 2 ? value + step / 1000 : value))));
const request = { boneCount: 1, steps: 300, matrices: 'AAAA', skinIndices: 'AAAA', skinWeights: 'AAAA' };

function motionServer({ begin, failStepAt, total = 300 } = {}) {
  const calls = [];
  let step = 0;
  const fetcher = async (url, init = {}) => {
    const method = init.method || 'GET';
    calls.push(`${method} ${url.replace(`/api/nedo/sessions/${sessionId}`, '~')}`);
    if (url.endsWith('/sessions')) return json({ engine: 'NeDO', protocol: 1, sessionId, vertexCount: 3, frame: frame(0), preflight: {} });
    if (url.endsWith('/motion') && method === 'POST') {
      if (begin) return begin();
      step = 0;
      return json({ steps: total, step: 0, done: false, frameSteps: [0], frames: packedFrames([0]), maxSeamGapMm: 0.1 });
    }
    if (url.endsWith('/motion/step')) {
      if (failStepAt === step + 150) return json({ error: 'nedo_motion_failed', message: 'NeDO stopped this simulation: fixture.' }, 500);
      const from = step; step += 150;
      const frameSteps = Array.from({ length: 15 }, (_, index) => from + 10 * (index + 1));
      return json({ steps: total, step, done: step === total, frameSteps, frames: packedFrames(frameSteps), maxSeamGapMm: step / 1000, maxSpeed: 1 });
    }
    if (url.endsWith('/motion') && method === 'DELETE') return json(frame(8));
    if (method === 'DELETE') return new Response(null, { status: 204 });
    return json(frame(8));
  };
  return { fetcher, calls };
}
async function drapedClient(server) {
  const frames = [];
  const client = new NedoClient(scene, { onFrame: (value) => frames.push(value) }, httpTransport(server.fetcher));
  client.setRunning(true); await client.advance(8 / 300, { pins: [], pinTargets: [], grab: null, fabric: scene.fabric, windStrength: 0 });
  client.setRunning(false);
  return { client, frames };
}

test('the client records a motion in chunks, then the engine restores the drape', async () => {
  const server = motionServer(), { client, frames } = await drapedClient(server), progress = [];
  assert.equal(client.canRecordMotion, true); assert.equal(frames.length, 2);
  const recording = await client.recordMotion(request, (fraction) => progress.push(fraction));
  assert.deepEqual(progress, [0, .5, 1]);
  assert.equal(recording.frameSteps.length, 31); assert.equal(recording.frameSteps.at(-1), 300);
  assert.equal(recording.frames.length, 31 * 9); assert.ok(Math.abs(recording.frames.at(-1) - (.3 + .3)) < 1e-6);
  assert.equal(recording.maxSeamGapMm, .3);
  assert.deepEqual(server.calls.slice(-4), ['POST ~/motion', 'POST ~/motion/step', 'POST ~/motion/step', 'DELETE ~/motion']);
  assert.equal(frames.length, 3, 'the restored drape is shown again'); assert.equal(frames.at(-1).fixedSteps, 8);
  assert.equal(client.canRecordMotion, true, 'the session stays usable');
});

test('a refused motion keeps the session, a cancelled one stops early, a failed one releases it', async () => {
  const refused = motionServer({ begin: () => json({ error: 'invalid_motion', message: 'Release the fabric pins before recording a motion.' }, 422) });
  const first = await drapedClient(refused);
  await assert.rejects(first.client.recordMotion(request), /fabric pins/);
  assert.equal(first.client.canRecordMotion, true);
  assert.ok(!refused.calls.includes('DELETE ~'), 'a refusal must not release the GPU session');

  const cancelled = motionServer(), second = await drapedClient(cancelled);
  const pending = second.client.recordMotion(request, () => second.client.cancelMotion());
  assert.equal(await pending, null);
  assert.deepEqual(cancelled.calls.slice(-2), ['POST ~/motion', 'DELETE ~/motion']);
  assert.equal(second.client.canRecordMotion, true);

  const failing = motionServer({ failStepAt: 300 }), third = await drapedClient(failing);
  await assert.rejects(third.client.recordMotion(request), /NeDO stopped/);
  assert.equal(third.client.isDisposed, true);
  await assert.rejects(third.client.recordMotion(request), /Drape the garment/);
});

// ONLINE: the walk plays while NeDO records it.
test('the client hands the page the recording as it grows, and resolves to that same recording, whole', async () => {
  const server = motionServer({ total: 1500 }), { client } = await drapedClient(server), parts = [];
  const recording = await client.recordMotion(request, undefined, (part, fraction) => parts.push({ part, frames: part.frameSteps.length, capacity: part.frames.length, fraction }));
  assert.deepEqual(parts.map(({ frames, fraction }) => [frames, fraction]), Array.from({ length: 11 }, (_, i) => [i ? 1 + 15 * i : 1, i / 10]));
  assert.ok(parts.every(({ part }) => part === recording), 'one recording, growing');
  assert.ok(parts.every(({ frames, capacity }) => capacity >= frames * 9) && parts.at(-1).capacity > parts[0].capacity, 'its buffer grew ahead of the frames');
  assert.equal(recording.frames.length, 151 * 9, 'and is trimmed when whole');
  for (const at of [0, 70, 150]) assert.ok(Math.abs(recording.frames[at * 9 + 8] - (vertices[8] + recording.frameSteps[at] / 1000)) < 1e-6, `frame ${at} kept through the growth`);
  // A cancelled recording hands over nothing more.
  const cancelled = motionServer({ total: 1500 }), other = await drapedClient(cancelled), seen = [];
  assert.equal(await other.client.recordMotion(request, undefined, (part) => { seen.push(part.frameSteps.length); other.client.cancelMotion(); }), null);
  assert.deepEqual(seen, [1]);
});

// ONLINE (review of Stage 4): the page's failure is not the engine's.
test('a page that fails while showing the walk does not stop the recording or release the session', async (t) => {
  const errors = t.mock.method(console, 'error', () => {});
  const server = motionServer(), { client } = await drapedClient(server);
  const recording = await client.recordMotion(request, undefined, () => { throw new Error('the view broke'); });
  assert.equal(recording.frameSteps.length, 31, 'recorded whole');
  assert.deepEqual(server.calls.slice(-4), ['POST ~/motion', 'POST ~/motion/step', 'POST ~/motion/step', 'DELETE ~/motion']);
  assert.equal(client.isDisposed, false); assert.equal(client.canRecordMotion, true);
  assert.equal(errors.mock.callCount(), 3); assert.match(errors.mock.calls[0].arguments[0], /the view broke/);
});

test('a part the worker transfers as a Float32Array is read like the base64 one, and checked the same way', async () => {
  const { readNedoMotionChunk } = await import('../.test-build/src/physics/nedoProtocol.js');
  const floats = Float32Array.from([...vertices, ...vertices]), part = { steps: 300, step: 20, done: false, frameSteps: [10, 20], frames: floats, maxSeamGapMm: 0 };
  const read = readNedoMotionChunk(part, 3, 0);
  assert.equal(read.frames, floats); assert.deepEqual(read.frameSteps, [10, 20]);
  assert.deepEqual(readNedoMotionChunk({ ...part, frames: encodeBase64(floats) }, 3, 0).frames, floats);
  for (const frames of [new Float32Array(17), Float32Array.from([NaN, ...vertices.slice(1), ...vertices]), new Float64Array(18), Array.from(floats)]) {
    assert.throws(() => readNedoMotionChunk({ ...part, frames }, 3, 0), /invalid motion recording/);
  }
  assert.throws(() => readNedoMotionChunk({ ...part, step: 300, done: false }, 3, 0), /invalid motion recording/, 'done must say whether the last step is reached');
});
