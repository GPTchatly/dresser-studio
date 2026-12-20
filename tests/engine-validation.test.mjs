// ONLINE: the validation port (src/engine/validation.ts, preflight.ts) against the local
// engine's backend/validation.py. tests/fixtures/validation-parity.json holds what Python returned or refused, word
// for word, for the vectors of backend/tests/test_validation.py and some more; it is written by
// tools/reference/validation-vectors.py (python -I tools/reference/validation-vectors.py ../dresser-studio).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { sampleSourceModule } from './sample-fixture.mjs';

const validation = await sampleSourceModule('../src/engine/validation.ts');
const { initialPreflight } = await sampleSourceModule('../src/engine/preflight.ts');
const fixture = JSON.parse(await readFile(new URL('./fixtures/validation-parity.json', import.meta.url), 'utf8'));

// The recipes and tags of the fixture, expanded exactly as the generator's expand() and encode() spell them.
function grid(columns, rows, z) {
  const positions = [], triangles = [];
  for (let y = 0; y <= rows; y++) for (let x = 0; x <= columns; x++) positions.push(x * 0.01, y * 0.01, z);
  for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
    const a = y * (columns + 1) + x, b = a + 1, c = a + columns + 1, d = c + 1;
    triangles.push(a, b, c, b, d, c);
  }
  return { positions, triangles };
}
const NUMBERS = { NaN, Infinity, '-Infinity': -Infinity };
function decode(value) {
  if (Array.isArray(value)) return value.map(decode);
  if (value && typeof value === 'object') {
    if ('$number' in value) return NUMBERS[value.$number];
    if ('$grid' in value) return grid(...value.$grid).positions;
    if ('$gridTriangles' in value) return grid(value.$gridTriangles[0], value.$gridTriangles[1], 0).triangles;
    if ('$repeat' in value) return new Array(value.$repeat[1]).fill(value.$repeat[0]);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
  }
  return value;
}

function run(entry) {
  const input = decode(entry.input), limits = entry.limits ?? {};
  try {
    if (entry.kind === 'scene') return { result: validation.validateScene(input, { maxClothVertices: limits.maxClothVertices }) };
    if (entry.kind === 'step') return { result: validation.validateStep(input, entry.vertexCount) };
    if (entry.kind === 'motion') return { result: validation.validateMotion(input, entry.bodyVertexCount) };
    const report = initialPreflight(validation.validateScene(input), { maxPairs: limits.maxPairs });
    delete report.seconds;
    return { result: report };
  } catch (error) {
    const answer = { error: error.name, message: error.message };
    if (error.report) { answer.report = { ...error.report }; delete answer.report.seconds; }
    return answer;
  }
}

// Python packs motion data with struct (little-endian float32 and uint16); the port returns typed arrays.
const plain = (value) => ArrayBuffer.isView(value) ? Array.from(value) : Array.isArray(value) ? value.map(plain)
  : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)])) : value;

test('the fixture comes from the local engine and covers every kind', () => {
  assert.match(fixture.source, /backend\/validation\.py/);
  const kinds = Object.groupBy(fixture.cases, (entry) => entry.kind);
  for (const kind of ['scene', 'step', 'motion', 'preflight']) assert.ok(kinds[kind]?.length >= 10, `${kind}: ${kinds[kind]?.length}`);
  assert.ok(fixture.cases.filter((entry) => entry.expect.error).length >= 100);
});

for (const entry of fixture.cases) {
  test(`${entry.kind}: ${entry.name}`, () => {
    const actual = plain(run(entry)), expected = decode(entry.expect);
    if (expected.error) {
      assert.equal(actual.error, expected.error, `refused as ${expected.error}: ${expected.message}; got ${JSON.stringify(actual).slice(0, 300)}`);
      assert.equal(actual.message, expected.message);
      if (expected.report) assert.deepStrictEqual(actual.report, expected.report);
    } else {
      assert.equal(actual.error, undefined, `accepted by Python; refused here with ${actual.message}`);
      assert.deepStrictEqual(actual.result, expected.result);
    }
  });
}

test('a cloth point sewn point to point to more than eight others is refused (the browser\'s own bound)', () => {
  assert.equal(validation.MAX_SEAM_PARTNERS, 8);
  const { positions, triangles } = grid(9, 1, 0);
  const star = (others, ratio = 0) => {
    const stitches = [], stitchRatios = [];
    for (let v = 1; v <= others; v++) { stitches.push(0, v, ratio ? v + 1 : v); stitchRatios.push(ratio); }
    return { protocol: 1, rest: positions, positions, triangles, stitches, stitchRatios, pins: [], pinTargets: [], fabric: { weightGsm: 180, drapeStiffness: 0.4 },
      windStrength: 0, assemblyAnchors: [], assemblyHold: [], body: { positions: [], triangles: [] }, quality: 'balanced' };
  };
  assert.equal(validation.validateScene(star(8)).stitchRatios.length, 8);
  assert.throws(() => validation.validateScene(star(9)),
    { name: 'SceneValidationError', message: 'Cloth point 0 is sewn point to point to more than 8 other points. Sew each seam once, between two edges.' });
  // Stitches along a segment are not point to point and do not count.
  assert.equal(validation.validateScene(star(9, 0.5)).stitchRatios.length, 9);
});
