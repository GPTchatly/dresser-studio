// NEW: Behavioural regression coverage for placement, sewing pairs, and editing.
import assert from 'node:assert/strict';
import test from 'node:test';
import { solver, GARMENT_TEMPLATES, FABRIC_PRESETS, noBody, rectangle, point } from './physics-harness.mjs';

test('imported placement is in millimetres and loose pieces acquire neither invented seams nor pins', () => {
  const pieces = [rectangle('import-front', 310, 1200, 270), rectangle('import-back', -310, 900, -270)];
  const state = solver.createClothSimulationState(pieces, [], FABRIC_PRESETS[0], 26, { bodyCollider: noBody });
  assert.equal(state.stitchPairs.length, 0);
  assert.equal(state.pinned.reduce((sum, p) => sum + p, 0), 0);
  for (let index = 0; index < pieces.length; index++) {
    const meta = state.pieceMetas[index];
    let x = 0, y = 0, z = 0;
    for (let i = meta.startVertex; i < meta.startVertex + meta.vertexCount; i++) {
      x += state.positions[i * 3]; y += state.positions[i * 3 + 1]; z += state.positions[i * 3 + 2];
    }
    assert.ok(Math.abs(x / meta.vertexCount - pieces[index].placement3D.positionMm[0] / 1000) < 1e-6);
    assert.ok(Math.abs(y / meta.vertexCount - pieces[index].placement3D.positionMm[1] / 1000) < 1e-6);
    assert.ok(Math.abs(z / meta.vertexCount - pieces[index].placement3D.positionMm[2] / 1000) < 1e-6);
  }
});

test('explicit imported edge seams sew once per partner', () => {
  const pieces = [rectangle('a', -100, 1100, 200), rectangle('b', 100, 1100, 200)];
  const link = { id: 'seam', fromPieceId: 'a', toPieceId: 'b', fromEdge: 1, toEdge: 3, reverse: true, color: '#555555' };
  const state = solver.createClothSimulationState(pieces, [link, { ...link, id: 'duplicate' }], FABRIC_PRESETS[0], 26, { bodyCollider: noBody });
  assert.ok(state.stitchPairs.length >= 5);
  const pairs = new Set(state.stitchPairs.map((c) => `${c.a}:${c.b}`));
  assert.equal(pairs.size, state.stitchPairs.length);
  assert.equal(new Set(state.stitchPairs.map((c) => c.a)).size, state.stitchPairs.length);
  assert.equal(new Set(state.stitchPairs.map((c) => c.b)).size, state.stitchPairs.length);
});

test('click pins and fabric grabs wake a settled cloth and remain finite after release', () => {
  const state = solver.createClothSimulationState([rectangle('interaction', 0, 1000, 250)], [], FABRIC_PRESETS[0], 26, { bodyCollider: noBody });
  const hit = point(state.positions[0], state.positions[1], state.positions[2]);
  state.settled = true;
  const pin = solver.toggleClothPin(state, hit);
  assert.equal(pin.pinned, true);
  assert.equal(state.settled, false);
  assert.equal(state.positions[0], hit.x);
  assert.equal(state.positions[1], hit.y);
  assert.equal(state.positions[2], hit.z);
  assert.equal(solver.toggleClothPin(state, hit).pinned, false);
  solver.beginClothGrab(state, hit);
  state.grabTarget = point(hit.x + 0.15, hit.y + 0.1, hit.z + 0.1);
  solver.endClothGrab(state);
  assert.equal(state.grabVertex, -1);
  assert.ok(state.positions.every(Number.isFinite));
});

test('invalid outlines fail before simulation allocation', () => {
  const piece = rectangle('bad');
  for (const points of [[], [{ x: NaN, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }]]) {
    assert.throws(() => solver.createClothSimulationState([{ ...piece, points }], [], FABRIC_PRESETS[0]));
  }
});

test('removing sewing links never recreates hidden stitches from built-in piece names', () => {
  for (const template of GARMENT_TEMPLATES) {
    const loose = solver.createClothSimulationState(template.pieces, [], template.fabric, 26);
    assert.equal(loose.stitchPairs.length, 0);
    const oneLink = solver.createClothSimulationState(template.pieces, template.seamLinks.slice(0, 1), template.fabric, 26);
    assert.ok(oneLink.stitchPairs.length > 0);
    const ids = template.seamLinks[0];
    const from = oneLink.pieceMetas.find((piece) => piece.pieceId === ids.fromPieceId);
    const to = oneLink.pieceMetas.find((piece) => piece.pieceId === ids.toPieceId);
    for (const constraint of oneLink.stitchPairs) {
      assert.ok(constraint.a >= from.startVertex && constraint.a < from.startVertex + from.vertexCount);
      assert.ok(constraint.b >= to.startVertex && constraint.b < to.startVertex + to.vertexCount);
    }
  }
});
