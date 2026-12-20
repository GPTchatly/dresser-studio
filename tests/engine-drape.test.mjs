// ONLINE: the drape rules Dresser runs between solver batches (src/engine/drape.ts), ported
// from backend/nedo_engine.py (seam_progress, _AssemblySupport, _refresh_frame's settle rule, ordered_pin_targets).
// Each expectation is the Python rule worked by hand; tests/engine-session.test.mjs checks them inside a session.
import test from 'node:test';
import assert from 'node:assert/strict';

const drape = await import('../.test-build/src/engine/drape.js');
const { AssemblySupport, SettleRule, sewingFraction, orderedPinTargets, grabTarget, seamGaps, DrapeRequestError } = drape;

test('seam progress measures closure and reaches 1 only when the seams are closed', () => {
  assert.equal(sewingFraction(0.05, 0.05, 0.08, false), 1, 'nothing sewn');
  assert.equal(sewingFraction(0.05, 0.0015, 0.004, true), 1, 'within 1.5 mm RMS and 4 mm');
  assert.equal(sewingFraction(0.05, 0.0015, 0.0041, true), 0.97);
  assert.equal(sewingFraction(0.05, 0.025, 0.03, true), 0.5);
  assert.equal(sewingFraction(0.05, 0.09, 0.1, true), 0, 'a seam opening wider counts as none');
  assert.equal(sewingFraction(0.0001, 0.00001, 0.005, true), 0.99333333333333333, 'the reference is at least 1.5 mm');
  assert.equal(sewingFraction(1, 0.0005, 0.0045, true), 0.999, 'an open seam never reports done');
});

test('the assembly holds the pieces until the seams are measured closed, then lets go over 0.4 s', () => {
  const early = new AssemblySupport(true);
  early.observe(0.1, 0.001, 0.001);
  assert.equal(early.phase, 'closing', 'never before 0.15 s');
  early.observe(0.16, 0.001, 0.001);
  assert.equal(early.phase, 'releasing', 'closed since 0.1 s: ready after 0.15 s');

  const support = new AssemblySupport(true);
  support.observe(0.1, 0.05, 0.08);
  support.observe(0.16, 0.001, 0.001);
  assert.equal(support.phase, 'closing', 'closed for less than 0.05 s');
  support.observe(0.22, 0.006, 0.02);
  assert.equal(support.phase, 'releasing'); assert.equal(support.timedOut, false); assert.equal(support.releaseStarted, 0.22);
  const near = (a, b) => Math.abs(a - b) < 1e-9;
  assert.equal(support.weight(0.22), 1); assert.ok(near(support.weight(0.42), 0.5), 'half way, half the weight');
  assert.ok(near(support.weight(0.32), 0.84375), 'smoothstep');
  support.observe(0.6, 0.5, 0.5);
  assert.equal(support.phase, 'releasing', 'reopened seams do not restart the hold');
  support.observe(0.63, 0.5, 0.5);
  assert.equal(support.phase, 'draping'); assert.equal(support.weight(0.7), 0);

  const reopened = new AssemblySupport(true);
  reopened.observe(0.15, 0.001, 0.001); reopened.observe(0.18, 0.001, 0.03); reopened.observe(0.21, 0.001, 0.001);
  assert.equal(reopened.phase, 'closing', 'a seam that opens again restarts the measurement');

  const stuck = new AssemblySupport(true);
  stuck.observe(3.99, 0.05, 0.1);
  assert.equal(stuck.phase, 'closing');
  stuck.observe(4, 0.05, 0.1);
  assert.equal(stuck.phase, 'releasing'); assert.equal(stuck.timedOut, true, 'after 4 s the pieces are let go and the frame says so');

  const unsewn = new AssemblySupport(false);
  assert.equal(unsewn.phase, 'draping'); assert.equal(unsewn.weight(0), 0);
});

test('the settle rule: a second without movement, or after 15 s of draping a slow creep', () => {
  const count = 4, positions = new Float64Array(3 * count), slow = new Float64Array(3 * count).fill(0.001);
  const batch = 8 / 300;
  const rule = new SettleRule();
  let out, seconds = 0;
  // A creeping cloth: 2 mm per second, below 4 mm/s RMS and 6 cm/s peak, but never still for a second.
  const creep = () => { for (let v = 0; v < count; v++) positions[3 * v + 1] -= 0.002 * batch; };
  while (seconds < 14.9) { creep(); out = rule.observe({ positions, velocities: slow, elapsed: batch, draping: true }); seconds += batch; }
  assert.equal(out.settled, false, 'before the drape time limit only stillness counts');
  while (seconds < 15 + 1 + batch) { creep(); out = rule.observe({ positions, velocities: slow, elapsed: batch, draping: true }); seconds += batch; }
  assert.equal(out.settled, true, 'after 15 s a slow creep counts as rest');

  const fast = new Float64Array(3 * count); fast[1] = 0.07;
  const busy = new SettleRule();
  for (let t = 0; t < 20; t += batch) { creep(); out = busy.observe({ positions, velocities: fast, elapsed: batch, draping: true }); }
  assert.equal(out.settled, false, 'a vertex still moving at 7 cm/s keeps it from settling');
  assert.ok(Math.abs(out.maximum - 0.07) < 1e-12); assert.ok(Math.abs(out.rms - 0.035) < 1e-12);

  const held = new SettleRule();
  for (let t = 0; t < 2; t += batch) out = held.observe({ positions, velocities: slow, elapsed: batch, draping: false });
  assert.equal(out.settled, false, 'nothing settles while the cloth is not left to drape');
  assert.equal(held.quietTime, 0); assert.equal(held.drapeTime, 0);
});

test('pins keep their own targets in NeDO\'s sorted order, and the Python refusals are word for word', () => {
  assert.deepEqual(orderedPinTargets([9, 2, 5], [9, 9, 9, 2, 2, 2, 5, 5, 5]), [[2, 5, 9], [2, 2, 2, 5, 5, 5, 9, 9, 9]]);
  assert.throws(() => orderedPinTargets([1], [0, 0]), (error) => error instanceof DrapeRequestError && error.message === 'pinTargets must contain exactly three coordinates per pin');
  assert.throws(() => orderedPinTargets([1, 1], [0, 0, 0, 0, 0, 0]), (error) => error.message === 'pins cannot contain duplicate vertex indices');
});

// Review of Stage 2: the session test compared the wind with the port's own function. These numbers are worked by
// hand from _update_external_loads: air (1, 0, 0.35) normalized times 2 x strength; F = 1/2 x 1.225 x 1.1 x area x
// vn x |vn| along the face normal, a third to each corner.
test('wind pushes each face along its normal with the local engine\'s air pressure, whichever way the face winds', () => {
  const triangles = [0, 1, 2], velocities = new Float32Array(9), masses = new Float64Array(3);
  const flat = [0, 0, 0, 0.1, 0, 0, 0, 0.1, 0];
  const vn = 2 * 0.35 / Math.sqrt(1 + 0.35 * 0.35);
  const perCorner = 0.5 * 1.225 * 1.1 * 0.005 * vn * vn / 3;
  for (const order of [[0, 1, 2], [0, 2, 1]]) {
    const forces = new Float32Array(9);
    drape.externalForces(forces, { support: 0, hold: [], masses, windStrength: 1, positions: flat, velocities, triangles: order });
    for (let v = 0; v < 3; v++) {
      assert.ok(Math.abs(forces[3 * v]) < 1e-12 && Math.abs(forces[3 * v + 1]) < 1e-12, 'nothing in the plane of the face');
      assert.ok(Math.abs(forces[3 * v + 2] - perCorner) < 1e-9, `downwind, ${forces[3 * v + 2]} N against ${perCorner} N`);
    }
  }
  // Cloth moving with the air feels none; moving against it feels more.
  const along = Float32Array.from([0, 0, vn, 0, 0, vn, 0, 0, vn]);
  const calm = new Float32Array(9);
  drape.externalForces(calm, { support: 0, hold: [], masses, windStrength: 1, positions: flat, velocities: along, triangles });
  assert.ok(calm.every((value) => Math.abs(value) < 1e-9));
  const against = Float32Array.from([0, 0, -vn, 0, 0, -vn, 0, 0, -vn]);
  drape.externalForces(calm, { support: 0, hold: [], masses, windStrength: 1, positions: flat, velocities: against, triangles });
  assert.ok(Math.abs(calm[2] - 4 * perCorner) < 1e-8, 'twice the relative speed, four times the force');
  // The support carries each held vertex's weight, upward, scaled by the support's weight.
  const held = new Float32Array(9);
  drape.externalForces(held, { support: 0.5, hold: [1], masses: Float64Array.of(0.1, 0.2, 0.3), windStrength: 0, positions: flat, velocities, triangles });
  assert.deepEqual(Array.from(held), [0, 0, 0, 0, Math.fround(0.2 * 9.81 * 0.5), 0, 0, 0, 0]);
});

test('a grab target is at most 4 cm away, and a seam gap is measured to the point on the other edge', () => {
  assert.deepEqual(grabTarget([0, 0, 0], [0.03, 0, 0]), [0.03, 0, 0]);
  const far = grabTarget([1, 1, 1], [1, 1, 3]);
  assert.ok(Math.abs(far[2] - 1.04) < 1e-12 && far[0] === 1 && far[1] === 1);
  const positions = [0, 0.01, 0, -1, 0, 0, 1, 0, 0];
  const [rms, max] = seamGaps(positions, { indices: [0, 1, 2], ratios: [0.5] });
  assert.ok(Math.abs(rms - 0.01) < 1e-12 && Math.abs(max - 0.01) < 1e-12);
});
