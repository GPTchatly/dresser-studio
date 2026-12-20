// NEW (fabric model 2): what each fabric sends to NeDO, and that projects keep their physics choice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);
const { classicBendingRigidity, genericTextile, nedoFabric } = await import('../.test-build/src/physics/fabricPhysics.js');
const { FABRIC_PRESETS } = await import('../.test-build/src/data/templates.js');
const { createProject, parseProject } = await import('../.test-build/src/project/project.js');

const silk = FABRIC_PRESETS.find((preset) => preset.id === 'silk-charmeuse');
const jersey = FABRIC_PRESETS.find((preset) => preset.id === 'jersey-180');

test('classic physics sends weight, stiffness and the fabric\'s own friction', () => {
  assert.deepEqual(nedoFabric(silk, [{ id: 'front', grainDeg: 45 }]), { weightGsm: 82, drapeStiffness: 0.25, friction: 0.35, clothFriction: 0.25 });
  assert.deepEqual(nedoFabric({ ...silk, physics: 'classic' }), { weightGsm: 82, drapeStiffness: 0.25, friction: 0.35, clothFriction: 0.25 });
  // NEW (classic friction): a project's copy of a preset (no textile record of its own) uses the preset's frictions.
  const satin = FABRIC_PRESETS.find((preset) => preset.id === 'satin-emerald');
  const sent = nedoFabric({ ...satin, textile: undefined, baseColor: '#8ca9e8' });
  assert.deepEqual([sent.friction, sent.clothFriction], [0.3, 0.2]);
});

test('woven / knit sends the preset constants and each set grainline', () => {
  const sent = nedoFabric({ ...silk, physics: 'textile' }, [{ id: 'front', grainDeg: 45 }, { id: 'back' }, { id: 'yoke', grainDeg: 0 }]);
  assert.equal(sent.model, 2);
  assert.deepEqual(sent.grain, { front: 45 });
  for (const key of ['shearModulus', 'warpStiffness', 'weftStiffness', 'compression', 'friction', 'clothFriction']) assert.equal(sent[key], silk.textile[key]);
  assert.ok(Math.abs(sent.bendingRigidity / silk.textile.bendingRigidity - 1) < 1e-12);
  const knit = nedoFabric({ ...jersey, physics: 'textile' });
  assert.ok(knit.warpStiffness > 4 * knit.weftStiffness, 'a knit stretches across its grainline');
});

test('the Stiffness slider scales bending as classic physics does, around the preset', () => {
  const softer = nedoFabric({ ...silk, physics: 'textile', drapeStiffness: 0.05 }), stiffer = nedoFabric({ ...silk, physics: 'textile', drapeStiffness: 0.45 });
  const ratio = classicBendingRigidity(0.45) / classicBendingRigidity(0.05);
  assert.ok(Math.abs(stiffer.bendingRigidity / softer.bendingRigidity / ratio - 1) < 1e-9);
  assert.equal(stiffer.warpStiffness, softer.warpStiffness, 'threads do not follow the bending slider');
});

test('a fabric without a record of its own gets a generic woven', () => {
  const custom = { ...silk, id: 'my-fabric', textile: undefined, physics: 'textile', weightGsm: 300, drapeStiffness: 0.5 };
  const sent = nedoFabric(custom);
  assert.deepEqual({ ...sent, grain: undefined }, { ...nedoFabric({ ...custom, textile: genericTextile(custom) }), grain: undefined });
  assert.ok(sent.warpStiffness > 0 && sent.bendingRigidity === classicBendingRigidity(0.5));
});

test('projects keep woven / knit physics; older projects stay classic', () => {
  const project = createProject();
  assert.equal(parseProject(JSON.stringify(project)).fabric.physics, undefined);
  const textile = parseProject(JSON.stringify({ ...project, fabric: { ...project.fabric, physics: 'textile', textile: { kind: 'knit' } } }));
  assert.equal(textile.fabric.physics, 'textile');
  assert.equal(textile.fabric.textile, undefined, 'constants come from the preset, not the file');
  assert.equal(parseProject(JSON.stringify({ ...project, fabric: { ...project.fabric, physics: 'rubber' } })).fabric.physics, undefined);
});
