// NEW: the motion rig fits every body the controls allow and skins it the way three.js renders it.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { mannequin, assets } from './mannequin-harness.mjs';

const THREE = await import('../.test-build/vendor/three/three.module.js');
const packed = JSON.parse(await readFile(new URL('../assets/models/makehuman-female-rig.json', import.meta.url), 'utf8'));
const rig = mannequin.parseMannequinRig(packed);
const bone = (name) => rig.bones.findIndex((entry) => entry.name === name);
const extreme = (pick) => ({ measurements: Object.fromEntries(Object.entries(mannequin.BODY_CONTROL_RANGES).map(([key, range]) => [key, range[pick]])) });

// Ray parity in three directions: a joint inside a closed body crosses its surface an odd number of times.
function inside(point, positions, triangles) {
  let votes = 0;
  for (const direction of [[1, 0, 0], [0, 0, 1], [0, 0, -1]]) {
    const ray = new THREE.Ray(point, new THREE.Vector3(...direction));
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), hit = new THREE.Vector3();
    let crossings = 0;
    for (let index = 0; index < triangles.length; index += 3) {
      a.fromArray(positions, triangles[index] * 3); b.fromArray(positions, triangles[index + 1] * 3); c.fromArray(positions, triangles[index + 2] * 3);
      if (ray.intersectTriangle(a, b, c, false, hit)) crossings++;
    }
    votes += crossings % 2;
  }
  return votes >= 2;
}

test('the bundled rig is MakeHuman\'s body skeleton with four normalized skin weights per vertex', () => {
  assert.equal(rig.vertexCount, assets.positions.length / 3);
  assert.equal(rig.bones.length, 68);
  for (const side of ['L', 'R']) for (let digit = 1; digit <= 5; digit++) {
    assert.equal(rig.bones[bone(`toe${digit}-1.${side}`)].parent, bone(`foot.${side}`));
    assert.equal(rig.bones[bone(`finger${digit}-1.${side}`)].parent, bone(`wrist.${side}`));
    assert.equal(rig.bones[bone(`finger${digit}-2.${side}`)].parent, bone(`finger${digit}-1.${side}`));
  }
  for (const name of ['root', 'spine01', 'head', 'upperleg01.L', 'lowerleg01.R', 'foot.L', 'upperarm01.L', 'lowerarm02.R', 'wrist.R']) assert.ok(bone(name) >= 0, name);
  rig.bones.forEach((entry, index) => assert.ok(entry.parent < index));
  for (let vertex = 0; vertex < rig.vertexCount; vertex++) {
    let total = 0;
    for (let k = 0; k < 4; k++) {
      total += rig.skinWeights[vertex * 4 + k];
      assert.ok(rig.skinIndices[vertex * 4 + k] < rig.bones.length);
    }
    assert.ok(Math.abs(total - 1) < 1e-4, `vertex ${vertex} weights sum to ${total}`);
  }
  const broken = structuredClone(packed);
  broken.skin[0] = [0, 0.5];
  assert.throws(() => mannequin.parseMannequinRig(broken), /rig is incomplete/);
});

test('the rig fits inside every body and pose, mirrored, and leaves the rest pose untouched', () => {
  const bodies = [
    [mannequin.DEFAULT_BODY_SETTINGS, 'A-pose'], [mannequin.DEFAULT_BODY_SETTINGS, 'T-pose'], [mannequin.DEFAULT_BODY_SETTINGS, 'Relaxed'],
    [extreme('min'), 'A-pose'], [extreme('max'), 'A-pose'],
  ];
  for (const [body, pose] of bodies) {
    const geometry = mannequin.createMannequinGeometry(assets, body, pose);
    const fitted = mannequin.fitMannequinRig(rig, geometry);
    const positions = geometry.attributes.position.array, triangles = geometry.index.array;
    const joint = (index) => new THREE.Vector3().fromArray(fitted.joints, index * 3);
    // MakeHuman places the root's head on the skin of the lower back; every other bone starts inside the body.
    for (const entry of rig.bones.slice(1)) assert.ok(inside(joint(entry.head), positions, triangles), `${entry.name} head is outside the ${pose} body`);
    for (const entry of rig.joints.filter((candidate) => candidate.name.includes('.L'))) {
      const left = joint(rig.joints.indexOf(entry)), right = joint(rig.joints.findIndex((candidate) => candidate.name === entry.name.replace('.L', '.R')));
      assert.ok(Math.hypot(left.x + right.x, left.y - right.y, left.z - right.z) < 1e-4, `${entry.name} is not mirrored`);
    }
    const landmarks = mannequin.getMannequinMetadata(geometry).landmarks;
    for (const [landmark, name] of [['knee.L', 'lowerleg01.L'], ['ankle.R', 'foot.R'], ['elbow.L', 'lowerarm01.L'], ['wrist.R', 'wrist.R']]) {
      assert.ok(joint(rig.bones[bone(name)].head).distanceTo(landmarks[landmark]) < 0.005, `${name} is away from the body's ${landmark}`);
    }
    const rest = mannequin.skinMannequin(fitted);
    for (let index = 0; index < rest.length; index++) assert.ok(Math.abs(rest[index] - positions[index]) < 1e-5);
    geometry.dispose();
  }
});

test('posing bends the body at its joints and keeps the bones rigid', () => {
  const geometry = mannequin.createMannequinGeometry(assets, mannequin.DEFAULT_BODY_SETTINGS, 'A-pose');
  const fitted = mannequin.fitMannequinRig(rig, geometry);
  const thigh = bone('upperleg01.L');
  // Lift the left thigh 90° forward: a rotation about the world X axis, expressed in the bone's own axes.
  const restRotation = new THREE.Quaternion().setFromRotationMatrix(fitted.rest[thigh]);
  const lift = restRotation.clone().invert().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2)).multiply(restRotation);
  const offset = new THREE.Vector3(0.2, 0.05, -0.1);
  const pose = { rotations: { 'upperleg01.L': lift }, offset };
  const rest = mannequin.poseRig(fitted), posed = mannequin.poseRig(fitted, pose);
  const at = (matrices, name) => new THREE.Vector3().setFromMatrixPosition(matrices[bone(name)]);
  const hip = at(rest, 'upperleg01.L'), knee = at(rest, 'lowerleg01.L');
  const raisedKnee = at(posed, 'lowerleg01.L').sub(offset);
  assert.ok(raisedKnee.z - hip.z > 0.9 * hip.distanceTo(knee), 'the knee did not come forward');
  assert.ok(Math.abs(raisedKnee.y - hip.y) < 0.1 * hip.distanceTo(knee), 'the thigh is not horizontal');
  for (const [parent, child] of [['upperleg02.L', 'lowerleg01.L'], ['lowerleg02.L', 'foot.L'], ['spine02', 'spine01']]) {
    assert.ok(Math.abs(at(posed, parent).distanceTo(at(posed, child)) - at(rest, parent).distanceTo(at(rest, child))) < 1e-9);
  }
  const moved = mannequin.skinMannequin(fitted, pose);
  const shift = (vertex) => Math.hypot(moved[vertex * 3] - fitted.bindPositions[vertex * 3] - offset.x,
    moved[vertex * 3 + 1] - fitted.bindPositions[vertex * 3 + 1] - offset.y, moved[vertex * 3 + 2] - fitted.bindPositions[vertex * 3 + 2] - offset.z);
  let rightLeg = 0, head = 0;
  for (let vertex = 0; vertex < rig.vertexCount; vertex++) {
    const y = fitted.bindPositions[vertex * 3 + 1], x = fitted.bindPositions[vertex * 3];
    if (y < 0.6 && x < -0.05) rightLeg = Math.max(rightLeg, shift(vertex));
    if (y > 1.45) head = Math.max(head, shift(vertex));
  }
  assert.ok(rightLeg < 1e-6 && head < 1e-6, `the other leg (${rightLeg}) or the head (${head}) moved with the left thigh`);
  assert.throws(() => mannequin.skinMannequin(fitted, { rotations: { thigh: lift } }), /no bone called thigh/);
  geometry.dispose();
});

test('three.js renders the same skinned body as the rig, without changing the mannequin geometry', () => {
  const geometry = mannequin.createMannequinGeometry(assets, mannequin.DEFAULT_BODY_SETTINGS, 'A-pose');
  const fitted = mannequin.fitMannequinRig(rig, geometry);
  let seed = 11;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };
  const rotations = Object.fromEntries(rig.bones.map((entry) => [entry.name, new THREE.Quaternion().setFromEuler(new THREE.Euler(random(), random(), random()))]));
  const pose = { rotations, offset: new THREE.Vector3(0.1, -0.05, 0.3) };
  const expected = mannequin.skinMannequin(fitted, pose);
  const mesh = mannequin.createSkinnedMannequin(geometry, fitted, new THREE.MeshBasicMaterial());
  assert.equal(geometry.getAttribute('skinIndex'), undefined);
  assert.equal(mesh.skeleton.bones.length, rig.bones.length);
  const point = new THREE.Vector3();
  for (let vertex = 0; vertex < rig.vertexCount; vertex++) {
    point.fromArray(fitted.bindPositions, vertex * 3);
    assert.ok(point.distanceTo(mesh.applyBoneTransform(vertex, point.clone())) < 1e-6, 'the rest pose moved in three.js');
  }
  mannequin.setSkinnedMannequinPose(mesh, fitted, pose);
  for (let vertex = 0; vertex < rig.vertexCount; vertex++) {
    mesh.applyBoneTransform(vertex, point.fromArray(fitted.bindPositions, vertex * 3));
    assert.ok(point.distanceTo(new THREE.Vector3().fromArray(expected, vertex * 3)) < 1e-6);
  }
  geometry.dispose();
});
