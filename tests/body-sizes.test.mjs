// NEW (body sizes): the size chart, each size's mannequin, the size memory and projects that use a size.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { mannequin, assets, compileSource } from './mannequin-harness.mjs';
register('./offline-loader.mjs', import.meta.url);
const { SIZE_CHART, SIZE_IDS, isSizeId, isExtendedSize, sizeEquivalents, sizeLabel } = await import('../.test-build/src/data/sizeChart.js');
const sizes = await import('../.test-build/src/project/bodySizes.js');
const { createProject, parseProject } = await import('../.test-build/src/project/project.js');
const { sanitizeBodySettings, DEFAULT_BODY_SETTINGS, BODY_CONTROL_RANGES, DEFAULT_MALE_BODY_SETTINGS } = await import('../.test-build/src/types/mannequin.js');

// The DOB 1994 sheet (Europa-Lehrmittel), height group 168 cm: size, bust, underbust, waist, hips, upper arm,
// thigh, crotch height (Schritthöhe), half neck width (Halslochbreite ½), shoulder length (Schulterbreite).
const SHEET = [
  [32, 76, 68, 62, 86, 25.6, 50.2, 81.1, 6.2, 11.9], [34, 80, 71, 65, 90, 26.2, 52.0, 80.7, 6.3, 12.0],
  [36, 84, 74, 68, 94, 26.8, 53.8, 80.3, 6.4, 12.1], [38, 88, 77, 72, 97, 28.0, 55.6, 79.9, 6.5, 12.2],
  [40, 92, 80, 76, 100, 29.2, 57.4, 79.5, 6.6, 12.4], [42, 96, 84, 80, 103, 30.4, 59.2, 79.1, 6.7, 12.6],
  [44, 100, 88, 84, 106, 31.6, 61.0, 78.7, 6.8, 12.8], [46, 104, 92, 88, 109, 32.8, 62.8, 78.3, 6.9, 13.0],
  [48, 110, 98, 94.5, 114, 34.6, 65.0, 77.7, 7.1, 13.2], [50, 116, 104, 101, 119, 36.4, 67.2, 77.1, 7.3, 13.4],
  [52, 122, 110, 107.5, 124, 38.2, 69.4, 76.5, 7.5, 13.6], [54, 128, 116, 114, 129, 40.0, 71.6, 75.9, 7.7, 13.8],
  [56, 134, 122, 120.5, 134, 41.8, 73.8, 75.3, 7.9, 14.0], [58, 140, 128, 127, 139, 43.6, 76.0, 74.7, 8.1, 14.2],
];

test('every chart size carries the sheet values, with the shoulder width derived from the shoulder slope', () => {
  assert.deepEqual(SIZE_CHART.filter(({id}) => !isExtendedSize(id)).map((size) => size.id), SHEET.map(([id]) => String(id)));
  for (const [id, bust, underbust, waist, hips, arm, thigh, crotch, neck, shoulder] of SHEET) {
    const { measurements } = SIZE_CHART.find((size) => size.id === String(id));
    assert.deepEqual({ ...measurements, shoulderWidthCm: undefined }, { heightCm: 168, bustCm: bust, underbustCm: underbust, waistCm: waist, hipsCm: hips, upperArmCm: arm, thighCm: thigh, inseamCm: crotch, shoulderWidthCm: undefined }, `size ${id}`);
    const derived = 2 * (neck + shoulder * Math.cos(20 * Math.PI / 180));
    assert.ok(Math.abs(measurements.shoulderWidthCm - derived) < 0.06, `size ${id}: shoulder ${measurements.shoulderWidthCm}, derived ${derived.toFixed(2)}`);
  }
  assert.equal(sizeLabel('38'), '38 · M/L'); assert.equal(sizeLabel('54'), '54 · XXXL');
  // The sheet's equivalents: 36 = FR 38 = IT 44 = UK 10.
  assert.equal(sizeEquivalents('36'), 'FR 38 · IT 44 · UK 10'); assert.equal(sizeEquivalents('46'), 'IT 54 · UK 20'); assert.equal(sizeEquivalents('54'), 'UK 28');
  assert.ok(isSizeId('40') && isSizeId('32') && isSizeId('58') && isSizeId('28') && isSizeId('68') && !isSizeId('70') && !isSizeId(40) && !isSizeId('custom'));
});

test('every chart size is inside the mannequin ranges, so it is used exactly as charted', () => {
  for (const { id, measurements } of SIZE_CHART) {
    const body = sanitizeBodySettings({ ...DEFAULT_BODY_SETTINGS, measurements, size: id });
    assert.deepEqual(body.measurements, measurements, `size ${id}`);
    assert.equal(body.size, id);
  }
});

test('each size\'s mannequin measures its chart girths within 1 cm, is 168 cm tall, and has its shoulder width', () => {
  for (const { id, measurements } of SIZE_CHART) {
    const geometry = mannequin.createMannequinGeometry(assets, { ...structuredClone(mannequin.DEFAULT_BODY_SETTINGS), measurements }, 'A-pose');
    const measured = mannequin.measureMannequin(geometry), meta = mannequin.getMannequinMetadata(geometry);
    assert.ok(Math.abs((geometry.boundingBox.max.y - geometry.boundingBox.min.y) * 100 - 168) < 0.05, `size ${id}: height`);
    for (const ring of ['bustCm', 'underbustCm', 'waistCm', 'hipsCm']) assert.ok(Math.abs(measured[ring] - measurements[ring]) < 1, `size ${id}: ${ring} wanted ${measurements[ring]}, got ${measured[ring].toFixed(2)}`);
    // The shoulder points: the outermost torso surface (not the arm) at the height of the shoulder joints.
    const position = geometry.attributes.position.array, joint = meta.landmarks['shoulder.L'];
    let left = -Infinity, right = Infinity;
    for (let i = 0; i < position.length / 3; i++) {
      if (Math.abs(position[i * 3 + 1] - joint.y) > 0.02 || meta.armWeights[i] > 0.5) continue;
      left = Math.max(left, position[i * 3]); right = Math.min(right, position[i * 3]);
    }
    const shoulder = (left - right) * 100;
    assert.ok(Math.abs(shoulder - measurements.shoulderWidthCm) < 1.5, `size ${id}: shoulder points ${shoulder.toFixed(2)} cm apart, chart ${measurements.shoulderWidthCm}`);
    assert.ok(geometry.attributes.position.array.every(Number.isFinite));
    geometry.dispose();
  }
});

test('a project keeps its size and your own body; older projects and unknown sizes open as Custom', () => {
  const project = createProject();
  assert.equal(project.body.size, undefined); assert.equal('customBody' in project, false);
  const own = sizes.shapeOf(project.body);
  project.body = sizes.bodyWithShape(project.body, '38', sizes.chartShape('38'));
  project.customBody = own;
  const reopened = parseProject(JSON.stringify(project));
  assert.deepEqual(reopened, project);
  assert.equal(reopened.body.size, '38'); assert.deepEqual(reopened.customBody, own);
  // An older project (no size, no customBody) opens unchanged, as Custom.
  const older = createProject(); older.body.measurements.bustCm = 96;
  const opened = parseProject(JSON.stringify(older));
  assert.deepEqual(opened, older); assert.equal(opened.body.size, undefined);
  // An unknown size keeps the measurements and opens as Custom; a bad customBody is brought into range.
  const odd = parseProject(JSON.stringify({ ...project, body: { ...project.body, size: '999' }, customBody: { measurements: { bustCm: 500 }, breasts: { lift: 7 } } }));
  assert.equal(odd.body.size, undefined); assert.deepEqual(odd.body.measurements, project.body.measurements);
  assert.equal(odd.customBody.measurements.bustCm, BODY_CONTROL_RANGES.bustCm.max); assert.equal(odd.customBody.breasts.lift, 1);
});

test('adjusting a size is remembered in the browser, and going back to its chart values forgets it', () => {
  const stored = new Map(), store = { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value), removeItem: (key) => stored.delete(key) };
  assert.deepEqual(sizes.loadSizeMemory(store), {});
  assert.deepEqual(sizes.sizeShape('40', {}), sizes.chartShape('40'));
  const taller = sizes.chartShape('40'); taller.measurements.heightCm = 175; taller.breasts.projection = 0.3;
  let memory = sizes.rememberSize({}, '40', taller);
  assert.ok(sizes.isAdjusted('40', taller)); assert.deepEqual(memory, { 40: taller });
  assert.ok(sizes.storeSizeMemory(memory, store));
  assert.equal(JSON.parse(stored.get(sizes.SIZE_MEMORY_KEY)).version, 1);
  memory = sizes.loadSizeMemory(store);
  assert.deepEqual(sizes.sizeShape('40', memory), taller);
  assert.deepEqual(sizes.sizeShape('42', memory), sizes.chartShape('42'));
  // Back to chart values: the size is forgotten, and nothing is left stored.
  memory = sizes.rememberSize(memory, '40', sizes.chartShape('40'));
  assert.deepEqual(memory, {}); assert.ok(sizes.storeSizeMemory(memory, store)); assert.equal(stored.has(sizes.SIZE_MEMORY_KEY), false);
  // A damaged store, or a stored size equal to its chart, reads as no adjustments.
  stored.set(sizes.SIZE_MEMORY_KEY, '{"sizes":{"40":'); assert.deepEqual(sizes.loadSizeMemory(store), {});
  stored.set(sizes.SIZE_MEMORY_KEY, JSON.stringify({ version: 1, sizes: { 36: sizes.chartShape('36'), 99: taller } })); assert.deepEqual(sizes.loadSizeMemory(store), {});
});

test('switching size keeps colour and display, and steps run through the chart from smallest to largest', () => {
  const body = { ...structuredClone(DEFAULT_BODY_SETTINGS), color: '#8d5524', showMeasurements: true };
  const sized = sizes.bodyWithShape(body, '44', sizes.chartShape('44'));
  assert.equal(sized.size, '44'); assert.equal(sized.color, '#8d5524'); assert.equal(sized.showMeasurements, true);
  assert.deepEqual(sized.measurements, SIZE_CHART.find((size) => size.id === '44').measurements);
  const custom = sizes.bodyWithShape(sized, undefined, sizes.shapeOf(body));
  assert.equal('size' in custom, false); assert.deepEqual(custom.measurements, body.measurements);
  assert.equal(sizes.stepSize('38', 1, body.measurements), '40'); assert.equal(sizes.stepSize('38', -1, body.measurements), '36');
  assert.equal(sizes.stepSize('68', 1, body.measurements), undefined); assert.equal(sizes.stepSize('28', -1, body.measurements), undefined);
  // From Custom, ◀ ▶ go to the nearest chart size by bust, waist and hips.
  assert.equal(sizes.stepSize(undefined, 1, SIZE_CHART[5].measurements), SIZE_IDS[5]);
  assert.equal(sizes.nearestSize({ ...body.measurements, bustCm: 96, waistCm: 69, hipsCm: 89 }), '36');
});

// NEW (chest fit and arm clearance, 10 December 2026): a bust under about 14 cm over the underbust sank the breasts
// behind the breastbone (size 34: 2.6 cm); wide torsos swallowed the hanging arm.
test('breasts stand in front of the breastbone on every size and on a flat chest, and the bust still measures as asked', () => {
  const breast = assets.weights.get('breast.L');
  const flat = (difference) => ({ ...structuredClone(mannequin.DEFAULT_BODY_SETTINGS).measurements, underbustCm: 78, bustCm: 78 + difference });
  const bodies = [...SIZE_CHART.map(({ id, measurements }) => [`size ${id}`, measurements]), ['2 cm', flat(2)], ['6 cm', flat(6)]];
  for (const [label, measurements] of bodies) {
    const geometry = mannequin.createMannequinGeometry(assets, { ...structuredClone(mannequin.DEFAULT_BODY_SETTINGS), measurements }, 'A-pose');
    const p = geometry.attributes.position.array;
    let apex = -1;
    for (let i = 0; i < p.length / 3; i++) if (breast[i] > 0.5 && (apex < 0 || p[i * 3 + 2] > p[apex * 3 + 2])) apex = i;
    let sternum = -Infinity;
    for (let i = 0; i < p.length / 3; i++) if (Math.abs(p[i * 3]) < 0.01 && Math.abs(p[i * 3 + 1] - p[apex * 3 + 1]) < 0.01) sternum = Math.max(sternum, p[i * 3 + 2]);
    assert.ok(p[apex * 3 + 2] - sternum > 0.005, `${label}: breast ${((p[apex * 3 + 2] - sternum) * 100).toFixed(1)} cm in front of the breastbone`);
    const bust = mannequin.measureMannequin(geometry).bustCm;
    assert.ok(Math.abs(bust - measurements.bustCm) < 1, `${label}: bust wanted ${measurements.bustCm}, got ${bust.toFixed(1)}`);
    geometry.dispose();
  }
});

test('a hanging arm clears the torso below the armpit; the A-pose keeps its 40° arms', async () => {
  const { sampleBodySections } = await compileSource('../src/mannequin/sections.ts');
  const angle = (meta) => Math.atan2(meta.landmarks['elbow.L'].x - meta.landmarks['shoulder.L'].x, meta.landmarks['shoulder.L'].y - meta.landmarks['elbow.L'].y) * 180 / Math.PI;
  for (const [id, pose] of [['34', 'A-pose'], ['54', 'A-pose'], ['46', 'Relaxed'], ['54', 'Relaxed']]) {
    const geometry = mannequin.createMannequinGeometry(assets, { ...structuredClone(mannequin.DEFAULT_BODY_SETTINGS), measurements: SIZE_CHART.find((size) => size.id === id).measurements }, pose);
    const p = geometry.attributes.position.array, meta = mannequin.getMannequinMetadata(geometry), shoulder = meta.landmarks['shoulder.L'], arm = assets.weights.get('arm.L');
    if (pose === 'A-pose') assert.ok(Math.abs(angle(meta) - 40.1) < 0.1, `size ${id}: A-pose arm at ${angle(meta).toFixed(1)}°`);
    const heights = []; for (let y = 0.6; y < shoulder.y; y += 0.01) heights.push(y);
    const sections = sampleBodySections(p, assets.indices, heights, meta.armWeights);
    let deepest = 0;
    for (let i = 0; i < p.length / 3; i++) {
      const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
      if (arm[i] < 0.9 || y >= shoulder.y || y < 0.6 || Math.hypot(x - shoulder.x, y - shoulder.y, z - shoulder.z) < 0.13) continue;
      const section = sections[Math.round((y - 0.6) / 0.01)], k = Math.round(((Math.atan2(z, x) + 2 * Math.PI) % (2 * Math.PI)) / (2 * Math.PI) * 128) % 128;
      deepest = Math.max(deepest, section.radii[k] - Math.hypot(x, z));
    }
    assert.ok(deepest < 0.003, `size ${id} ${pose}: arm ${(deepest * 100).toFixed(1)} cm inside the torso`);
    geometry.dispose();
  }
});

// NEW (size resets): the Avatar panel lists every adjusted size with what changed, each with its own reset, and Reset all.
test('each adjusted size says what changed, and sizes are reset one at a time or all at once', () => {
  const chart38 = sizes.chartShape('38'), chart44 = sizes.chartShape('44');
  let memory = sizes.rememberSize({}, '38', { measurements: { ...chart38.measurements, bustCm: 90 }, breasts: { ...chart38.breasts, lift: 0.3 } });
  memory = sizes.rememberSize(memory, '44', { measurements: { ...chart44.measurements, waistCm: 86.5 }, breasts: chart44.breasts });
  assert.deepEqual(sizes.sizeChanges('38', memory['38']), ['bust 90 (chart 88)', 'breast shape']);
  assert.deepEqual(sizes.sizeChanges('44', memory['44']), ['waist 86.5 (chart 84)']);
  assert.deepEqual(Object.keys(sizes.forgetSizes(memory, ['38'])), ['44'], 'one size reset, the other kept');
  assert.deepEqual(sizes.forgetSizes(memory, Object.keys(memory)), {}, 'all reset');
  assert.deepEqual(Object.keys(memory).sort(), ['38', '44'], 'the memory it was given is unchanged');
});

test('expanded custom ranges produce thin and large bodies for both models', () => {
  const cases = [
    { ...DEFAULT_BODY_SETTINGS, measurements: { heightCm: 164, bustCm: 59, underbustCm: 53, waistCm: 43, hipsCm: 65, shoulderWidthCm: 29, inseamCm: 79, upperArmCm: 15, thighCm: 32 } },
    { ...DEFAULT_BODY_SETTINGS, measurements: { heightCm: 170, bustCm: 202, underbustCm: 182, waistCm: 198, hipsCm: 215, shoulderWidthCm: 50, inseamCm: 72, upperArmCm: 65, thighCm: 110 } },
    { ...DEFAULT_MALE_BODY_SETTINGS, measurements: { heightCm: 185, bustCm: 65, underbustCm: 58, waistCm: 47, hipsCm: 66, shoulderWidthCm: 35, inseamCm: 95, upperArmCm: 18, thighCm: 33 } },
    { ...DEFAULT_MALE_BODY_SETTINGS, measurements: { heightCm: 187, bustCm: 204, underbustCm: 193, waistCm: 205, hipsCm: 216, shoulderWidthCm: 57, inseamCm: 80, upperArmCm: 70, thighCm: 115 } },
  ];
  for (const body of cases) {
    assert.deepEqual(sanitizeBodySettings(body).measurements, body.measurements);
    const geometry = mannequin.createMannequinGeometry(assets, body, 'A-pose');
    const actual = mannequin.measureMannequin(geometry);
    for (const name of ['bustCm', 'underbustCm', 'waistCm', 'hipsCm']) {
      assert.ok(Math.abs(actual[name] - body.measurements[name]) < 4, name + ' measured ' + actual[name] + ' requested ' + body.measurements[name]);
    }
    assert.ok(geometry.attributes.position.array.every(Number.isFinite));
    geometry.dispose();
  }
});
