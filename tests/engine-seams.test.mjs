// ONLINE: the hinges across sewn seams and the seam allowance's bending weight,
// against the local CUDA engine's own seam_hinges and seam_allowance_scale on the fixture scenes
// (tests/fixtures/patch-vectors/p1.json, tools/reference/patch-vectors.py).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';

const seams = await import('../.test-build/src/engine/seams.js');
const { makeNedoFixture } = await import('./nedo-fixtures.mjs');
const vectors = JSON.parse(fs.readFileSync(new URL('./fixtures/patch-vectors/p1.json', import.meta.url), 'utf8'));

const bytes = (array) => Buffer.from(array.buffer, array.byteOffset, array.byteLength);
const fingerprint = (scene) => crypto.createHash('sha256').update(bytes(Float32Array.from(scene.rest))).update(bytes(Uint32Array.from(scene.triangles)))
  .update(bytes(Uint32Array.from(scene.stitches))).update(bytes(Float32Array.from(scene.stitchRatios))).digest('hex');
/** The mesh's hinges (edges two faces share), as the reference lists them; the scale depends only on each hinge's edge. */
function meshHinges(triangles) {
  const seen = new Map(), hinges = [];
  for (let t = 0; t < triangles.length; t += 3) {
    const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]];
    for (const [u, v, w] of [[a, b, c], [b, c, a], [c, a, b]]) {
      const key = `${Math.min(u, v)},${Math.max(u, v)}`;
      if (seen.has(key)) hinges.push(seen.get(key), w, Math.min(u, v), Math.max(u, v)); else seen.set(key, w);
    }
  }
  return hinges;
}

test('the constants are the local engine\'s', () => {
  assert.equal(seams.SEAM_ALLOWANCE_WIDTH, vectors.width);
  assert.equal(seams.SEAM_ALLOWANCE_FACTOR, vectors.factor);
  assert.equal(seams.SEAM_BENDING_FACTOR, vectors.seamFactor);
});

// ONLINE (default pattern redraft): "dress-v1" is the dress cut these references were recorded on (tests/nedo-fixtures.mjs).
for (const kind of ['automatic', 'sewn', 'dress-v1', 'tee']) {
  test(`${kind}: the seam hinges and the allowance weights equal the local engine's`, async () => {
    const reference = vectors.scenes[kind];
    const { prepared, geometry } = await makeNedoFixture(kind, 'balanced');
    try {
      const scene = prepared.scene;
      assert.equal(fingerprint(scene), reference.fingerprint, 'the same scene as the reference was computed on');
      const found = seams.seamHinges(scene.triangles, scene.stitches, scene.stitchRatios);
      const list = [];
      for (let h = 0; h < found.length; h += 4) list.push(Array.from(found.subarray(h, h + 4)));
      const sorted = (rows) => rows.map((row) => row.join(',')).sort();
      assert.deepEqual(sorted(list), sorted(reference.seamHinges), 'the same hinges, each the same way round');
      assert.ok(list.length > 0);

      const rest = Float32Array.from(scene.rest);
      const piece = seams.pieceNumbers(rest.length / 3, scene.pieces);
      const hinges = Uint32Array.from([...meshHinges(scene.triangles), ...found]);
      assert.equal(hinges.length / 4, reference.hingeCount);
      const scale = seams.seamAllowanceScale(rest, hinges, scene.stitches, piece);
      const near = new Set(reference.nearEdges);
      const differ = [];
      for (let h = 0; h < scale.length; h++) {
        const edge = `${hinges[h * 4 + 2]},${hinges[h * 4 + 3]}`;
        assert.ok(scale[h] === 1 || scale[h] === seams.SEAM_ALLOWANCE_FACTOR);
        if ((scale[h] !== 1) !== near.has(edge)) differ.push(edge);
      }
      // Only an edge within 10 micrometres of the width may come out the other way (float32 rounding).
      assert.deepEqual(differ.filter((edge) => !(edge in reference.borderline)), [], `differ: ${differ.join(' ')}`);
      assert.ok(differ.length <= Object.keys(reference.borderline).length);

      // The weights the library receives: the allowance on every hinge, and twice that on the seam hinges it appends last.
      const weights = seams.hingeWeights(rest, scene.stitches, piece, list.length)(hinges);
      for (let h = 0; h < weights.length; h++) {
        const seam = h >= weights.length - list.length;
        assert.equal(weights[h], scale[h] * (seam ? seams.SEAM_BENDING_FACTOR : 1));
      }
    } finally {
      geometry.dispose();
    }
  });
}

test('only two boundary edges sewn end to end, point to point, on six different vertices make a seam hinge', () => {
  // Two quads (0-1-2-3 and 4-5-6-7) whose edges 2-3 and 4-5 are sewn point to point.
  const triangles = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7];
  assert.deepEqual(Array.from(seams.seamHinges(triangles, [2, 5, 5, 3, 4, 4], [0, 0])), [0, 6, 2, 3], 'one hinge, found once');
  assert.equal(seams.seamHinges(triangles, [2, 5, 5, 3, 4, 4], [0.5, 0]).length, 0, 'a stitch along a segment is not point to point');
  assert.equal(seams.seamHinges(triangles, [2, 5, 6, 3, 4, 4], [0, 0]).length, 0, 'nor one to a segment of two vertices');
  // An edge sewn onto itself, or to its neighbour (a dart's point), shares vertices: no hinge.
  assert.equal(seams.seamHinges([0, 1, 2], [0, 1, 1], [0]).length, 0);
  assert.equal(seams.seamHinges([0, 1, 2, 2, 3, 0], [1, 3, 3], [0]).length, 0);
});

test('seams too crowded to prepare are refused, where the local engine would work through them (online bound)', () => {
  assert.equal(seams.MAX_SEAM_HINGES_PER_BOUNDARY_EDGE, 1);
  assert.equal(seams.MAX_ALLOWANCE_CHECKS, 4_000_000);
  // Separate triangles whose first corners are all sewn to one another point to point, and their second corners
  // too: every first edge pairs with every other. Six make 15 seam hinges on 18 boundary edges; nine make 36 on 27.
  const crowded = (count) => {
    const triangles = [], stitches = [], ratios = [];
    for (let t = 0; t < count; t++) triangles.push(3 * t, 3 * t + 1, 3 * t + 2);
    for (let i = 0; i < count; i++) for (let j = i + 1; j < count; j++) for (const corner of [0, 1]) { stitches.push(3 * i + corner, 3 * j + corner, 3 * j + corner); ratios.push(0); }
    return [triangles, stitches, ratios];
  };
  assert.equal(seams.seamHinges(...crowded(6)).length / 4, 15);
  assert.throws(() => seams.seamHinges(...crowded(9)),
    { name: 'SceneValidationError', message: 'The seams join more edge pairs than the pattern has edges. Sew each seam once, between two edges.' });
  // The allowance weights stop after a budget of distance checks (real patterns make at most about 14,000).
  const rest = Float32Array.from([0, 0, 0, 0.01, 0, 0, 0, 0.01, 0, 0.01, 0.01, 0]);
  const hinges = Uint32Array.from([2, 3, 0, 1]), piece = new Int32Array(4);
  assert.deepEqual(Array.from(seams.seamAllowanceScale(rest, hinges, [0, 1, 1], piece)), [seams.SEAM_ALLOWANCE_FACTOR]);
  assert.throws(() => seams.seamAllowanceScale(rest, hinges, [0, 1, 1], piece, seams.SEAM_ALLOWANCE_WIDTH, seams.SEAM_ALLOWANCE_FACTOR, 0),
    { name: 'SceneValidationError', message: 'The pattern has too many sewn points close together to prepare its seams. Simplify the seams or use a coarser mesh.' });
});
