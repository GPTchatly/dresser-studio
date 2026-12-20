// NEW: real sewing boundaries, dart recognition, and virtual seam joining regressions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSamplePieces, sampleSourceModule } from './sample-fixture.mjs';
const { analyzePatternTopology, seamEdgeIndices, sewingEdgeLength } = await sampleSourceModule('../src/project/sewingTopology.ts');
const panel = (points) => ({ id: 'panel', name: 'Dart panel', side: 'front', points, color: '#ffffff', seamAllowanceMm: 0, seamAllowanceMode: 'none', placement3D: { positionMm: [0, 1000, 250], rotationDeg: [0, 0, 0], curvature: { axis: 'x', amount: 0 } } });
const dartPanel = () => panel([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 120 }, { x: 110, y: 140 }, { x: 200, y: 160 }, { x: 200, y: 300 }, { x: 0, y: 300 }]);
const close = (piece, dart, id = `close-${dart.id}`) => ({ id, fromPieceId: piece.id, toPieceId: piece.id, color: '#aabbcc', fromEdge: dart.legA[0], toEdge: dart.legB[0], fromEdges: dart.legA, toEdges: dart.legB, kind: 'dart', reverse: true });
const exactChain = (edges, indices) => edges.find((edge) => edge.edgeIndices.length === indices.length && edge.edgeIndices.every((index, i) => index === indices[i]));
const range = (first, last) => Array.from({ length: last - first + 1 }, (_, index) => first + index);
const near = (a, b, tolerance = 0.0001) => assert.ok(Math.abs(a - b) <= tolerance, `${a} must be within ${tolerance} of ${b}`);

test('actual SVG recognizes both bust darts and the shoulder dart in each mirrored back half', () => {
  const [front, back, mirror] = createSamplePieces();
  for (const [piece, expected] of [[front, [[53], [82]]], [back, [[49]]], [mirror, [[49]]]]) {
    const result = analyzePatternTopology(piece, []);
    assert.deepEqual(result.darts.map((dart) => dart.legA), expected);
    assert.ok(result.darts.every((dart) => !dart.closed && dart.depthMm > 100 && dart.intakeMm > 10));
    assert.equal(result.edges.filter((edge) => edge.kind === 'dart-leg').length, result.darts.length * 2);
  }
});
test('closing actual bust darts produces one full side seam on each side without the dart legs or intake gap', () => {
  const [front] = createSamplePieces();
  const before = structuredClone(front);
  const darts = analyzePatternTopology(front, []).darts;
  assert.equal(darts.length, 2);
  const after = analyzePatternTopology(front, darts.map((dart) => close(front, dart)));
  assert.equal(after.edges.length, 8);
  const right = exactChain(after.edges, [...range(50, 52), ...range(55, 67)]);
  const left = exactChain(after.edges, [...range(69, 81), ...range(84, 86)]);
  assert.ok(right); assert.ok(left);
  near(right.lengthMm, sewingEdgeLength(front, [...range(50, 52), ...range(55, 67)]));
  near(right.lengthMm, left.lengthMm, 0.02);
  assert.deepEqual(front, before);
  assert.ok(after.darts.every((dart) => dart.closed));
  assert.ok(after.edges.every((edge) => edge.kind === 'boundary'));
});
test('closing a shoulder dart creates a single shoulder edge that includes both separated runs', () => {
  const [, back] = createSamplePieces();
  const dart = analyzePatternTopology(back, []).darts[0];
  assert.ok(dart);
  const after = analyzePatternTopology(back, [close(back, dart)]);
  const shoulder = exactChain(after.edges, [48, 51]);
  assert.ok(shoulder); near(shoulder.lengthMm, 135.9683, 0.001);
  assert.ok(exactChain(after.edges, range(13, 26)), 'waist curvature remains within one side seam');
  assert.ok(exactChain(after.edges, range(27, 47)), 'sampled armhole remains one curved sewing edge');
  assert.equal(after.edges.length, 6);
});
test('legacy single-edge self seams close recognized darts and deleting the seam reopens them', () => {
  const piece = dartPanel();
  const legacy = { id: 'legacy', fromPieceId: piece.id, toPieceId: piece.id, fromEdge: 2, toEdge: 3, reverse: true, color: '#ffffff' };
  const closed = analyzePatternTopology(piece, [legacy]);
  assert.equal(closed.darts[0]?.closed, true);
  assert.equal(closed.darts[0]?.seamId, 'legacy');
  assert.ok(exactChain(closed.edges, [1, 4]));
  assert.equal(analyzePatternTopology(piece, []).darts[0]?.closed, false);
  assert.equal(analyzePatternTopology(piece, [{ ...legacy, toPieceId: 'other' }]).darts[0]?.closed, false);
});
test('densely sampled straight dart legs are recognized as complete chains', () => {
  const piece = panel([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 120 }, { x: 170, y: 126.6666667 }, { x: 140, y: 133.3333333 }, { x: 110, y: 140 }, { x: 140, y: 146.6666667 }, { x: 170, y: 153.3333333 }, { x: 200, y: 160 }, { x: 200, y: 300 }, { x: 0, y: 300 }]);
  const result = analyzePatternTopology(piece, []);
  assert.equal(result.darts.length, 1);
  assert.deepEqual(result.darts[0].legA, [2, 3, 4]);
  assert.deepEqual(result.darts[0].legB, [5, 6, 7]);
  const after = analyzePatternTopology(piece, [close(piece, result.darts[0])]);
  assert.ok(exactChain(after.edges, [1, 8]));
  near(exactChain(after.edges, [1, 8]).lengthMm, 260);
});
test('dart recognition and joined boundary lengths are invariant under reflection and winding reversal', () => {
  const source = dartPanel();
  for (const points of [source.points, source.points.map(({ x, y }) => ({ x: -x, y })), [...source.points].reverse()]) {
    const piece = panel(points), result = analyzePatternTopology(piece, []);
    assert.equal(result.darts.length, 1);
    const after = analyzePatternTopology(piece, [close(piece, result.darts[0])]);
    assert.equal(after.edges.length, 4);
    assert.ok(after.edges.some((edge) => Math.abs(edge.lengthMm - 260) < 0.0001));
  }
});
test('ordinary corners, broad notches, and sampled curved necklines are not recognized as darts', () => {
  const rectangle = panel([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 300 }, { x: 0, y: 300 }]);
  assert.equal(analyzePatternTopology(rectangle, []).darts.length, 0);
  assert.equal(analyzePatternTopology(rectangle, []).edges.length, 4);
  const wide = panel([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 170, y: 150 }, { x: 200, y: 200 }, { x: 200, y: 300 }, { x: 0, y: 300 }]);
  assert.equal(analyzePatternTopology(wide, []).darts.length, 0);
  const [front] = createSamplePieces();
  assert.ok(exactChain(analyzePatternTopology(front, []).edges, range(1, 27)));
});
test('edge-chain accessors preserve explicit ordering and support legacy links', () => {
  assert.deepEqual(seamEdgeIndices({ fromEdge: 4, toEdge: 8 }, 'from'), [4]);
  assert.deepEqual(seamEdgeIndices({ fromEdge: 4, fromEdges: [4, 5, 9], toEdge: 8 }, 'from'), [4, 5, 9]);
  assert.deepEqual(seamEdgeIndices({ fromEdge: 4, toEdges: [8, 2] }, 'to'), [8, 2]);
  assert.deepEqual(seamEdgeIndices({}, 'to'), []);
  const piece = dartPanel(); near(sewingEdgeLength(piece, [1, 4]), 260);
});

test('closed dart joining works across the polygon array boundary without changing vertex order', () => {
  const original = dartPanel();
  for (let first = 0; first < original.points.length; first++) {
    const piece = panel([...original.points.slice(first), ...original.points.slice(0, first)]);
    const before = structuredClone(piece.points), result = analyzePatternTopology(piece, []);
    assert.equal(result.darts.length, 1);
    const after = analyzePatternTopology(piece, [close(piece, result.darts[0])]);
    assert.equal(after.edges.length, 4);
    assert.ok(after.edges.some((edge) => edge.edgeIndices.length === 2 && Math.abs(edge.lengthMm - 260) < 0.0001));
    assert.deepEqual(piece.points, before);
  }
});
test('two closed darts on one side merge all three surviving runs into one sewing edge', () => {
  const piece = panel([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 80 }, { x: 120, y: 100 }, { x: 200, y: 120 }, { x: 200, y: 180 }, { x: 130, y: 200 }, { x: 200, y: 220 }, { x: 200, y: 300 }, { x: 0, y: 300 }]);
  const result = analyzePatternTopology(piece, []);
  assert.equal(result.darts.length, 2);
  const after = analyzePatternTopology(piece, result.darts.map((dart) => close(piece, dart)));
  const joined = exactChain(after.edges, [1, 4, 7]);
  assert.ok(joined); near(joined.lengthMm, 220);
  assert.equal(after.edges.length, 4);
});
test('outside allowance widths leave recognized stitch boundaries and closed dart lengths unchanged', () => {
  const original = dartPanel();
  const originalDart = analyzePatternTopology(original, []).darts[0];
  const reference = analyzePatternTopology(original, [close(original, originalDart)]);
  for (const width of [0, 3, 10]) {
    const piece = { ...original, seamAllowanceMode: 'outside', seamAllowanceMm: width };
    const dart = analyzePatternTopology(piece, []).darts[0];
    const result = analyzePatternTopology(piece, [close(piece, dart)]);
    assert.deepEqual(result.edges, reference.edges);
    assert.deepEqual(result.darts[0].legA, originalDart.legA);
  }
});
test('partial or overlapping self-sewing does not falsely mark an entire dart as closed', () => {
  const piece = panel([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 120 }, { x: 155, y: 130 }, { x: 110, y: 140 }, { x: 155, y: 150 }, { x: 200, y: 160 }, { x: 200, y: 300 }, { x: 0, y: 300 }]);
  const dart = analyzePatternTopology(piece, []).darts[0]; assert.ok(dart);
  const full = close(piece, dart);
  assert.equal(analyzePatternTopology(piece, [{ ...full, fromEdges: [2], toEdges: [5] }]).darts[0].closed, false);
  assert.equal(analyzePatternTopology(piece, [{ ...full, fromEdges: [2, 2] }]).darts[0].closed, false);
  assert.equal(analyzePatternTopology(piece, [{ ...full, toEdges: [...dart.legA] }]).darts[0].closed, false);
});

test('an edge list of a seam, edited in place, is seen: the dart it closed opens again', () => {
  const piece = dartPanel();
  const dart = analyzePatternTopology(piece, []).darts[0]; assert.ok(dart);
  const seam = { ...close(piece, dart), fromEdges: [...dart.legA], toEdges: [...dart.legB] };
  assert.equal(analyzePatternTopology(piece, [seam]).darts[0].closed, true);
  seam.fromEdges[0] = 0;
  assert.equal(analyzePatternTopology(piece, [seam]).darts[0].closed, false, 'the cached answer for the earlier edges must not be reused');
  seam.fromEdges[0] = dart.legA[0];
  assert.equal(analyzePatternTopology(piece, [seam]).darts[0].closed, true);
});

test('a mouth-to-tip seam does not claim that a dart is closed or hide its remaining legs', () => {
  const [, back] = createSamplePieces(), dart = analyzePatternTopology(back, []).darts[0];
  const correct = close(back, dart);
  for (const reverse of [false, undefined]) {
    const result = analyzePatternTopology(back, [{ ...correct, reverse }]);
    assert.equal(result.darts[0].closed, false);
    assert.equal(result.edges.filter((edge) => edge.kind === 'dart-leg').length, 2);
    assert.equal(Boolean(exactChain(result.edges, [48, 51])), false);
  }
});
