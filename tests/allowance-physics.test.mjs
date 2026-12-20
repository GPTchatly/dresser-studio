// NEW: seam allowances change cutting dimensions without silently enlarging finished garment fit.
import assert from 'node:assert/strict';
import test from 'node:test';
import { solver, FABRIC_PRESETS, noBody, rectangle } from './physics-harness.mjs';

const fabric = FABRIC_PRESETS[0];
const make = (pieces, seams = [], step = 18) => solver.createClothSimulationState(pieces, seams, fabric, step, { bodyCollider: noBody });
const sourcePoint = (state, globalVertex) => {
  const meta = state.pieceMetas.find((piece) => globalVertex >= piece.startVertex && globalVertex < piece.startVertex + piece.vertexCount);
  assert.ok(meta);
  const index = globalVertex - meta.startVertex;
  return { x: meta.localUvs[index * 2] * 420, y: meta.localUvs[index * 2 + 1] * 420 };
};

function near(actual, expected, tolerance = 0.0001) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} does not match ${expected}`);
}

test('outside allowance leaves finished cloth dimensions, rest lengths and placement unchanged', () => {
  const basePiece = rectangle('outside-fit', 100, 1200, 250, true);
  const source = structuredClone(basePiece);
  const reference = make([basePiece]);
  for (const width of [0, 10, 40]) {
    const withAllowance = make([{ ...basePiece, seamAllowanceMode: 'outside', seamAllowanceMm: width }]);
    assert.deepEqual(withAllowance.positions, reference.positions);
    assert.deepEqual(withAllowance.pieceMetas, reference.pieceMetas);
    assert.deepEqual(withAllowance.structuralConstraints, reference.structuralConstraints);
    assert.deepEqual(withAllowance.pinned, reference.pinned);
  }
  assert.deepEqual(basePiece, source, 'allowance calculation modified the source cut');
});

test('inside allowance simulates the smaller finished outline with the original placement', () => {
  const cut = { ...rectangle('inset-fit', 310, 1200, 270), seamAllowanceMode: 'inside', seamAllowanceMm: 10 };
  const before = structuredClone(cut);
  const actual = make([cut]);
  const expected = make([{ ...cut, seamAllowanceMode: 'none', points: [{ x: -90, y: -140 }, { x: 90, y: -140 }, { x: 90, y: 140 }, { x: -90, y: 140 }] }]);
  assert.equal(actual.pieceMetas[0].widthMm, 180);
  assert.equal(actual.pieceMetas[0].heightMm, 280);
  assert.equal(actual.pieceMetas[0].areaMm2, 50400);
  assert.equal(solver.computePolygonMetrics(cut.points).areaMm2, 60000);
  assert.deepEqual(actual.positions, expected.positions);
  assert.deepEqual(actual.structuralConstraints, expected.structuralConstraints);
  assert.equal(actual.stitchPairs.length, 0, 'allowance created an unrequested seam');
  assert.equal(actual.pinned.reduce((sum, item) => sum + item, 0), 0, 'allowance created an unrequested support');
  assert.deepEqual(cut, before, 'inside allowance consumed the original cut geometry');
});

test('explicit sewing pairs lie on the inset stitching edges instead of the original cut edges', () => {
  const a = { ...rectangle('inset-a', -100, 1100, 220), seamAllowanceMode: 'inside', seamAllowanceMm: 10 };
  const b = { ...rectangle('inset-b', 100, 1100, 220), seamAllowanceMode: 'inside', seamAllowanceMm: 20 };
  const seam = { id: 'inset-seam', fromPieceId: a.id, toPieceId: b.id, fromEdge: 1, toEdge: 3, reverse: true, color: '#555555' };
  const state = make([a, b], [seam]);
  assert.ok(state.stitchPairs.length >= 5, 'inset seam has no useful boundary pairing');
  assert.equal(new Set(state.stitchPairs.map((item) => item.a)).size, state.stitchPairs.length);
  assert.equal(new Set(state.stitchPairs.map((item) => item.b)).size, state.stitchPairs.length);
  for (const constraint of state.stitchPairs) {
    const pa = sourcePoint(state, constraint.a), pb = sourcePoint(state, constraint.b);
    near(pa.x, 90); near(pb.x, -80);
    assert.ok(pa.y >= -140.0001 && pa.y <= 140.0001);
    assert.ok(pb.y >= -130.0001 && pb.y <= 130.0001);
  }
});

test('per-edge hem and fold allowances affect the finished geometry and retain logical edge numbers', () => {
  const piece = { ...rectangle('hem-fold'), seamAllowanceMode: 'inside', seamAllowanceMm: 10, seamAllowanceOverridesMm: [30, null, null, 0] };
  const state = make([piece]);
  assert.equal(state.pieceMetas[0].widthMm, 190);
  assert.equal(state.pieceMetas[0].heightMm, 260);
  assert.equal(state.pieceMetas[0].areaMm2, 49400);
  const points = Array.from({ length: state.vertexCount }, (_, index) => sourcePoint(state, index));
  near(Math.min(...points.map((point) => point.x)), -100);
  near(Math.max(...points.map((point) => point.x)), 90);
  near(Math.min(...points.map((point) => point.y)), -120);
  near(Math.max(...points.map((point) => point.y)), 140);
});

test('legacy metadata and explicit no-allowance mode retain the previous simulation', () => {
  const piece = rectangle('legacy-fit');
  const old = make([piece]);
  for (const changed of [{ ...piece, seamAllowanceMode: 'none', seamAllowanceMm: 95 }, { ...piece, seamAllowanceMode: 'inside', seamAllowanceMm: 0 }]) {
    const state = make([changed]);
    assert.deepEqual(state.positions, old.positions);
    assert.deepEqual(state.structuralConstraints, old.structuralConstraints);
    assert.equal(state.pieceMetas[0].areaMm2, old.pieceMetas[0].areaMm2);
  }
});

test('collapsed allowances are rejected before creating a misleading cloth surface', () => {
  const piece = { ...rectangle('too-narrow'), seamAllowanceMode: 'inside', seamAllowanceMm: 100 };
  assert.throws(() => make([piece]), /too-narrow|allowance|collapse/i);
});

test('logical sewing edge survives offset connector vertices and duplicate source points', () => {
  const shapes = [
    {
      points: [{ x: -100, y: -150 }, { x: 0, y: -150 }, { x: 100, y: -150 }, { x: 100, y: 150 }, { x: -100, y: 150 }],
      seamAllowanceOverridesMm: [10, 30, null, null, null],
    },
    {
      points: [{ x: -100, y: -150 }, { x: 100, y: -150 }, { x: 100, y: -150 }, { x: 100, y: 150 }, { x: -100, y: 150 }],
    },
  ];
  for (const shape of shapes) {
    const a = { ...rectangle('logical-a', -100, 1100, 220), ...shape, seamAllowanceMode: 'inside', seamAllowanceMm: 10 };
    const b = { ...rectangle('logical-b', 100, 1100, 220), seamAllowanceMode: 'inside', seamAllowanceMm: 10 };
    const seam = { id: 'logical-index', fromPieceId: a.id, toPieceId: b.id, fromEdge: 2, toEdge: 3, reverse: true, color: '#555555' };
    const state = make([a, b], [seam]);
    assert.ok(state.stitchPairs.length >= 5);
    for (const constraint of state.stitchPairs) {
      near(sourcePoint(state, constraint.a).x, 90);
      near(sourcePoint(state, constraint.b).x, -90);
    }
  }
});
