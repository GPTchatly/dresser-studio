// NEW: Compare the optimized collider with contacts captured before its bounds
// rejection was added. The oracle includes poses, morphs, skin-near points, a
// body-space grid and three clearances; it contains no copied projection code.
// UPDATED (chest fit and arm clearance, 10 December 2026): the bodies of "Smaller relaxed pose" changed, so its
// contacts were captured again from a full-scan copy of the collider (no bounds, grid or box rejection).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mannequin, assets } from './mannequin-harness.mjs';

const baseline = JSON.parse(await readFile(new URL('./fixtures/body-contact-before-broadphase.json', import.meta.url), 'utf8'));
const fields = ['x', 'y', 'z', 'nx', 'ny', 'nz'];

test('capsule bounds preserve all captured body projections and normals across three poses and profiles', () => {
  assert.equal(baseline.profiles.length, 3);
  let queries = 0, hits = 0;
  for (const profile of baseline.profiles) {
    const geometry = mannequin.createMannequinGeometry(assets, profile.settings, profile.pose);
    try {
      const collider = mannequin.buildBodyCollider(geometry);
      const output = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
      for (let index = 0; index < profile.cases.length; index++) {
        const [x, y, z, margin, expected] = profile.cases[index];
        const hit = collider.project(x, y, z, margin, output);
        assert.equal(hit, expected !== null, `${profile.name}: query ${index} changed its collision result`);
        if (hit) {
          hits++;
          for (let dimension = 0; dimension < fields.length; dimension++) {
            assert.ok(Math.abs(output[fields[dimension]] - expected[dimension]) < 1e-10,
              `${profile.name}: query ${index} changed ${fields[dimension]} from ${expected[dimension]} to ${output[fields[dimension]]}`);
          }
        }
        queries++;
      }
    } finally { geometry.dispose(); }
  }
  assert.equal(queries, 10044); assert.equal(hits, 1654);
  console.log(`Body broadphase equivalence: ${queries} captured queries, ${hits} contacts; positions and normals unchanged within 1e-10.`);
});
