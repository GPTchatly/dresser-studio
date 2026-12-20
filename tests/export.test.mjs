// NEW: regressions for current-drape preservation, actual hidden-body inclusion and truthful FBX output.
import test from 'node:test';
import assert from 'node:assert/strict';
import { THREE, exporter, parseGlb, positionsFromGlb } from './export-harness.mjs';
import { solver, rectangle, noBody, FABRIC_PRESETS } from './physics-harness.mjs';
import { mannequin, assets, compileSource } from './mannequin-harness.mjs';
const options = { type: 'Static', density: 'Low Poly', format: 'GLB', solidify: false, includeMannequin: false, includeMaxDistance: false, includeTextures: false, texturePlacement: 'In model', textureSize: 512 };
const fabric = { ...FABRIC_PRESETS[0], baseColor: '#44aa88' };
const build = (state, body = null, changes = {}) => exporter.buildExportSceneGroup([], body, fabric, 'fabric', { ...options, ...changes }, state);
function stateWithOpenSeam() {
  const a = rectangle('panel-a', -300, 1000, 220);
  const b = rectangle('panel-b', 300, 1000, -220);
  const state = solver.createClothSimulationState([a, b], [{ id: 'open-seam', fromPieceId: a.id, toPieceId: b.id, fromEdge: 1, toEdge: 3, reverse: true, color: '#000000' }], fabric, 40, { bodyCollider: noBody });
  assert.ok(state.stitchPairs.length);
  return state;
}

test('GLB preserves every current cloth coordinate even while sewing endpoints remain separated', async () => {
  const state = stateWithOpenSeam();
  state.positions[12] += 0.013; // An observable manipulated point must survive unchanged.
  const snapshot = build(state);
  assert.equal(snapshot.stats.objects, 2);
  assert.equal(snapshot.stats.vertices, state.vertexCount);
  const parsed = parseGlb(await exporter.exportGroupToGLB(snapshot.group));
  assert.equal(parsed.json.meshes.length, 2);
  assert.equal(parsed.json.skins, undefined);
  for (let i = 0; i < state.pieceMetas.length; i++) {
    const meta = state.pieceMetas[i];
    assert.deepEqual(positionsFromGlb(parsed, i), Array.from(state.positions.subarray(meta.startVertex * 3, (meta.startVertex + meta.vertexCount) * 3)));
  }
  exporter.disposeExportSceneGroup(snapshot.group);
});

test('Include mannequin exports actual hidden, morphed MakeHuman geometry and keeps live ownership', async () => {
  const body = new THREE.Group();
  const settings = { measurements: { heightCm: 178, bustCm: 105, underbustCm: 82, waistCm: 76, hipsCm: 103, shoulderWidthCm: 40, inseamCm: 82, upperArmCm: 31, thighCm: 59 }, breasts: { fullness: 0.3, projection: 0.45, lift: -0.2, spacing: 0.2, firmness: 0.65 }, color: '#b8aaa0', showMeasurements: false };
  const geometry = mannequin.createMannequinGeometry(assets, settings, 'A-pose');
  const material = new THREE.MeshStandardMaterial({ color: settings.color });
  const mesh = new THREE.Mesh(geometry, material); mesh.name = 'MakeHuman_female_body_CC0';
  body.add(mesh); body.visible = false; mesh.visible = false;
  let originalDisposed = false;
  geometry.addEventListener('dispose', () => { originalDisposed = true; });
  material.addEventListener('dispose', () => { originalDisposed = true; });
  const state = stateWithOpenSeam(), snapshot = build(state, body, { includeMannequin: true });
  const parsed = parseGlb(await exporter.exportGroupToGLB(snapshot.group));
  assert.equal(parsed.json.meshes.length, state.pieceMetas.length + 1);
  assert.deepEqual(positionsFromGlb(parsed, 2), Array.from(geometry.getAttribute('position').array));
  assert.equal(body.visible, false);
  assert.equal(mesh.visible, false);
  exporter.disposeExportSceneGroup(snapshot.group);
  assert.equal(originalDisposed, false);
  const withoutBody = build(state, body);
  assert.equal(withoutBody.stats.objects, 2);
  exporter.disposeExportSceneGroup(withoutBody.group);
  geometry.dispose(); material.dispose();
});

test('live garment transformations are snapshotted without mutating geometry', () => {
  const geometry = new THREE.PlaneGeometry(0.2, 0.3);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial());
  mesh.position.set(1, 2, 3);
  const before = Array.from(geometry.getAttribute('position').array);
  const snapshot = exporter.buildExportSceneGroup([mesh], null, fabric, 'fabric', options);
  const positions = snapshot.group.children[0].geometry.getAttribute('position');
  assert.ok(Math.abs(positions.getX(0) - (before[0] + 1)) < 1e-6);
  assert.ok(Math.abs(positions.getY(0) - (before[1] + 2)) < 1e-6);
  assert.ok(Math.abs(positions.getZ(0) - (before[2] + 3)) < 1e-6);
  assert.deepEqual(Array.from(geometry.getAttribute('position').array), before);
  exporter.disposeExportSceneGroup(snapshot.group);
  geometry.dispose(); mesh.material.dispose();
});

test('static FBX contains centimetre geometry, distinct real colours and material assignments', () => {
  const body = new THREE.Group();
  const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshStandardMaterial({ color: '#b8aaa0' }));
  body.add(bodyMesh); body.visible = false;
  const state = stateWithOpenSeam(), snapshot = build(state, body, { includeMannequin: true, format: 'FBX' });
  const fbx = exporter.exportGroupToFBXAscii(snapshot.group, 'Review model');
  assert.match(fbx, /FBXVersion: 7400/);
  assert.match(fbx, /"UnitScaleFactor"[^\n]*,1/);
  assert.equal((fbx.match(/^\s*Geometry: \d/gm) ?? []).length, 3);
  assert.equal((fbx.match(/^\s*Material: \d/gm) ?? []).length, 3);
  assert.equal((fbx.match(/LayerElementMaterial: 0/g) ?? []).length, 3);
  const colours = [...fbx.matchAll(/"DiffuseColor"[^\n]*,\s*"A",([^\n]+)/g)].map((match) => match[1].split(',').map(Number));
  const expected = [[68 / 255, 170 / 255, 136 / 255], [68 / 255, 170 / 255, 136 / 255], [184 / 255, 170 / 255, 160 / 255]];
  assert.equal(colours.length, 3);
  colours.forEach((colour, i) => colour.forEach((value, channel) => assert.ok(Math.abs(value - expected[i][channel]) < 0.00002)));
  assert.doesNotMatch(fbx, /Deformer:|LimbNode|Texture:|TransformLink:/);
  const vertices = fbx.match(/Vertices: \*\d+\s*\{\s*a: ([^}]+)/)?.[1].trim().split(',').map(Number);
  assert.ok(vertices);
  assert.ok(Math.abs(vertices[0] - state.positions[0] * 100) < 1e-5);
  assert.ok(Math.abs(vertices[1] - state.positions[1] * 100) < 1e-5);
  exporter.disposeExportSceneGroup(snapshot.group);
  bodyMesh.geometry.dispose(); bodyMesh.material.dispose();
});

test('unsupported rig, Max Distance and embedded FBX requests fail instead of producing misleading output', () => {
  const state = stateWithOpenSeam();
  assert.throws(() => build(state, null, { type: 'Skinned' }), /static snapshots/);
  assert.throws(() => build(state, null, { includeMaxDistance: true }), /Max Distance/);
  assert.throws(() => build(state, null, { format: 'FBX', includeTextures: true, texturePlacement: 'In model' }), /embedded textures/);
  assert.throws(() => exporter.buildExportSceneGroup([], null, fabric, 'fabric', options), /No 3D mesh/);
});

// NEW: the recorded motion as an animated GLB, checked by evaluating the file as a glTF viewer would.
test('a recorded motion exports as GLB whose skinned body and per-frame cloth replay the editor frame for frame', async () => {
  const { readFile } = await import('node:fs/promises');
  const rig = mannequin.parseMannequinRig(JSON.parse(await readFile(new URL('../assets/models/makehuman-female-rig.json', import.meta.url), 'utf8')));
  const bodyGeometry = mannequin.createMannequinGeometry(assets, mannequin.DEFAULT_BODY_SETTINGS, 'A-pose');
  const fitted = mannequin.fitMannequinRig(rig, bodyGeometry);
  const turn = (axis, angle) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis), angle);
  const clip = { id: 'walk', label: 'Walk', duration: 0.6, start: 0.2, anchor: () => new THREE.Vector3(),
    pose: (time) => ({ rotations: { 'upperarm01.L': turn([1, 0, 0], time), 'lowerleg01.R': turn([1, 0, 0], 2 * time), 'spine03': turn([0, 1, 0], -time) }, offset: new THREE.Vector3(0.01, 0, time) }) };
  const state = stateWithOpenSeam(), vertexCount = state.vertexCount, frameSteps = [];
  for (let step = 0; step <= 180; step += 10) frameSteps.push(step);
  const frames = new Float32Array(frameSteps.length * vertexCount * 3);
  frameSteps.forEach((_, frame) => { for (let index = 0; index < vertexCount * 3; index++) frames[frame * vertexCount * 3 + index] = state.positions[index] + 0.01 * frame * Math.sin(index); });
  const recording = { steps: 180, vertexCount, frameSteps, frames, maxSeamGapMm: 0 };
  // UPDATED (appearance): the body comes as display meshes skinned by one skeleton, here the display body.
  const { createRenderBody, renderBodySkin } = await compileSource('../src/appearance/renderBody.ts');
  const body = [{ name: 'MakeHuman_female_body_CC0', geometry: createRenderBody(bodyGeometry, assets), ...renderBodySkin(rig, assets), material: new THREE.MeshStandardMaterial({ color: '#b8aaa0' }) }];
  const source = { clip, fitted, recording, body,
    pieces: state.pieceMetas.map((meta) => ({ name: meta.pieceName, startVertex: meta.startVertex, vertexCount: meta.vertexCount, indices: meta.indices, uvs: meta.localUvs })) };
  assert.throws(() => exporter.buildMotionExportScene(source, fabric, 'fabric', { ...options, format: 'FBX' }), /GLB only/);
  assert.throws(() => exporter.buildMotionExportScene(source, fabric, 'fabric', { ...options, solidify: true }), /as recorded/);

  const built = exporter.buildMotionExportScene(source, fabric, 'fabric', { ...options, includeMannequin: true });
  const { json, binary } = parseGlb(await exporter.exportGroupToGLB(built.group, built.animations));
  exporter.disposeExportSceneGroup(built.group);
  const read = (index) => {
    const accessor = json.accessors[index], view = json.bufferViews[accessor.bufferView], size = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[accessor.type];
    const Type = { 5126: Float32Array, 5125: Uint32Array, 5123: Uint16Array, 5121: Uint8Array }[accessor.componentType];
    const stride = view.byteStride ?? size * Type.BYTES_PER_ELEMENT, start = binary.byteOffset + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const out = new Float64Array(accessor.count * size), data = new DataView(binary.buffer);
    const get = { 5126: (at) => data.getFloat32(at, true), 5125: (at) => data.getUint32(at, true), 5123: (at) => data.getUint16(at, true), 5121: (at) => data.getUint8(at) }[accessor.componentType];
    for (let item = 0; item < accessor.count; item++) for (let k = 0; k < size; k++) out[item * size + k] = get(start + item * stride + k * Type.BYTES_PER_ELEMENT);
    return out;
  };
  const times = Array.from({ length: 13 }, (_, frame) => clip.start + frame / 30);
  const [animation] = json.animations;
  assert.equal(json.animations.length, 1);
  const channel = (node, path) => { const found = animation.channels.find((item) => item.target.node === node && item.target.path === path); return found && { input: read(animation.samplers[found.sampler].input), output: read(animation.samplers[found.sampler].output) }; };

  // Cloth: one shape per frame after the first, switched by the weights at each key.
  const clothAt = new Float32Array(vertexCount * 3);
  for (const meta of state.pieceMetas) {
    const nodeIndex = json.nodes.findIndex((node) => node.name === meta.pieceName), node = json.nodes[nodeIndex];
    const primitive = json.meshes[node.mesh].primitives[0], base = read(primitive.attributes.POSITION);
    assert.equal(primitive.targets.length, times.length - 1);
    const weights = channel(nodeIndex, 'weights');
    assert.deepEqual(Array.from(weights.input, (value) => Number(value.toFixed(5))), times.map((time) => Number((time - clip.start).toFixed(5))));
    for (const frame of [0, 5, 12]) {
      const shown = base.slice(), w = weights.output.subarray(frame * (times.length - 1), (frame + 1) * (times.length - 1));
      primitive.targets.forEach((target, index) => { if (w[index]) { const offset = read(target.POSITION); for (let k = 0; k < shown.length; k++) shown[k] += w[index] * offset[k]; } });
      motionRecordedAt(recording, times[frame], clothAt);
      const expected = clothAt.subarray(meta.startVertex * 3, (meta.startVertex + meta.vertexCount) * 3);
      for (let k = 0; k < shown.length; k++) assert.ok(Math.abs(shown[k] - expected[k]) < 1e-5, `cloth ${meta.pieceName} frame ${frame}`);
    }
  }

  // Body: skin the exported vertices with the animated joints, as glTF defines it, and compare with the editor's skinning.
  assert.equal(json.skins.length, 1);
  const skin = json.skins[0], bodyIndex = json.nodes.findIndex((node) => node.skin === 0);
  assert.equal(skin.joints.length, rig.bones.length);
  const primitive = json.meshes[json.nodes[bodyIndex].mesh].primitives[0];
  const positions = read(primitive.attributes.POSITION), joints = read(primitive.attributes.JOINTS_0), weights = read(primitive.attributes.WEIGHTS_0), inverseBind = read(skin.inverseBindMatrices);
  const parent = new Map(); json.nodes.forEach((node, index) => (node.children ?? []).forEach((child) => parent.set(child, index)));
  for (const frame of [0, 6, 12]) {
    const local = (index) => {
      const node = json.nodes[index], t = new THREE.Vector3(...(node.translation ?? [0, 0, 0])), q = new THREE.Quaternion(...(node.rotation ?? [0, 0, 0, 1]));
      const moved = channel(index, 'translation'), turned = channel(index, 'rotation');
      if (moved) t.fromArray(moved.output, frame * 3);
      if (turned) q.fromArray(turned.output, frame * 4);
      return new THREE.Matrix4().compose(t, q, new THREE.Vector3(...(node.scale ?? [1, 1, 1])));
    };
    const world = (index) => parent.has(index) ? world(parent.get(index)).multiply(local(index)) : local(index);
    const jointMatrices = skin.joints.map((joint, k) => world(joint).multiply(new THREE.Matrix4().fromArray(inverseBind, k * 16)).elements);
    const expected = mannequin.skinMannequin(fitted, clip.pose(times[frame]));
    let worst = 0;
    assert.equal(positions.length / 3, assets.render.sourceVertex.length);
    for (let vertex = 0; vertex < positions.length / 3; vertex += 7) {
      const physical = assets.render.sourceVertex[vertex];
      const [x, y, z] = positions.subarray(vertex * 3, vertex * 3 + 3), out = [0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const weight = weights[vertex * 4 + k]; if (!weight) continue;
        const e = jointMatrices[joints[vertex * 4 + k]];
        out[0] += weight * (e[0] * x + e[4] * y + e[8] * z + e[12]); out[1] += weight * (e[1] * x + e[5] * y + e[9] * z + e[13]); out[2] += weight * (e[2] * x + e[6] * y + e[10] * z + e[14]);
      }
      for (let axis = 0; axis < 3; axis++) worst = Math.max(worst, Math.abs(out[axis] - expected[physical * 3 + axis]));
    }
    assert.ok(worst < 1e-4, `body frame ${frame} is off by ${worst} m`);
  }
});

function motionRecordedAt(recording, time, target) {
  // The editor's playback blend (src/motion/motion.ts recordedClothAt), restated so the test does not rely on the exporter's own copy.
  const step = time * 300, { frameSteps, frames, vertexCount } = recording, size = vertexCount * 3;
  let low = 0; while (low < frameSteps.length - 2 && frameSteps[low + 1] <= step) low++;
  const fraction = Math.min(1, Math.max(0, (step - frameSteps[low]) / (frameSteps[low + 1] - frameSteps[low])));
  for (let index = 0; index < size; index++) target[index] = frames[low * size + index] + (frames[(low + 1) * size + index] - frames[low * size + index]) * fraction;
}
