// NEW: check real asset integrity, visible morphs, cm calibration and collision coherence.
import assert from 'node:assert/strict';
import test from 'node:test';
import { mannequin, assets } from './mannequin-harness.mjs';

const settings = () => structuredClone(mannequin.DEFAULT_BODY_SETTINGS);
const ringNames = ['bustCm', 'underbustCm', 'waistCm', 'hipsCm'];

test('the redistributed mesh is the authored CC0 adult female, with connected anatomical topology', () => {
  assert.equal(assets.positions.length / 3, 13524);
  assert.equal(assets.indices.length / 3, 27036);
  assert.equal(assets.sourceCommit, 'a8bc2d54ff0ac92e78ff71431b1023eda42bf482');
  assert.ok(assets.morphs.size >= 22);
  assert.ok(assets.positions.every(Number.isFinite));
  assert.ok(assets.indices.every((index) => index < assets.positions.length / 3));
});

test('height, bust, underbust, waist and hips match the requested physical dimensions', () => {
  const profiles = [settings(), settings(), settings()];
  Object.assign(profiles[1].measurements, { heightCm: 155, bustCm: 80, underbustCm: 68, waistCm: 61, hipsCm: 86, inseamCm: 69 });
  Object.assign(profiles[2].measurements, { heightCm: 185, bustCm: 120, underbustCm: 99, waistCm: 110, hipsCm: 130, inseamCm: 88 });
  for (const profile of profiles) {
    const before = performance.now();
    const geometry = mannequin.createMannequinGeometry(assets, profile, 'A-pose');
    const measured = mannequin.measureMannequin(geometry);
    const height = geometry.boundingBox.max.y - geometry.boundingBox.min.y;
    assert.ok(Math.abs(height * 100 - profile.measurements.heightCm) < 0.02);
    for (const name of ringNames) assert.ok(Math.abs(measured[name] - profile.measurements[name]) < 1.0, `${name}: wanted ${profile.measurements[name]} cm, got ${measured[name]} cm`);
    assert.ok(geometry.attributes.position.array.every(Number.isFinite));
    console.log(`Body ${profile.measurements.heightCm} cm generated in ${(performance.now() - before).toFixed(1)} ms; rings: ${ringNames.map((name) => `${name}=${measured[name].toFixed(2)}`).join(', ')}.`);
    geometry.dispose();
  }
});

test('all five breast form controls change the mesh while keeping its topology', () => {
  const base = mannequin.createMannequinGeometry(assets, settings());
  for (const control of ['fullness', 'projection', 'lift', 'spacing', 'firmness']) {
    const changed = settings();
    changed.breasts[control] = control === 'firmness' ? 1 : 0.85;
    const geometry = mannequin.createMannequinGeometry(assets, changed);
    const a = base.attributes.position.array, b = geometry.attributes.position.array;
    let maximum = 0;
    for (let i = 0; i < a.length; i++) maximum = Math.max(maximum, Math.abs(a[i] - b[i]));
    assert.ok(maximum > 0.002, `${control} had no visible effect (${maximum} m)`);
    assert.equal(geometry.index.count, base.index.count);
    assert.ok(b.every(Number.isFinite));
    geometry.dispose();
  }
  base.dispose();
});

test('source skin weights produce distinct A, T and relaxed arm positions', () => {
  const a = mannequin.createMannequinGeometry(assets, settings(), 'A-pose');
  const t = mannequin.createMannequinGeometry(assets, settings(), 'T-pose');
  const relaxed = mannequin.createMannequinGeometry(assets, settings(), 'Relaxed');
  assert.ok(t.boundingBox.max.x > a.boundingBox.max.x + 0.08);
  assert.ok(relaxed.boundingBox.max.x < a.boundingBox.max.x - 0.08);
  assert.equal(a.index.count, t.index.count);
  for (const geometry of [a, t, relaxed]) {
    assert.ok(geometry.attributes.position.array.every(Number.isFinite));
    geometry.dispose();
  }
});

test('the collider follows breast shape and returns finite outward contact normals', () => {
  const small = settings(), large = settings();
  small.measurements.bustCm = 82; small.measurements.underbustCm = 76;
  large.measurements.bustCm = 112; large.measurements.underbustCm = 76;
  large.breasts.projection = 0.7;
  const geometries = [small, large].map((profile) => mannequin.createMannequinGeometry(assets, profile));
  const contacts = [];
  for (const geometry of geometries) {
    const before = performance.now();
    const collider = mannequin.buildBodyCollider(geometry);
    const guide = mannequin.getBodyMeasurementGuides(geometry).find((candidate) => candidate.id === 'bustCm');
    const y = guide.points[0].y;
    const contact = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
    assert.equal(collider.project(0.08, y, 0.10, 0.004, contact), true);
    assert.ok(Math.abs(Math.hypot(contact.nx, contact.ny, contact.nz) - 1) < 1e-6);
    assert.ok(contact.nz > 0.3);
    contacts.push({ ...contact });
    assert.equal(collider.project(3, 1, 3, 0.004, contact), false);
    const buildTime = performance.now() - before;
    const queryStart = performance.now();
    for (let i = 0; i < 10000; i++) collider.project(Math.sin(i) * 0.2, 0.8 + (i % 80) * 0.007, Math.cos(i) * 0.2, 0.004, contact);
    console.log(`Collider built in ${buildTime.toFixed(1)} ms; 10k queries ${(performance.now() - queryStart).toFixed(1)} ms.`);
  }
  assert.ok(contacts[1].z > contacts[0].z + 0.02, 'larger bust did not change the collision boundary');
  geometries.forEach((geometry) => geometry.dispose());
});
