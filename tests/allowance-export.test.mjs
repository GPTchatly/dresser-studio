// NEW: read actual exported SVG XML and verify physical boundaries, units and persisted metadata.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire, register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);
const require = createRequire(import.meta.url);
const { xml2js } = require('./import/vendor/node_modules/xml-js');
const { exportPatternSvg, edgeLength, seamMismatch } = await import('../.test-build/src/project/patternGeometry.js');
const { validatePiece } = await import('../.test-build/src/project/project.js');
const rectangle = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }];
function panel(mode, overrides, id = 'panel') {
  return validatePiece({ id, name: 'Test panel', side: 'front', points: rectangle, seamAllowanceMode: mode, seamAllowanceMm: 10, seamAllowanceOverridesMm: overrides }, 0);
}
function readSvg(pieces) {
  const xml = exportPatternSvg(pieces), document = xml2js(xml, { compact: false });
  const root = document.elements.find(element => element.type === 'element' && element.name === 'svg');
  assert.ok(root, 'export must be valid SVG XML');
  const groups = root.elements.filter(element => element.type === 'element' && element.name === 'g' && element.attributes?.id);
  return { xml, root, groups };
}
function line(group, kind) {
  const path = group.elements.find(element => element.name === 'path' && element.attributes?.['data-line'] === kind);
  if (!path) return null;
  const numbers = path.attributes.d.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:e[-+]?\d+)?/gi).map(Number);
  assert.equal(numbers.length % 2, 0);
  const points = Array.from({ length: numbers.length / 2 }, (_, index) => ({ x: numbers[index * 2], y: numbers[index * 2 + 1] }));
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  return { width: maxX - minX, height: maxY - minY, minX, maxX, minY, maxY, points, attributes: path.attributes };
}
function metadata(group) {
  const element = group.elements.find(element => element.name === 'metadata');
  return JSON.parse(element.elements.filter(child => child.type === 'text').map(child => child.text).join(''));
}

test('1:1 SVG exports the real 120 × 220 mm cutting line around a 100 × 200 mm finished panel', () => {
  const { root, groups } = readSvg([panel('outside')]);
  const cut = line(groups[0], 'cut'), stitch = line(groups[0], 'stitch');
  assert.equal(cut.width, 120); assert.equal(cut.height, 220);
  assert.equal(stitch.width, 100); assert.equal(stitch.height, 200);
  assert.equal(stitch.minX - cut.minX, 10); assert.equal(stitch.minY - cut.minY, 10);
  const box = root.attributes.viewBox.split(' ').map(Number);
  assert.equal(root.attributes.width, `${box[2]}mm`); assert.equal(root.attributes.height, `${box[3]}mm`);
  assert.ok(stitch.attributes['stroke-dasharray']); assert.equal(cut.attributes['stroke-dasharray'], undefined);
  const scaleGroup = root.elements.find(element => element.name === 'g' && element.attributes?.transform);
  const square = scaleGroup.elements.find(element => element.name === 'rect');
  assert.equal(square.attributes.width, '50'); assert.equal(square.attributes.height, '50');
});
test('an imported cut outline is exported unchanged and carries its 80 × 180 mm inset sewing line', () => {
  const { groups } = readSvg([panel('inside')]);
  const cut = line(groups[0], 'cut'), stitch = line(groups[0], 'stitch');
  assert.equal(cut.width, 100); assert.equal(cut.height, 200);
  assert.equal(stitch.width, 80); assert.equal(stitch.height, 180);
  assert.equal(stitch.minX - cut.minX, 10); assert.equal(stitch.minY - cut.minY, 10);
  assert.equal(metadata(groups[0]).seamAllowanceMode, 'inside');
});
test('SVG preserves custom hem and fold widths geometrically and in parseable edge metadata', () => {
  const { groups } = readSvg([panel('outside', [30, null, null, 0])]);
  const cut = line(groups[0], 'cut'), stitch = line(groups[0], 'stitch');
  assert.equal(cut.width, 110); assert.equal(cut.height, 240);
  assert.equal(stitch.width, 100); assert.equal(stitch.height, 200);
  assert.equal(cut.minX, stitch.minX, 'zero fold allowance keeps the left cutting and stitching edges together');
  assert.equal(cut.maxY - stitch.maxY, 30, 'source bottom edge remains a 30 mm hem after SVG Y-axis inversion');
  assert.deepEqual(metadata(groups[0]), { seamAllowanceMode: 'outside', defaultWidthMm: 10, edgeWidthsMm: [30, 10, 10, 0] });
});
test('legacy no-allowance output contains only the unchanged cutting boundary', () => {
  const { groups } = readSvg([panel('none', [30, null, null, 0])]);
  const cut = line(groups[0], 'cut');
  assert.equal(cut.width, 100); assert.equal(cut.height, 200); assert.equal(line(groups[0], 'stitch'), null);
  assert.deepEqual(metadata(groups[0]).edgeWidthsMm, [0, 0, 0, 0]);
});
test('export refuses invalid offsets instead of exporting the original outline under an allowance label', () => {
  const invalid = { ...panel('outside'), seamAllowanceMode: 'inside', points: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 100 }, { x: 0, y: 100 }] };
  assert.throws(() => exportPatternSvg([invalid]), /Test panel:.*collapse|Test panel:.*narrow/);
});
test('multi-panel SVG placement reserves space for the actual cutting outline', () => {
  const { groups } = readSvg([panel('outside', [30, null, null, 0], 'hem'), panel('outside', undefined, 'next')]);
  const left = line(groups[0], 'cut'), right = line(groups[1], 'cut');
  assert.equal(right.minX - left.maxX, 35);
  assert.equal(left.width, 110); assert.equal(right.width, 120);
});
test('sewing length comparisons use finished stitch lines rather than matching raw cutting lengths', () => {
  const outside = panel('outside', undefined, 'outside'), inside = panel('inside', undefined, 'inside');
  assert.equal(edgeLength(outside, 0), 100); assert.equal(edgeLength(inside, 0), 80);
  assert.equal(seamMismatch({ id: 'link', fromPieceId: outside.id, toPieceId: inside.id, fromEdge: 0, toEdge: 0, color: '#000000' }, [outside, inside]), 20);
});
