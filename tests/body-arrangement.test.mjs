// NEW: automatic body placement uses the actual authored mannequin and unchanged supplied SVG.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { sampleSourceModule, samplePreview, createSamplePieces } from './sample-fixture.mjs';
const body = await sampleSourceModule('../src/mannequin/mannequin.ts');
const { createBodyArrangementContext, analyseBodyPattern, arrangePiecesOnBody } = await sampleSourceModule('../src/project/bodyArrangement.ts');
const { contourToPiece } = await sampleSourceModule('../src/import/geometry.ts');
const { createMirroredCopy, mirrorPatternPiece } = await sampleSourceModule('../src/project/patternTransforms.ts');
const { createDuplicateCopy } = await sampleSourceModule('../src/project/patternPlacement.ts');
const { getPatternOutlines } = await sampleSourceModule('../src/project/seamAllowance.ts');
const { mapPatternPointToInitial3D } = await sampleSourceModule('../src/physics/clothMesh.ts');
const assets = body.parseMannequinAssets(JSON.parse(await readFile(new URL('../assets/models/makehuman-female.json', import.meta.url), 'utf8')));
const close = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should equal ${expected}`);
function contextFor(pose = 'T-pose', changes = {}) {
  const settings = { ...structuredClone(body.DEFAULT_BODY_SETTINGS), measurements: { ...body.DEFAULT_BODY_SETTINGS.measurements, ...changes } };
  const geometry = body.createMannequinGeometry(assets, settings, pose);
  return { geometry, context: createBodyArrangementContext(geometry), metadata: body.getMannequinMetadata(geometry) };
}
const fixture = contextFor();
function outlineFive() { return { ...contourToPiece(samplePreview.contours[4], 0, 1, 'back', true), id: 'outline-five', seamAllowanceMode: 'none' }; }
function world(piece, point) {
  const outline = getPatternOutlines(piece); assert.equal(outline.error, null);
  return mapPatternPointToInitial3D({ ...piece, points: outline.stitch }, point).map(value => value * 1000);
}
function centreReferenceWorld(piece) {
  const a = analyseBodyPattern(piece), edges = getPatternOutlines(piece).stitchEdges;
  assert.equal(a.kind, 'half');
  const edge = edges[a.centerEdges[0]];
  return world(piece, { x: (edge.a.x + edge.b.x) / 2, y: (edge.a.y + edge.b.y) / 2 });
}
function topWorld(piece) { return Math.max(...getPatternOutlines(piece).stitch.map(point => world(piece, point)[1])); }
function assertUnchangedCut(before, after) {
  assert.deepEqual(after.points, before.points); assert.deepEqual(after.layoutOffsetMm, before.layoutOffsetMm);
  assert.equal(after.seamAllowanceMode, before.seamAllowanceMode); assert.equal(after.seamAllowanceMm, before.seamAllowanceMm);
  assert.deepEqual(after.seamAllowanceOverridesMm, before.seamAllowanceOverridesMm); assert.equal(after.pinTop, before.pinTop);
}

test('body context uses actual neck/ring landmarks and excludes T-pose hands from torso samples', () => {
  const { geometry, context, metadata } = fixture;
  assert.equal(createBodyArrangementContext(geometry), context, 'context is cached for each body geometry');
  close(context.neckYmm, metadata.landmarks.neck.y * 1000);
  close(context.shoulderYmm, metadata.landmarks['shoulder.L'].y * 1000);
  close(context.waistYmm, metadata.rings.get('waistCm').y * 1000);
  close(context.hipsYmm, metadata.rings.get('hipsCm').y * 1000);
  assert.ok(context.surfacePositionsMm.length > 3000);
  const xs = [...context.surfacePositionsMm].filter((_, index) => index % 3 === 0);
  assert.ok(Math.max(...xs) < 300 && Math.min(...xs) > -300, 'extended hands do not determine body placement');
});

test('classification finds both reported half backs while preserving the complete symmetric front', () => {
  const [front, back, copy] = createSamplePieces();
  const full = analyseBodyPattern(front), third = analyseBodyPattern(back), fifth = analyseBodyPattern(outlineFive());
  assert.equal(full.kind, 'panel'); assert.equal(full.symmetric, true);
  assert.equal(third.kind, 'half'); assert.deepEqual(third.centerEdges, [11]);
  assert.equal(fifth.kind, 'half'); assert.deepEqual(fifth.centerEdges, [54]);
  assert.equal(analyseBodyPattern(copy).kind, 'half');
  const rectangle = { ...back, points: [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 300, y: 800 }, { x: 0, y: 800 }] };
  assert.equal(analyseBodyPattern(rectangle).kind, 'panel', 'a symmetric full panel must not be split by its long side');
});

test('actual Outline 3 pair aligns around the body with a shared anatomical top and four millimetre centre gap', () => {
  const pieces = createSamplePieces(), before = structuredClone(pieces);
  pieces[1].placement3D.positionMm = [780, 1800, -750]; pieces[1].placement3D.rotationDeg = [10, 70, 30];
  const output = arrangePiecesOnBody(pieces, fixture.context), [front, back, copy] = output.pieces;
  close(front.placement3D.positionMm[0], 0);
  close(centreReferenceWorld(back)[0], 2); close(centreReferenceWorld(copy)[0], -2);
  for (const piece of output.pieces) { close(topWorld(piece), fixture.context.neckYmm + 10); assert.equal(piece.bodyAlignment, 'upper-body'); }
  assert.deepEqual(back.placement3D.rotationDeg, [0, 180, 0]); assert.deepEqual(copy.placement3D.rotationDeg, [0, 180, 0]);
  close(back.placement3D.positionMm[2], copy.placement3D.positionMm[2]);
  assert.ok(back.placement3D.positionMm[2] > -140 && back.placement3D.positionMm[2] < -90);
  assert.ok(front.placement3D.positionMm[2] > 170 && front.placement3D.positionMm[2] < 220);
  output.pieces.forEach((piece, index) => assertUnchangedCut(before[index], piece));
  assert.equal(pieces[1].placement3D.positionMm[0], 780, 'caller input is never mutated');
  assert.deepEqual(arrangePiecesOnBody(output.pieces, fixture.context).pieces, output.pieces, 'repeating automatic arrangement is stable');
});

test('Outline 5 retains opposite handedness and centred placement rather than using a source-is-left assumption', () => {
  const source = outlineFive(), copy = createMirroredCopy(source, 'horizontal', 'outline-five-mirror');
  const output = arrangePiecesOnBody([source, copy], fixture.context);
  close(centreReferenceWorld(output.pieces[0])[0], -2); close(centreReferenceWorld(output.pieces[1])[0], 2);
  assert.equal(output.assignments[0].role, 'right-half'); assert.equal(output.assignments[1].role, 'left-half');
  assert.deepEqual(output.pieces[0].points, source.points); assert.deepEqual(output.pieces[1].points, copy.points);
});

test('an ordinary half duplicate turns over in 3D while keeping the original cutting outline', () => {
  const [, source] = createSamplePieces(), copy = createDuplicateCopy(source, 'same-hand-copy');
  const result = arrangePiecesOnBody([source, copy], fixture.context, { preferredPair: [source.id, copy.id] });
  const [original, duplicate] = result.pieces;
  assert.deepEqual(original.points, duplicate.points);
  assert.deepEqual(original.placement3D.rotationDeg, [0, 180, 0]); assert.deepEqual(duplicate.placement3D.rotationDeg, [0, 0, 0]);
  close(centreReferenceWorld(original)[0], 2); close(centreReferenceWorld(duplicate)[0], -2);
  assert.equal(result.assignments[1].turnedOver, true);
  // The subsequent explicit shape flip can normalize the side facing before automatically arranging again.
  const mirrored = mirrorPatternPiece(duplicate, 'horizontal'); mirrored.placement3D.rotationDeg = [0, 180, 0];
  const afterFlip = arrangePiecesOnBody([original, mirrored], fixture.context);
  assert.deepEqual(afterFlip.pieces[1].placement3D.rotationDeg, [0, 180, 0]); close(centreReferenceWorld(afterFlip.pieces[1])[0], -2);
});

test('repeated half copies use shallow body layers and retain their body side during later reflow', () => {
  const [, source] = createSamplePieces(), firstCopy = createDuplicateCopy(source, 'first-copy');
  const first = arrangePiecesOnBody([source, firstCopy], fixture.context, { preferredPair: [source.id, firstCopy.id] });
  const nextCopy = createDuplicateCopy(first.pieces[0], 'second-copy'); delete nextCopy.bodyAlignment;
  const second = arrangePiecesOnBody([...first.pieces, nextCopy], fixture.context, { preferredPair: [source.id, nextCopy.id] });
  const repeat = arrangePiecesOnBody(second.pieces, fixture.context);
  for (const id of [firstCopy.id, nextCopy.id]) {
    const piece = repeat.pieces.find(item => item.id === id); close(centreReferenceWorld(piece)[0], -2);
    assert.ok(Math.abs(piece.placement3D.positionMm[0]) < 150, 'a repeated half stays around the torso rather than being moved into a row');
  }
  const depths = repeat.pieces.filter(piece => piece.id !== source.id).map(piece => piece.placement3D.positionMm[2]);
  close(Math.abs(depths[0] - depths[1]), 6);
});

test('full-panel copies stay centred on their front or back and occupy explicit shallow layers', () => {
  const [front] = createSamplePieces(), copy = createDuplicateCopy(front, 'full-copy'), third = createMirroredCopy(front, 'horizontal', 'full-mirror');
  const result = arrangePiecesOnBody([front, copy, third], fixture.context);
  result.pieces.forEach(piece => close(piece.placement3D.positionMm[0], 0));
  close(result.pieces[1].placement3D.positionMm[2] - result.pieces[0].placement3D.positionMm[2], 6);
  close(result.pieces[2].placement3D.positionMm[2] - result.pieces[1].placement3D.positionMm[2], 6);
  assert.ok(result.assignments.every(assignment => assignment.role === 'full-panel'));
});

test('body changes use actual current neck and skin depths across stature, breast size and all three poses', () => {
  const pieces = createSamplePieces();
  for (const [pose, changes] of [['A-pose', { heightCm: 150, inseamCm: 70, bustCm: 80, underbustCm: 70 }], ['T-pose', { heightCm: 170 }], ['Relaxed', { heightCm: 190, inseamCm: 88, bustCm: 130, underbustCm: 105 }]]) {
    const { geometry, context } = contextFor(pose, changes);
    const result = arrangePiecesOnBody(pieces, context);
    for (const piece of result.pieces) {
      close(topWorld(piece), context.neckYmm + 10);
      const low = topWorld(piece) - analyseBodyPattern(piece).heightMm;
      for (let index = 0; index < context.surfacePositionsMm.length; index += 3) {
        const y = context.surfacePositionsMm[index + 1], z = context.surfacePositionsMm[index + 2];
        if (y < low - 5 || y > context.neckYmm + 15) continue;
        assert.ok(piece.side === 'front' ? piece.placement3D.positionMm[2] - z >= 19.999 : z - piece.placement3D.positionMm[2] >= 19.999);
      }
    }
    geometry.dispose();
  }
});

test('manual and wrapped pieces remain unchanged unless explicitly selected for body alignment', () => {
  const [front, back, mirror] = createSamplePieces();
  const manual = { ...front, bodyAlignment: 'manual' }, wrapped = { ...back, id: 'back-bodice', arrangement: 'wrapped' };
  const result = arrangePiecesOnBody([manual, wrapped, mirror], fixture.context);
  assert.equal(result.pieces[0], manual); assert.equal(result.pieces[1], wrapped); assert.notEqual(result.pieces[2], mirror);
  const explicit = arrangePiecesOnBody([manual, wrapped], fixture.context, { targetIds: [manual.id, wrapped.id] });
  assert.equal(explicit.pieces[0].bodyAlignment, 'upper-body'); assert.equal(explicit.pieces[1].arrangement, 'flat');
});

test('saved upper-body, waist and hips anchors are respected independently and explicit choices override them', () => {
  const [front, back, mirror] = createSamplePieces();
  front.bodyAlignment = 'waist'; back.bodyAlignment = 'hips'; mirror.bodyAlignment = 'upper-body';
  const result = arrangePiecesOnBody([front, back, mirror], fixture.context);
  close(topWorld(result.pieces[0]), fixture.context.waistYmm); close(topWorld(result.pieces[1]), fixture.context.hipsYmm); close(topWorld(result.pieces[2]), fixture.context.neckYmm + 10);
  assert.equal(result.assignments.some(assignment => assignment.pairId), false, 'different garment anchors must not silently form a pair');
  const overridden = arrangePiecesOnBody(result.pieces, fixture.context, { anchor: 'upper-body' });
  assert.equal(overridden.assignments.filter(assignment => assignment.pairId).length, 2);
});

test('a sampled centre edge is recognised as one chain and allowance settings stay attached to their numbered edges', () => {
  const source = outlineFive(), end = source.points[0], start = source.points.at(-1);
  const sampled = { ...source, points: [...source.points, ...Array.from({ length: 19 }, (_, index) => ({ x: start.x + (end.x - start.x) * (index + 1) / 20, y: start.y + (end.y - start.y) * (index + 1) / 20 }))] };
  const analysis = analyseBodyPattern(sampled); assert.equal(analysis.kind, 'half'); assert.equal(analysis.centerEdges.length, 20);
  const [, back] = createSamplePieces(); back.seamAllowanceMode = 'outside'; back.seamAllowanceMm = 5; back.seamAllowanceOverridesMm = back.points.map(() => null); back.seamAllowanceOverridesMm[12] = 15;
  const copy = createMirroredCopy(back, 'horizontal', 'allowance-copy');
  const output = arrangePiecesOnBody([back, copy], fixture.context);
  output.pieces.forEach((piece, index) => assertUnchangedCut([back, copy][index], piece));
});

test('invalid automatic choices reject atomically instead of leaving partially moved pieces', () => {
  const pieces = createSamplePieces(), before = structuredClone(pieces);
  for (const options of [{ clearanceMm: -1 }, { centreGapMm: NaN }, { layerSpacingMm: Infinity }, { anchor: 'unknown' }, { targetIds: ['missing'] }, { preferredPair: [pieces[0].id, pieces[0].id] }]) assert.throws(() => arrangePiecesOnBody(pieces, fixture.context, options));
  assert.deepEqual(pieces, before);
  assert.throws(() => arrangePiecesOnBody([pieces[0], pieces[0]], fixture.context), /unique/);
});

test('identical full panels sewn to opposite halves sit side by side, and a reversed seam turns a panel over', () => {
  // NEW (12-09 follow-up): two equal back skirt rectangles used to stack at the centre and pass through each other.
  const [, template] = createSamplePieces();
  const piece = (id, points, extra = {}) => {
    const made = { ...structuredClone(template), id, name: id, points, ...extra };
    delete made.notches; delete made.holes; delete made.darts; delete made.seamAllowanceOverridesMm;
    return made;
  };
  const half = piece('half', [{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 260, y: 400 }, { x: 0, y: 450 }]);
  const mirror = createMirroredCopy(half, 'horizontal', 'mirror');
  const right = piece('skirt-r', [{ x: 0, y: -500 }, { x: 400, y: -500 }, { x: 400, y: 0 }, { x: 0, y: 0 }], { bodyAlignment: 'waist' });
  const left = { ...createDuplicateCopy(right, 'skirt-l'), bodyAlignment: 'waist' };
  const link = (id, from, fromEdge, to, toEdge, reverse) => ({ id, fromPieceId: from, toPieceId: to, fromEdge, toEdge, fromEdges: [fromEdge], toEdges: [toEdge], reverse, kind: 'seam', color: '#000' });
  const seams = [link('r-top', 'skirt-r', 2, 'half', 0, true), link('l-top', 'skirt-l', 2, 'mirror', 0, false), link('cb', 'skirt-l', 1, 'skirt-r', 3, true)];
  const x = (result, id) => result.pieces.find(item => item.id === id).placement3D.positionMm[0];
  const unsewn = arrangePiecesOnBody([half, mirror, right, left], fixture.context);
  close(x(unsewn, 'skirt-r'), 0); close(x(unsewn, 'skirt-l'), 0);
  const sewn = arrangePiecesOnBody([half, mirror, right, left], fixture.context, { seams });
  assert.ok(x(sewn, 'skirt-r') < -100 && x(sewn, 'half') < 0, 'the right panel follows its own bodice half');
  assert.ok(x(sewn, 'skirt-l') > 100 && x(sewn, 'mirror') > 0, 'the left panel follows its own bodice half');
  assert.ok(sewn.assignments.every(assignment => !assignment.turnedOver));
  const layers = sewn.assignments.filter(assignment => assignment.pieceId.startsWith('skirt')).map(assignment => assignment.layer);
  assert.deepEqual(layers.sort(), [0, 1], 'panels that still overlap where they meet keep separate shallow layers');
  const reversed = arrangePiecesOnBody([half, mirror, right], fixture.context, { seams: [link('r-top', 'skirt-r', 2, 'half', 0, false)] });
  assert.equal(reversed.assignments.find(assignment => assignment.pieceId === 'skirt-r').turnedOver, true);
});
