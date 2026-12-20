// ONLINE: the walking body between steps (src/engine/motionBody.ts), ported from the local
// engine's motion recording (backend/nedo_engine.py): skinning, the still stretch where the lead-in ends, the
// trousers' leg relief and the still air's drag. The session's use of them is in engine-session.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';

const { LegRelief, MotionBody, airDrag, gapTo, LEG_RELIEF_MARGIN, LEG_RELIEF_MAX, MAX_LEG_RELIEF_PAIRS } = await import('../.test-build/src/engine/motionBody.js');
const { BODY_CONTACT_RADIUS, CLOTH_CONTACT_RADIUS } = await import('../.test-build/src/engine/drape.js');

/** A motion as validateMotion returns it: per step, each bone's row-major 3x4 matrix. */
function motion(steps, bones, matrixAt, skinIndices, skinWeights, legRelief = null) {
  const matrices = new Float32Array((steps + 1) * bones * 12);
  for (let s = 0; s <= steps; s++) for (let b = 0; b < bones; b++) matrices.set(matrixAt(s, b), (s * bones + b) * 12);
  return { boneCount: bones, steps, matrices, skinIndices: Uint16Array.from(skinIndices), skinWeights: Float32Array.from(skinWeights), legRelief };
}
const shift = (x, y = 0, z = 0) => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
const FLOOR = [-1, 0, -1, -1, 0, 1, 1, 0, 1, 1, 0, -1];

test('the body is skinned with four weighted bones a vertex, and the floor follows it unmoved', () => {
  const positions = Float32Array.from([0.1, 1, 0, 0.3, 1.2, 0.1, ...FLOOR]);
  // Bone 0 stays, bone 1 carries 1 cm along x a step; vertex 0 hangs on bone 1 a quarter, vertex 1 on bone 1 alone.
  const walk = motion(4, 2, (s, b) => shift(b * 0.01 * s), [0, 1, 0, 0, 1, 0, 0, 0], [0.75, 0.25, 0, 0, 1, 0, 0, 0]);
  const body = new MotionBody(walk, { positions, triangles: Uint32Array.of(2, 3, 4, 2, 4, 5) }, 2, 'balanced');
  const out = new Float32Array(positions.length);
  const mean = body.at(4, out);
  assert.deepEqual(Array.from(out), Array.from(Float32Array.from([0.1 + 0.01, 1, 0, 0.3 + 0.04, 1.2, 0.1, ...body.floor])));
  assert.ok(Math.abs(mean[0] - (0.11 + 0.34) / 2) < 1e-7 && Math.abs(mean[1] - 1.1) < 1e-7, 'the mean of the skinned vertices, for the speed cap');
  assert.equal(body.startError(), 0);
});

test('the lead-in ends at the first stretch of 90 steps or more in which the body holds one pose', () => {
  const positions = Float32Array.from([0, 1, 0, ...FLOOR]);
  const make = (at) => new MotionBody(motion(400, 1, (s) => shift(at(s)), [0, 0, 0, 0], [1, 0, 0, 0]), { positions, triangles: new Uint32Array(0) }, 1, 'balanced');
  // Moves to step 30, stands to step 80 (too short), moves to 100, stands to 250, moves on.
  const body = make((s) => 0.001 * (Math.min(s, 30) + Math.max(0, Math.min(s, 100) - 80) + Math.max(0, s - 250)));
  assert.deepEqual(body.stillStretch(), [100, 250]);
  assert.equal(body.samePose(120, 250), true); assert.equal(body.samePose(250, 251), false);
  assert.equal(make((s) => 0.001 * s).stillStretch(), null, 'a body always moving has none');
  assert.deepEqual(make((s) => 0.001 * Math.max(0, s - 300)).stillStretch(), [0, 300], 'standing from the start counts');
});

test('a point\'s gap to a triangle is signed by the triangle\'s side, and measured to its edge outside it', () => {
  const points = [0, 0, 0, 1, 0, 0, 0, 1, 0];   // a triangle in z = 0, its normal +z
  const tri = [0, 1, 2];
  assert.ok(Math.abs(gapTo(0.2, 0.2, 0.005, points, tri, 0, 1) - 0.005) < 1e-12);
  assert.ok(Math.abs(gapTo(0.2, 0.2, -0.005, points, tri, 0, 1) + 0.005) < 1e-12);
  assert.ok(Math.abs(gapTo(-0.003, 0.5, 0.004, points, tri, 0, 1) - 0.005) < 1e-12, 'beyond the edge x = 0: 3-4-5');
  assert.equal(gapTo(0.2, 0.2, 0, points, tri, 0, 1), 0);
  assert.equal(gapTo(0, 0, 1, points, tri, 0, 0), Infinity, 'no triangle, no gap');
});

test('the thighs give way until the cloth has its room between them, both moving half the shortfall, and no more than 3 cm', () => {
  // Two 10 cm plates 4 mm apart, facing each other: the left one's outside faces +x, the right one's -x.
  const at = (x) => [x, 0, 0, x, 0.1, 0, x, 0, 0.1, x, 0.1, 0.1];
  const positions = Float64Array.from([...at(-0.002), ...at(0.002)]);
  const triangles = Uint32Array.of(0, 1, 2, 1, 3, 2, 4, 6, 5, 5, 6, 7);
  const relief = new LegRelief({ left: [0, 1, 2, 3], right: [4, 5, 6, 7] }, triangles, 8, 'balanced');
  assert.equal(relief.room, 2 * BODY_CONTACT_RADIUS.balanced + CLOTH_CONTACT_RADIUS);
  const amounts = relief.amounts(positions), expected = (relief.room + LEG_RELIEF_MARGIN - 0.004) / 2;
  assert.ok(Array.from(amounts).every((amount) => Math.abs(amount - expected) < 1e-12), `${Array.from(amounts)} vs ${expected}`);
  const normals = relief.normals(positions);
  assert.deepEqual(Array.from(normals.subarray(0, 3)), [1, 0, 0]); assert.deepEqual(Array.from(normals.subarray(12, 15)), [-1, 0, 0]);
  // Thighs pressed through each other: the move stops at LEG_RELIEF_MAX.
  const crossed = Float64Array.from([...at(0.05), ...at(-0.05)]);
  assert.ok(Array.from(relief.amounts(crossed)).every((amount) => Math.abs(amount - LEG_RELIEF_MAX) < 1e-12));
  // Far apart: nothing moves.
  assert.ok(Array.from(relief.amounts(Float64Array.from([...at(-0.1), ...at(0.1)]))).every((amount) => amount === 0));
});

test('the relief eases in over the first 60 steps and blends the amounts of the steps either side that are multiples of 10', () => {
  const at = (x) => [x, 0, 0, x, 0.1, 0, x, 0, 0.1, x, 0.1, 0.1];
  const positions = Float32Array.from([...at(-0.002), ...at(0.002), ...FLOOR]);
  const triangles = Uint32Array.of(0, 1, 2, 1, 3, 2, 4, 6, 5, 5, 6, 7, 8, 9, 10, 8, 10, 11);
  const walk = motion(100, 1, () => shift(0), new Array(32).fill(0), Array.from({ length: 32 }, (_, i) => (i % 4 === 0 ? 1 : 0)), { left: [0, 1, 2, 3], right: [4, 5, 6, 7] });
  const body = new MotionBody(walk, { positions, triangles }, 8, 'balanced');
  const full = (body.relief.room + LEG_RELIEF_MARGIN - 0.004) / 2, out = new Float32Array(positions.length);
  body.at(0, out);
  assert.equal(out[0], Math.fround(-0.002), 'not at step 0');
  body.at(15, out);
  const ease = (15 / 60) ** 2 * (3 - 2 * (15 / 60));
  assert.ok(Math.abs(out[0] - (-0.002 - full * ease)) < 1e-7, `${out[0]}`);
  body.at(80, out);
  assert.ok(Math.abs(out[0] - (-0.002 - full)) < 1e-7 && Math.abs(out[12] - (0.002 + full)) < 1e-7);
});

test('a relief the walk cannot work out is refused as an invalid motion: a thigh triangle on the floor, or too many pairs to compare', () => {
  const at = (x) => [x, 0, 0, x, 0.1, 0, x, 0, 0.1, x, 0.1, 0.1];
  const positions = Float32Array.from([...at(-0.002), ...at(0.002), ...FLOOR]);
  const legs = { left: [0, 1, 2, 3], right: [4, 5, 6, 7] }, weights = Array.from({ length: 32 }, (_, i) => (i % 4 === 0 ? 1 : 0));
  const walk = motion(20, 1, () => shift(0), new Array(32).fill(0), weights, legs);
  const plates = [0, 1, 2, 1, 3, 2, 4, 6, 5, 5, 6, 7, 8, 9, 10, 8, 10, 11];
  assert.ok(new MotionBody(walk, { positions, triangles: Uint32Array.from(plates) }, 8, 'balanced').relief, 'the plates alone are fine');
  // A triangle joining a thigh vertex to a floor corner: the relief, which moves the skinned body alone, would read past it.
  assert.throws(() => new MotionBody(walk, { positions, triangles: Uint32Array.from([...plates, 3, 8, 9]) }, 8, 'balanced'),
    { name: 'SceneValidationError', message: 'legRelief names a thigh vertex that shares a triangle with the floor.' });
  // 5,000 thigh vertices a leg, each in a triangle of its own leg: 2 x 5,000 x 5,000 pairs, over the 20 million allowed.
  const many = (from) => Array.from({ length: 5000 }, (_, i) => from + i);
  const left = many(0), right = many(5000), faces = Uint32Array.from([...left, ...right].flatMap((v) => [v, v, v]));
  assert.equal(MAX_LEG_RELIEF_PAIRS, 20_000_000);
  assert.throws(() => new LegRelief({ left, right }, faces, 10_000, 'balanced'), { name: 'SceneValidationError', message: /compares 50000000 thigh vertices and triangles of the other leg; at most 20000000/ });
  assert.ok(new LegRelief({ left: left.slice(0, 2000), right: right.slice(0, 2000) }, faces, 10_000, 'balanced'), '2 x 2,000 x 2,000 pairs are allowed');
});

test('a lopsided relief costs the pairs it is allowed, not every thigh vertex against every thigh triangle', () => {
  // A 250 x 250 grid: the left leg is every vertex but the last corner, the right leg that corner. Each vertex faces only
  // the other leg's triangles, under 0.2 million pairs; visiting every triangle would be 62,499 x 124,002 (about 8 billion).
  const n = 250, positions = new Float32Array(3 * n * n), faces = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) positions.set([i * 0.004, j * 0.004, 0.001 * Math.sin(i + j)], 3 * (i * n + j));
  for (let i = 0; i + 1 < n; i++) for (let j = 0; j + 1 < n; j++) { const a = i * n + j; faces.push(a, a + 1, a + n, a + 1, a + n + 1, a + n); }
  const corner = n * n - 1, relief = new LegRelief({ left: Array.from({ length: corner }, (_, v) => v), right: [corner] }, Uint32Array.from(faces), n * n, 'balanced');
  const started = performance.now(), amounts = relief.amounts(positions), took = performance.now() - started;
  assert.equal(amounts.length, n * n);
  assert.ok(amounts.every(Number.isFinite));
  assert.ok(took < 1500, `amounts took ${took.toFixed(0)} ms`);
});

test('still air pushes back on a moving triangle as the local engine does, damped for the batch it is held', () => {
  // A horizontal triangle (normal -y) falling at 2 m/s.
  const positions = [0, 0, 0, 1, 0, 0, 0, 0, 1], velocities = [0, -2, 0, 0, -2, 0, 0, -2, 0], masses = [0.01, 0.01, 0.01];
  const out = new Float32Array(9);
  airDrag(out, positions, velocities, [0, 1, 2], masses, 1 / 30);
  const k = 0.5 * 1.225 * 1.1 * 0.5 * 2, force = (k * 2) / 3 / (1 + (k / 3) * (1 / 30) / 0.01);
  for (let v = 0; v < 3; v++) assert.deepEqual(Array.from(out.subarray(3 * v, 3 * v + 3)), Array.from(Float32Array.of(0, force, 0)));
  // A vertex in no triangle has no drag.
  const lone = new Float32Array(12);
  airDrag(lone, [...positions, 5, 5, 5], [...velocities, 0, -2, 0], [0, 1, 2], [...masses, 0], 1 / 30);
  assert.deepEqual(Array.from(lone.subarray(9)), [0, 0, 0]);
});
