// NEW (body sizes stage 3): ease. The dress is measured at each ring's height the way the rings measure the body;
// sleeves are left out; across a gap in the dress (an armhole) the measure runs straight across; a dress that covers less
// than 60 % of the way round reads as not covered.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);
const { garmentGirth, measureEase } = await import('../.test-build/src/physics/garmentEase.js');

/** A tube of `segments` facets round a vertical axis at (cx, cz), from y0 to y1, over `turn` of a full circle. */
function tube(radius, { segments = 64, y0 = 0.7, y1 = 1.4, rows = 7, cx = 0, cz = 0, turn = 1 } = {}) {
  const positions = [], indices = [], columns = turn === 1 ? segments : segments + 1;
  for (let row = 0; row <= rows; row++) for (let column = 0; column < columns; column++) {
    const angle = column / segments * Math.PI * 2 * turn;
    positions.push(cx + Math.cos(angle) * radius, y0 + (y1 - y0) * row / rows, cz + Math.sin(angle) * radius);
  }
  for (let row = 0; row < rows; row++) for (let column = 0; column < segments; column++) {
    const next = turn === 1 ? (column + 1) % segments : column + 1;
    const a = row * columns + column, b = row * columns + next, c = a + columns, d = b + columns;
    indices.push(a, b, d, a, d, c);
  }
  return { positions, indices, vertexCount: positions.length / 3 };
}

test('a round dress measures its own circumference, and the ease is that minus the body', () => {
  const dress = tube(0.15);
  const { girth, bridged } = garmentGirth([{ startVertex: 0, vertexCount: dress.vertexCount, indices: dress.indices }], dress.positions, 1.05);
  assert.equal(bridged, 0);
  // 64 flat facets lie at most 0.12 % inside the circle.
  assert.ok(Math.abs(girth - 2 * Math.PI * 0.15) < 2 * Math.PI * 0.15 * 0.002, String(girth));
  const [bust] = measureEase([{ startVertex: 0, vertexCount: dress.vertexCount, indices: dress.indices }], dress.positions, [{ id: 'bustCm', label: 'Bust', y: 1.2, bodyCm: 88 }]);
  assert.ok(Math.abs(bust.easeCm - (bust.garmentCm - 88)) < 1e-9 && Math.abs(bust.garmentCm - 94.25) < 0.2, JSON.stringify(bust));
});

test('sleeves are left out, a ring the dress does not reach reads as not covered, and pieces join round the body', () => {
  const front = tube(0.15, { turn: 0.5 }), back = tube(0.15, { turn: 0.5 });
  // The back half turned to face the other way, after the front in one shared buffer.
  const backPositions = back.positions.map((value, i) => (i % 3 === 1 ? value : -value));
  const sleeve = tube(0.05, { cx: 0.3 }), positions = [...front.positions, ...backPositions, ...sleeve.positions];
  const pieces = [{ startVertex: 0, vertexCount: front.vertexCount, indices: front.indices },
    { startVertex: front.vertexCount, vertexCount: back.vertexCount, indices: back.indices },
    { startVertex: front.vertexCount + back.vertexCount, vertexCount: sleeve.vertexCount, indices: sleeve.indices, limb: true }];
  assert.ok(Math.abs(garmentGirth(pieces, positions, 1.1).girth - 2 * Math.PI * 0.15) < 0.002);
  assert.equal(garmentGirth(pieces.slice(0, 1), positions, 1.1), null);
  const readings = measureEase(pieces, positions, [{ id: 'hipsCm', label: 'Hips', y: 0.6, bodyCm: 96 }]);
  assert.deepEqual(readings, [{ id: 'hipsCm', label: 'Hips', bodyCm: 96, garmentCm: null, easeCm: null, bridged: 0 }]);
});

test('across a gap in the dress the measure runs straight from edge to edge, and says how much of the way round it did', () => {
  // Three quarters of a 15 cm tube: the gap is closed along the same 15 cm radius, so the girth is the whole circle's.
  const dress = tube(0.15, { turn: 0.75 }), piece = [{ startVertex: 0, vertexCount: dress.vertexCount, indices: dress.indices }];
  const measured = garmentGirth(piece, dress.positions, 1.0);
  assert.ok(Math.abs(measured.bridged - 0.25) < 0.02, String(measured.bridged));
  assert.ok(Math.abs(measured.girth - 2 * Math.PI * 0.15) < 2 * Math.PI * 0.15 * 0.002, String(measured.girth));
  const [bust] = measureEase(piece, dress.positions, [{ id: 'bustCm', label: 'Bust', y: 1.0, bodyCm: 80 }]);
  assert.ok(bust.bridged > 0.2 && Math.abs(bust.easeCm - (bust.garmentCm - 80)) < 1e-9);
});
