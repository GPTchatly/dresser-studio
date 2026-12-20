// ONLINE: parity of Dresser's patches to nedo-web-sim, kernel by kernel. Each patched WGSL
// entry point runs in Chrome's WebGPU on this PC's GPU, on the fixed inputs of tests/fixtures/patch-vectors, and
// its output is compared with the local CUDA engine's (tools/reference/patch-vectors.py: PyTorch;
// tools/reference/warp-vectors.py: the Warp kernels, run in the NeDO container). The shaders are read from
// vendor/nedo-web-sim as they are, so this checks the shipped code. Writes .build-report/patch-check.json.
// Stage 4: P8 (a mesh collider moving vertex by vertex) is held to upstream's shader, a rigid move and NeDO's formula.
// Usage: node scripts/build-tests.mjs, then node scripts/check-patches.mjs [p2 p3 p4 p5 p6 p8]
// (P2 rebuilds the fixture scenes and the engine's thread data from the test build.)
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const shader = (name) => fs.readFileSync(path.join(root, 'vendor/nedo-web-sim/src/core/gpu/shaders', name), 'utf8');
const vectors = (name) => JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/patch-vectors', `${name}.json`), 'utf8'));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };

/** Largest absolute and relative difference of two arrays (relative to the larger of |expected| and `floor`). */
function compare(actual, expected, floor) {
  let abs = 0, rel = 0, at = -1;
  for (let i = 0; i < expected.length; i++) {
    const d = Math.abs(actual[i] - expected[i]);
    if (!(d <= abs) || Number.isNaN(actual[i])) { abs = Number.isNaN(actual[i]) ? Infinity : d; at = i; }
    rel = Math.max(rel, Number.isNaN(actual[i]) ? Infinity : d / Math.max(Math.abs(expected[i]), floor));
  }
  return { abs, rel, at };
}
const vec4 = (xyz, w = 0) => { const out = []; for (let i = 0; i < xyz.length; i += 3) out.push(xyz[i], xyz[i + 1], xyz[i + 2], w); return out; };
const xyz = (v4) => v4.filter((_, i) => i % 4 !== 3);

// ---- The page: runs one entry point on given buffers and reads some back. -------------------------------------
async function runKernel(spec) {
  const adapter = await navigator.gpu.requestAdapter();
  const device = await adapter.requestDevice();
  try {
    const module = device.createShaderModule({ code: spec.code });
    const messages = (await module.getCompilationInfo()).messages.filter((m) => m.type === 'error');
    if (messages.length) throw new Error(messages.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`).join('; '));
    device.pushErrorScope('validation');
    const pipeline = await device.createComputePipelineAsync({ layout: 'auto', compute: { module, entryPoint: spec.entryPoint } });
    const buffers = new Map();
    for (const b of spec.bindings) {
      const data = new ArrayBuffer(Math.max(16, Math.ceil(Math.max(b.f32?.length ?? 0, b.u32?.length ?? 0, b.size ?? 0) * 4 / 16) * 16));
      if (b.f32) new Float32Array(data).set(b.f32);
      if (b.u32) new Uint32Array(data).set(b.u32);
      for (const [index, value] of Object.entries(b.u32At ?? {})) new Uint32Array(data)[Number(index)] = value;
      const usage = b.uniform ? GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST : GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC | GPUBufferUsage.COPY_DST;
      const buffer = device.createBuffer({ size: data.byteLength, usage });
      device.queue.writeBuffer(buffer, 0, data);
      buffers.set(b.binding, { buffer, size: data.byteLength });
    }
    const bindGroup = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
      entries: spec.bindings.filter((b) => !b.unused).map((b) => ({ binding: b.binding, resource: { buffer: buffers.get(b.binding).buffer } })) });
    // Step by step (spec.steps): before each step, spec.perStep rewrites a buffer; spec.readEachStep is read after it.
    const readBack = async (binding) => {
      const { buffer, size } = buffers.get(binding);
      const copy = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      const encoder = device.createCommandEncoder();
      encoder.copyBufferToBuffer(buffer, 0, copy, 0, size);
      device.queue.submit([encoder.finish()]);
      await copy.mapAsync(GPUMapMode.READ);
      const bytes = copy.getMappedRange().slice(0);
      copy.destroy();
      return { f32: Array.from(new Float32Array(bytes)), u32: Array.from(new Uint32Array(bytes)) };
    };
    const eachStep = [];
    const stepCount = spec.steps ?? 1;
    for (let step = 0; stepCount > 1 && step < stepCount; step++) {
      if (spec.perStep) device.queue.writeBuffer(buffers.get(spec.perStep.binding).buffer, 0, new Float32Array(spec.perStep.f32[step]));
      const stepEncoder = device.createCommandEncoder();
      const stepPass = stepEncoder.beginComputePass();
      stepPass.setPipeline(pipeline); stepPass.setBindGroup(0, bindGroup);
      stepPass.dispatchWorkgroups(Math.ceil(spec.invocations / (spec.workgroupSize ?? 64)));
      stepPass.end();
      device.queue.submit([stepEncoder.finish()]);
      const read = {};
      for (const binding of spec.readEachStep ?? []) read[binding] = await readBack(binding);
      eachStep.push(read);
    }
    if (stepCount > 1) return { eachStep };
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline); pass.setBindGroup(0, bindGroup);
    pass.dispatchWorkgroups(Math.ceil(spec.invocations / (spec.workgroupSize ?? 64)));
    pass.end();
    const reads = spec.read.map((binding) => {
      const { buffer, size } = buffers.get(binding);
      const copy = device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
      encoder.copyBufferToBuffer(buffer, 0, copy, 0, size);
      return copy;
    });
    device.queue.submit([encoder.finish()]);
    const error = await device.popErrorScope();
    if (error) throw new Error(error.message);
    const out = {};
    for (let i = 0; i < reads.length; i++) {
      await reads[i].mapAsync(GPUMapMode.READ);
      const bytes = reads[i].getMappedRange().slice(0);
      out[spec.read[i]] = { f32: Array.from(new Float32Array(bytes)), u32: Array.from(new Uint32Array(bytes)) };
      reads[i].unmap();
    }
    return out;
  } finally {
    device.destroy();
  }
}

// ---- P5: the speed limit before the prediction. -----------------------------------------------------------------
async function p5(run) {
  const v = vectors('p5');
  const count = v.still.velocity.length / 3;
  const positions = Array.from({ length: count * 3 }, (_, i) => (i % 7) * 0.01 + 0.1);
  const pinned = 5;
  const predict = (velocity, maxSpeed, frame) => run({
    code: shader('predict.wgsl'), entryPoint: 'predict_step', invocations: count,
    bindings: [
      // dt, invDt, gravity, |gravity|, initMode 0 (inertial), numVerts, dat off, maxSpeed, pads, frame velocity
      { binding: 0, uniform: true, f32: [v.dt, 1 / v.dt, 0, -9.81, 0, 9.81, 0, 0, 0, maxSpeed, 0, 0, ...frame, 0], u32At: { 6: 0, 7: count, 8: 0, 10: 0, 11: 0, 15: 0 } },
      { binding: 1, f32: vec4(positions, 0.01) },
      { binding: 2, f32: vec4(velocity) },
      { binding: 3, f32: vec4(velocity) },
      { binding: 4, size: count * 4 },
      { binding: 5, f32: vec4(positions), u32At: { [pinned * 4 + 3]: 1 } }, // vertex 5 pinned
      { binding: 6, f32: vec4(positions.map((value) => value + 0.5)) },
      { binding: 7, size: count * 4 },                                      // damping 0: the inertial target is x + dt v
      { binding: 8, size: count * 4 },
    ],
    read: [2, 4],
  });
  const still = await predict(v.still.velocity, v.maxSpeed, [0, 0, 0]);
  const stillVelocity = xyz(still[2].f32);
  const s = compare(stillVelocity, v.still.expected, 1);
  check('P5 still: the velocities entering the prediction equal limited_predict\'s', s.abs <= 2e-6, `${count} vertices, largest difference ${s.abs.toExponential(2)} m/s`);
  const inertial = xyz(still[4].f32);
  let worst = 0;
  for (let i = 0; i < count; i++) {
    if (i === pinned) continue;
    for (let k = 0; k < 3; k++) worst = Math.max(worst, Math.abs(inertial[i * 3 + k] - (positions[i * 3 + k] + v.dt * v.still.expected[i * 3 + k])));
  }
  check('P5 still: the prediction moves each vertex by its capped velocity', worst <= 1e-6, `largest difference ${worst.toExponential(2)} m`);
  check('P5 still: a pinned vertex\'s velocity is capped too, and it goes to its pin target', Math.abs(stillVelocity[pinned * 3 + 1] - v.still.expected[pinned * 3 + 1]) <= 2e-6
    && Math.abs(inertial[pinned * 3] - (positions[pinned * 3] + 0.5)) <= 1e-6);
  const moving = await predict(v.moving.velocity, v.relativeMaxSpeed, v.moving.frame);
  const m = compare(xyz(moving[2].f32), v.moving.expected, 1);
  check('P5 moving body: the velocities equal relative_predict\'s', m.abs <= 4e-6, `frame ${v.moving.frame.map((x) => x.toFixed(3)).join(', ')} m/s; largest difference ${m.abs.toExponential(2)} m/s`);
  const off = await predict(v.still.velocity, 0, [0, 0, 0]);
  const o = compare(xyz(off[2].f32), v.still.velocity, 1);
  check('P5 off (limit 0): velocities pass unchanged, as upstream', o.abs === 0);
}

/** Per-vertex sums of per-corner gradients (vec4 per corner), for elements of `corners` vertices each. */
function gatherCorners(cornerV4, elements, perElement, vertexCount) {
  const out = new Float64Array(vertexCount * 3);
  for (let e = 0; e < elements.length / perElement; e++) {
    for (let c = 0; c < perElement; c++) {
      const v = elements[e * perElement + c], at = (e * perElement + c) * 4;
      out[v * 3] += cornerV4[at]; out[v * 3 + 1] += cornerV4[at + 1]; out[v * 3 + 2] += cornerV4[at + 2];
    }
  }
  return out;
}
/** Largest difference relative to the largest reference value. */
function againstLargest(actual, expected) {
  let largest = 0, worst = 0;
  for (let i = 0; i < expected.length; i++) { largest = Math.max(largest, Math.abs(expected[i])); worst = Math.max(worst, Math.abs(actual[i] - expected[i])); }
  return { worst, largest, rel: worst / Math.max(largest, 1e-30) };
}

// ---- P2: the warp/weft thread energy. ----------------------------------------------------------------------------
async function p2(run) {
  const v = vectors('p2');
  const { makeNedoFixture } = await import('../tests/nedo-fixtures.mjs');
  const threads = await import('../.test-build/src/engine/threads.js');
  const START = [0.25, -0.5, 1.0];   // what the stretch pass left in every corner: the thread pass adds to it
  for (const [kind, reference] of Object.entries(v.scenes)) {
    const { prepared, geometry } = await makeNedoFixture(kind, 'balanced');
    let scene;
    try { scene = prepared.scene; } finally { geometry.dispose(); }
    const faceCount = scene.triangles.length / 3, vertexCount = scene.positions.length / 3;
    const faces = threads.threadFaces(Float32Array.from(scene.rest), scene.triangles, threads.grainPerFace(scene.triangles, scene.pieces, reference.grain));
    const packed = [];
    for (let face = 0; face < faceCount; face++) packed.push(...faces.subarray(face * 9, face * 9 + 9), v.threads.warp, v.threads.weft, v.threads.compression);
    const tri = [];
    for (let face = 0; face < faceCount; face++) tri.push(scene.triangles[face * 3], scene.triangles[face * 3 + 1], scene.triangles[face * 3 + 2], 0);
    const result = await run({
      code: shader('clothThreads.wgsl'), entryPoint: 'cloth_thread_elements', invocations: faceCount,
      bindings: [
        { binding: 0, uniform: true, u32: [faceCount, 0, 0, 0], u32At: {} },
        { binding: 1, f32: vec4(scene.positions) },
        { binding: 2, u32: tri },
        { binding: 3, f32: packed },
        { binding: 4, f32: Array.from({ length: faceCount * 3 }, () => [...START, 0]).flat() },
      ],
      read: [4],
    });
    const corners = result[4].f32.map((value, i) => value - (i % 4 === 3 ? 0 : START[i % 4]));
    const gradient = gatherCorners(corners, Array.from(scene.triangles), 3, vertexCount);
    const d = againstLargest(gradient, reference.gradient);
    check(`P2 ${kind}: the thread pass adds FibreEnergy's gradient to the corners`, d.rel <= 1e-4,
      `${faceCount} triangles, grain ${[...new Set(reference.grainPerFace)].join('/')} degrees; largest difference ${d.worst.toExponential(2)} N of ${d.largest.toExponential(2)} (${d.rel.toExponential(2)})`);
  }
  // An inactive body's face and a face with no area are left as the stretch pass wrote them.
  const square = [0, 0, 0, 0.11, 0, 0, 0, 0.1, 0, 0.1, 0.1, 0];
  const data = [10, 0, 0, 10, 0, 1, 1, 0, 0.005, 400, 60, 0.3];
  const small = await run({
    code: shader('clothThreads.wgsl'), entryPoint: 'cloth_thread_elements', invocations: 3,
    bindings: [
      { binding: 0, uniform: true, u32: [3, 0, 0, 0], u32At: {} },
      { binding: 1, f32: vec4(square), u32At: { [3 * 4 + 3]: 0x8000 } },     // vertex 3 belongs to an inactive body
      { binding: 2, u32: [0, 1, 2, 0, 3, 2, 1, 0, 0, 1, 2, 0] },
      { binding: 3, f32: [...data, ...data, ...data.slice(0, 8), 0, 400, 60, 0.3] },
      { binding: 4, f32: Array.from({ length: 9 }, () => [...START, 0]).flat() },
    ],
    read: [4],
  });
  const kept = (face) => small[4].f32.slice(face * 12, face * 12 + 12).every((value, i) => value === (i % 4 === 3 ? 0 : START[i % 4]));
  check('P2: an inactive body\'s face and a face with no area are left unchanged; a stretched face is not', kept(1) && kept(2) && !kept(0));
}

// ---- P3: bending damping. ----------------------------------------------------------------------------------------
async function p3(run) {
  const v = vectors('p3');
  for (const [key, reference] of Object.entries(v.cases)) {
    const hingeCount = reference.hinges.length / 4, vertexCount = reference.now.length / 3;
    const bend = (dampFactor) => run({
      code: shader('energyClothBend.wgsl'), entryPoint: 'cloth_bend_elements', invocations: hingeCount,
      bindings: [
        { binding: 0, uniform: true, f32: [0, dampFactor, 0, 0], u32At: { 0: hingeCount } },
        { binding: 1, f32: vec4(reference.now) },
        { binding: 2, u32: reference.hinges },
        { binding: 3, f32: reference.weight.flatMap((w, h) => [w, reference.restAngle[h], 0, 0]) },
        { binding: 4, size: hingeCount * 16 },
        { binding: 5, f32: vec4(reference.start) },
      ],
      read: [4],
    });
    const damped = (await bend(v.dampFactor))[4].f32, plain = (await bend(0))[4].f32;
    const corners = damped.map((value, i) => value - plain[i]);
    const gradient = gatherCorners(corners, reference.hinges, 4, vertexCount);
    const d = againstLargest(gradient, reference.gradient);
    check(`P3 ${key}: the bending pass adds BendingDamping's gradient`, d.rel <= 1e-4,
      `${hingeCount} hinges (${key === 'made' ? 'hand-made and random' : reference.names[0]}); largest difference ${d.worst.toExponential(2)} N of ${d.largest.toExponential(2)} (${d.rel.toExponential(2)})`);
    if (key === 'made') {
      const hinge = (h) => Math.max(...corners.slice(h * 16, h * 16 + 16).map(Math.abs));
      const turnScale = (h) => Math.max(...[0, 1, 2, 3].flatMap((c) => reference.gradient.slice(reference.hinges[h * 4 + c] * 3, reference.hinges[h * 4 + c] * 3 + 3).map(Math.abs)));
      check('P3: a hinge folded through 180 degrees is damped by the short turn, 0.1 rad, as the reference',
        Math.abs(hinge(1) - turnScale(1)) <= 1e-4 * turnScale(1) + 1e-9 && turnScale(1) > 0, `largest corner force ${hinge(1).toExponential(3)} N`);
      check('P3: no damping on a hinge that was degenerate at the step\'s start', hinge(2) === 0);
      check('P3: a rigid turn of a whole hinge is not damped', hinge(3) <= 1e-6 * hinge(0), `${hinge(3).toExponential(2)} N against ${hinge(0).toExponential(2)} N for a 0.3 rad bend`);
    }
  }
  const off = await (async () => {
    const reference = v.cases.made;
    const once = (startPositions) => run({
      code: shader('energyClothBend.wgsl'), entryPoint: 'cloth_bend_elements', invocations: reference.hinges.length / 4,
      bindings: [
        { binding: 0, uniform: true, f32: [0, 0, 0, 0], u32At: { 0: reference.hinges.length / 4 } },
        { binding: 1, f32: vec4(reference.now) },
        { binding: 2, u32: reference.hinges },
        { binding: 3, f32: reference.weight.flatMap((w, h) => [w, reference.restAngle[h], 0, 0]) },
        { binding: 4, size: reference.hinges.length * 4 },
        { binding: 5, f32: vec4(startPositions) },
      ],
      read: [4],
    });
    const a = (await once(reference.start))[4].f32, b = (await once(reference.now))[4].f32;
    return a.every((value, i) => value === b[i]);
  })();
  check('P3 off (factor 0): the start of the step is not read, as upstream', off);
}

// ---- P4: the assembly anchors' lift-only springs. -----------------------------------------------------------------
async function p4(run) {
  const v = vectors('p4');
  const count = v.targets.length / 3;
  const springs = (liftOnly) => {
    const data = new ArrayBuffer(count * 64), f32 = new Float32Array(data), u32 = new Uint32Array(data);
    for (let i = 0; i < count; i++) {
      f32.set([v.targets[i * 3], v.targets[i * 3 + 1], v.targets[i * 3 + 2], v.stiffness], i * 16);   // target, k
      u32.set([i, 0, 0, 0], i * 16 + 4);                                                              // one vertex
      f32.set([1, 0, 0, 0], i * 16 + 8);                                                              // its weight
      f32.set([0, 0, 1, liftOnly ? 1 : 0], i * 16 + 12);                                              // no cap or damping, enabled
    }
    return Array.from(u32);
  };
  const constraints = (liftOnly) => run({
    code: shader('energyConstraints.wgsl'), entryPoint: 'eval_constraints', invocations: count,
    bindings: [
      { binding: 0, uniform: true, u32: [count, 0, 0, 0], u32At: {} },
      { binding: 1, f32: vec4(v.candidate) },
      { binding: 2, f32: vec4(v.candidate) },
      { binding: 3, u32: springs(liftOnly) },
      { binding: 4, size: 8 },
      { binding: 5, size: count * 4 },
    ],
    read: [5],
  });
  const lift = xyz((await constraints(true))[5].f32);
  const d = compare(lift, v.gradient, 1e-3);
  check('P4: the anchors\' gradient equals _ExternalPotential\'s anchor term', d.rel <= 1e-3 && d.abs <= 1e-6,
    `${count} anchors, largest difference ${d.abs.toExponential(2)} N, relative ${d.rel.toExponential(2)}`);
  check('P4: an anchor above its target, or pulled sideways, feels nothing', lift[2 * 3 + 1] === 0 && lift.every((value, i) => i % 3 === 1 || value === 0));
  let energy = 0;
  for (let i = 0; i < count; i++) { const gap = Math.min(v.candidate[i * 3 + 1] - v.targets[i * 3 + 1], 0); energy += 0.5 * v.stiffness * gap * gap; }
  check('P4: the spring\'s energy, 1/2 k min(y - target, 0)^2, equals the reference\'s', Math.abs(energy - v.energy) <= 1e-6 * Math.max(1e-6, v.energy),
    `${energy.toExponential(4)} J against ${v.energy.toExponential(4)} J (the library's solver uses gradients only)`);
  const full = xyz((await constraints(false))[5].f32);
  let worst = 0;
  for (let i = 0; i < full.length; i++) worst = Math.max(worst, Math.abs(full[i] - v.stiffness * (v.candidate[i] - v.targets[i])));
  check('P4 off (lift-only 0): the full spring, as upstream', worst <= 1e-6, `largest difference ${worst.toExponential(2)} N`);
}

// ---- P6: the optimizer stall guard. ------------------------------------------------------------------------------
async function p6(run) {
  const v = vectors('p6');
  const groups = v.groups.length, steps = v.groups[0].before.length;
  const result = await run({
    code: shader('stallGuard.wgsl'), entryPoint: 'stall_guard', invocations: groups, steps,
    bindings: [
      { binding: 0, uniform: true, f32: [0, 0, v.floorLogScale, v.resetLogScale], u32At: { 0: groups, 1: v.stallSteps } },
      { binding: 1, size: groups * 4 },
      { binding: 2, size: groups * 2 },
    ],
    // Before each step the log scales are what the network left (the reference sets them the same way).
    perStep: { binding: 1, f32: Array.from({ length: steps }, (_, s) => v.groups.flatMap((g) => [...g.before[s], 1])) },
    readEachStep: [1, 2], read: [],
  });
  const names = ['held at the floor', 'just above the floor', 'at the floor with one step off'];
  for (let g = 0; g < groups; g++) {
    const reference = v.groups[g];
    let same = true, firstDifference = '';
    const resets = [];
    for (let s = 0; s < steps; s++) {
      const state = result.eachStep[s][1].f32.slice(g * 4, g * 4 + 3), counter = result.eachStep[s][2].u32.slice(g * 2, g * 2 + 2);
      const ok = state.every((x, k) => Math.abs(x - reference.after[s][k]) <= 1e-6) && counter[0] === reference.counter[s] && counter[1] === reference.rescues[s];
      if (!ok && same) { same = false; firstDifference = `step ${s + 1}: log scales ${state.map((x) => x.toFixed(3))} counter ${counter} against ${reference.after[s].map((x) => x.toFixed(3))} ${reference.counter[s]},${reference.rescues[s]}`; }
      if (counter[1] > (s ? result.eachStep[s - 1][2].u32[g * 2 + 1] : 0)) resets.push(s + 1);
    }
    check(`P6 ${names[g]}: every step's log scales, count and rescues equal _guard_stall's`, same, same ? `resets at step ${resets.join(', ') || 'none'} of ${steps}` : firstDifference);
  }
  const held = result.eachStep.map((step) => step[2].u32[1]);
  check('P6: held at its floor, the reset comes at step 30 and not before, and the count starts again', held.indexOf(1) === 29 && held.indexOf(2) === 59);
  const off = await run({
    code: shader('stallGuard.wgsl'), entryPoint: 'stall_guard', invocations: 1, steps: 40,
    bindings: [{ binding: 0, uniform: true, f32: [0, 0, v.floorLogScale, v.resetLogScale], u32At: { 0: 1, 1: 0 } }, { binding: 1, f32: [-20, -20, -20, 1] }, { binding: 2, size: 2 }],
    readEachStep: [1], read: [],
  });
  check('P6 off (0 steps): the log scales stay at the floor, as upstream', off.eachStep.at(-1)[1].f32.slice(0, 3).every((x) => x === -20));
}

// ---- P8: a mesh collider whose vertices move during the step (Stage 4). -----------------------------------------
// NeDO's body contact measures friction against each surface point's own motion (body_next - body_current, blended
// at the contact point). These checks hold the patched kernel to upstream's where nothing moves, to a rigid move
// where the motion is one translation, and to that formula where every vertex moves its own way.
/** Upstream's contact shader, rebuilt from the shipped one by taking P8's lines out, and proved by upstream's hash. */
function upstreamTrimesh() {
  const text = shader('bvhTrimesh.wgsl').split('\n').filter((line) => !line.includes('// PATCH P8') && !/^\s*bestMotion = /.test(line))
    .join('\n').replace('bestLocalPt - bestMotion)', 'bestLocalPt)');
  const want = fs.readFileSync(path.join(root, 'vendor/nedo-web-sim/UPSTREAM.sha256'), 'utf8').split('\n')
    .map((line) => line.trim().split(/ {2}/)).find(([, file]) => file === 'src/core/gpu/shaders/bvhTrimesh.wgsl')?.[0];
  return { text, proved: crypto.createHash('sha256').update(text).digest('hex') === want };
}
const P8 = { radius: 0.003, stiffness: 1000, eps: 0.002, clothFriction: 0.6, count: 96 };
/** A bumpy 6 by 6 grid of 2 cm cells, its area-weighted vertex normals, and query points 1 mm in to 2.5 mm above it. */
function p8Scene() {
  const n = 6, h = 0.02, o = -0.06, positions = [], triangles = [];
  const height = (i, j) => 0.004 * Math.sin(1.3 * i + 0.7 * j) + 0.002 * Math.cos(0.9 * i - 1.1 * j);
  const id = (i, j) => j * (n + 1) + i;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) positions.push(o + i * h, height(i, j), o + j * h);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) triangles.push(id(i, j), id(i, j + 1), id(i + 1, j), id(i + 1, j), id(i, j + 1), id(i + 1, j + 1));
  const normals = new Array(positions.length).fill(0);
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]].map((v) => positions.slice(v * 3, v * 3 + 3));
    const face = cross(sub(b, a), sub(c, a));
    for (let k = 0; k < 3; k++) for (let d = 0; d < 3; d++) normals[triangles[t + k] * 3 + d] += face[d];
  }
  for (let v = 0; v < normals.length; v += 3) { const l = Math.hypot(normals[v], normals[v + 1], normals[v + 2]); for (let d = 0; d < 3; d++) normals[v + d] /= l; }
  const frac = (x) => x - Math.floor(x), local = [], slip = [];
  for (let q = 0; q < P8.count; q++) {
    const s = 0.5 + 5 * frac(q * 0.618034), t = 0.5 + 5 * frac(q * 0.414214 + 0.1), i = Math.floor(s), j = Math.floor(t), u = s - i, w = t - j;
    const [ha, hb, hc, hd] = [height(i, j), height(i + 1, j), height(i, j + 1), height(i + 1, j + 1)];
    const surface = u + w <= 1 ? ha + u * (hb - ha) + w * (hc - ha) : hd + (1 - u) * (hc - hd) + (1 - w) * (hb - hd);
    local.push(o + s * h, surface - 0.001 + 0.0035 * frac(q * 0.2913), o + t * h);
    slip.push(0.003 * Math.cos(q), 0.0006 * Math.sin(2 * q), 0.003 * Math.sin(1.3 * q));   // up to 3 mm, past eps = 2 mm
  }
  return { positions, triangles, normals, local, slip };
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const rotate = (q, v) => { const t = cross(q.slice(0, 3), v).map((x) => 2 * x); const u = cross(q.slice(0, 3), t); return [0, 1, 2].map((k) => v[k] + q[3] * t[k] + u[k]); };
/** The kernel's friction term, in double precision: closest point, pseudo-normal, load, then friction_grad. */
function p8Friction(scene, records, x, xPrev) {
  const f = Math.fround, out = new Float64Array(P8.count * 3), stride = 12;
  const vert = (v) => ({ p: [0, 1, 2].map((k) => records[v * stride + k]), n: [4, 5, 6].map((k) => records[v * stride + k]), m: [8, 9, 10].map((k) => records[v * stride + k]) });
  for (let q = 0; q < P8.count; q++) {
    const p = [0, 1, 2].map((k) => f(x[q * 3 + k]));
    let best = 0.05 * 0.05, found = null;
    for (let t = 0; t < scene.triangles.length; t += 3) {
      const [va, vb, vc] = [0, 1, 2].map((k) => vert(scene.triangles[t + k]));
      const cl = closest(va.p, vb.p, vc.p, p), d = sub(p, cl.point), d2 = dot(d, d);
      if (d2 < best) {
        best = d2;
        const interp = [0, 1, 2].map((k) => cl.bary[0] * va.n[k] + cl.bary[1] * vb.n[k] + cl.bary[2] * vc.n[k]);
        const use = dot(interp, interp) > 1e-12 ? interp : cross(sub(vb.p, va.p), sub(vc.p, va.p)), l = Math.hypot(...use);
        found = { point: cl.point, normal: l > 1e-12 ? use.map((c) => c / l) : [0, 1, 0], motion: [0, 1, 2].map((k) => cl.bary[0] * va.m[k] + cl.bary[1] * vb.m[k] + cl.bary[2] * vc.m[k]) };
      }
    }
    if (!found) continue;
    const rel = sub(p, found.point), dist = Math.sqrt(best), sign = dot(rel, found.normal) >= 0 ? 1 : -1, pen = Math.max(P8.radius - sign * dist, 0);
    if (pen <= 0) continue;
    const n = dist > 1e-7 ? rel.map((c) => sign * c / dist) : found.normal;
    const load = pen <= 2 * P8.radius ? P8.stiffness * (pen / P8.radius) * pen : 4 * P8.stiffness * P8.radius + 4 * P8.stiffness * 2 * P8.radius * Math.tanh(Math.min((pen - 2 * P8.radius) / (2 * P8.radius), 20));
    const slide = sub(sub(p, [0, 1, 2].map((k) => f(xPrev[q * 3 + k]))), found.motion);
    const tangent = sub(slide, n.map((c) => c * dot(slide, n))), length = Math.hypot(...tangent), muLoad = P8.clothFriction * load;
    if (length <= 0) continue;
    const deriv = length < P8.eps ? muLoad * (length / P8.eps) * (2 - length / P8.eps) : muLoad;
    const g = tangent.map((c) => (deriv / length) * c), along = dot(g, n);
    for (let k = 0; k < 3; k++) out[q * 3 + k] = g[k] - along * n[k];
  }
  return out;
}
/** triangle_closest_point of bvhTrimesh.wgsl, in double precision. */
function closest(a, b, c, p) {
  const ab = sub(b, a), ac = sub(c, a), n = cross(ab, ac), area = dot(n, n);
  if (area > 0) {
    const v = dot(cross(sub(p, a), ac), n) / area, w = dot(cross(ab, sub(p, a)), n) / area, u = 1 - v - w;
    if (u >= 0 && v >= 0 && w >= 0) return { point: [0, 1, 2].map((k) => a[k] + v * ab[k] + w * ac[k]), bary: [u, v, w] };
  }
  let best = { point: a, bary: [1, 0, 0] }, bestD2 = dot(sub(p, a), sub(p, a));
  for (const [s, e, make] of [[a, b, (t) => [1 - t, t, 0]], [b, c, (t) => [0, 1 - t, t]], [c, a, (t) => [t, 0, 1 - t]]]) {
    const se = sub(e, s), l2 = dot(se, se);
    if (l2 <= 0) continue;
    const t = Math.min(Math.max(dot(sub(p, s), se) / l2, 0), 1), pt = s.map((x, k) => x + t * se[k]), d2 = dot(sub(p, pt), sub(p, pt));
    if (d2 < bestD2) { bestD2 = d2; best = { point: pt, bary: make(t) }; }
  }
  return best;
}
async function p8(run) {
  const scene = p8Scene(), upstream = upstreamTrimesh(), count = P8.count, vertexCount = scene.positions.length / 3;
  check('P8: upstream\'s contact shader, rebuilt by taking out P8\'s lines, has upstream\'s hash', upstream.proved);
  const records = (positions, motion, stride) => {
    const out = new Array(vertexCount * stride).fill(0);
    for (let v = 0; v < vertexCount; v++) for (let k = 0; k < 3; k++) {
      out[v * stride + k] = positions[v * 3 + k]; out[v * stride + 4 + k] = scene.normals[v * 3 + k];
      if (stride === 12) out[v * stride + 8 + k] = motion ? motion[v * 3 + k] : 0;
    }
    return out;
  };
  const lo = [0, 1, 2].map((k) => Math.min(...scene.positions.filter((_, i) => i % 3 === k)) - 0.01), hi = [0, 1, 2].map((k) => Math.max(...scene.positions.filter((_, i) => i % 3 === k)) + 0.01);
  const contact = (code, meshRecords, x, xPrev, { pos = [0, 0, 0], prevPos = [0, 0, 0], quat = [0, 0, 0, 1], prevQuat = [0, 0, 0, 1], friction = 1, box = [lo, hi] } = {}) => run({
    code, entryPoint: 'trimesh_bvh_contact', invocations: count,
    bindings: [
      // pos + friction, prevPos + query distance, quat, prevQuat, radius, stiffness, friction slip, vertex count, filter
      { binding: 0, uniform: true, f32: [...pos, friction, ...prevPos, 0.05, ...quat, ...prevQuat, P8.radius, P8.stiffness, P8.eps, 0, 0, 0, 0, 0], u32At: { 19: count, 20: 0xffffffff } },
      { binding: 1, f32: vec4(xPrev, 1e-3) },
      { binding: 2, f32: vec4(x) },                                                        // flags 0: body 0, active
      { binding: 3, f32: Array.from({ length: count }, () => [0, P8.clothFriction, 0, 0]).flat() },
      { binding: 4, f32: [...box[0], 0, ...box[1], 0], u32At: { 3: 0, 7: (0x80000000 | (scene.triangles.length / 3)) >>> 0 } },   // one leaf
      { binding: 5, f32: meshRecords },
      { binding: 6, u32: scene.triangles.flatMap((v, i) => (i % 3 === 2 ? [v, 0] : [v])) },
      { binding: 7, size: count * 4 },
      { binding: 8, u32: [0, 0xffffffff] },
    ],
    read: [7],
  }).then((result) => xyz(result[7].f32));
  const touching = (gradient) => { let n = 0; for (let q = 0; q < count; q++) if (gradient[q * 3] || gradient[q * 3 + 1] || gradient[q * 3 + 2]) n++; return n; };

  // Zero motion: the patched kernel is upstream's, bit for bit, also for a collider that turns and moves.
  const half = 0.025, axis = [0.3, 1, 0.2].map((c, _, a) => c / Math.hypot(...a)), quat = [...axis.map((c) => c * Math.sin(half)), Math.cos(half)], pos = [0.004, -0.001, 0.003];
  const world = [], worldPrev = [];
  for (let q = 0; q < count; q++) { const p = rotate(quat, scene.local.slice(q * 3, q * 3 + 3)).map((c, k) => c + pos[k]); world.push(...p); worldPrev.push(...p.map((c, k) => c - scene.slip[q * 3 + k])); }
  const rigid = { pos, quat, prevPos: [0, 0, 0], prevQuat: [0, 0, 0, 1] };
  const before = await contact(upstream.text, records(scene.positions, null, 8), world, worldPrev, rigid);
  const after = await contact(shader('bvhTrimesh.wgsl'), records(scene.positions, null, 12), world, worldPrev, rigid);
  const identical = before.every((value, i) => Object.is(value, after[i]));
  check('P8 zero motion: the contact and friction gradients are upstream\'s, bit for bit', identical && touching(after) >= count / 2,
    `${touching(after)} of ${count} points touching a turning, moving collider${identical ? '' : `; largest difference ${compare(after, before, 1).abs.toExponential(2)}`}`);

  // One translation, given per vertex, acts as the same translation made rigidly.
  const d = [0.0011, -0.0007, 0.0013], shifted = scene.positions.map((c, i) => c + d[i % 3]), motion = scene.positions.map((_, i) => d[i % 3]);
  const x = scene.local.map((c, i) => c + d[i % 3]), xPrev = x.map((c, i) => c - scene.slip[i]);
  const moved = await contact(shader('bvhTrimesh.wgsl'), records(shifted, motion, 12), x, xPrev, { box: [lo.map((c, k) => c + d[k]), hi.map((c, k) => c + d[k])] });
  const carriedRigidly = await contact(shader('bvhTrimesh.wgsl'), records(scene.positions, null, 12), x, xPrev, { pos: d });
  const t = againstLargest(moved, carriedRigidly);
  check('P8 a translation given per vertex acts as the same rigid translation', t.rel <= 1e-4 && touching(moved) >= count / 2,
    `${touching(moved)} points touching; largest difference ${t.worst.toExponential(2)} N of ${t.largest.toExponential(2)} (${t.rel.toExponential(2)})`);

  // Every vertex moving its own way: the friction term is the formula's, and a point moving with the surface under
  // it feels none (with the motion left out, the same points are held back).
  const own = scene.positions.map((_, i) => 0.002 * [Math.sin(0.7 * i), 0.3 * Math.cos(1.1 * i), Math.cos(0.5 * i)][i % 3]);
  const shipped = records(scene.positions, own, 12), f32Records = Float32Array.from(shipped);
  const prev = scene.local.map((c, i) => c - scene.slip[i]);
  // The carried points (every other one) start the step where the surface under them was: x minus its blended motion.
  const motionAt = (q) => {   // the motion blended at q's closest point
    const p = scene.local.slice(q * 3, q * 3 + 3);
    let best = 0.05 * 0.05, m = null;
    for (let tri = 0; tri < scene.triangles.length; tri += 3) {
      const corner = (k) => [0, 1, 2].map((c) => f32Records[scene.triangles[tri + k] * 12 + c]);
      const cl = closest(corner(0), corner(1), corner(2), p.map(Math.fround)), dd = sub(p.map(Math.fround), cl.point), d2 = dot(dd, dd);
      if (d2 < best) { best = d2; m = [0, 1, 2].map((c) => [0, 1, 2].reduce((sum, k) => sum + cl.bary[k] * f32Records[scene.triangles[tri + k] * 12 + 8 + c], 0)); }
    }
    return m ?? [0, 0, 0];
  };
  for (let q = 0; q < count; q += 2) { const m = motionAt(q); for (let k = 0; k < 3; k++) prev[q * 3 + k] = scene.local[q * 3 + k] - m[k]; }
  const withFriction = await contact(shader('bvhTrimesh.wgsl'), shipped, scene.local, prev);
  const without = await contact(shader('bvhTrimesh.wgsl'), shipped, scene.local, prev, { friction: 0 });
  const friction = withFriction.map((value, i) => value - without[i]);
  const formula = p8Friction(scene, f32Records, scene.local, prev);
  const b = againstLargest(friction, formula);
  check('P8 every vertex moving its own way: the friction is the formula\'s (motion blended at the contact point)', b.rel <= 1e-4 && b.largest > 0,
    `${touching(without)} points touching; largest difference ${b.worst.toExponential(2)} N of ${b.largest.toExponential(2)} (${b.rel.toExponential(2)})`);
  const carried = (gradient) => { let m = 0; for (let q = 0; q < count; q += 2) m = Math.max(m, Math.hypot(gradient[q * 3], gradient[q * 3 + 1], gradient[q * 3 + 2])); return m; };
  const stillMesh = await contact(shader('bvhTrimesh.wgsl'), records(scene.positions, null, 12), scene.local, prev);
  const stillFriction = await contact(shader('bvhTrimesh.wgsl'), records(scene.positions, null, 12), scene.local, prev, { friction: 0 });
  const held = carried(stillMesh.map((value, i) => value - stillFriction[i]));
  check('P8 a point moving with the surface under it feels no friction; with the motion left out it is held back', carried(friction) <= 1e-4 * b.largest && held >= 0.1 * b.largest,
    `largest friction on the carried points ${carried(friction).toExponential(2)} N (with the motion) and ${held.toExponential(2)} N (without), of ${b.largest.toExponential(2)} N`);
}

const server = http.createServer((request, response) => { response.writeHead(200, { 'content-type': 'text/html' }); response.end('<!doctype html><title>patch check</title>'); });
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU'] });
try {
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const adapter = await page.evaluate(async () => { const a = await navigator.gpu?.requestAdapter(); return a ? a.info.description || a.info.vendor : null; });
  if (!adapter) throw new Error('This Chrome offers no WebGPU adapter.');
  console.log(`GPU: ${adapter}`);
  const run = (spec) => page.evaluate(runKernel, spec);
  const only = process.argv.slice(2);
  for (const [name, body] of Object.entries({ p2, p3, p4, p5, p6, p8 })) {
    if (only.length && !only.includes(name)) continue;
    try { await body(run); } catch (error) { check(`${name.toUpperCase()}: runs`, false, error.message); }
  }
} finally {
  await browser.close();
  server.close();
}
fs.mkdirSync(path.join(root, '.build-report'), { recursive: true });
fs.writeFileSync(path.join(root, '.build-report/patch-check.json'), JSON.stringify(results, null, 1));
const failed = results.filter((r) => !r.ok).length;
console.log(`check-patches: ${results.length - failed}/${results.length} checks passed.`);
process.exitCode = failed ? 1 : 0;
