// NEW: reproduce copied back-panel overlap with the unmodified user SVG and
// independently verify the full production mapping, including curved edges.
import test from 'node:test';
import assert from 'node:assert/strict';
import { samplePreview, sampleSourceModule } from './sample-fixture.mjs';

const { getPiecePlacementBoundsMm, placePieceRelative, placeCopiedPiece, placePieceOnTable, translatePiecePlacement, createDuplicateCopy } = await sampleSourceModule('../src/project/patternPlacement.ts');
const { createMirroredCopy } = await sampleSourceModule('../src/project/patternTransforms.ts');
const { getPatternOutlines } = await sampleSourceModule('../src/project/seamAllowance.ts');
const { contourToPiece } = await sampleSourceModule('../src/import/geometry.ts');
const { mapPatternPointToInitial3D, createClothSimulationState } = await sampleSourceModule('../src/physics/clothMesh.ts');
const { GARMENT_TEMPLATES, FABRIC_PRESETS } = await sampleSourceModule('../src/data/templates.ts');
const close = (actual, expected, tolerance = 1e-7) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should equal ${expected}`);
const freeze = (value) => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
const sample = (overrides = {}) => ({
  id: 'panel', name: 'Panel', side: 'back', color: '#789d8a', pinTop: true, arrangement: 'flat',
  points: [{ x: -110, y: 0 }, { x: 90, y: 0 }, { x: 110, y: 250 }, { x: 40, y: 400 }, { x: -110, y: 400 }],
  seamAllowanceMm: 10, seamAllowanceMode: 'none', layoutOffsetMm: { x: 600, y: 80 },
  placement3D: { positionMm: [0, 1000, -260], rotationDeg: [0, 180, 0], curvature: { axis: 'x', amount: 0 } }, ...overrides,
});
function mapped(piece, point) {
  const stitch = getPatternOutlines(piece).stitch;
  return mapPatternPointToInitial3D({ ...piece, points: stitch }, point).map(value => value * 1000);
}
function enclosed(bounds, point, epsilon = 1e-6) {
  for (let axis = 0; axis < 3; axis++) assert.ok(point[axis] >= bounds.min[axis] - epsilon && point[axis] <= bounds.max[axis] + epsilon, `${point} escaped axis ${axis}: ${bounds.min}..${bounds.max}`);
}
function assertUnchanged(source, result) {
  for (const field of ['points', 'seamAllowanceMm', 'seamAllowanceMode', 'seamAllowanceOverridesMm', 'pinTop', 'color']) assert.deepEqual(result[field], source[field], field);
}

test('actual Outline 5 duplicated then mirrored back panels get the selected 3D gap without resizing', () => {
  assert.equal(samplePreview.contours[4].name, 'Outline 5');
  const source = freeze({ ...contourToPiece(samplePreview.contours[4], 1, 1, 'back', true), id: 'sample-outline5' });
  assert.equal(source.points.length, 55);
  const duplicate = createDuplicateCopy(source, 'sample-outline5-copy'), mirrored = createMirroredCopy(source, 'horizontal', 'sample-outline5-mirror');
  for (const copy of [duplicate, mirrored]) {
    const prior = getPiecePlacementBoundsMm(copy), original = getPiecePlacementBoundsMm(source);
    close(prior.min[0], original.min[0]); close(prior.max[0], original.max[0]);
    for (const direction of ['x-positive', 'x-negative']) {
      const placed = placeCopiedPiece(copy, source, { mode: direction, gapMm: 40 });
      const bounds = getPiecePlacementBoundsMm(placed);
      close(direction === 'x-positive' ? bounds.min[0] - original.max[0] : original.min[0] - bounds.max[0], 40);
      close(bounds.center[1], original.center[1]); close(bounds.center[2], original.center[2]);
      assert.deepEqual(placed.points, copy.points); assert.deepEqual(placed.layoutOffsetMm, copy.layoutOffsetMm);
      const state = createClothSimulationState([source, placed], [], FABRIC_PRESETS[0], 38);
      for (const meta of state.pieceMetas) {
        const enclosure = meta.pieceId === source.id ? original : bounds;
        for (let index = meta.startVertex; index < meta.startVertex + meta.vertexCount; index++) enclosed(enclosure, Array.from(state.positions.subarray(index * 3, index * 3 + 3), value => value * 1000), 0.001);
      }
    }
  }
  assert.deepEqual(source.placement3D.positionMm, [0, 973.965429605679, -260]);
});

test('six relative directions use actual rotated, allowance-inclusive bounds and can preserve the other coordinates', () => {
  const source = freeze(sample({ seamAllowanceMode: 'inside', seamAllowanceMm: 5, seamAllowanceOverridesMm: [25, 4, 12, 4, 0], placement3D: { positionMm: [55, 1100, -300], rotationDeg: [21, 143, -17], curvature: { axis: 'x', amount: 0.8 } } }));
  const target = createMirroredCopy(source, 'horizontal', 'copy'); target.placement3D.rotationDeg = [-12, 27, 38]; target.placement3D.positionMm = [400, 800, 200];
  const sourceBounds = getPiecePlacementBoundsMm(source), targetBefore = getPiecePlacementBoundsMm(target);
  for (const [axis, name] of ['x', 'y', 'z'].entries()) for (const sign of ['positive', 'negative']) {
    const placed = placePieceRelative(target, source, { direction: `${name}-${sign}`, gapMm: 32 });
    const bounds = getPiecePlacementBoundsMm(placed);
    close(sign === 'positive' ? bounds.min[axis] - sourceBounds.max[axis] : sourceBounds.min[axis] - bounds.max[axis], 32);
    for (let other = 0; other < 3; other++) if (other !== axis) close(bounds.center[other], sourceBounds.center[other]);
    assertUnchanged(target, placed);
    const unaligned = getPiecePlacementBoundsMm(placePieceRelative(target, source, { direction: `${name}-${sign}`, gapMm: 32, alignCenters: false }));
    for (let other = 0; other < 3; other++) if (other !== axis) close(unaligned.center[other], targetBefore.center[other]);
  }
});

test('curved edge extrema enclose dense independent solver samples, including inside allowances and compound rotations', () => {
  for (const bendAxis of ['x', 'y', 'z']) for (const amount of [-1.5, -0.75, 0, 0.75, 1.5]) {
    const piece = sample({ seamAllowanceMode: 'inside', seamAllowanceMm: 8, seamAllowanceOverridesMm: [20, 6, 8, 0, 4], placement3D: { positionMm: [83, 930, -251], rotationDeg: [28, 73, -31], curvature: { axis: bendAxis, amount } } });
    const bounds = getPiecePlacementBoundsMm(piece), outlines = getPatternOutlines(piece);
    const sampledMin = [Infinity, Infinity, Infinity], sampledMax = [-Infinity, -Infinity, -Infinity];
    for (const polygon of [outlines.cut, outlines.stitch]) for (let index = 0; index < polygon.length; index++) {
      const a = polygon[index], b = polygon[(index + 1) % polygon.length];
      for (let step = 0; step <= 300; step++) {
        const t = step / 300, point = mapped(piece, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        enclosed(bounds, point);
        point.forEach((value, dimension) => { sampledMin[dimension] = Math.min(sampledMin[dimension], value); sampledMax[dimension] = Math.max(sampledMax[dimension], value); });
      }
    }
    for (let axis = 0; axis < 3; axis++) { close(bounds.min[axis], sampledMin[axis], 0.005); close(bounds.max[axis], sampledMax[axis], 0.005); }
  }
});

test('a bowed rectangle bound includes its middle depth even though every corner shares another depth', () => {
  const piece = sample({ points: [{ x: -100, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 300 }, { x: -100, y: 300 }], placement3D: { positionMm: [0, 1000, 250], rotationDeg: [0, 0, 0], curvature: { axis: 'x', amount: 1.3 } } });
  const bounds = getPiecePlacementBoundsMm(piece), corner = mapped(piece, piece.points[0]);
  close(bounds.max[2], 250); assert.ok(bounds.max[2] - corner[2] > 50);
  const copy = placeCopiedPiece(createDuplicateCopy(piece, 'bow-copy'), piece, { mode: 'z-positive', gapMm: 15 });
  close(getPiecePlacementBoundsMm(copy).min[2] - bounds.max[2], 15);
});

test('mirror-body gives a true body-X reflection for a horizontally mirrored pattern, including curvature and rotation', () => {
  for (const axis of ['x', 'y']) for (const amount of [-0.7, 0, 0.9]) {
    const source = freeze(sample({ seamAllowanceMode: 'inside', seamAllowanceMm: 5, seamAllowanceOverridesMm: [20, 5, 5, 0, 5], placement3D: { positionMm: [73, 1050, -260], rotationDeg: [22, 161, -13], curvature: { axis, amount } } }));
    const mirrored = createMirroredCopy(source, 'horizontal', 'reflected');
    const placed = placeCopiedPiece(mirrored, source, { mode: 'mirror-body', gapMm: 40 });
    const originalOutline = getPatternOutlines(source).stitch, reflectedOutline = getPatternOutlines(placed).stitch;
    originalOutline.forEach((point, index) => {
      const before = mapped(source, point), after = mapped(placed, reflectedOutline[index]);
      close(after[0], -before[0]); close(after[1], before[1]); close(after[2], before[2]);
    });
    assert.deepEqual(placed.points, mirrored.points);
  }
});

test('same placement is explicit, nested copy data stays independent, and nudging changes only manual placement', () => {
  const source = freeze(sample({ seamAllowanceOverridesMm: [10, 0, 5, null, 20] }));
  const copied = createDuplicateCopy(source, 'copy'); copied.placement3D.positionMm = [500, 300, 100];
  const placed = placeCopiedPiece(copied, source, { mode: 'same', gapMm: 40 });
  assert.deepEqual(placed.placement3D, source.placement3D);
  const moved = translatePiecePlacement(placed, [20, -40, 60]);
  assert.deepEqual(moved.placement3D.positionMm, [20, 960, -200]); assertUnchanged(source, moved);
  moved.points[0].x = 999; moved.seamAllowanceOverridesMm[0] = 50; moved.placement3D.curvature.amount = 0.9;
  assert.equal(source.points[0].x, -110); assert.equal(source.seamAllowanceOverridesMm[0], 10); assert.equal(source.placement3D.curvature.amount, 0);
});

test('four table directions use cutting boundaries while leaving 3D arrangement untouched', () => {
  const source = freeze(sample({ seamAllowanceMode: 'outside', seamAllowanceOverridesMm: [30, 12, 10, 5, 0] }));
  const mirrored = createMirroredCopy(source, 'horizontal', 'copy'), bounds = piece => {
    const points = getPatternOutlines(piece).cut, offset = piece.layoutOffsetMm ?? { x: piece.side === 'back' ? 1000 : 0, y: 0 };
    return { minX: Math.min(...points.map(p => p.x)) + offset.x, maxX: Math.max(...points.map(p => p.x)) + offset.x, minY: Math.min(...points.map(p => p.y)) + offset.y, maxY: Math.max(...points.map(p => p.y)) + offset.y };
  };
  const a = bounds(source);
  for (const direction of ['right', 'left', 'above', 'below']) {
    const result = placePieceOnTable(mirrored, source, { direction, gapMm: 17 }), b = bounds(result);
    close(direction === 'right' ? b.minX - a.maxX : direction === 'left' ? a.minX - b.maxX : direction === 'above' ? b.minY - a.maxY : a.minY - b.maxY, 17);
    assert.deepEqual(result.placement3D, mirrored.placement3D); assert.deepEqual(result.points, mirrored.points);
  }
});

test('repeated copies find a free position beyond earlier copies instead of stacking on them', () => {
  const source = sample(), pieces = [source];
  for (let index = 1; index <= 3; index++) {
    let copy = createDuplicateCopy(source, `copy-${index}`);
    copy = placeCopiedPiece(copy, source, { mode: 'x-positive', gapMm: 40, occupiedPieces: pieces });
    copy = placePieceOnTable(copy, source, { direction: 'right', gapMm: 40, occupiedPieces: pieces });
    const previous = getPiecePlacementBoundsMm(pieces.at(-1)), next = getPiecePlacementBoundsMm(copy);
    close(next.min[0] - previous.max[0], 40);
    const width = 220;
    close(copy.layoutOffsetMm.x, source.layoutOffsetMm.x + index * (width + 40));
    pieces.push(copy);
  }
  // Coincident zero-thickness planes still block front/back copies, even at gap 0.
  const flat = sample({ placement3D: { positionMm: [0, 1000, 260], rotationDeg: [0, 0, 0], curvature: { axis: 'x', amount: 0 } } });
  const next = placeCopiedPiece(createDuplicateCopy(flat, 'plane-copy'), flat, { mode: 'z-positive', gapMm: 0, occupiedPieces: [flat] });
  assert.ok(next.placement3D.positionMm[2] > flat.placement3D.positionMm[2]);
});

test('different rows or depths do not unnecessarily displace a directional copy', () => {
  const source = sample(), obstacle = translatePiecePlacement(createDuplicateCopy(source, 'elsewhere'), [260, 1000, 1000]);
  const alone = placeCopiedPiece(createDuplicateCopy(source, 'copy'), source, { mode: 'x-positive', gapMm: 40 });
  const occupied = placeCopiedPiece(createDuplicateCopy(source, 'copy'), source, { mode: 'x-positive', gapMm: 40, occupiedPieces: [source, obstacle] });
  assert.deepEqual(occupied.placement3D, alone.placement3D);
});

test('wrapped demo references stay wrapped and use stature-aware conservative bounds for flat copies', () => {
  for (const template of GARMENT_TEMPLATES) for (const original of template.pieces) {
    const source = freeze(structuredClone(original)), options = { bodyHeightCm: 185 };
    const before = getPiecePlacementBoundsMm(source, options);
    assert.equal(before.conservative, true);
    const state = createClothSimulationState([source], [], template.fabric, 45, options);
    for (let index = 0; index < state.vertexCount; index++) enclosed(before, Array.from(state.positions.subarray(index * 3, index * 3 + 3), value => value * 1000), 0.001);
    const copy = placeCopiedPiece(createDuplicateCopy(source, `${source.id}-copy`), source, { ...options, mode: 'x-positive', gapMm: 25 });
    const after = getPiecePlacementBoundsMm(copy, options);
    close(after.min[0] - before.max[0], 25); assert.equal(copy.arrangement, 'flat');
    assert.notEqual(source.arrangement, 'flat'); assert.deepEqual(source, original);
  }
});

test('invalid inputs fail without moving or resizing either pattern', () => {
  const source = freeze(sample()), copy = freeze(createDuplicateCopy(source, 'copy'));
  for (const gapMm of [-1, 2001, Infinity, NaN]) assert.throws(() => placePieceRelative(copy, source, { direction: 'x-positive', gapMm }), /gap/);
  assert.throws(() => placePieceRelative(copy, source, { direction: 'diagonal', gapMm: 40 }), /direction/);
  assert.throws(() => placePieceRelative(source, source, { direction: 'x-positive', gapMm: 40 }), /reference/);
  assert.throws(() => translatePiecePlacement(source, [Infinity, 0, 0]), /finite/);
  assert.throws(() => translatePiecePlacement(source, [10000, 10000, 10000]), /resulting/);
  assert.throws(() => getPiecePlacementBoundsMm(source, { bodyHeightCm: NaN }), /height/);
  assert.throws(() => createDuplicateCopy(source, source.id), /identifier/);
  assert.throws(() => placePieceOnTable(copy, source, { direction: 'diagonal', gapMm: 40 }), /direction/);
});
