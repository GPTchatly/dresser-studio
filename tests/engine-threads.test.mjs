// ONLINE: the per-triangle thread data the engine gives the library's thread pass,
// against the local CUDA engine's own _grain_per_face and thread_directions on the fixture scenes with a grainline
// per piece (tests/fixtures/patch-vectors/p2.json, tools/reference/warp-vectors.py in the NeDO container).
// scripts/check-patches.mjs runs the thread pass on this data against the engine's FibreEnergy gradient.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';

const threads = await import('../.test-build/src/engine/threads.js');
const { makeNedoFixture } = await import('./nedo-fixtures.mjs');
const vectors = JSON.parse(fs.readFileSync(new URL('./fixtures/patch-vectors/p2.json', import.meta.url), 'utf8'));

const bytes = (array) => Buffer.from(array.buffer, array.byteOffset, array.byteLength);
const fingerprint = (scene) => crypto.createHash('sha256').update(bytes(Float32Array.from(scene.rest))).update(bytes(Uint32Array.from(scene.triangles)))
  .update(bytes(Uint32Array.from(scene.stitches))).update(bytes(Float32Array.from(scene.stitchRatios))).digest('hex');

for (const kind of Object.keys(vectors.scenes)) {
  test(`${kind}: each triangle's grainline and thread data equal the local engine's`, async () => {
    const reference = vectors.scenes[kind];
    const { prepared, geometry } = await makeNedoFixture(kind, 'balanced');
    try {
      const scene = prepared.scene;
      assert.equal(fingerprint(scene), reference.fingerprint, 'the same scene as the reference was computed on');
      const grain = threads.grainPerFace(scene.triangles, scene.pieces, reference.grain);
      assert.deepEqual(Array.from(grain), reference.grainPerFace, '_grain_per_face');
      assert.ok(new Set(reference.grainPerFace).size >= 2, 'the scene has more than one grainline');
      const faces = threads.threadFaces(Float32Array.from(scene.rest), scene.triangles, grain);
      assert.equal(faces.length, (scene.triangles.length / 3) * 9);
      assert.deepEqual(Array.from(faces.subarray(0, reference.facesSample.length)), reference.facesSample);
      assert.equal(crypto.createHash('sha256').update(bytes(faces)).digest('hex'), reference.facesSha256, 'thread_directions, bit for bit');
    } finally {
      geometry.dispose();
    }
  });
}

test('a triangle with no area in the pattern plane carries no threads; a piece with no grain keeps the pattern\'s +y', () => {
  const rest = Float32Array.from([0, 0, 0, 1, 0, 0, 2, 0, 0, 0, 1, 0]);
  const triangles = [0, 1, 2, 0, 1, 3];
  const grain = threads.grainPerFace(triangles, [{ id: 'a', startVertex: 0, vertexCount: 4 }], {});
  assert.deepEqual(Array.from(grain), [0, 0]);
  const faces = threads.threadFaces(rest, triangles, grain);
  assert.equal(faces[8], 0, 'a collinear triangle has area 0');
  assert.equal(faces[17], 0.5);
  assert.deepEqual(Array.from(faces.subarray(13, 17)), [-0, 1, 1, 0], 'warp along +y, weft along +x');
});
