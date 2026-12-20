// NEW: geometric regressions exercise real millimetre offsets, topology validation and edge identity.
import test from 'node:test';
import assert from 'node:assert/strict';
// UPDATED (holes): seamAllowance.ts now imports pieceLoops.ts, so it loads through the module compiler.
import { sampleSourceModule } from './sample-fixture.mjs';
const { getPatternOutlines } = await sampleSourceModule('../src/project/seamAllowance.ts');
const rect = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }];
const piece = (points = rect, mode = 'outside', width = 10, overrides) => ({ id: 'panel', name: 'Test panel', points: structuredClone(points), seamAllowanceMode: mode, seamAllowanceMm: width, seamAllowanceOverridesMm: overrides });
const bounds = (points) => ({ minX: Math.min(...points.map(p => p.x)), maxX: Math.max(...points.map(p => p.x)), minY: Math.min(...points.map(p => p.y)), maxY: Math.max(...points.map(p => p.y)) });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} must equal ${b}`);
const length = edge => Math.hypot(edge.b.x - edge.a.x, edge.b.y - edge.a.y);

test('10 mm outside allowance expands a 100 × 200 mm rectangle to 120 × 220 mm without changing sewing dimensions', () => {
  const input = piece(), before = structuredClone(input), result = getPatternOutlines(input);
  assert.equal(result.error, null); assert.deepEqual(result.stitch, rect);
  assert.deepEqual(bounds(result.cut), { minX: -10, maxX: 110, minY: -10, maxY: 210 });
  assert.deepEqual(result.stitchEdges.map(length), [100, 200, 100, 200]); assert.deepEqual(input, before);
});
test('included allowance retains a cut boundary and insets the physical stitching edge', () => {
  const result = getPatternOutlines(piece(rect, 'inside', 10));
  assert.equal(result.error, null); assert.deepEqual(result.cut, rect);
  assert.deepEqual(bounds(result.stitch), { minX: 10, maxX: 90, minY: 10, maxY: 190 });
  assert.deepEqual(result.stitchEdges.map(length), [80, 180, 80, 180]);
  assert.deepEqual(result.stitchEdges[0], { a: { x: 10, y: 10 }, b: { x: 90, y: 10 } });
});
test('clockwise outlines offset in the same physical direction and keep original logical edge order', () => {
  const points = [...rect].reverse();
  for (const mode of ['outside', 'inside']) {
    const forward = getPatternOutlines(piece(rect, mode, 7)), reverse = getPatternOutlines(piece(points, mode, 7));
    assert.equal(reverse.error, null); assert.deepEqual(bounds(forward.cut), bounds(reverse.cut)); assert.deepEqual(bounds(forward.stitch), bounds(reverse.stitch));
    if (mode === 'outside') assert.deepEqual(reverse.stitchEdges[0], { a: points[0], b: points[1] });
    else assert.deepEqual(reverse.stitchEdges[0], { a: { x: 7, y: 193 }, b: { x: 93, y: 193 } });
  }
});
test('concave L-shaped panels receive parallel offsets and remain concave', () => {
  const l = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 40 }, { x: 40, y: 40 }, { x: 40, y: 100 }, { x: 0, y: 100 }];
  const out = getPatternOutlines(piece(l, 'outside', 5)), into = getPatternOutlines(piece(l, 'inside', 5));
  assert.equal(out.error, null); assert.equal(into.error, null);
  assert.ok(out.cut.some(p => p.x === 45 && p.y === 45)); assert.ok(into.stitch.some(p => p.x === 35 && p.y === 35));
  assert.deepEqual(bounds(out.cut), { minX: -5, maxX: 105, minY: -5, maxY: 105 });
  assert.deepEqual(bounds(into.stitch), { minX: 5, maxX: 95, minY: 5, maxY: 95 });
});
test('30 mm hem, inherited side seams and zero-width fold are exact per-edge offsets', () => {
  const outside = getPatternOutlines(piece(rect, 'outside', 10, [30, null, null, 0]));
  const inside = getPatternOutlines(piece(rect, 'inside', 10, [30, null, null, 0]));
  assert.equal(outside.error, null); assert.equal(inside.error, null);
  assert.deepEqual(bounds(outside.cut), { minX: 0, maxX: 110, minY: -30, maxY: 210 });
  assert.deepEqual(bounds(inside.stitch), { minX: 0, maxX: 90, minY: 30, maxY: 190 });
  assert.deepEqual(inside.stitchEdges.map(length), [90, 160, 90, 160]);
});
test('collinear source edges retain their IDs and unequal widths create a visible allowance step', () => {
  const points = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  const result = getPatternOutlines(piece(points, 'inside', 10, [10, 20, 10, 10, 10]));
  assert.equal(result.error, null); assert.equal(result.stitchEdges.length, 5);
  assert.deepEqual(result.stitchEdges[0], { a: { x: 10, y: 10 }, b: { x: 50, y: 10 } });
  assert.deepEqual(result.stitchEdges[1], { a: { x: 50, y: 20 }, b: { x: 90, y: 20 } });
  assert.equal(result.stitch.length, 6);
});
test('consecutive and closing duplicate points are handled without renumbering source sewing edges', () => {
  const points = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }, { x: 0, y: 0 }];
  const result = getPatternOutlines(piece(points, 'inside', 10));
  assert.equal(result.error, null); assert.equal(result.stitch.length, 4); assert.equal(result.stitchEdges.length, 6);
  assert.deepEqual(result.stitchEdges.map(length), [80, 0, 180, 80, 180, 0]);
});
test('no allowance and zero widths preserve legacy geometry exactly', () => {
  for (const mode of ['none', 'outside', 'inside']) {
    const result = getPatternOutlines(piece(rect, mode, mode === 'none' ? 10 : 0));
    assert.equal(result.error, null); assert.deepEqual(result.cut, rect); assert.deepEqual(result.stitch, rect);
  }
});
test('insets that collapse a narrow panel fail without returning invented sewing geometry', () => {
  const narrow = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 100 }, { x: 0, y: 100 }];
  for (const width of [10, 11, 40]) {
    const result = getPatternOutlines(piece(narrow, 'inside', width));
    assert.match(result.error, /collapse|cross|narrow/); assert.deepEqual(result.cut, narrow); assert.deepEqual(result.stitch, narrow);
  }
});
test('self-intersections, touching loops, overlapping edges and invalid widths return actionable errors', () => {
  const crossing = [{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 100, y: 0 }, { x: 0, y: 100 }];
  const overlap = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
  const touching = [{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 50, y: 50 }, { x: 0, y: 50 }, { x: 0, y: 0 }, { x: -50, y: 0 }, { x: -50, y: -50 }, { x: 0, y: -50 }];
  for (const points of [crossing, overlap, touching]) assert.match(getPatternOutlines(piece(points)).error, /simple closed/);
  for (const width of [-1, 101, Infinity, NaN]) assert.match(getPatternOutlines(piece(rect, 'outside', width)).error, /between 0 and 100/);
  assert.match(getPatternOutlines(piece(rect, 'outside', 10, [0])).error, /match/);
});
test('acute outer corners bevel rather than producing unbounded mitre spikes', () => {
  const acute = [{ x: 0, y: -10 }, { x: 1000, y: 0 }, { x: 0, y: 10 }];
  const result = getPatternOutlines(piece(acute, 'outside', 10));
  assert.equal(result.error, null); assert.ok(result.cut.length > acute.length);
  const extent = bounds(result.cut); assert.ok(extent.maxX <= 1040); assert.ok(extent.minX >= -40);
  for (const value of result.cut) assert.ok(Number.isFinite(value.x) && Number.isFinite(value.y));
});
test('rotated and translated rectangles preserve perpendicular distance rather than radial scale', () => {
  const angle = 0.62, cos = Math.cos(angle), sin = Math.sin(angle);
  const transformed = rect.map(p => ({ x: p.x * cos - p.y * sin + 341, y: p.x * sin + p.y * cos - 72 }));
  const result = getPatternOutlines(piece(transformed, 'inside', 12));
  assert.equal(result.error, null);
  for (let i = 0; i < transformed.length; i++) {
    const a = transformed[i], b = transformed[(i + 1) % transformed.length], edge = result.stitchEdges[i];
    const normalDistance = Math.abs((b.x - a.x) * (edge.a.y - a.y) - (b.y - a.y) * (edge.a.x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y);
    near(normalDistance, 12); near(length(edge), i % 2 ? 176 : 76);
  }
});
test('cached outlines track changing widths and directly edited source points', () => {
  const input = piece(), first = getPatternOutlines(input); assert.equal(getPatternOutlines(input), first);
  input.seamAllowanceMm = 20; const wider = getPatternOutlines(input); assert.notEqual(wider, first); near(bounds(wider.cut).maxX, 120);
  input.points[1].x = 110; input.points[2].x = 110; const changed = getPatternOutlines(input); near(bounds(changed.cut).maxX, 130);
});
