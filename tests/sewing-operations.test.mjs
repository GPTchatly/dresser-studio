// NEW: exercise the same sewing commands used by the UI against the user's actual SVG.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSamplePieces, sampleSourceModule } from './sample-fixture.mjs';
const operations = await sampleSourceModule('../src/project/sewingOperations.ts');
const { analyzePatternTopology } = await sampleSourceModule('../src/project/sewingTopology.ts');
const selected = (piece, edges) => ({ pieceId: piece.id, edgeIndex: edges[0], edgeIndices: edges });

test('choosing both dart legs closes mouth to mouth automatically and joins the shoulder edge', () => {
  const pieces = createSamplePieces(), back = pieces[1];
  const seam = operations.createSewingConnection(pieces, [], selected(back, [49]), selected(back, [50]), false, 'dart');
  assert.equal(seam.kind, 'dart'); assert.equal(seam.reverse, true);
  assert.deepEqual(seam.fromEdges, [49]); assert.deepEqual(seam.toEdges, [50]);
  const topology = analyzePatternTopology(back, [seam]);
  assert.equal(topology.darts[0].closed, true);
  assert.ok(topology.edges.some(edge => JSON.stringify(edge.edgeIndices) === '[48,51]'));
});
test('closing a recognized dart and sewing the complete shoulder preserves both shoulder sections', () => {
  const pieces = createSamplePieces(), back = pieces[1], front = pieces[0];
  const dart = analyzePatternTopology(back, []).darts[0];
  const closed = operations.createDartConnection(pieces, [], back.id, dart.id, 'dart');
  const shoulder = operations.createSewingConnection(pieces, [closed], selected(front, [0]), selected(back, [48, 51]), false, 'shoulder');
  assert.deepEqual(shoulder.toEdges, [48, 51]); assert.equal(shoulder.kind, 'seam');
  assert.throws(() => operations.createSewingConnection(pieces, [closed, shoulder], selected(back, [48, 51]), selected(front, [0]), true, 'duplicate'), /already/i);
  assert.throws(() => operations.createSewingConnection(pieces, [], selected(back, [48, 49]), selected(back, [49, 50]), false, 'overlap'), /overlap|different/i);
});
test('reopening a dart also removes a dependent joined seam atomically, retaining unrelated stitches', () => {
  const pieces = createSamplePieces(), back = pieces[1], front = pieces[0];
  const dart = operations.createDartConnection(pieces, [], back.id, analyzePatternTopology(back, []).darts[0].id, 'dart');
  const shoulder = operations.createSewingConnection(pieces, [dart], selected(front, [0]), selected(back, [48, 51]), false, 'shoulder');
  const side = operations.createSewingConnection(pieces, [dart, shoulder], selected(front, [55]), selected(back, [13]), false, 'side');
  const result = operations.removeSewingConnection(pieces, [dart, shoulder, side], 'dart');
  assert.deepEqual(result.seams.map(seam => seam.id), ['side']);
  assert.equal(result.removedCount, 2);
  assert.equal(analyzePatternTopology(back, result.seams).darts[0].closed, false);
});
test('reclosing an existing dart and selecting an invalid source segment cannot create duplicate stitches', () => {
  const pieces = createSamplePieces(), front = pieces[0], dart = analyzePatternTopology(front, []).darts[0];
  const closed = operations.createDartConnection(pieces, [], front.id, dart.id, 'dart');
  assert.throws(() => operations.createDartConnection(pieces, [closed], front.id, dart.id, 'duplicate'), /already/i);
  assert.throws(() => operations.createSewingConnection(pieces, [], selected(front, [10000]), selected(pieces[1], [1]), false, 'invalid'), /invalid|edge/i);
});

// NEW: dependency checks follow whole skipped spans, including adjacent dart mouths and duplicate points.
const dartPanel = (points) => ({ id: 'panel', name: 'Adjacent darts', side: 'front', points, color: '#ffffff', seamAllowanceMm: 0, seamAllowanceMode: 'none', arrangement: 'flat', placement3D: { positionMm: [0, 1000, 250], rotationDeg: [0, 0, 0], curvature: { axis: 'x', amount: 0 } } });
const adjacentDartPanel = () => dartPanel([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 80 }, { x: 120, y: 100 }, { x: 200, y: 120 }, { x: 130, y: 140 }, { x: 200, y: 160 }, { x: 200, y: 300 }, { x: 0, y: 300 }]);

test('removing either of two touching darts removes a seam crossing their combined closed span', () => {
  const piece = adjacentDartPanel(), other = { ...structuredClone(piece), id: 'other' }, pieces = [piece, other];
  const darts = analyzePatternTopology(piece, []).darts;
  assert.equal(darts.length, 2);
  const first = operations.createDartConnection(pieces, [], piece.id, darts[0].id, 'dart-a');
  const second = operations.createDartConnection(pieces, [first], piece.id, darts[1].id, 'dart-b');
  const joined = operations.createSewingConnection(pieces, [first, second], selected(piece, [1, 6]), selected(other, [7]), false, 'joined');
  for (const id of ['dart-a', 'dart-b']) {
    const result = operations.removeSewingConnection(pieces, [first, second, joined], id);
    assert.equal(result.removedCount, 2);
    assert.ok(!result.seams.some((seam) => seam.id === 'joined'));
    assert.ok(result.seams.some((seam) => seam.id === (id === 'dart-a' ? 'dart-b' : 'dart-a')));
  }
});
test('sewing chains cannot jump across an open dart and expose exact closed-dart dependencies', () => {
  const pieces = createSamplePieces(), back = pieces[1];
  const dart = operations.createDartConnection(pieces, [], back.id, analyzePatternTopology(back, []).darts[0].id, 'dart');
  assert.equal(operations.validateSewingChain(back, [], [48, 51]).valid, false);
  const valid = operations.validateSewingChain(back, [dart], [48, 51]);
  assert.equal(valid.valid, true); assert.deepEqual(valid.dependsOnSeamIds, ['dart']);
  assert.equal(operations.validateSewingChain(back, [dart], [51, 48]).valid, false);
  assert.equal(operations.validateSewingChain(back, [dart], [48, 48]).valid, false);
  assert.throws(() => operations.createSewingConnection(pieces, [], selected(pieces[0], [0]), selected(back, [48, 51]), false, 'invalid-open'), /dart|continuous|order/i);
});
test('zero-length source segments do not break a valid sewing chain or hide a dart dependency', () => {
  const piece = dartPanel([{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 80 }, { x: 200, y: 80 }, { x: 120, y: 100 }, { x: 200, y: 120 }, { x: 200, y: 120 }, { x: 200, y: 300 }, { x: 0, y: 300 }]);
  const dart = analyzePatternTopology(piece, []).darts[0]; assert.ok(dart);
  const closed = operations.createDartConnection([piece], [], piece.id, dart.id, 'dart');
  const result = operations.validateSewingChain(piece, [closed], [1, 6]);
  assert.equal(result.valid, true); assert.deepEqual(result.dependsOnSeamIds, ['dart']);
});
test('automatic endpoint orientation accounts for actual rotated back halves and their mirrored winding', async () => {
  const pieces = createSamplePieces();
  const { arrangeMirroredPair } = await sampleSourceModule('../src/project/patternArrangement.ts');
  const arranged = arrangeMirroredPair(pieces[1], pieces[2]);
  pieces[1] = arranged.source; pieces[2] = arranged.mirrored;
  const seams = [];
  for (const piece of pieces) {
    for (const dart of analyzePatternTopology(piece, []).darts) seams.push(operations.createDartConnection(pieces, seams, piece.id, dart.id, `dart-${seams.length}`));
  }
  const sideA = [...Array.from({ length: 3 }, (_, i) => 50 + i), ...Array.from({ length: 13 }, (_, i) => 55 + i)];
  const sideB = [...Array.from({ length: 13 }, (_, i) => 69 + i), ...Array.from({ length: 3 }, (_, i) => 84 + i)];
  const backSide = Array.from({ length: 14 }, (_, i) => 13 + i);
  for (const [fromPiece, fromEdges, toPiece, toEdges, reverse] of [
    [pieces[0], [28], pieces[1], [48, 51], true],
    [pieces[0], [0], pieces[2], [48, 51], false],
    [pieces[0], sideA, pieces[1], backSide, true],
    [pieces[0], sideB, pieces[2], backSide, false],
    [pieces[1], [10, 11], pieces[2], [10, 11], false],
  ]) {
    const from = selected(fromPiece, fromEdges), to = selected(toPiece, toEdges);
    assert.equal(operations.suggestSeamReversal(pieces, from, to), reverse);
    assert.equal(operations.createSewingConnection(pieces, seams, from, to, undefined, 'auto').reverse, reverse);
    assert.equal(operations.createSewingConnection(pieces, seams, from, to, !reverse, 'manual').reverse, !reverse);
  }
});

// NEW: UI and saved-project limits agree, including bulk dart closure transactions.
test('a full sewing graph cannot accept a connection that would make its backup unloadable', () => {
  const pieces = createSamplePieces();
  const seams = Array.from({ length: 400 }, (_, index) => ({
    id: `existing-${index}`, fromPieceId: pieces[0].id, toPieceId: pieces[1].id,
    fromEdge: Math.floor(index / 52), toEdge: index % 52, reverse: false, color: '#5678ba',
  }));
  assert.throws(() => operations.createSewingConnection(pieces, seams, selected(pieces[0], [10]), selected(pieces[1], [10]), false, 'too-many'), /400|limit|maximum/i);
});
