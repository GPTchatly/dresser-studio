import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);

const mannequin = await import('../.test-build/src/mannequin/mannequin.js');
const { legReliefVertices } = await import('../.test-build/src/physics/bodyProxy.js');
const { fitEyes } = await import('../.test-build/src/appearance/eyes.js');
const { createMotionClip, sampleMotion } = await import('../.test-build/src/motion/motion.js');
const { bodyGeometryKey, switchBodyModel, resetBody } = await import('../.test-build/src/types/mannequin.js');
const { createProject, parseProject } = await import('../.test-build/src/project/project.js');
const read = async file => JSON.parse(await readFile(new URL('../assets/models/' + file, import.meta.url)));
const assets = mannequin.parseMannequinAssets(await read('makehuman-female.json'));
const rig = mannequin.parseMannequinRig(await read('makehuman-female-rig.json'));
const male = mannequin.DEFAULT_MALE_BODY_SETTINGS;

test('model switches preserve separate fits through save, restore and reset', () => {
  const project = createProject();
  const female = { ...project.body, size: '40', color: '#978374', showMeasurements: true,
    breasts: { ...project.body.breasts, lift: 0.4 } };
  const man = switchBodyModel(female, 'male');
  assert.equal(man.size, undefined);
  assert.deepEqual(man.measurements, male.measurements);
  assert.equal(man.color, female.color);
  assert.equal(man.showMeasurements, true);
  man.measurements.heightCm = 183;
  const restored = parseProject(JSON.stringify({ ...project, body: man })).body;
  assert.deepEqual(restored, man);
  const original = switchBodyModel(restored, 'female');
  assert.equal(original.size, female.size);
  assert.deepEqual(original.measurements, female.measurements);
  assert.deepEqual(original.breasts, female.breasts);
  assert.deepEqual(switchBodyModel(original, 'male'), man);
  assert.equal(resetBody(man).model, 'male');
  assert.deepEqual(resetBody(man).measurements, male.measurements);
  assert.deepEqual(parseProject(JSON.stringify(project)).body, project.body);
  const invalid = parseProject(JSON.stringify({ ...project, body: { ...project.body, model: 'unknown' } }));
  assert.deepEqual(invalid.body, project.body);
  assert.notEqual(bodyGeometryKey(male, 'A-pose'), bodyGeometryKey({ ...male, model: 'female' }, 'A-pose'));
});

test('male fitting uses a distinct rest mesh, measured chest, matching eyes and the shared rig', () => {
  const shape = mannequin.assetsForBody(assets, 'male');
  assert.notDeepEqual(shape.positions, assets.positions);
  assert.equal(shape.indices, assets.indices);
  assert.ok(!shape.weights.has('breast.L'));
  for (const pose of ['A-pose', 'T-pose', 'Relaxed']) {
    const geometry = mannequin.createMannequinGeometry(assets, male, pose);
    const fitted = mannequin.fitMannequinRig(rig, geometry);
    assert.equal(fitted.model, 'male');
    assert.equal(fitted.bindPositions.length, 3 * rig.vertexCount);
    const measurements = mannequin.measureMannequin(geometry);
    for (const key of ['bustCm', 'underbustCm', 'waistCm', 'hipsCm'])
      assert.ok(Math.abs(measurements[key] - male.measurements[key]) < 0.6, pose + ' ' + key);
    assert.equal(fitEyes(fitted.bindPositions, shape).length, 2);
    assert.ok(Math.abs(geometry.boundingBox.max.y - 1.78) < 0.001);
    geometry.dispose();
  }
});

test('male walk lands heel first on separate tracks and keeps the loaded heel near the ground', () => {
  const geometry = mannequin.createMannequinGeometry(assets, male);
  const fitted = mannequin.fitMannequinRig(rig, geometry);
  const walk = createMotionClip('walk', fitted);
  const thighs = legReliefVertices(geometry);
  for (const [clip, clearance] of [[walk, 0.003], [createMotionClip('walk', fitted, { trousers: true }), 0.01]]) {
    const standing = mannequin.skinMannequin(fitted, clip.pose(clip.start));
    const gap = Math.min(...thighs.left.map(i => standing[i * 3])) - Math.max(...thighs.right.map(i => standing[i * 3]));
    assert.ok(gap > clearance, 'visible inner thighs in the starting stance ' + gap);
  }
  const index = name => rig.bones.findIndex(bone => bone.name === name);
  const sole = [];
  for (let i = 0; i < rig.vertexCount; i++) {
    if (fitted.bindPositions[i * 3] < 0 && fitted.bindPositions[i * 3 + 1] < 0.04) sole.push(i);
  }
  const back = Math.min(...sole.map(i => fitted.bindPositions[i * 3 + 2]));
  const heels = sole.filter(i => fitted.bindPositions[i * 3 + 2] < back + 0.04);
  const toes = sole.filter(i => fitted.bindPositions[i * 3 + 2] > back + 0.175);
  let heelStrikes = 0, loaded = 0, flat = 0, highest = 0, airborne = false, previous, slide = 0;
  for (let frame = 0; frame <= (walk.duration - walk.start) * 60; frame++) {
    const pose = walk.pose(walk.start + frame / 60);
    const world = mannequin.poseRig(fitted, pose);
    const at = name => world[index(name)].elements;
    assert.ok(at('foot.L')[12] > 0.06 && at('foot.R')[12] < -0.06, 'neither ankle crosses to the centre line');
    assert.ok(Math.abs(at('upperleg01.L')[13] - at('upperleg01.R')[13]) < 0.01, 'restrained hip tilt');
    const body = mannequin.skinMannequin(fitted, pose);
    const lowest = list => Math.min(...list.map(i => body[i * 3 + 1]));
    const heel = lowest(heels), toe = lowest(toes), floor = lowest(sole);
    assert.ok(floor > -0.001);
    highest = Math.max(highest, heel);
    if (airborne && floor < 0.003 && heel < 0.003 && toe > 0.01) heelStrikes++;
    airborne = floor >= 0.003;
    if (!airborne) {
      loaded++;
      if (heel < 0.003) flat++;
      if (previous) for (const i of sole) {
        const j = i * 3;
        if (previous[j + 1] < 0.003 && body[j + 1] < 0.003)
          slide = Math.max(slide, Math.hypot(body[j] - previous[j], body[j + 2] - previous[j + 2]));
      }
    }
    previous = body;
  }
  assert.equal(heelStrikes, 4);
  assert.ok(flat > loaded * 0.65, 'heel stays down during most of support');
  assert.ok(highest > 0.06 && highest < 0.13, 'brief push-off with low heel lift');
  assert.ok(slide < 0.002, 'contact travel per frame ' + slide);
  const sample = sampleMotion(fitted, walk);
  assert.equal(sample.steps, Math.round(300 * walk.duration));
  assert.ok(sample.matrices.every(Number.isFinite));
  const draped = mannequin.skinMannequin(fitted, walk.pose(0));
  assert.ok(draped.every((v, i) => Math.abs(v - fitted.bindPositions[i]) < 1e-6));
  geometry.dispose();
});
