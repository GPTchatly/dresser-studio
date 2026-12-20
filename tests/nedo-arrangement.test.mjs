// NEW: complete-triangle initial clearance and rigid-placement regressions for real NeDO scenes.
import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';
register('./offline-loader.mjs', import.meta.url);
const THREE = await import('../.test-build/vendor/three/three.module.js');
const { buildNedoScene } = await import('../.test-build/src/physics/nedoScene.js');
const { makeNedoFixture } = await import('./nedo-fixtures.mjs');
const { validateScene } = await import('../.test-build/src/engine/validation.js');
const { initialPreflight } = await import('../.test-build/src/engine/preflight.js');
const fabric = { weightGsm: 180, drapeStiffness: 0.6 };

function geometry(positions, triangles) {
  const body = new THREE.BufferGeometry();
  body.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  body.setIndex(triangles);
  return body;
}
function stateFor(panels) {
  const positions = [], metas = [];
  for (const [index, points] of panels.entries()) {
    const startVertex = positions.length / 3;
    positions.push(...points);
    metas.push({ pieceId: `panel-${index}`, pieceName: `Panel ${index}`, side: 'front', startVertex, vertexCount: points.length / 3,
      indices: [0, 1, 2], materialPositions: new Float32Array(points.map((value, coordinate) => coordinate % 3 === 2 ? 0 : value)) });
  }
  return { positions: new Float32Array(positions), vertexCount: positions.length / 3, pieceMetas: metas,
    pinned: new Uint8Array(positions.length / 3), pinPositions: new Float32Array(positions), assemblyAnchors: new Uint8Array(positions.length / 3),
    assemblyHold: new Uint8Array(positions.length / 3), stitchPairs: [], grabVertex: -1, grabTarget: null, quality: 'balanced', windStrength: 0 };
}

function assertRigidPreparation(state, prepared, shoulderIds = []) {
  const scene = prepared.scene;
  assert.equal(scene.positions.length, state.positions.length);
  assert.deepEqual(scene.triangles, state.pieceMetas.flatMap((meta) => meta.indices.map((index) => index + meta.startVertex)));
  const moved = [];
  for (const meta of state.pieceMetas) {
    assert.deepEqual(scene.rest.slice(meta.startVertex * 3, (meta.startVertex + meta.vertexCount) * 3), [...meta.materialPositions]);
    const offset = meta.startVertex * 3;
    const translation = scene.positions.slice(offset, offset + 3).map((value, axis) => value - state.positions[offset + axis]);
    if (translation.some((value) => Math.abs(value) > 1e-7)) moved.push(meta.pieceId);
    for (let vertex = 0; vertex < meta.vertexCount; vertex++) for (let axis = 0; axis < 3; axis++) {
      const index = offset + vertex * 3 + axis;
      assert.ok(Math.abs((scene.positions[index] - state.positions[index]) - translation[axis]) < 1e-10, `${meta.pieceId} must remain a rigid shape`);
    }
    assert.equal(translation[0], 0, 'Initial preparation keeps lateral body alignment');
    if (shoulderIds.includes(meta.pieceId)) assert.equal(translation[2], 0, 'A shoulder bridge only lifts above the shoulder');
    else assert.equal(translation[1], 0, 'A body panel keeps its existing height');
  }
  assert.deepEqual(prepared.separatedPieceIds, moved);
  assert.deepEqual(scene.pinTargets, scene.pins.flatMap((vertex) => scene.positions.slice(vertex * 3, vertex * 3 + 3)));
}

test('body triangle interior clearance moves a whole panel without deforming its physical cut', () => {
  const state = stateFor([[0, 1, 0.05, 1, 1, 0.05, 0, 2, 0.05]]);
  state.pinned[0] = 1;
  const before = [...state.positions];
  const body = geometry([0.2, 1.2, 0.15, 0.4, 1.2, 0.15, 0.2, 1.4, 0.15], [0, 1, 2]);
  const prepared = buildNedoScene(state, body, fabric);
  assert.ok(prepared.scene.positions[2] >= Math.fround(0.15) + 0.006 - 1e-9, 'Body lies under a face interior even though all cloth vertices miss it');
  assert.equal('drapeFrictionSlip' in prepared.scene, false, 'a garment without trouser legs keeps the engine friction');
  assertRigidPreparation(state, prepared);
  assert.deepEqual([...state.positions], before, 'Preparation must not mutate editor state');
  body.dispose();
});

test('edge-on body triangles retain their complete depth interval during preparation', () => {
  const state = stateFor([[0, 1, 0, 1, 1, 0, 0, 2, 0]]);
  const body = geometry([0.2, 1.2, -0.1, 0.2, 1.2, 0.3, 0.2, 1.6, 0.1], [0, 1, 2]);
  const prepared = buildNedoScene(state, body, fabric);
  assert.ok(prepared.scene.positions[2] >= Math.fround(0.3) + 0.006 - 1e-9);
  assertRigidPreparation(state, prepared);
  body.dispose();
});

test('overlapping panels separate while disjoint triangles with overlapping boxes stay in place', () => {
  const state = stateFor([[0, 1, 0.2, 1, 1, 0.2, 0, 2, 0.2], [0, 1, 0.2, 1, 1, 0.2, 0, 2, 0.2], [0.8, 1.8, 0.2, 1.2, 1.8, 0.2, 0.8, 2.2, 0.2]]);
  const body = geometry([], []);
  const prepared = buildNedoScene(state, body, fabric);
  assert.deepEqual(prepared.separatedPieceIds, ['panel-1']);
  assert.ok(Math.abs(prepared.scene.positions[11] - prepared.scene.positions[2] - 0.006) < 1e-10);
  assertRigidPreparation(state, prepared);
  body.dispose();
});

// NEW: subdivision-sensitive geometry must clear at all three production mesh spacings.
for (const kind of ['automatic', 'sewn', 'dress', 'tee']) for (const quality of ['preview', 'balanced', 'precise']) test(`actual ${kind} ${quality} scene preserves material and rigid alignment and clears independent triangle preflight`, async () => {
  const { project, state, prepared, geometry: body } = await makeNedoFixture(kind, quality);
  try {
    assert.equal(prepared.scene.quality, quality);
    const before = JSON.stringify(project), original = [...state.positions];
    const repeated = buildNedoScene(state, body, project.fabric);
    assert.deepEqual(repeated, prepared, 'Preparation is deterministic and leaves its input state unchanged');
    assertRigidPreparation(state, repeated, kind === 'dress' ? ['left-strap', 'right-strap'] : []);
    assert.deepEqual([...state.positions], original);
    assert.equal(JSON.stringify(project), before);
    if (kind === 'tee') {
      assert.equal(prepared.scene.pins.length, 0, 'Sewn tee shoulders use temporary assembly support');
      assert.ok(prepared.scene.assemblyAnchors.length > 0);
    }
    // ONLINE (Stage 2): the sim worker's port of backend/validation.py, which gives the same report as Python on
    // these twelve scenes and on the vectors of tests/engine-validation.test.mjs.
    const report = initialPreflight(validateScene(prepared.scene));
    assert.equal(report.ok, true);
    assert.equal(report.closedBodyComponents, 3);
    assert.equal(report.openBodyComponents, 1);
    assert.equal(report.clothTriangles, prepared.scene.triangles.length / 3);
  } finally { body.dispose(); }
});
