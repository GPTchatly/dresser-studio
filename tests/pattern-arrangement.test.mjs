// NEW: Arrangement checks exercise actual reflected outlines, source rotations,
// physical import scale and unchanged sewing edge identities.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSamplePieces, samplePreview, sampleSourceModule } from './sample-fixture.mjs';

const { arrangeMirroredPair, isHorizontalMirroredPair, findMirroredPartner } = await sampleSourceModule('../src/project/patternArrangement.ts');
const { createMirroredCopy } = await sampleSourceModule('../src/project/patternTransforms.ts');
const { contourToPiece } = await sampleSourceModule('../src/import/geometry.ts');
const close = (actual, expected, tolerance = 1e-8) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should equal ${expected}`);
const deepFreeze = (value) => { if (value && typeof value === 'object') { Object.values(value).forEach(deepFreeze); Object.freeze(value); } return value; };

function worldPoint(piece, point) {
  const bounds = { minX: Math.min(...piece.points.map((p) => p.x)), maxX: Math.max(...piece.points.map((p) => p.x)), minY: Math.min(...piece.points.map((p) => p.y)), maxY: Math.max(...piece.points.map((p) => p.y)) };
  const x = point.x - (bounds.minX + bounds.maxX) / 2, y = point.y - (bounds.minY + bounds.maxY) / 2;
  const [rx, ry, rz] = piece.placement3D.rotationDeg.map((angle) => angle * Math.PI / 180);
  const y1 = y * Math.cos(rx), z1 = y * Math.sin(rx), x2 = x * Math.cos(ry) + z1 * Math.sin(ry), z2 = -x * Math.sin(ry) + z1 * Math.cos(ry);
  return [x2 * Math.cos(rz) - y1 * Math.sin(rz) + piece.placement3D.positionMm[0], x2 * Math.sin(rz) + y1 * Math.cos(rz) + piece.placement3D.positionMm[1], z2 + piece.placement3D.positionMm[2]];
}

test('actual Sample back halves arrange at the center-back reference without changing pattern size or edges', () => {
  const [front, back, copy] = deepFreeze(createSamplePieces());
  assert.ok(isHorizontalMirroredPair(back, copy));
  assert.equal(findMirroredPartner(back, [front, back, copy]), copy);
  const arranged = arrangeMirroredPair(back, copy);
  assert.deepEqual(arranged.centerEdges, [11]);
  close(arranged.centerLineX, 123.72872686369237);
  close(arranged.source.placement3D.positionMm[0], 123.72872686369237);
  close(arranged.mirrored.placement3D.positionMm[0], -123.72872686369237);
  for (const index of [11, 12]) {
    const a = worldPoint(arranged.source, arranged.source.points[index]);
    const b = worldPoint(arranged.mirrored, arranged.mirrored.points[index]);
    close(a[0], 0); close(b[0], 0); a.forEach((value, dimension) => close(value, b[dimension]));
  }
  assert.deepEqual(arranged.source.points, back.points); assert.deepEqual(arranged.mirrored.points, copy.points);
  assert.deepEqual(arranged.source.layoutOffsetMm, back.layoutOffsetMm); assert.deepEqual(arranged.mirrored.layoutOffsetMm, copy.layoutOffsetMm);
  assert.deepEqual(back.placement3D.positionMm, [0, 977.7003202456146, -260]);
  assert.notEqual(arranged.source, back); assert.notEqual(arranged.mirrored.points, copy.points);
});

test('arrangement is idempotent and preserves source height, plane and top-support settings', () => {
  const [, back, copy] = createSamplePieces();
  const first = arrangeMirroredPair(back, copy), second = arrangeMirroredPair(first.source, first.mirrored);
  assert.deepEqual(second.source, first.source); assert.deepEqual(second.mirrored, first.mirrored);
  for (const piece of [first.source, first.mirrored]) {
    close(piece.placement3D.positionMm[1], back.placement3D.positionMm[1]);
    close(piece.placement3D.positionMm[2], back.placement3D.positionMm[2]);
    assert.equal(piece.pinTop, true); assert.equal(piece.arrangement, 'flat');
  }
});

test('a front pair and a rotated pair align both copies in the source plane', () => {
  const [, back] = createSamplePieces();
  for (const rotationDeg of [[0, 0, 0], [14, 30, -12], [0, 180, 0]]) {
    const source = structuredClone(back); source.side = 'front'; source.placement3D.rotationDeg = rotationDeg; source.placement3D.positionMm = [40, 1000, 260];
    source.placement3D.curvature.amount = 0.3;
    const mirrored = createMirroredCopy(source, 'horizontal', 'pair-copy');
    const result = arrangeMirroredPair(source, mirrored);
    for (const index of [11, 12]) {
      const a = worldPoint(result.source, result.source.points[index]), b = worldPoint(result.mirrored, result.mirrored.points[index]);
      a.forEach((value, dimension) => close(value, b[dimension]));
    }
    const repeated = arrangeMirroredPair(result.source, result.mirrored);
    assert.deepEqual(repeated.source, result.source); assert.deepEqual(repeated.mirrored, result.mirrored);
    assert.deepEqual(result.source.placement3D.rotationDeg, rotationDeg);
    assert.deepEqual(result.mirrored.placement3D.rotationDeg, rotationDeg);
    assert.equal(result.source.placement3D.curvature.amount, 0); assert.equal(result.mirrored.placement3D.curvature.amount, 0);
  }
});

test('mirror recognition and reference validation reject unrelated, opposite-side and invalid pairs', () => {
  const [front, back, copy] = createSamplePieces();
  assert.equal(isHorizontalMirroredPair(back, back), false); assert.equal(isHorizontalMirroredPair(front, copy), false);
  const changed = structuredClone(copy); changed.points[0].x += 2;
  assert.equal(isHorizontalMirroredPair(back, changed), false);
  assert.throws(() => arrangeMirroredPair(back, changed), /matching/);
  assert.equal(isHorizontalMirroredPair(back, { ...copy, side: 'front' }), false);
  for (const centerEdges of [[], [11, 11], [999], [48], [10, 11]]) assert.throws(() => arrangeMirroredPair(back, copy, { centerEdges }), /reference|straight|vertical|midline/i);
  assert.throws(() => arrangeMirroredPair(back, copy, { midlineXmm: Infinity }), /finite/);
});

// NEW: the newest screenshot uses Outline 5, whose centre edge is on the other
// side of its local outline from the original Outline 3 regression fixture.
test('Outline 5 back halves choose the correct hands and keep a requested centre gap', () => {
  const back = { ...contourToPiece(samplePreview.contours[4], 1, 1, 'back', true), id: 'outline5' };
  const copy = createMirroredCopy(back, 'horizontal', 'outline5-mirror');
  for (const gapMm of [0, 40]) {
    const result = arrangeMirroredPair(back, copy, { gapMm });
    assert.deepEqual(result.centerEdges, [54]);
    assert.ok(result.source.placement3D.positionMm[0] < 0); assert.ok(result.mirrored.placement3D.positionMm[0] > 0);
    for (const index of [54, 0]) {
      const sourcePoint = worldPoint(result.source, result.source.points[index]);
      const mirrorPoint = worldPoint(result.mirrored, result.mirrored.points[index]);
      close(sourcePoint[0], -gapMm / 2); close(mirrorPoint[0], gapMm / 2);
      close(sourcePoint[1], mirrorPoint[1]); close(sourcePoint[2], mirrorPoint[2]);
    }
    assert.deepEqual(result.source.points, back.points); assert.deepEqual(result.mirrored.points, copy.points);
    const repeated = arrangeMirroredPair(result.source, result.mirrored, { gapMm });
    assert.deepEqual(repeated.source, result.source); assert.deepEqual(repeated.mirrored, result.mirrored);
  }
});

test('world-X pair gap is idempotent for compound rotations and does not drift height or depth', () => {
  const [, back, copy] = createSamplePieces();
  back.placement3D.rotationDeg = [14, 30, -12];
  const first = arrangeMirroredPair(back, copy, { gapMm: 35, midlineXmm: 30 });
  const second = arrangeMirroredPair(first.source, first.mirrored, { gapMm: 35, midlineXmm: 30 });
  assert.deepEqual(second.source, first.source); assert.deepEqual(second.mirrored, first.mirrored);
  const a = worldPoint(first.source, first.source.points[11]), b = worldPoint(first.mirrored, first.mirrored.points[11]);
  close(Math.abs(a[0] - b[0]), 35); close(a[1], b[1]); close(a[2], b[2]);
  close(first.source.placement3D.positionMm[1], back.placement3D.positionMm[1]);
  close(first.source.placement3D.positionMm[2], back.placement3D.positionMm[2]);
});

test('invalid or ambiguous pair gaps fail explicitly instead of collapsing or reversing a pair', () => {
  const [, back, copy] = createSamplePieces();
  for (const gapMm of [-1, 2001, Infinity, NaN]) assert.throws(() => arrangeMirroredPair(back, copy, { gapMm }), /gap/);
  back.placement3D.rotationDeg = [0, 90, 0];
  assert.throws(() => arrangeMirroredPair(back, copy, { gapMm: 40 }), /Rotate.*front or back/);
  assert.doesNotThrow(() => arrangeMirroredPair(back, copy, { gapMm: 0 }));
});
