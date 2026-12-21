import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);
const { fromCentimetres, toCentimetres, formatBodyLength, measurementUnit, loadMeasurementSystem, storeMeasurementSystem, MEASUREMENT_SYSTEM_KEY } = await import('../.test-build/src/data/measurementUnits.js');

test('measurement display and entry use exact inch conversion without altering metric data', () => {
  for (const value of [14, 45, 98.5, 120, 177.8, 240]) {
    assert.ok(Math.abs(toCentimetres(fromCentimetres(value, 'imperial'), 'imperial') - value) < 1e-10);
    assert.equal(toCentimetres(value, 'metric'), value);
  }
  assert.equal(toCentimetres(70, 'imperial'), 177.8);
  assert.equal(formatBodyLength(177.8, 'imperial'), '70');
  assert.equal(formatBodyLength(170, 'imperial'), '66.93');
  assert.equal(measurementUnit('imperial'), 'in');
});

test('measurement system is a persistent browser display preference with metric fallback', () => {
  const values = new Map(), store = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
  assert.equal(loadMeasurementSystem(store), 'metric');
  storeMeasurementSystem('imperial', store);
  assert.equal(loadMeasurementSystem(store), 'imperial');
  assert.equal(values.get(MEASUREMENT_SYSTEM_KEY), 'imperial');
  values.set(MEASUREMENT_SYSTEM_KEY, 'unknown');
  assert.equal(loadMeasurementSystem(store), 'metric');
  const blocked = { getItem: () => { throw Error('blocked'); }, setItem: () => { throw Error('blocked'); } };
  assert.equal(loadMeasurementSystem(blocked), 'metric');
  assert.doesNotThrow(() => storeMeasurementSystem('imperial', blocked));
});
