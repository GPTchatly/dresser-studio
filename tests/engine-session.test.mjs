// ONLINE: the sim worker's garment sessions (src/engine/session.ts) and its service
// (src/engine/service.ts) on a fake nedo-web-sim World. The fake records what the session asks of the library and
// moves the cloth only as each test says, so these tests check Dresser's side of the boundary: the scene becomes
// the local engine's solver settings, the drape rules run between batches, and refusals and failures are answered
// with the local server's statuses and messages (backend/server.py). The real solver runs in the browser check.
import test from 'node:test';
import assert from 'node:assert/strict';

const { EngineSession, SessionFailure, DeviceLostFailure, BODY_COLLIDER_FRICTION } = await import('../.test-build/src/engine/session.js');
const { EngineService, ServiceError, NO_WEBGPU, DEVICE_LOST, MOTION_PROTOCOL } = await import('../.test-build/src/engine/service.js');
const { deviceClothLimit } = await import('../.test-build/src/engine/deviceLimits.js');
const drape = await import('../.test-build/src/engine/drape.js');
const { deriveMaterial, meanHingeLength, threadParameters } = await import('../.test-build/src/engine/materials.js');
const { threadFaces } = await import('../.test-build/src/engine/threads.js');
const { validateScene, validateStep } = await import('../.test-build/src/engine/validation.js');
const { ENGINE_IDENTITY, PRECISION } = await import('../.test-build/src/engine/identity.js');
const { seamHinges, SEAM_ALLOWANCE_FACTOR } = await import('../.test-build/src/engine/seams.js');

// --- Scenes -------------------------------------------------------------------------------------------------------
function panel(columns, rows, offset, at) {
  const rest = [], positions = [], triangles = [];
  for (let y = 0; y <= rows; y++) for (let x = 0; x <= columns; x++) { rest.push(offset + x * 0.02, y * 0.02, 0); positions.push(at[0] + x * 0.02, at[1] - y * 0.02, at[2]); }
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) { const a = y * (columns + 1) + x, b = a + 1, c = a + columns + 1, d = c + 1; triangles.push(a, b, c, b, d, c); }
  return { rest, positions, triangles, count: (columns + 1) * (rows + 1) };
}
const FABRIC = { weightGsm: 180, drapeStiffness: 0.4 };
const KNIT = { weightGsm: 40, drapeStiffness: 0.4, model: 2, bendingRigidity: 0.000002, shearModulus: 15, warpStiffness: 400, weftStiffness: 60, compression: 0.3, friction: 0.6, clothFriction: 0.6 };
const scene = (extra = {}) => {
  const cloth = panel(4, 4, 0, [0, 1.2, 0.3]);
  return { protocol: 1, rest: cloth.rest, positions: cloth.positions, triangles: cloth.triangles, stitches: [], stitchRatios: [], pins: [], pinTargets: [], grab: null,
    fabric: FABRIC, windStrength: 0, assemblyAnchors: [], assemblyHold: [], body: { positions: [], triangles: [] }, quality: 'balanced', ...extra };
};
/** Two panels 6 cm apart, sewn vertex to vertex along one edge; the second is held while the seam closes. */
function sewnScene(extra = {}) {
  const a = panel(4, 4, 0, [0, 1.2, 0.3]), b = panel(4, 4, 0.2, [0.08, 1.2, 0.36]);
  const stitches = [], stitchRatios = [];
  for (let y = 0; y <= 4; y++) { const left = y * 5 + 4; stitches.push(a.count + y * 5, left, left); stitchRatios.push(0); }
  return scene({ rest: [...a.rest, ...b.rest], positions: [...a.positions, ...b.positions], triangles: [...a.triangles, ...b.triangles.map((v) => v + a.count)],
    stitches, stitchRatios, assemblyHold: Array.from({ length: b.count }, (_, i) => a.count + i), ...extra });
}
const BODY = { positions: [-0.2, 0, 0, 0.2, 0, 0, 0, 0, 0.2, 0, 1.8, 0.1], triangles: [0, 1, 2, 0, 1, 3, 1, 2, 3, 2, 0, 3] };
const still = (vertexCount, extra = {}) => ({ steps: 8, pins: [], pinTargets: [], grab: null, fabric: FABRIC, windStrength: 0, ...extra, _count: vertexCount });
const step = (session, request) => { const { _count, ...body } = request; return session.step(validateStep(body, _count ?? session.vertexCount)); };

// --- A fake World ---------------------------------------------------------------------------------------------------
function fakeWorld(behaviour = {}) {
  const log = { options: null, cloth: null, colliders: [], stitches: [], steps: [], forces: [], pins: [], unpinned: [], materials: [], grabs: [], disposed: 0, speedLimit: null, springs: [], stallGuard: null, bendingDamping: null,
    // Stage 4: the walk's settings, every speed limit, the cloth's resets and the body mesh's updates and moves.
    iterations: [], frictionSlips: [], speedLimits: [], resets: [], meshUpdates: [], meshMoves: [] };
  const listeners = { nanDetected: new Set() };
  // The device's lost promise: settled by lose(), even before the session listens (as a real GPUDevice's is).
  let loseDevice;
  const lost = new Promise((resolve) => { loseDevice = resolve; });
  if (behaviour.lostBeforeOpen) loseDevice(behaviour.lostBeforeOpen);
  const state = { positions: null, velocities: null };
  const cloth = {
    async readPositions(out) { if (behaviour.readGate) await behaviour.readGate(); const failure = behaviour.readError?.(); if (failure) throw failure; out.set(state.positions); return out; },
    async readVelocities(out) { out.set(state.velocities); return out; },
    setExternalForces(forces) { log.forces.push(Float32Array.from(forces)); },
    setPinTargets(indices, targets) { log.pins.push([Array.from(indices), Array.from(targets)]); },
    unpinVertex(vertex) { log.unpinned.push(vertex); },
    setMaterial(patch) { log.materials.push(patch); },
    grab(vertex, target, options) {
      const handle = { vertex, start: target, options, targets: [], released: false, setTarget(value) { this.targets.push(value); }, release() { this.released = true; } };
      log.grabs.push(handle); return handle;
    },
    reset(positions, velocities) { log.resets.push([Float32Array.from(positions), Float32Array.from(velocities)]); state.positions.set(positions); state.velocities.set(velocities); },
  };
  const world = {
    precision: 'fp32',
    addCloth(descriptor) { log.cloth = descriptor; state.positions = Float32Array.from(descriptor.initialPositions); state.velocities = new Float32Array(state.positions.length); return cloth; },
    addCollider(descriptor) {
      log.colliders.push(descriptor);
      return { updateMeshPositions(positions) { log.meshUpdates.push(Float32Array.from(positions)); },
        moveMesh(positions, previous) { log.meshMoves.push([Float32Array.from(positions), Float32Array.from(previous)]); } };
    },
    addStitch(descriptor) { const handle = { descriptor, stiffness: [descriptor.stiffness], setStiffness(value) { this.stiffness.push(value); } }; log.stitches.push(handle); return handle; },
    step(count) { log.steps.push(count); behaviour.onStep?.(count, state, log.steps.length); },
    setSpeedLimit(maxSpeed, frameVelocity) { log.speedLimit = [maxSpeed, frameVelocity]; log.speedLimits.push(log.speedLimit); },
    setSolverIterations(iterations) { log.iterations.push(iterations); },
    setFrictionSlip(frictionEps) { log.frictionSlips.push(frictionEps); },
    setStallGuard(steps, floorLogScale) { log.stallGuard = [steps, floorLogScale]; },
    async readStallRescues() { return behaviour.stallRescues ?? 0; },
    setBendingDamping(seconds) { log.bendingDamping = seconds; },
    addSpring(descriptor) { const handle = { descriptor, stiffness: [descriptor.stiffness], setStiffness(value) { this.stiffness.push(value); } }; log.springs.push(handle); return handle; },
    lost,
    on(event, listener) { listeners[event].add(listener); return () => listeners[event].delete(listener); },
    dispose() { log.disposed++; },
  };
  const factory = async (options) => { log.options = options; if (behaviour.createError) throw behaviour.createError; return world; };
  return { factory, log, listeners, state, lose: (payload) => loseDevice(payload), emit: (event, payload) => { for (const listener of listeners[event]) listener(payload); } };
}
const open = (raw, behaviour) => { const fake = fakeWorld(behaviour); return EngineSession.open(validateScene(raw), fake.factory).then((session) => ({ session, ...fake })); };

// --- Sessions -------------------------------------------------------------------------------------------------------
test('a scene becomes a World with the local engine\'s solver settings, cloth, body, pins and seams', async () => {
  const raw = sewnScene({ quality: 'precise', body: BODY, pins: [7, 2], pinTargets: [0.1, 1, 0.3, 0.2, 1.1, 0.3], drapeFrictionSlip: 0.0003 });
  const { session, log } = await open(raw);
  assert.deepEqual(log.options, {
    fixedDt: 1 / 300, solverIterations: 30, gravity: [0, -9.81, 0], initialization: 'adaptive', sleeping: { enabled: false },
    contact: { dat: true, datGamma: 0.85, selfContact: true, refreshMode: 'dat-exact', queryRadius: 0.02, filterRings: 2,
      clothContactRadius: 0.0015, clothContactStiffness: 1000, bodyContactRadius: 0.005, bodyContactStiffness: 2000, frictionEps: 0.0003 },
  });
  assert.equal(log.options.precision, undefined, 'the precision is the library world\'s (fp32), not the scene\'s');
  assert.equal(PRECISION, 'fp32');
  const rest = Float32Array.from(raw.rest), triangles = Uint32Array.from(raw.triangles), material = deriveMaterial(raw.fabric, meanHingeLength(rest, triangles));
  assert.deepEqual(log.cloth.material, { density: material.density, triKe: material.tri_ke, triKa: material.tri_ka, edgeKe: material.edge_ke,
    friction: material.friction, clothFriction: material.cloth_friction, dampingRate: 1.5, threads: null }, 'classic physics has no threads (patch P2)');
  assert.deepEqual(Array.from(log.cloth.positions), Array.from(rest), 'the flat pattern is the rest shape');
  assert.deepEqual(Array.from(log.cloth.initialPositions), Array.from(Float32Array.from(raw.positions)));
  assert.equal(log.cloth.renderExport, false);
  assert.deepEqual(Array.from(log.cloth.extraHinges), Array.from(seamHinges(raw.triangles, raw.stitches, raw.stitchRatios)), 'patch P1: the seam hinges');
  const meshHinges = Uint32Array.of(0, 2, 1, 3);
  const weights = log.cloth.hingeWeightScale(Uint32Array.from([...meshHinges, ...log.cloth.extraHinges]));
  assert.equal(weights.length, 1 + log.cloth.extraHinges.length / 4, 'one weight per hinge the library builds');
  assert.equal(log.cloth.extraHinges.length, 16, 'the five stitched pairs of the seam make four hinges');
  assert.equal(weights.at(-1), 2 * SEAM_ALLOWANCE_FACTOR, 'a seam hinge on its allowance bends 2 x 4 times as stiffly');
  assert.deepEqual(log.speedLimit, [5, undefined], 'patch P5: no vertex enters a step faster than 5 m/s, as limited_predict');
  assert.deepEqual(log.stallGuard, [30, -19.5], 'patch P6: the step size restarts after 30 steps at its floor, as _guard_stall');
  assert.equal(log.bendingDamping, 0.04, 'patch P3: hinges resist their rate of bending with beta 0.04 s, as BENDING_DAMPING_SECONDS');
  assert.equal(log.colliders.length, 1);
  assert.equal(log.colliders[0].friction, BODY_COLLIDER_FRICTION, 'the body leaves the cloth\'s own friction in charge');
  assert.ok(BODY_COLLIDER_FRICTION >= 1, 'no fabric has more friction than the body collider');
  assert.deepEqual(Array.from(log.colliders[0].indices), BODY.triangles);
  assert.deepEqual(log.pins, [[[2, 7], [0.2, 1.1, 0.3, 0.1, 1, 0.3].map(Math.fround)]], 'pins sorted, each with its own target');
  assert.equal(log.stitches.length, 5);
  for (const [s, handle] of log.stitches.entries()) {
    assert.equal(handle.descriptor.vertexA, raw.stitches[3 * s]); assert.equal(handle.descriptor.edgeVertexB0, raw.stitches[3 * s + 1]);
    assert.equal(handle.descriptor.edgeVertexB1, raw.stitches[3 * s + 2]); assert.equal(handle.descriptor.ratio, 0); assert.equal(handle.descriptor.stiffness, 1000);
  }
  const frame = session.frame();
  assert.equal(frame.fixedSteps, 0); assert.equal(frame.assemblyPhase, 'closing'); assert.equal(frame.stallRescues, 0); assert.equal(frame.stretchCapped, false);
  assert.ok(Math.abs(frame.maxSeamGapMm - 60) < 1e-3, `the seams start 60 mm open (${frame.maxSeamGapMm})`);
  frame.positions[0] = 99;
  assert.notEqual(session.frame().positions[0], 99, 'a frame is a copy the caller may transfer');

  const plain = await open(scene());
  assert.equal(plain.log.colliders.length, 0, 'no body, no collider');
  assert.equal(plain.log.options.contact.frictionEps, 0.01, 'the default friction slip');
  assert.equal(plain.log.options.solverIterations, 20); assert.equal(plain.log.options.contact.bodyContactRadius, 0.0065);
  assert.equal(plain.session.frame().assemblyPhase, 'draping', 'nothing to sew, nothing held');
});

test('each frame reports the stall guard\'s rescues so far (patch P6)', async () => {
  const { session } = await open(scene(), { stallRescues: 3 });
  assert.equal((await step(session, still(25))).stallRescues, 3);
});

test('a still cloth settles after a second at rest, and a changed control starts the count again', async () => {
  const { session, log } = await open(scene());
  let frame, batches = 0;
  do { frame = await step(session, still()); batches++; } while (!frame.settled && batches < 100);
  assert.ok(frame.settled, 'settled');
  assert.ok(Math.abs(frame.time - 1) < 8 / 300 + 1e-9, `settled after one second at rest (${frame.time} s)`);
  assert.equal(frame.fixedSteps, batches * 8); assert.equal(log.steps.length, batches);
  frame = await step(session, still(undefined, { windStrength: 0.5 }));
  assert.equal(frame.settled, false, 'wind wakes the drape');
  const forces = log.forces.at(-1);
  assert.ok(forces.some((value) => value !== 0), 'the wind pushes the cloth');
  const expected = new Float32Array(forces.length);
  drape.externalForces(expected, { support: 0, hold: [], masses: new Float64Array(25), windStrength: 0.5, positions: Float32Array.from(scene().positions), velocities: new Float32Array(75), triangles: scene().triangles });
  assert.deepEqual(Array.from(forces), Array.from(expected), 'the forces of the local engine\'s wind rule');
  frame = await step(session, still());
  assert.equal(frame.settled, false, 'calm again: the count starts over');
  assert.ok(log.forces.at(-1).every((value) => value === 0));
  // Changes that leave the cloth draping wake it all the same (_apply_controls).
  const settle = async (request) => { do frame = await step(session, request); while (!frame.settled); };
  await settle(still());
  frame = await step(session, still(undefined, { fabric: KNIT }));
  assert.equal(frame.settled, false, 'another fabric wakes the drape');
  await settle(still(undefined, { fabric: KNIT }));
  frame = await step(session, still(undefined, { fabric: KNIT, pins: [3], pinTargets: [0.06, 1.2, 0.3] }));
  assert.equal(frame.settled, false, 'a new pin wakes the drape');
  await settle(still(undefined, { fabric: KNIT, pins: [3], pinTargets: [0.06, 1.2, 0.3] }));
  frame = await step(session, still(undefined, { fabric: KNIT, pins: [3], pinTargets: [0.06, 1.2, 0.3] }));
  assert.equal(frame.settled, true, 'the same controls again leave it settled');
});

test('the held pieces are carried while the seams close, then let go smoothly', async () => {
  let closed = false;
  const anchors = [25, 30, 49];
  const { session, log } = await open(sewnScene({ assemblyAnchors: anchors }), { onStep: (_count, state) => { if (closed) for (let v = 25; v < 50; v++) state.positions[3 * v + 2] = 0.3; } });
  const raw = sewnScene(), masses = drape.vertexMasses(Float32Array.from(raw.rest), raw.triangles, deriveMaterial(raw.fabric, meanHingeLength(Float32Array.from(raw.rest), Uint32Array.from(raw.triangles))).density);
  let frame = await step(session, still());
  const first = log.forces.at(-1);
  for (let v = 0; v < 50; v++) {
    const carried = v >= 25 ? masses[v] * 9.81 : 0;
    assert.ok(Math.abs(first[3 * v + 1] - carried) <= 1e-6 * Math.max(1, carried), `vertex ${v} carries its own weight only while held`);
  }
  assert.equal(frame.assemblyPhase, 'closing');
  // Patch P4: each anchor is a lift-only spring to its starting height, 30 N/m at full support.
  assert.deepEqual(log.springs.map((s) => s.descriptor.vertexIndex), anchors);
  for (const s of log.springs) {
    const v = s.descriptor.vertexIndex;
    assert.equal(s.descriptor.liftOnly, true);
    assert.deepEqual(s.descriptor.target, Array.from(Float32Array.from(raw.positions).subarray(3 * v, 3 * v + 3)));
    assert.deepEqual(s.stiffness, [0, 30], 'off until the first batch, then 30 x support');
  }
  closed = true;
  const phases = [], weights = [];
  for (let batch = 0; batch < 40; batch++) {
    frame = await step(session, still());
    phases.push(frame.assemblyPhase); weights.push(log.forces.at(-1)[3 * 25 + 1] / (masses[25] * 9.81));
  }
  assert.ok(phases.includes('releasing') && phases.at(-1) === 'draping', phases.join(' '));
  assert.equal(frame.assemblyTimedOut, false, 'the seams closed in time');
  assert.equal(frame.sewingFraction, 1); assert.ok(frame.maxSeamGapMm < 1e-3);
  for (let i = 1; i < weights.length; i++) assert.ok(weights[i] <= weights[i - 1] + 1e-9, 'the support only lets go');
  assert.ok(weights.some((value) => value > 0.05 && value < 0.95), 'smoothly, not at once');
  assert.equal(weights.at(-1), 0);
  const anchorStiffness = log.springs[0].stiffness;
  for (let i = 1; i < anchorStiffness.length; i++) assert.ok(anchorStiffness[i] < anchorStiffness[i - 1] || i === 1, 'the anchors let go with the support');
  assert.equal(anchorStiffness.at(-1), 0);
  assert.ok(log.springs.every((s) => s.stiffness.join() === anchorStiffness.join()));
});

test('the seam pull is bounded by the garment\'s weight, doubles every half second, and ends at full stiffness', async () => {
  const raw = sewnScene(), { session, log } = await open(raw);
  const rest = Float32Array.from(raw.rest), density = deriveMaterial(raw.fabric, meanHingeLength(rest, Uint32Array.from(raw.triangles))).density;
  const total = drape.vertexMasses(rest, raw.triangles, density).reduce((sum, mass) => sum + mass, 0);
  const bound = 15 * total * 9.81 / 5;
  await step(session, still());
  for (const handle of log.stitches) assert.ok(Math.abs(handle.stiffness[1] - Math.min(1000, bound / 0.06)) < 1e-6 * handle.stiffness[1], `first batch: ${handle.stiffness[1]} vs ${bound / 0.06}`);
  for (let batch = 0; batch < 74; batch++) await step(session, still());
  const doubled = log.stitches[0].stiffness.at(-1), seconds = 74 * 8 / 300;
  assert.ok(Math.abs(doubled - Math.min(1000, bound * 2 ** (seconds / 0.5) / 0.06)) < 1e-6 * doubled, 'the bound doubles every half second');
  const calls = () => log.stitches[0].stiffness.length;
  while ((log.steps.length * 8) / 300 <= 20 + 8 / 300) await step(session, still());
  const ended = calls();
  assert.equal(log.stitches[0].stiffness.at(-1), 1000, 'after 40 doublings every seam is at full stiffness');
  await step(session, still()); await step(session, still());
  assert.equal(calls(), ended, 'and stays there without further changes');
});

test('a grab pulls toward the pointer at most 4 cm per batch and lets go when released', async () => {
  const { session, log } = await open(scene());
  const vertex = 12, origin = scene().positions.slice(3 * vertex, 3 * vertex + 3).map(Math.fround);
  let frame = await step(session, still(undefined, { grab: { vertex, target: [origin[0] + 1, origin[1], origin[2]] } }));
  assert.equal(log.grabs.length, 1);
  assert.deepEqual(log.grabs[0].start, origin); assert.equal(log.grabs[0].options.stiffness, 1000);
  const target = log.grabs[0].targets.at(-1);
  assert.ok(Math.abs(Math.hypot(target[0] - origin[0], target[1] - origin[1], target[2] - origin[2]) - 0.04) < 1e-9, 'bounded to 4 cm');
  assert.equal(frame.settled, false);
  frame = await step(session, still(undefined, { grab: { vertex, target: [origin[0] + 0.01, origin[1], origin[2]] } }));
  assert.equal(log.grabs.length, 1, 'the same grab follows the pointer');
  assert.ok(Math.abs(log.grabs[0].targets.at(-1)[0] - (origin[0] + 0.01)) < 1e-9, 'a near target is used as it is');
  await step(session, still());
  assert.equal(log.grabs[0].released, true);
});

test('pins can change mid-drape: removed pins are freed, the rest keep their own targets', async () => {
  const { session, log } = await open(scene({ pins: [0, 4], pinTargets: [0, 1.2, 0.3, 0.08, 1.2, 0.3] }));
  await step(session, still(undefined, { pins: [4], pinTargets: [0.08, 1.25, 0.3] }));
  assert.deepEqual(log.unpinned, [0]);
  assert.deepEqual(log.pins.at(-1), [[4], [0.08, 1.25, 0.3].map(Math.fround)]);
  const before = log.pins.length;
  await step(session, still(undefined, { pins: [4], pinTargets: [0.08, 1.25, 0.3] }));
  assert.equal(log.pins.length, before, 'the same pins are not sent again');
});

test('a fabric change updates the solver\'s material and reports capped threads', async () => {
  const { session, log } = await open(scene());
  let frame = await step(session, still());
  assert.equal(log.materials.length, 0, 'the same fabric changes nothing');
  frame = await step(session, still(undefined, { fabric: { drapeStiffness: 0.4, weightGsm: 180 } }));
  assert.equal(log.materials.length, 0, 'key order does not make another fabric');
  frame = await step(session, still(undefined, { fabric: KNIT }));
  const rest = Float32Array.from(scene().rest), expected = deriveMaterial(KNIT, meanHingeLength(rest, Uint32Array.from(scene().triangles)));
  const threads = threadParameters(KNIT, 'balanced');
  assert.deepEqual(log.materials.at(-1), { density: expected.density, triKe: expected.tri_ke, triKa: expected.tri_ka, edgeKe: expected.edge_ke,
    friction: expected.friction, clothFriction: expected.cloth_friction, dampingRate: 1.5,
    threads: { faces: threadFaces(rest, Uint32Array.from(scene().triangles), new Float32Array(scene().triangles.length / 3)), warp: threads.warp, weft: threads.weft, compression: 0.3 } },
    'patch P2: the woven fabric\'s capped threads, with the pattern-frame data of every triangle');
  assert.equal(log.materials.at(-1).threads.faces.length, (scene().triangles.length / 3) * 9);
  assert.equal(threads.capped, true);
  assert.equal(frame.stretchCapped, true, 'the frame says the threads were capped');
  assert.equal(frame.settled, false);
  await step(session, still(undefined, { fabric: FABRIC }));
  assert.equal(log.materials.at(-1).threads, null, 'back to classic physics, the threads go');
});

test('a non-finite state ends the session with the local engine\'s message', async () => {
  const message = 'NeDO produced a non-finite state. Reset the simulation and inspect initial placement, intersections, seam lengths and pattern scale.';
  const { session } = await open(scene(), { onStep: (_count, state, calls) => { if (calls === 2) state.positions[4] = NaN; } });
  await step(session, still());
  await assert.rejects(step(session, still()), (error) => error instanceof SessionFailure && error.message === message);
  await assert.rejects(step(session, still()), /no longer usable/);
  const reported = await open(scene());
  reported.emit('nanDetected', { stepCount: 3, simTime: 0.01 });
  await assert.rejects(step(reported.session, still()), (error) => error.message === message, 'the library\'s own NaN notice counts too');
});

test('a lost device ends the session as a device loss; any other solver error as a stopped solver', async () => {
  const announced = await open(scene());
  announced.lose({ reason: 'destroyed', message: 'GPU process crashed' });
  await assert.rejects(step(announced.session, still()), (error) => error instanceof DeviceLostFailure && /lost its graphics device \(destroyed: GPU process crashed\)/.test(error.message));

  const lostError = Object.assign(new Error('device is lost'), { name: 'DeviceLostError' });
  const thrown = await open(scene(), { onStep: () => { throw lostError; } });
  await assert.rejects(step(thrown.session, still()), DeviceLostFailure);

  const late = await open(scene(), { onStep: () => { setTimeout(() => late.lose({ reason: 'unknown', message: 'late notice' }), 10); throw new Error('mapAsync failed'); } });
  await assert.rejects(step(late.session, still()), (error) => error instanceof DeviceLostFailure && /late notice/.test(error.message), 'a loss announced just after the failed step explains it');

  const other = await open(scene(), { onStep: () => { throw new Error('out of memory'); } });
  await assert.rejects(step(other.session, still()), (error) => !(error instanceof DeviceLostFailure) && error.message === 'The NeDO WebGPU solver stopped: out of memory. Reset the simulation; if memory is exhausted, use a coarser pattern mesh.');
});

test('a device check reads the cloth back between steps and changes nothing; a lost device is reported as a step reports it', async () => {
  const fine = await open(scene());
  const before = await step(fine.session, still());
  await fine.session.check();
  assert.equal(fine.log.steps.length, 1, 'no step runs');
  assert.deepEqual(Array.from(fine.session.frame().positions), Array.from(before.positions));
  await step(fine.session, still());
  assert.equal(fine.log.steps.length, 2, 'the session goes on');
  fine.lose({ reason: 'destroyed', message: 'GPU process crashed' });
  await assert.rejects(fine.session.check(), (error) => error instanceof DeviceLostFailure && /destroyed: GPU process crashed/.test(error.message));

  let failing = false;
  const late = await open(scene(), { readError: () => (failing ? new Error('A valid external Instance reference no longer exists.') : null) });
  failing = true;
  setTimeout(() => late.lose({ reason: 'unknown', message: 'late notice' }), 10);
  await assert.rejects(late.session.check(), (error) => error instanceof DeviceLostFailure && /late notice/.test(error.message), 'a loss announced just after the failed read explains it');
  await assert.rejects(step(late.session, still()), /no longer usable/);

  failing = false;
  const other = await open(scene(), { readError: () => (failing ? new Error('out of memory') : null) });
  failing = true;
  await assert.rejects(other.session.check(), (error) => !(error instanceof DeviceLostFailure) && /solver stopped: out of memory/.test(error.message));
});

test('closing a session releases its World and its event listeners', async () => {
  const { session, log, listeners } = await open(scene());
  session.close(); session.close();
  assert.equal(log.disposed, 1);
  assert.equal(listeners.nanDetected.size, 0);
  assert.throws(() => session.frame(), /has been closed/);
  await assert.rejects(step(session, still()), /no longer usable/);
  const failing = fakeWorld();
  await assert.rejects(EngineSession.open(validateScene(scene({ pins: [0], pinTargets: [0, 1, 0.3] })), async (options) => {
    const world = await failing.factory(options);
    return { ...world, addCloth: () => { throw new Error('buffer too large'); }, dispose: () => { failing.log.disposed++; } };
  }), /buffer too large/);
  assert.equal(failing.log.disposed, 1, 'a World whose cloth could not be added is released');
});

// --- The service ------------------------------------------------------------------------------------------------------
function service(options = {}) {
  let now = 0, tokens = 0;
  const worlds = [];
  const created = { count: 0 };
  const svc = new EngineService({
    createWorld: async (worldOptions) => { created.count++; if (options.createError) throw options.createError; const fake = fakeWorld(options.behaviour); worlds.push(fake); return fake.factory(worldOptions); },
    probe: options.probe ?? (async () => ({ webgpu: true, device: 'Test GPU' })),
    clock: () => now, token: () => `session_${String(++tokens).padStart(16, '0')}`,
  });
  return { svc, worlds, created, advance: (seconds) => { now += seconds * 1000; } };
}
const refused = (status, code, message) => (error) => error instanceof ServiceError && error.status === status && error.code === code && (message === undefined || (message instanceof RegExp ? message.test(error.message) : error.message === message));
const MISSING = 'This NeDO session expired or was reset. Start the simulation again.';

test('the engine reports itself, its build and its GPU, or why it cannot drape here', async () => {
  const ready = await service().svc.health();
  assert.deepEqual({ ...ready }, { engine: 'NeDO', protocol: 1, motion: MOTION_PROTOCOL, library: 'nedo-web-sim 0.6.1', libraryCommit: '574f9d99c3f1283480f7e383a054dbe2345ba957',
    engineIdentity: ENGINE_IDENTITY, precision: 'fp32', ready: true, device: 'Test GPU (WebGPU)', maxClothVertices: 60_000, memoryGB: null, shaderF16: false });
  assert.equal(MOTION_PROTOCOL, 2, 'Stage 4: walks, with the trousers\' leg relief, as the local server\'s motion protocol 2');
  const none = service({ probe: async () => ({ webgpu: false }) });
  const health = await none.svc.health();
  assert.equal(health.ready, false); assert.equal(health.reason, NO_WEBGPU);
  await assert.rejects(none.svc.open(scene()), refused(503, 'nedo_unavailable', NO_WEBGPU));
  assert.equal(none.created.count, 0, 'nothing is built without WebGPU');
  const broken = await service({ probe: async () => { throw new Error('adapter request failed'); } }).svc.health();
  assert.equal(broken.ready, false); assert.equal(broken.reason, `${NO_WEBGPU} (adapter request failed)`);
  let probes = 0;
  const cached = service({ probe: async () => { probes++; return { webgpu: true }; } });
  await cached.svc.health(); cached.advance(4); await cached.svc.health();
  assert.equal(probes, 1, 'the answer is kept five seconds');
  cached.advance(2); await cached.svc.health();
  assert.equal(probes, 2);
});

test('Stage 5: a device takes the garments its memory allows, and a larger one is refused with both figures', async () => {
  assert.deepEqual([null, undefined, 0, -1, Number.NaN, 8, 4, 2, 1, 0.5, 0.25, 0.0625].map(deviceClothLimit), [60_000, 60_000, 60_000, 60_000, 60_000, 60_000, 57_230, 28_103, 13_539, 6_257, 2_616, 2_500]);
  const small = service({ probe: async () => ({ webgpu: true, device: 'Small GPU', memoryGB: 0.25, shaderF16: true }) });
  const health = await small.svc.health();
  assert.deepEqual([health.maxClothVertices, health.memoryGB, health.shaderF16], [2_616, 0.25, true]);
  const grid = (side) => { const cloth = panel(side, side, 0, [0, 1.2, 0.3]); return scene({ rest: cloth.rest, positions: cloth.positions, triangles: cloth.triangles }); };
  await assert.rejects(small.svc.open(grid(51)), refused(422, 'device_limit', 'This garment has 2,704 cloth points; this device simulates at most 2,616 (it reports 0.25 GB of memory). Choose the Preview quality or drape fewer pieces.'));
  assert.equal(small.created.count, 0, 'nothing is built for a garment over the limit');
  const opened = await small.svc.open(grid(50));
  assert.equal(opened.vertexCount, 2_601, 'a garment at the limit drapes');
});

test('the service keeps the local server\'s session limits: two per tab, idle ones give way, old ones expire', async () => {
  const { svc, worlds, advance } = service();
  const first = await svc.open(scene()), second = await svc.open(scene());
  assert.equal(first.engine, 'NeDO'); assert.equal(first.protocol, 1); assert.equal(first.vertexCount, 25);
  assert.ok(first.frame.positions instanceof Float32Array); assert.equal(first.preflight.ok, true);
  assert.notEqual(first.sessionId, second.sessionId);
  await assert.rejects(svc.open(scene()), refused(409, 'session_limit', 'Two NeDO sessions are already open in this tab. Reset another drape, then retry.'));
  advance(30); await svc.step(second.sessionId, still());
  advance(30);
  const third = await svc.open(scene());
  assert.equal(worlds[0].log.disposed, 1, 'the session idle for a minute gave way');
  await assert.rejects(svc.step(first.sessionId, still()), refused(404, 'session_missing', MISSING));
  assert.equal(svc.sessionCount, 2);
  advance(601);
  await assert.rejects(svc.step(third.sessionId, still()), refused(404, 'session_missing', MISSING));
  assert.equal(svc.sessionCount, 0, 'sessions unstepped for ten minutes expire');
  assert.equal(worlds.every((world) => world.log.disposed === 1), true, 'and release their Worlds');
});

test('seams too crowded to prepare are refused as an invalid scene before a World is made', async () => {
  const { svc, created } = service();
  // Nine separate squares 5 cm apart whose like corners are all sewn to one another point to point: each corner has
  // eight partners (validation allows that), but every edge pairs with eight others, 144 seam hinges on 36 edges.
  const rest = [], positions = [], triangles = [], stitches = [], stitchRatios = [];
  for (let t = 0; t < 9; t++) {
    const square = panel(1, 1, 0.05 * t, [0.05 * t, 1.2, 0.3]);
    rest.push(...square.rest); positions.push(...square.positions); triangles.push(...square.triangles.map((v) => v + 4 * t));
  }
  for (let i = 0; i < 9; i++) for (let j = i + 1; j < 9; j++) for (let corner = 0; corner < 4; corner++) { stitches.push(4 * i + corner, 4 * j + corner, 4 * j + corner); stitchRatios.push(0); }
  const crowded = scene({ rest, positions, triangles, stitches, stitchRatios });
  assert.equal(validateScene(crowded).stitchRatios.length, 144, 'validation accepts it');
  await assert.rejects(svc.open(crowded), refused(422, 'invalid_scene', 'The seams join more edge pairs than the pattern has edges. Sew each seam once, between two edges.'));
  assert.equal(created.count, 0, 'no World was made');
  assert.equal(svc.sessionCount, 0);
});

test('a refused scene, step or walk is answered as the local server answers it, and the drape stays', async () => {
  const { svc, created } = service();
  const bad = scene({ triangles: [0, 1, 99] });
  let expected;
  try { validateScene(bad); } catch (error) { expected = error.message; }
  assert.ok(expected);
  await assert.rejects(svc.open(bad), refused(422, 'invalid_scene', expected));
  // A starting arrangement the triangle check refuses: a second panel standing upright through the first.
  const a = panel(4, 4, 0, [0, 1.2, 0.3]), b = panel(4, 4, 0.2, [0, 1.2, 0.3]);
  for (let v = 0; v < b.count; v++) { b.positions[3 * v + 2] = 0.26 + b.positions[3 * v] * 1; b.positions[3 * v] = 0.04; }
  const crossing = scene({ rest: [...a.rest, ...b.rest], positions: [...a.positions, ...b.positions], triangles: [...a.triangles, ...b.triangles.map((v) => v + a.count)] });
  const { initialPreflight, InitialIntersectionError } = await import('../.test-build/src/engine/preflight.js');
  let overlap;
  try { initialPreflight(validateScene(crossing)); } catch (error) { overlap = error; }
  assert.ok(overlap instanceof InitialIntersectionError, 'the fixture really crosses itself');
  assert.match(overlap.message, /^Initial cloth overlap between 'cloth' triangle \d+ and 'cloth' triangle \d+\./);
  await assert.rejects(svc.open(crossing), refused(422, 'invalid_scene', overlap.message));
  const opened = await svc.open(scene());
  await assert.rejects(svc.step(opened.sessionId, { steps: 9 }), refused(422, 'invalid_step', 'steps must be an integer between 1 and 8.'));
  await assert.rejects(svc.motion(opened.sessionId, 'step'), refused(422, 'invalid_motion', 'No motion is being recorded in this session.'));
  await assert.rejects(svc.motion(opened.sessionId, 'begin', {}), refused(422, 'invalid_motion', 'This body has no floor surface; reset the simulation before recording a motion.'));
  const frame = await svc.step(opened.sessionId, still());
  assert.equal(frame.fixedSteps, 8, 'the session survives a refused step and a refused walk');
  await assert.rejects(svc.motion('session_unknown_0000', 'begin', {}), refused(404, 'session_missing', MISSING));
  await assert.rejects(svc.step('session_unknown_0000', still()), refused(404, 'session_missing', MISSING));
  assert.equal(created.count, 1, 'a refused scene builds no World');
});

test('a failure ends its session with the local server\'s status, and a lost device says so', async () => {
  const failing = service({ behaviour: { onStep: () => { throw new Error('queue submit failed'); } } });
  const one = await failing.svc.open(scene());
  await assert.rejects(failing.svc.step(one.sessionId, still()), refused(500, 'nedo_step_failed',
    'NeDO stopped this simulation: The NeDO WebGPU solver stopped: queue submit failed. Reset the simulation; if memory is exhausted, use a coarser pattern mesh.. Reset the garment before retrying.'));
  assert.equal(failing.worlds[0].log.disposed, 1);
  await assert.rejects(failing.svc.step(one.sessionId, still()), refused(404, 'session_missing'));

  const lost = service();
  const two = await lost.svc.open(scene());
  lost.worlds[0].lose({ reason: 'destroyed', message: '' });
  await assert.rejects(lost.svc.step(two.sessionId, still()), refused(500, 'device_lost', DEVICE_LOST));
  assert.match(DEVICE_LOST, /Your pattern and its autosave are unchanged/);
  assert.equal(lost.svc.sessionCount, 0);
  assert.ok((await lost.svc.open(scene())).sessionId, 'the next drape starts afresh');

  await assert.rejects(service({ createError: new Error('requestDevice failed') }).svc.open(scene()), refused(503, 'nedo_initialization_failed', 'NeDO could not initialize this garment: requestDevice failed'));
  // A device lost while its World was being built (the library announced it before anyone listened).
  const early = service({ behaviour: { lostBeforeOpen: { reason: 'destroyed', message: 'lost during setup' } } });
  await assert.rejects(early.svc.open(scene()), refused(503, 'device_lost', DEVICE_LOST));
  assert.equal(early.worlds[0].log.disposed, 1, 'its World is released');
  assert.equal(early.svc.sessionCount, 0);
});

test('a device check answers while the device answers, and ends a session whose device was lost', async () => {
  const s = service();
  const one = await s.svc.open(scene());
  assert.deepEqual(await s.svc.check(one.sessionId), { ok: true });
  assert.equal(s.svc.sessionCount, 1);
  s.worlds[0].lose({ reason: 'destroyed', message: '' });
  await assert.rejects(s.svc.check(one.sessionId), refused(500, 'device_lost', DEVICE_LOST));
  assert.equal(s.svc.sessionCount, 0);
  assert.equal(s.worlds[0].log.disposed, 1, 'its World is released');
  await assert.rejects(s.svc.check(one.sessionId), refused(404, 'session_missing'));
});

test('GPU requests run one at a time, as the local server holds one GPU lock; the health check does not wait', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let gated = true;
  const { svc } = service({ behaviour: { readGate: () => (gated ? gate : undefined) } });
  gated = false;
  const opened = await svc.open(scene());
  gated = true;
  const order = [];
  const stepping = svc.step(opened.sessionId, still()).then(() => order.push('step'));
  const opening = svc.open(scene()).then(() => order.push('open'));
  const closing = svc.close(opened.sessionId).then(() => order.push('close'));
  // Review of Stage 2: a health check queued behind a long GPU request ran out its 15 s on the page, and the page
  // then ended the worker and every session in it.
  let timer;
  const health = await Promise.race([svc.health(), new Promise((resolve) => { timer = setTimeout(() => resolve('waited'), 1000); })]);
  clearTimeout(timer);
  assert.notEqual(health, 'waited', 'the health check waited behind the GPU queue');
  assert.equal(health.ready, true);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(order, [], 'the health check answered; nothing overtook the step on the GPU');
  release();
  await Promise.all([stepping, opening, closing]);
  assert.deepEqual(order, ['step', 'open', 'close']);
  await svc.closeAll();
  assert.equal(svc.sessionCount, 0);
});

test('sessions unstepped for ten minutes are closed by the sweep, without any request', async () => {
  const { svc, worlds, advance } = service();
  const kept = await svc.open(scene()), idle = await svc.open(scene());
  advance(400); await svc.step(kept.sessionId, still());
  advance(201);
  await svc.sweep();
  assert.equal(svc.sessionCount, 1);
  assert.equal(worlds[1].log.disposed, 1, 'the idle session released its World');
  assert.equal(worlds[0].log.disposed, 0);
  await assert.rejects(svc.step(idle.sessionId, still()), refused(404, 'session_missing', MISSING));
});

// --- Walks (Stage 4) ----------------------------------------------------------------------------------------------
// A small body (a tetrahedron) on a floor quad, the body's last four vertices, as the page sends it.
const WALK_BODY = { positions: [-0.2, 0.9, -0.1, 0.2, 0.9, -0.1, 0, 0.9, 0.1, 0, 1.6, 0, -1, 0, -1, -1, 0, 1, 1, 0, 1, 1, 0, -1],
  triangles: [0, 1, 2, 0, 1, 3, 1, 2, 3, 2, 0, 3, 4, 5, 6, 4, 6, 7] };
const base64 = (array) => Buffer.from(array.buffer, array.byteOffset, array.byteLength).toString('base64');
/** A motion of one bone that carries the body `shift(step)` metres along x. */
function walk(steps, shift) {
  const matrices = new Float32Array((steps + 1) * 12);
  for (let s = 0; s <= steps; s++) matrices.set([1, 0, 0, shift(s), 0, 1, 0, 0, 0, 0, 1, 0], s * 12);
  return { boneCount: 1, steps, matrices: base64(matrices), skinIndices: base64(new Uint16Array(16)),
    skinWeights: base64(Float32Array.from({ length: 16 }, (_, i) => (i % 4 === 0 ? 1 : 0))) };
}
/** 1 mm a step for 30 steps, then standing to step 200 (the still stretch), then on again to step 300. */
const PAUSED = (s) => 0.001 * Math.min(s, 30) + 0.001 * Math.max(0, s - 200);
/** The fake cloth creeps 0.01 mm a step: below the lead-in's rest tolerance, but every frame differs. */
const CREEP = { onStep: (count, state) => { for (let i = 1; i < state.positions.length; i += 3) state.positions[i] += 1e-5 * count; } };
async function record(session, motion) {
  const parts = [await session.beginMotion(motion)];
  while (!parts.at(-1).done) parts.push(await session.advanceMotion());
  return parts;
}
const near = (actual, expected, message) => assert.ok(actual.length === expected.length && actual.every((value, i) => Math.abs(value - expected[i]) < 1e-5), `${message}: ${actual} vs ${expected}`);

test('a walk records the cloth every 10 steps on the moving body, with the motion\'s physics, and gives the drape back exactly', async () => {
  const { session, log, state } = await open(sewnScene({ assemblyHold: [], body: WALK_BODY, drapeFrictionSlip: 0.0003 }), CREEP);
  const drapeFrame = await step(session, still(50));
  const saved = [Float32Array.from(state.positions), Float32Array.from(state.velocities)];
  const stepsBefore = log.steps.length;
  const parts = await record(session, walk(300, PAUSED));
  // The motion's physics (begin_motion): every seam at full stiffness, no supports, still air, no damping, the engine's own friction slip.
  assert.ok(log.stitches.every((handle) => handle.stiffness.at(-1) === 1000));
  assert.deepEqual(log.materials, [{ dampingRate: 0 }]);
  assert.deepEqual(log.frictionSlips, [0.01]);
  // The body: its first pose, on a floor grown 3 m around the path of its centre (x 0 to 0.13 m, z -0.025 m).
  assert.equal(log.meshUpdates.length, 1);
  assert.deepEqual(Array.from(log.meshUpdates[0].subarray(0, 12)), Array.from(Float32Array.from(WALK_BODY.positions.slice(0, 12))));
  near(Array.from(log.meshUpdates[0].subarray(12)), [-3, 0, -3.025, -3, 0, 2.975, 3.13, 0, 2.975, 3.13, 0, -3.025], 'the grown floor');
  // Item 2: at rest in the still stretch (steps 30 to 200) for 60 steps, the recording skips to the stretch's end.
  assert.deepEqual(parts.map((part) => part.frameSteps), [[0], [10, 20, 30], [40, 50, 60], [70, 80, 90, 200], [210, 220, 230], [240, 250, 260], [270, 280, 290], [300]]);
  assert.deepEqual(parts.map((part) => [part.step, part.done]), [[0, false], [30, false], [60, false], [200, false], [230, false], [260, false], [290, false], [300, true]]);
  const size = 3 * session.vertexCount;
  assert.deepEqual(Array.from(parts[0].frames), Array.from(saved[0]), 'step 0 is the drape');
  assert.deepEqual(Array.from(parts[3].frames.subarray(3 * size)), Array.from(parts[3].frames.subarray(2 * size, 3 * size)), 'the cloth at rest stays as it is to step 200');
  assert.equal(log.steps.length - stepsBefore, 190, 'one World step per fixed step: 0-90 and 200-300');
  assert.ok(log.steps.slice(stepsBefore).every((count) => count === 1));
  // Item 1: 10 iterations while the body moves, the full count (20, balanced) while it stands.
  assert.deepEqual(log.iterations, [10, 20, 10]);
  // Each step: the mesh moves from this step's body to the next; the speed cap follows the body (1 mm a step = 0.3 m/s).
  assert.equal(log.meshMoves.length, 190);
  assert.ok(Math.abs(log.meshMoves[0][0][0] - log.meshMoves[0][1][0] - 0.001) < 1e-6 && log.meshMoves[0][0][12] === -3, 'the floor stays');
  const during = log.speedLimits.slice(1);
  assert.equal(during.length, 190);
  assert.ok(during.every(([max]) => max === 10));
  near(during[0][1], [0.3, 0, 0], 'walking'); near(during[40][1], [0, 0, 0], 'standing');
  assert.ok(parts.slice(1).every((part) => part.maxSeamGapMm > 0 && part.maxSpeed === 0));
  // end_motion: the drape, its physics and its settle state come back; draping goes on from the drape's own step count.
  const back = await session.endMotion();
  assert.deepEqual(back, drapeFrame);
  assert.deepEqual(log.resets, [saved]);
  assert.deepEqual(Array.from(state.positions), Array.from(saved[0]));
  assert.deepEqual(log.materials.at(-1), { dampingRate: 1.5 });
  assert.deepEqual(log.frictionSlips, [0.01, 0.0003]);
  assert.deepEqual(log.iterations, [10, 20, 10, 20], 'the full count again');
  assert.deepEqual(log.speedLimit, [5, undefined]);
  assert.deepEqual(Array.from(log.meshUpdates.at(-1)), Array.from(Float32Array.from(WALK_BODY.positions)));
  assert.equal((await step(session, still(50))).fixedSteps, 16);
});

test('a walk with leg relief (trousers) runs more iterations while the body moves than the dress, the full count while it stands', async () => {
  const { session, log } = await open(sewnScene({ assemblyHold: [], body: WALK_BODY }), CREEP);
  await step(session, still(50));
  await record(session, { ...walk(300, PAUSED), legRelief: { left: [0], right: [1] } });
  assert.deepEqual(log.iterations, [15, 20, 15], 'balanced: 15 walking, 20 standing');
  assert.deepEqual((await session.endMotion(), log.iterations.at(-1)), 20, 'and the full count for draping after it');
});

test('a second walk of the same drape starts from its kept lead-in; another drape or another walk records it again', async () => {
  const { session, log, state } = await open(scene({ body: WALK_BODY }), CREEP);
  await step(session, still(25));
  const first = await record(session, walk(300, PAUSED));
  const drape = (await session.endMotion()).positions;
  const cloth = [Array.from(state.positions), Array.from(state.velocities)];
  const stepsBefore = log.steps.length;
  const again = await session.beginMotion(walk(300, PAUSED));
  assert.deepEqual(again.frameSteps, [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 200]);
  assert.equal(again.step, 200); assert.equal(again.done, false);
  const size = 3 * session.vertexCount, leadIn = [...first.slice(0, 4).flatMap((part) => Array.from(part.frames))];
  assert.deepEqual(Array.from(again.frames), leadIn, 'the kept frames');
  assert.deepEqual(Array.from(log.resets.at(-1)[0]), leadIn.slice(-size), 'the cloth starts where the lead-in ended');
  while (!(await session.advanceMotion()).done);
  assert.equal(log.steps.length - stepsBefore, 100, 'only steps 200 to 300 are simulated');
  assert.deepEqual(Array.from((await session.endMotion()).positions), Array.from(drape), 'the drape comes back, not the lead-in');
  assert.deepEqual([Array.from(state.positions), Array.from(state.velocities)], cloth, 'and the cloth holds it again, with its velocities');
  // Another walk (longer, so another floor) records its lead-in again.
  assert.equal((await session.beginMotion(walk(330, PAUSED))).step, 0);
  await session.endMotion();
  // So does a walk after the drape has changed.
  await record(session, walk(300, PAUSED)); await session.endMotion();
  assert.equal((await session.beginMotion(walk(300, PAUSED))).step, 200, 'kept again');
  await session.endMotion();
  await step(session, still(25));
  assert.equal(session.leadIn, null, 'a drape step lets the kept frames go');
  assert.equal((await session.beginMotion(walk(300, PAUSED))).step, 0, 'a drape step changed the drape');
});

test('a walk is refused as the local engine refuses it, and the drape and its physics stay as they were', async () => {
  const cases = [
    [scene({ body: WALK_BODY, pins: [0], pinTargets: [0, 1.2, 0.3] }), walk(300, PAUSED), 'Release the fabric pins before recording a motion: a pin holds cloth still in the room.'],
    [sewnScene({ body: WALK_BODY }), walk(300, PAUSED), 'Let the seams close and the garment drape before recording a motion.'],
    [scene({ body: WALK_BODY }), walk(300, (s) => 0.002 + PAUSED(s)), 'The motion starts 2.0 mm away from the draped pose; it must start from that pose.'],
    [scene({ body: WALK_BODY }), { ...walk(300, PAUSED), skinWeights: base64(new Float32Array(16)) }, 'The skin weights of body vertex 0 must lie in 0..1 and sum to 1.'],
    [scene(), walk(300, PAUSED), 'This body has no floor surface; reset the simulation before recording a motion.'],
  ];
  for (const [raw, motion, message] of cases) {
    const { session, log } = await open(raw);
    const drape = still(raw.positions.length / 3, { pins: raw.pins, pinTargets: raw.pinTargets });
    await step(session, drape);
    await assert.rejects(session.beginMotion(motion), (error) => error.name === 'SceneValidationError' && error.message === message, message);
    assert.deepEqual([log.materials, log.frictionSlips, log.meshUpdates, log.resets, log.iterations], [[], [], [], [], []], message);
    assert.equal((await step(session, drape)).fixedSteps, 16, 'the drape goes on');
  }
  const { session } = await open(scene({ body: WALK_BODY }));
  await step(session, still(25, { grab: { vertex: 3, target: [0.06, 1.25, 0.35] } }));
  await assert.rejects(session.beginMotion(walk(300, PAUSED)), { message: 'Release the grabbed fabric before recording a motion.' });
});

test('the service records walks as the local server does: a drape step ends a recording, a failure ends the session', async () => {
  const { svc, worlds } = service({ behaviour: CREEP });
  const { sessionId } = await svc.open(scene({ body: WALK_BODY }));
  await svc.step(sessionId, still());
  assert.equal((await svc.motion(sessionId, 'begin', walk(300, PAUSED))).step, 0);
  assert.equal((await svc.motion(sessionId, 'step')).step, 30);
  assert.equal((await svc.step(sessionId, still())).fixedSteps, 16, 'live draping goes on from the drape saved before the walk');
  assert.equal(worlds[0].log.resets.length, 1);
  await assert.rejects(svc.motion(sessionId, 'step'), refused(422, 'invalid_motion', 'No motion is being recorded in this session.'));
  assert.equal((await svc.motion(sessionId, 'end')).fixedSteps, 16, 'ending no recording answers the frame');
  await assert.rejects(svc.motion(sessionId, 'jump'), refused(422, 'invalid_motion', 'A motion request needs the action begin, step or end.'));

  const failing = service({ behaviour: { onStep: (count, state, n) => { if (n > 3) throw new Error('queue submit failed'); } } });
  const other = await failing.svc.open(scene({ body: WALK_BODY }));
  await failing.svc.step(other.sessionId, still());
  await failing.svc.motion(other.sessionId, 'begin', walk(300, PAUSED));
  await assert.rejects(failing.svc.motion(other.sessionId, 'step'), refused(500, 'nedo_motion_failed',
    'NeDO stopped this simulation: The NeDO WebGPU solver stopped during the motion: queue submit failed. Reset the simulation; if memory is exhausted, use a coarser pattern mesh.. Reset the garment before retrying.'));
  assert.equal(failing.svc.sessionCount, 0);
  assert.equal(failing.worlds[0].log.disposed, 1);
});
