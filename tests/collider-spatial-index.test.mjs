// NEW: captured original-collider results exercise conservative spatial pruning,
// including bucket faces, extreme body shapes and the large-margin full scan.
// UPDATED (chest fit, 10 December 2026): the body of "Largest T pose" changed, so its contacts were captured again
// from a full-scan copy of the collider (no bounds, grid or box rejection).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mannequin, assets } from './mannequin-harness.mjs';
const oracle = JSON.parse(await readFile(new URL('./fixtures/body-contact-spatial-bounds.json', import.meta.url), 'utf8'));
const fields = ['x', 'y', 'z', 'nx', 'ny', 'nz'];
test('spatial body bounds preserve contacts at bucket borders, extreme shapes and clearances beyond the index', () => {
  let queries = 0, contacts = 0;
  for (const profile of oracle.profiles) {
    const geometry = mannequin.createMannequinGeometry(assets, profile.settings, profile.pose);
    try {
      const collider = mannequin.buildBodyCollider(geometry);
      const output = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
      for (const [x, y, z, margin, expected] of profile.cases) {
        const hit = collider.project(x, y, z, margin, output);
        assert.equal(hit, expected !== null, `${profile.name}: ${x}, ${y}, ${z}, margin ${margin}`);
        if (hit) {
          contacts++;
          for (let i = 0; i < fields.length; i++) assert.ok(Math.abs(output[fields[i]] - expected[i]) < 1e-10,
            `${profile.name}: ${fields[i]} changed at ${x}, ${y}, ${z}, margin ${margin}`);
        }
        queries++;
      }
    } finally { geometry.dispose(); }
  }
  assert.equal(queries, 3480); assert.equal(contacts, 1903);
  console.log(`Spatial index oracle: ${queries} queries; ${contacts} unchanged contacts across cell borders and margins up to 50 mm.`);
});
