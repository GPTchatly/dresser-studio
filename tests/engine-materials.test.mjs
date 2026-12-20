// ONLINE: the sim worker's fabric mapping against the local engine's Python answers
// (tests/fixtures/materials-parity.json, written by tools/reference/materials-vectors.py).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as materials from '../.test-build/src/engine/materials.js';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/materials-parity.json', import.meta.url), 'utf8'));
const TOLERANCE = 1e-6;

function close(actual, expected, path) {
  if (typeof expected === 'number') {
    assert.equal(typeof actual, 'number', `${path} is not a number`);
    const scale = Math.max(Math.abs(expected), 1e-300);
    assert.ok(Math.abs(actual - expected) <= TOLERANCE * scale, `${path}: ${actual} differs from Python's ${expected}`);
    return;
  }
  if (expected && typeof expected === 'object') {
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), `${path} has other keys`);
    for (const key of Object.keys(expected)) close(actual[key], expected[key], `${path}.${key}`);
    return;
  }
  assert.equal(actual, expected, path);
}

function check(entry, run) {
  let result, failure;
  try { result = run(); } catch (error) { failure = error; }
  if (entry.expect.error) {
    assert.ok(failure, `${entry.name}: Python refused it (${entry.expect.message}) and the port did not`);
    assert.equal(failure.message, entry.expect.message, entry.name);
    return;
  }
  if (failure) throw new Error(`${entry.name}: the port refused what Python accepted: ${failure.message}`);
  close(result, entry.expect.result, entry.name);
}

test('the constants are the local engine\'s', () => {
  const { constants } = fixture;
  assert.deepEqual({ ...materials.TEXTILE_STRETCH_LIMIT }, constants.TEXTILE_STRETCH_LIMIT);
  assert.equal(materials.TEXTILE_BULK_FRACTION, constants.TEXTILE_BULK_FRACTION);
  assert.equal(materials.HINGE_RIGIDITY_FACTOR, constants.HINGE_RIGIDITY_FACTOR);
  assert.equal(materials.SOFTEST_BENDING_RIGIDITY, constants.SOFTEST_BENDING_RIGIDITY);
  assert.equal(materials.CLASSIC_FRICTION, constants.CLASSIC_FRICTION);
});

test('material mapping equals material_parameters to 1e-6 over the fabric table, refusals word for word', () => {
  assert.ok(fixture.materials.length >= 280);
  for (const entry of fixture.materials) check(entry, () => materials.deriveMaterial(entry.fabric, entry.hinge));
});

test('thread limits equal thread_parameters at every quality, the capped fabrics reported', () => {
  for (const entry of fixture.threads) check(entry, () => materials.threadParameters(entry.fabric, entry.quality));
  const jersey = fixture.threads.find((entry) => entry.name === 'jersey 40 (knit), precise');
  assert.equal(jersey.expect.result.capped, true, 'the 40 g/m² jersey is capped at precise');
  assert.equal(materials.threadParameters(jersey.fabric, 'precise').capped, true);
  const exact = fixture.threads.find((entry) => entry.name === 'threads exactly at the cap, preview');
  assert.equal(materials.threadParameters(exact.fabric, 'preview').capped, false, 'a fabric at the cap is not reported');
});

test('the mean hinge length is the mean of the edges two triangles share', () => {
  for (const entry of fixture.hinges) close(materials.meanHingeLength(entry.rest, entry.triangles), entry.expect, entry.name);
});
