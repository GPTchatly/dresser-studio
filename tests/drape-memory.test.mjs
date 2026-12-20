// NEW (body sizes stage 2): drape memory. A drape is found only under the exact scene that made it; a remembered drape
// starts a live session with its sewn points together; the memory keeps the most recently used drapes; Drape sizes…
// drapes off screen until NeDO reports settled. No CUDA: the engine is a scripted transport.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);
const { drapeKey, sceneFromDrape, createDrapeMemory, DRAPE_LIMIT } = await import('../.test-build/src/physics/drapeMemory.js');
const { prepareCloth, drapeOffscreen, drapeSizes, findSizeDrapes, findDrapes, disposeFigures } = await import('../.test-build/src/physics/drapeRunner.js');
const { NEDO_DT } = await import('../.test-build/src/physics/nedoProtocol.js');
const { httpTransport } = await import('../.test-build/src/physics/sim/httpTransport.dev.js');
const { ENGINE_IDENTITY } = await import('../.test-build/src/engine/identity.js');
const body = await import('../.test-build/src/mannequin/mannequin.js');
const { parseProject } = await import('../.test-build/src/project/project.js');
const { bodyWithShape, chartShape } = await import('../.test-build/src/project/bodySizes.js');
const assets = body.parseMannequinAssets(JSON.parse(await readFile(new URL('../assets/models/makehuman-female.json', import.meta.url), 'utf8')));
const project = parseProject(await readFile(new URL('../examples/sample-dress.dresser.json', import.meta.url), 'utf8'));

function cloth(overrides = {}) {
  const settings = { ...project.simulation, quality: 'preview', ...overrides.settings };
  const bodySettings = overrides.body ?? project.body, fabric = overrides.fabric ?? project.fabric;
  const geometry = body.createMannequinGeometry(assets, bodySettings, project.pose);
  try {
    return prepareCloth({ pieces: project.pieces, seamLinks: project.seamLinks, fabric, settings, heightCm: bodySettings.measurements.heightCm,
      collider: body.buildBodyCollider(geometry, bodySettings, project.pose), geometry });
  } finally { geometry.dispose(); }
}

test('a drape key belongs to one exact scene', () => {
  const first = cloth(), again = cloth();
  assert.match(first.key, /^[0-9a-f]{16}$/);
  assert.equal(again.key, first.key, 'the same project and body build the same scene and key');
  const others = {
    size: cloth({ body: bodyWithShape(project.body, '38', chartShape('38')) }).key,
    quality: cloth({ settings: { quality: 'balanced' } }).key,
    fabric: cloth({ fabric: { ...project.fabric, weightGsm: project.fabric.weightGsm + 10 } }).key,
    wind: cloth({ settings: { windStrength: 0.2 } }).key,
  };
  for (const [change, key] of Object.entries(others)) assert.notEqual(key, first.key, `${change} changes the key`);
  // One body coordinate, one starting coordinate and one seam are each enough.
  const scene = first.scene;
  const nudged = (edit) => { const copy = structuredClone(scene); edit(copy); return drapeKey(copy); };
  assert.equal(nudged(() => {}), first.key);
  assert.notEqual(nudged((copy) => { copy.body.positions[100] += 1e-4; }), first.key);
  assert.notEqual(nudged((copy) => { copy.positions[7] += 1e-4; }), first.key);
  assert.notEqual(nudged((copy) => { copy.stitches[1] = copy.stitches[4]; }), first.key);
  assert.equal(nudged((copy) => { copy.fabric = JSON.parse(JSON.stringify(copy.fabric)); }), first.key, 'a copied fabric is the same fabric');
});

// ONLINE: the key names the engine build that drapes.
test('a drape remembered under one engine identity is not shown under another', async () => {
  const { scene, key } = cloth();
  assert.equal(key, drapeKey(scene, ENGINE_IDENTITY), 'prepared cloth is keyed with this build\'s engine');
  const variants = {
    commit: ENGINE_IDENTITY.replace(/nedo-web-sim@[0-9a-f]+/, 'nedo-web-sim@0000000'),
    patches: ENGINE_IDENTITY.replace(/patches:[^;]+/, 'patches:P9'),
    weights: ENGINE_IDENTITY.replace(/weights:sha256:[0-9a-f]+/, 'weights:sha256:4abacab7'),
    precision: ENGINE_IDENTITY.replace('precision:fp32', 'precision:f16'),
    source: ENGINE_IDENTITY.replace(/source:sha256:[0-9a-f]+/, `source:sha256:${'0'.repeat(64)}`),
  };
  for (const [change, identity] of Object.entries(variants)) {
    assert.notEqual(identity, ENGINE_IDENTITY, `${change} is part of the identity`);
    assert.equal(identity.split(';').filter((part, i) => part !== ENGINE_IDENTITY.split(';')[i]).length, 1, `the ${change} variant changes one part`);
    assert.notEqual(drapeKey(scene, identity), key, `another ${change} gives another key`);
  }
  const memory = createDrapeMemory(mapBackend());
  await memory.remember({ key: drapeKey(scene, variants.patches), positions: Float32Array.from(scene.positions), simTime: 3, settled: true, size: '40' });
  assert.equal(await memory.find(key), null, 'a drape made by another engine build is not shown');
  await memory.remember({ key, positions: Float32Array.from(scene.positions), simTime: 3, settled: true, size: '40' });
  assert.ok(await memory.find(key), 'this build\'s own drape is');
});

test('a remembered drape starts a live session with its sewn points together and no assembly support', () => {
  const { scene } = cloth();
  assert.ok(scene.stitches.length > 0 && scene.assemblyHold.length > 0);
  // A finished drape: every vertex a little off its start, the two sides of each seam a few hundredths of a millimetre apart.
  const closed = sceneFromDrape(scene, Float32Array.from(scene.positions)).positions;
  const drape = Float32Array.from(closed, (value, index) => value + 0.01 + (index % 7) * 2e-5);
  const live = sceneFromDrape(scene, drape);
  assert.deepEqual(live.assemblyAnchors, []); assert.deepEqual(live.assemblyHold, []);
  for (const field of ['rest', 'triangles', 'stitches', 'stitchRatios', 'pins', 'fabric', 'body', 'quality', 'pieces']) assert.deepEqual(live[field], scene[field], field);
  let largest = 0;
  for (let at = 0; at < scene.stitches.length; at += 3) {
    const a = scene.stitches[at], b = scene.stitches[at + 1];
    for (let axis = 0; axis < 3; axis++) assert.equal(live.positions[a * 3 + axis], live.positions[b * 3 + axis], 'sewn points coincide exactly');
  }
  for (let index = 0; index < drape.length; index++) largest = Math.max(largest, Math.abs(live.positions[index] - drape[index]));
  assert.ok(largest < 1e-4, `the snap moves points by at most the seam gap (${largest})`);
  assert.deepEqual(live.pinTargets, live.pins.flatMap((vertex) => live.positions.slice(vertex * 3, vertex * 3 + 3)));
  assert.throws(() => sceneFromDrape(scene, drape.subarray(3)), /another garment/);
});

function mapBackend() {
  const records = new Map();
  return { records,
    get: async (key) => records.get(key), put: async (drape) => { records.set(drape.key, drape); },
    remove: async (keys) => { for (const key of keys) records.delete(key); },
    list: async () => [...records.values()].map(({ key, usedAt }) => ({ key, usedAt })), clear: async () => records.clear() };
}

test('the memory finds a drape by its key and forgets the least recently used beyond its limit', async () => {
  let clock = 0;
  const backend = mapBackend(), memory = createDrapeMemory(backend, 3, () => ++clock);
  const drape = (key) => ({ key, positions: new Float32Array([0, 1, 2]), simTime: 7.5, settled: true, size: '38' });
  for (const key of ['a', 'b', 'c']) await memory.remember(drape(key));
  assert.equal(await memory.find('missing'), null);
  const found = await memory.find('a');
  assert.deepEqual([...found.positions], [0, 1, 2]); assert.equal(found.simTime, 7.5); assert.equal(found.settled, true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  await memory.remember(drape('d'));
  assert.deepEqual([...backend.records.keys()].sort(), ['a', 'c', 'd'], 'b, the least recently used, went first; a was just used');
  assert.equal(await memory.count(), 3);
  backend.records.set('broken', { key: 'broken', positions: [1, 2, 3], simTime: 1, settled: true });
  assert.equal(await memory.find('broken'), null, 'a record that is not a drape is ignored');
  const failing = createDrapeMemory({ ...backend, get: async () => { throw new Error('blocked'); } });
  assert.equal(await failing.find('a'), null, 'an unreadable memory finds nothing');
  await memory.forget();
  assert.equal(await memory.count(), 0);
});

test('Drape sizes drapes off screen until NeDO reports settled, then releases its session', async () => {
  const prepared = cloth(), vertices = prepared.scene.positions.length / 3, requests = [];
  let steps = 0;
  const reply = (settled) => new Response(JSON.stringify({ positions: prepared.scene.positions, time: steps * NEDO_DT, fixedSteps: steps,
    maxVelocity: 0.01, rmsVelocity: 0.01, settled, sewingFraction: 1 }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const fetcher = async (url, init = {}) => {
    requests.push(`${init.method ?? 'GET'} ${url.replace(/sessions\/[^/]+/, 'sessions/ID')}`);
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    if (url.endsWith('/sessions')) return new Response(JSON.stringify({ engine: 'NeDO', protocol: 1, sessionId: 'session_0123456789abcdef', vertexCount: vertices,
      frame: JSON.parse(await reply(false).text()) }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    steps += JSON.parse(init.body).steps;
    return reply(steps >= 40);
  };
  const times = [];
  const result = await drapeOffscreen(prepared, project.fabric, project.pieces, { transport: httpTransport(fetcher), onProgress: (time) => times.push(time) });
  assert.equal(result.settled, true); assert.equal(result.sewn, true);
  assert.equal(steps, 40, 'stops at the first settled frame');
  assert.ok(Math.abs(result.simTime - 40 * NEDO_DT) < 1e-9);
  assert.equal(result.positions.length, vertices * 3);
  assert.deepEqual(requests.at(-1), 'DELETE /api/nedo/sessions/ID', 'the session is released');
  assert.ok(times.length >= 5);
  // Cancelled: resolves to null and still releases the session.
  const stop = new AbortController(); steps = 0; requests.length = 0;
  const cancelled = await drapeOffscreen(cloth(), project.fabric, project.pieces, { transport: httpTransport(fetcher), signal: stop.signal, onProgress: (time) => { if (time > 0.05) stop.abort(); } });
  assert.equal(cancelled, null);
  assert.ok(steps < 40);
  assert.ok(requests.includes('DELETE /api/nedo/sessions/ID'));
});

test('Drape sizes and Compare sizes use the still-air drape whatever the wind setting', async () => {
  const still = cloth(), windy = { ...project.simulation, quality: 'preview', windStrength: 0.4 };
  assert.notEqual(cloth({ settings: { windStrength: 0.4 } }).key, still.key);
  const asked = [], known = { key: still.key, positions: still.scene.positions, simTime: 11, settled: true, size: '38' };
  const memory = { find: async (key) => { asked.push(key); return key === still.key ? known : null; } };
  const job = { body: () => project.body, pose: project.pose, arrange: () => project.pieces, seamLinks: project.seamLinks,
    fabric: project.fabric, settings: windy, memory, assets };
  const updates = [];
  await drapeSizes({ ...job, sizes: ['38'], signal: new AbortController().signal, onUpdate: (size, update) => updates.push(update) });
  assert.deepEqual(updates.at(-1), { phase: 'done', simTime: 11, settled: true, already: true }, 'the still-air drape is found, not draped again in wind');
  const figures = await findSizeDrapes({ ...job, sizes: ['38'] });
  try { assert.equal(figures[0].drape, known); } finally { for (const figure of figures) figure.geometry.dispose(); }
  assert.deepEqual(asked, [still.key, still.key]);
});

// NEW (multi-pattern): Fit patterns finds the drapes Drape sizes… and the fitting room make, builds one body for patterns
// that share it, and keeps the still-air rule for each figure.
test('a pattern lineup on one avatar builds the body once and looks up the same drapes as sizes', async () => {
  assert.equal(DRAPE_LIMIT, 120, 'room for 24 patterns × 5 sizes');
  const asked = [], memory = { find: async (key) => { asked.push(key); return null; } };
  const windy = { ...project.simulation, quality: 'preview', windStrength: 0.4 };
  const figure = (id, settings) => ({ id, label: id, body: project.body, pose: project.pose, arrange: () => project.pieces, seamLinks: project.seamLinks,
    fabric: project.fabric, settings, size: project.body.size ?? 'custom', pattern: id });
  const figures = await findDrapes([figure('one', windy), figure('two', { ...windy, quality: 'balanced' })], { memory, assets });
  try {
    assert.equal(figures.length, 2);
    assert.equal(figures[0].geometry, figures[1].geometry, 'one body for both patterns');
    assert.notEqual(figures[0].cloth.key, figures[1].cloth.key, 'each pattern has its own drape');
    assert.equal(figures[0].cloth.key, cloth().key, 'still air, whatever the wind setting');
  } finally { disposeFigures(figures); }
  const sizes = await findSizeDrapes({ body: () => project.body, pose: project.pose, arrange: () => project.pieces, seamLinks: project.seamLinks,
    fabric: project.fabric, settings: windy, memory, assets, sizes: [project.body.size ?? '38'] });
  try { assert.equal(asked.at(-1), asked[0], 'the same key as Compare sizes'); } finally { for (const item of sizes) item.geometry.dispose(); }
});
