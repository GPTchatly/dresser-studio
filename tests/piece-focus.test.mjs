// NEW: camera framing is checked against the actual Three.js projection, without claiming a browser render.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);
const THREE = await import('three');
const { computePieceFocusView } = await import('../.test-build/src/viewport/pieceFocus.js');
const piece = { id: 'back', side: 'back', placement3D: { positionMm: [0, 1000, -260], rotationDeg: [0, 180, 0], curvature: { axis: 'x', amount: 0 } } };
const bounds = { min: [-0.287, 0.498, -0.26], max: [-0.02, 1.45, -0.26] };

test('Find in 3D looks at a back piece from behind the mannequin', () => {
  const view = computePieceFocusView(piece, bounds, 0.7);
  assert.ok(view.position[2] < bounds.min[2]);
  assert.ok(Math.abs(view.target[0] + 0.1535) < 1e-10);
  assert.ok(Math.abs(view.target[1] - 0.974) < 1e-10);
  assert.equal(view.target[2], -0.26);
  assert.deepEqual(piece.placement3D.positionMm, [0, 1000, -260]);
});

test('selected cloth bounds fit portrait and landscape cameras after arbitrary panel rotations', () => {
  for (const aspect of [0.2, 0.5, 1, 2, 4]) for (const rotationDeg of [[0, 0, 0], [0, 180, 0], [21, 33, -17], [90, 0, 0], [-90, 0, 0], [0, 90, 0]]) {
    const source = { ...piece, placement3D: { ...piece.placement3D, rotationDeg } };
    const box = { min: [-0.9, 0.1, -0.6], max: [0.4, 1.6, -0.05] };
    const view = computePieceFocusView(source, box, aspect);
    const camera = new THREE.PerspectiveCamera(36, aspect, 0.02, Math.max(30, view.distance * 3));
    camera.position.fromArray(view.position); camera.lookAt(new THREE.Vector3().fromArray(view.target)); camera.updateMatrixWorld(true);
    for (const x of [box.min[0], box.max[0]]) for (const y of [box.min[1], box.max[1]]) for (const z of [box.min[2], box.max[2]]) {
      const point = new THREE.Vector3(x, y, z);
      assert.ok(point.distanceTo(camera.position) < view.fogNear, 'focused cloth must stay in front of the room fog');
      const projected = point.project(camera);
      assert.ok(Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1 && projected.z > -1 && projected.z < 1, JSON.stringify({ aspect, rotationDeg, point: [x, y, z], projected }));
    }
  }
});

test('front and side pieces are viewed from outside, and horizontal pieces avoid an undefined camera-up direction', () => {
  const front = { ...piece, side: 'front', placement3D: { ...piece.placement3D, rotationDeg: [0, 180, 0] } };
  const frontView = computePieceFocusView(front, { min: [-0.2, 0.4, 0.26], max: [0.2, 1.45, 0.26] }, 1);
  assert.ok(frontView.position[2] > frontView.target[2], 'even a backwards-facing normal must look outward from the front');
  const side = { ...piece, placement3D: { ...piece.placement3D, rotationDeg: [0, 90, 0] } };
  const sideView = computePieceFocusView(side, { min: [0.4, 0.5, -0.1], max: [0.4, 1.4, 0.1] }, 1);
  assert.ok(sideView.position[0] > sideView.target[0]);
  const flat = { ...piece, placement3D: { ...piece.placement3D, rotationDeg: [90, 0, 0] } };
  const flatView = computePieceFocusView(flat, { min: [-0.2, 0.5, -0.2], max: [0.2, 0.5, 0.2] }, 1);
  assert.ok(flatView.position[1] > flatView.target[1]);
  assert.ok(Math.hypot(flatView.position[0] - flatView.target[0], flatView.position[2] - flatView.target[2]) > 0);
  const tiltedFront = { ...piece, side: 'front', placement3D: { ...piece.placement3D, rotationDeg: [45, 0, 0] } };
  const tiltedView = computePieceFocusView(tiltedFront, { min: [-0.5, 0.4, 0.26], max: [0.5, 1.45, 0.26] }, 0.2);
  assert.ok(tiltedView.position[1] >= 0.079999999, 'a tilted piece must not send Find below the opaque floor');
  assert.ok(Math.abs(Math.hypot(...tiltedView.position.map((value, axis) => value - tiltedView.target[axis])) - tiltedView.distance) < 1e-10);
});

test('invalid focus bounds and hidden-pane aspect cannot produce a corrupt camera', () => {
  for (const aspect of [0, -1, Infinity, NaN]) assert.throws(() => computePieceFocusView(piece, bounds, aspect), /valid camera/);
  assert.throws(() => computePieceFocusView(piece, { min: [1, 1, 1], max: [0, 0, 0] }, 1), /valid camera/);
  assert.throws(() => computePieceFocusView(piece, { ...bounds, min: [NaN, 0, 0] }, 1), /valid camera/);
  const view = computePieceFocusView(piece, { min: [0, 0, 0], max: [0, 0, 0] }, 1);
  assert.ok(view.position.every(Number.isFinite)); assert.ok(view.distance >= 0.4);
});
