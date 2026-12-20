// NEW (body sizes stage 3): the stretch map. Stretch is measured against each piece's cut, read back exactly for a
// known stretch whatever the cloth's position in the room, and cloth pressed shorter than its cut reads as zero.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);
const { triangleStretch, measureStretch, stretchColor, STRETCH_STOPS } = await import('../.test-build/src/physics/clothStretch.js');

// A 0.2 × 0.1 m rectangle cut in two triangles, flat in its own plane.
const cut = [0, 0, 0, 0.2, 0, 0, 0.2, 0.1, 0, 0, 0.1, 0];
const indices = [0, 1, 2, 0, 2, 3];
/** The cut, scaled by sx along its length and sy across, turned about Y and moved into the room. */
function worn(sx, sy, angle = 0.7, offset = [0.3, 1.2, -0.1]) {
  const out = [];
  for (let v = 0; v < 4; v++) {
    const x = cut[v * 3] * sx, y = cut[v * 3 + 1] * sy;
    out.push(Math.cos(angle) * x + offset[0], y + offset[1], -Math.sin(angle) * x + offset[2]);
  }
  return out;
}

test('a known stretch reads back exactly, wherever the cloth is in the room', () => {
  for (const [sx, sy, expected] of [[1, 1, 1], [1.1, 1, 1.1], [1, 1.04, 1.04], [1.02, 1.06, 1.06]]) {
    const now = worn(sx, sy);
    assert.ok(Math.abs(triangleStretch(cut, 0, 1, 2, now, 0, 1, 2) - expected) < 1e-9, `${sx} × ${sy}`);
    assert.ok(Math.abs(triangleStretch(cut, 0, 2, 3, now, 0, 2, 3) - expected) < 1e-9, `${sx} × ${sy}`);
  }
  // A shear lengthens the diagonal: the largest principal stretch of [[1, k], [0, 1]] is (k + √(k² + 4)) / 2.
  const k = 0.1, sheared = cut.map((value, i) => (i % 3 === 0 ? value + k * cut[i + 1] : value));
  assert.ok(Math.abs(triangleStretch(cut, 0, 1, 2, sheared, 0, 1, 2) - (k + Math.sqrt(k * k + 4)) / 2) < 1e-9);
});

test('every vertex of an evenly stretched piece reads the same percent; folds and compression read zero', () => {
  const piece = { startVertex: 2, vertexCount: 4, indices, materialPositions: Float32Array.from(cut) };
  // Two vertices of another piece come first in the shared buffer.
  const stretched = [9, 9, 9, 9, 9, 9, ...worn(1.05, 1)];
  const measure = measureStretch([piece], stretched);
  for (const value of measure.vertexPercent[0]) assert.ok(Math.abs(value - 5) < 1e-3, String(value));
  assert.ok(Math.abs(measure.maxPercent - 5) < 1e-3);
  const pressed = measureStretch([piece], [9, 9, 9, 9, 9, 9, ...worn(0.8, 0.9)]);
  assert.deepEqual([...pressed.vertexPercent[0]], [0, 0, 0, 0]);
  // Tilted out of its plane: every edge keeps its length, so nothing is stretched.
  const tilted = [9, 9, 9, 9, 9, 9, 0, 0, 0, 0.2, 0, 0, 0.2, 0.1 * Math.cos(1.2), 0.1 * Math.sin(1.2), 0, 0.1 * Math.cos(1.2), 0.1 * Math.sin(1.2)];
  assert.ok(measureStretch([piece], tilted).maxPercent < 1e-3);
});

test('the colour scale is neutral up to its first stop and runs through each stop', () => {
  const out = new Float32Array(3), colour = (percent) => (stretchColor(percent, out, 0), [...out]);
  const close = (a, b) => a.every((value, i) => Math.abs(value - b[i]) < 1e-6);
  for (const stop of STRETCH_STOPS) assert.ok(close(colour(stop.percent), stop.color), `${stop.percent}%`);
  assert.ok(close(colour(0.5), STRETCH_STOPS[0].color));
  assert.ok(close(colour(40), STRETCH_STOPS[STRETCH_STOPS.length - 1].color));
  const mid = colour(4.5), low = STRETCH_STOPS[2].color, high = STRETCH_STOPS[3].color;
  assert.ok(close(mid, low.map((value, i) => (value + high[i]) / 2)));
});
