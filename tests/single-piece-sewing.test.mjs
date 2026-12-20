// NEW: one panel may close its own opposed edges or the two sides of a dart.
import assert from 'node:assert/strict';
import test from 'node:test';
import { solver, FABRIC_PRESETS, noBody, rectangle } from './physics-harness.mjs';

const fabric = FABRIC_PRESETS[0];
const make = (piece, seams) => solver.createClothSimulationState([piece], seams, fabric, 12, { bodyCollider: noBody });
const seam = (piece, fromEdge, toEdge, reverse = true) => ({ id: 'self-seam', fromPieceId: piece.id, toPieceId: piece.id, fromEdge, toEdge, reverse, color: '#555555' });
const sourcePoint = (state, index) => ({ x: state.pieceMetas[0].localUvs[index * 2] * 420, y: state.pieceMetas[0].localUvs[index * 2 + 1] * 420 });
function maximumGap(state) {
  let maximum = 0;
  for (const con of state.stitchPairs) maximum = Math.max(maximum, Math.hypot(state.positions[con.a * 3] - state.positions[con.b * 3], state.positions[con.a * 3 + 1] - state.positions[con.b * 3 + 1], state.positions[con.a * 3 + 2] - state.positions[con.b * 3 + 2]));
  return maximum;
}
function onePartnerPerVertex(state) {
  const vertices = state.stitchPairs.flatMap((con) => [con.a, con.b]);
  assert.equal(new Set(vertices).size, vertices.length, 'a vertex has conflicting partners within one self-seam');
  assert.ok(state.stitchPairs.every((con) => con.a !== con.b));
}

test('opposed edges on one curved panel pair as a self-seam that starts open', () => {
  const piece = rectangle('one-piece-tube');
  piece.placement3D.curvature.amount = 1.4;
  const state = make(piece, [seam(piece, 1, 3)]);
  assert.equal(state.pieceMetas.length, 1);
  assert.ok(state.stitchPairs.length >= 10);
  assert.ok(maximumGap(state) > 0.05, 'fixture should begin with a visible open seam');
  assert.equal(state.sewingFraction, 0);
  onePartnerPerVertex(state);
});

test('adjacent dart edges omit the already-connected tip and pair without conflicting partners', () => {
  const piece = {
    ...rectangle('one-piece-dart'),
    points: [{ x: -120, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 300 }, { x: 20, y: 300 }, { x: 0, y: 200 }, { x: -20, y: 300 }, { x: -120, y: 300 }],
  };
  const state = make(piece, [seam(piece, 3, 4)]);
  assert.ok(state.stitchPairs.length >= 4);
  onePartnerPerVertex(state);
  for (const con of state.stitchPairs) {
    const a = sourcePoint(state, con.a), b = sourcePoint(state, con.b);
    assert.ok(a.x > 0.0001 && b.x < -0.0001, 'stitch should join opposite dart sides, excluding the apex');
    assert.ok(a.y > 200 && b.y > 200);
  }
});

test('self-seam reversal preserves the explicit endpoint direction choice', () => {
  const piece = rectangle('direction');
  const reversed = make(piece, [seam(piece, 1, 3, true)]);
  const direct = make(piece, [seam(piece, 1, 3, false)]);
  const ar = reversed.stitchPairs[0], ad = direct.stitchPairs[0];
  const ra = sourcePoint(reversed, ar.a), rb = sourcePoint(reversed, ar.b);
  const da = sourcePoint(direct, ad.a), db = sourcePoint(direct, ad.b);
  assert.ok(Math.abs(ra.y - rb.y) < 0.0001);
  assert.ok(Math.abs(da.y - db.y) > 250);
  onePartnerPerVertex(reversed);
  onePartnerPerVertex(direct);
});

test('duplicate self-links add no duplicate stitches and deleting them leaves no hidden sewing', () => {
  const piece = rectangle('removable');
  const link = seam(piece, 1, 3);
  const one = make(piece, [link]);
  const repeated = make(piece, [link, { ...link, id: 'copy' }, { ...link, id: 'swapped', fromEdge: 3, toEdge: 1 }]);
  assert.deepEqual(repeated.stitchPairs, one.stitchPairs);
  const removed = make(piece, []);
  assert.equal(removed.stitchPairs.length, 0);
  // UPDATED: seam synchronization adds collinear simulation samples, so removing
  // sewing may legitimately rebuild the triangulation. The material dimensions
  // and absence of hidden stitches are the invariant, not private vertex indices.
  for (const field of ['widthMm', 'heightMm', 'areaMm2', 'perimeterMm']) assert.equal(removed.pieceMetas[0][field], one.pieceMetas[0][field]);
});

test('self-seams use the inset stitching edges when the panel includes its allowance', () => {
  const piece = { ...rectangle('allowanced-self-seam'), seamAllowanceMode: 'inside', seamAllowanceMm: 10 };
  const state = make(piece, [seam(piece, 1, 3)]);
  assert.equal(state.pieceMetas[0].widthMm, 180);
  assert.ok(state.stitchPairs.length > 10);
  onePartnerPerVertex(state);
  for (const con of state.stitchPairs) {
    assert.ok(Math.abs(sourcePoint(state, con.a).x - 90) < 0.0001);
    assert.ok(Math.abs(sourcePoint(state, con.b).x + 90) < 0.0001);
  }
});

test('an edge cannot sew to itself and a same-piece seam must name both edges', () => {
  const piece = rectangle('invalid-self-seam');
  for (const link of [seam(piece, 1, 1), seam(piece, undefined, undefined), seam(piece, 1, undefined)]) {
    assert.throws(() => make(piece, [link]), /two different explicitly selected edges/);
  }
});
