// ONLINE: the five bounds on files a stranger can open. Each over-limit file is refused with
// a message that names the limit, quickly; the largest allowed file of each kind still opens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { samplePreview, sampleSourceModule } from './sample-fixture.mjs';
const { checkImage, readImageHeader, IMAGE_MAX_BYTES, IMAGE_MAX_SIDE_PX } = await sampleSourceModule('../src/fabric/imageHeader.ts');
const { restoreEmbeddedImages } = await sampleSourceModule('../src/fabric/printImages.ts');
const { parseSvg, SVG_MAX_PATH_COORDINATES } = await sampleSourceModule('../src/import/svg.ts');
const { nestContours } = await sampleSourceModule('../src/import/geometry.ts');
const { MAX_HOLE_POINTS_PER_PIECE, MAX_HOLE_CHECKS_PER_PIECE, MAX_HOLE_CHECKS_PER_PROJECT, holeCheckCost, MAX_OUTLINE_CHECKS_PER_PIECE, MAX_OUTLINE_CHECKS_PER_PROJECT } = await sampleSourceModule('../src/project/pieceLoops.ts');
const { AUTOSAVE_KEY, createProject, parseProject, MAX_SEWING_CHECKS_PER_PROJECT, sewingCheckCost } = await sampleSourceModule('../src/project/project.ts');
const ws = await sampleSourceModule('../src/project/workspace.ts');

const { MAX_IMAGE_PX, MAX_DECODED_IMAGES } = await sampleSourceModule('../src/fabric/printImages.ts');
const { MAX_PDF_IMAGE_PIXELS, MAX_PDF_PAGE_PATH_POINTS } = await sampleSourceModule('../src/import/types.ts');
const { NESTING_MAX_CHECKS } = await sampleSourceModule('../src/import/geometry.ts');
// The full suite runs test files in parallel, so wall-clock bounds are generous: they catch a return of the old work,
// which took 15 s to over a minute on these inputs; the counted budgets are asserted exactly.
const SLOW_MS = 10_000;
// ONLINE (Stage 6 review): the bounds added for findings F1 to F7.
const { MAX_FORMULA_STEPS, FORMULA_TRY_STEPS, evaluateExpression } = await sampleSourceModule('../src/import/expression.ts');
const { parseMeasurements, parseNativePattern, MAX_POINT_NAME_LENGTH, MAX_LINE_VARIABLES } = await sampleSourceModule('../src/import/native.ts');
const { attachNotches, MAX_NOTCH_STROKES, MAX_NOTCH_CHECKS } = await sampleSourceModule('../src/import/notches.ts');
const { decodeScaled } = await sampleSourceModule('../src/fabric/imageHeader.ts');
const { sanitizePrint } = await sampleSourceModule('../src/fabric/prints.ts');

test('the bounds in the code are the ones recorded in limits/hobby.json', async () => {
  const { openedFiles } = JSON.parse(await readFile(new URL('../limits/hobby.json', import.meta.url), 'utf8'));
  assert.deepEqual({
    imageMaxBytes: IMAGE_MAX_BYTES, imageMaxSidePx: IMAGE_MAX_SIDE_PX, imageDecodeMaxSidePx: MAX_IMAGE_PX, pdfMaxImagePixels: MAX_PDF_IMAGE_PIXELS,
    svgMaxPathCoordinates: SVG_MAX_PATH_COORDINATES, nestingMaxChecks: NESTING_MAX_CHECKS, holeMaxPointsPerPiece: MAX_HOLE_POINTS_PER_PIECE,
    holeChecksPerPiece: MAX_HOLE_CHECKS_PER_PIECE, holeChecksPerProject: MAX_HOLE_CHECKS_PER_PROJECT,
    outlineChecksPerPiece: MAX_OUTLINE_CHECKS_PER_PIECE, outlineChecksPerProject: MAX_OUTLINE_CHECKS_PER_PROJECT, sewingChecksPerProject: MAX_SEWING_CHECKS_PER_PROJECT,
    formulaStepsPerFile: MAX_FORMULA_STEPS, formulaTrySteps: FORMULA_TRY_STEPS, pointNameMaxChars: MAX_POINT_NAME_LENGTH, lineVariablesMax: MAX_LINE_VARIABLES,
    notchMaxStrokes: MAX_NOTCH_STROKES, notchMaxChecks: MAX_NOTCH_CHECKS, pdfPagePathPoints: MAX_PDF_PAGE_PATH_POINTS, decodedImagesKept: MAX_DECODED_IMAGES,
  }, {
    imageMaxBytes: openedFiles.imageMaxBytes, imageMaxSidePx: openedFiles.imageMaxSidePx, imageDecodeMaxSidePx: openedFiles.imageDecodeMaxSidePx, pdfMaxImagePixels: openedFiles.pdfMaxImagePixels,
    svgMaxPathCoordinates: openedFiles.svgMaxPathCoordinates, nestingMaxChecks: openedFiles.nestingMaxChecks, holeMaxPointsPerPiece: openedFiles.holeMaxPointsPerPiece,
    holeChecksPerPiece: openedFiles.holeChecksPerPiece, holeChecksPerProject: openedFiles.holeChecksPerProject,
    outlineChecksPerPiece: openedFiles.outlineChecksPerPiece, outlineChecksPerProject: openedFiles.outlineChecksPerProject, sewingChecksPerProject: openedFiles.sewingChecksPerProject,
    formulaStepsPerFile: openedFiles.formulaStepsPerFile, formulaTrySteps: openedFiles.formulaTrySteps, pointNameMaxChars: openedFiles.pointNameMaxChars, lineVariablesMax: openedFiles.lineVariablesMax,
    notchMaxStrokes: openedFiles.notchMaxStrokes, notchMaxChecks: openedFiles.notchMaxChecks, pdfPagePathPoints: openedFiles.pdfPagePathPoints, decodedImagesKept: openedFiles.decodedImagesKept,
  });
});

const timed = (run) => { const start = performance.now(); const value = run(); return { value, ms: performance.now() - start }; };
const refusal = (run) => { try { run(); } catch (error) { return error.message; } assert.fail('the file was accepted'); };

// --- Bound 1: images, read from their headers --------------------------------------------------------------------
const pngHeader = (width, height) => {
  const b = new Uint8Array(33); b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(b.buffer).setUint32(16, width); new DataView(b.buffer).setUint32(20, height); return b;
};
const jpegHeader = (width, height) => {
  // SOI, an APP0 segment to step over, then SOF2 (progressive).
  const b = [0xff, 0xd8, 0xff, 0xe0, 0, 16, ...new Array(14).fill(0), 0xff, 0xc2, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255, 3, ...new Array(9).fill(0)];
  return new Uint8Array(b);
};
const webpX = (width, height) => {
  const b = new Uint8Array(30); b.set([...'RIFF'].map((c) => c.charCodeAt(0)), 0); b.set([...'WEBPVP8X'].map((c) => c.charCodeAt(0)), 8);
  const w = width - 1, h = height - 1; b.set([w & 255, (w >> 8) & 255, (w >> 16) & 255, h & 255, (h >> 8) & 255, (h >> 16) & 255], 24); return b;
};
const webpLossless = (width, height) => {
  const b = new Uint8Array(30); b.set([...'RIFF'].map((c) => c.charCodeAt(0)), 0); b.set([...'WEBPVP8L'].map((c) => c.charCodeAt(0)), 8);
  b[20] = 0x2f; const bits = ((width - 1) | ((height - 1) << 14)) >>> 0; b.set([bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >>> 24) & 255], 21); return b;
};

test('bound 1: PNG, JPEG and WebP sizes come from the header; above 8,192 px a side or 20 MB is refused, with the figures', async () => {
  assert.deepEqual(readImageHeader(pngHeader(640, 480)), { type: 'image/png', width: 640, height: 480 });
  assert.deepEqual(readImageHeader(jpegHeader(1200, 900)), { type: 'image/jpeg', width: 1200, height: 900 });
  assert.deepEqual(readImageHeader(webpX(3000, 2000)), { type: 'image/webp', width: 3000, height: 2000 });
  assert.deepEqual(readImageHeader(webpLossless(16, 9)), { type: 'image/webp', width: 16, height: 9 });
  assert.equal(readImageHeader(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>')), null);
  // The largest allowed image opens; one pixel more on either side, in any format, is refused before decoding.
  assert.equal((await checkImage(new Blob([pngHeader(IMAGE_MAX_SIDE_PX, IMAGE_MAX_SIDE_PX)]))).width, 8192);
  for (const [bytes, size] of [[pngHeader(8193, 10), '8,193 × 10'], [jpegHeader(100, 30000), '100 × 30,000'], [webpX(65000, 65000), '65,000 × 65,000']]) {
    await assert.rejects(checkImage(new Blob([bytes]), 'This image'), (error) => error.message.includes(size) && error.message.includes('at most 8,192 pixels'));
  }
  await assert.rejects(checkImage(new Blob([pngHeader(10, 10), new Uint8Array(IMAGE_MAX_BYTES)])), /is 20\.0 MB\. Images may be at most 20 MB/);
  await assert.rejects(checkImage(new Blob(['not an image'])), /not a readable PNG, JPEG or WebP image/);
});

test('bound 1: an embedded image above the limit (in a project or a prints library) is refused, not stored', async () => {
  const dataUrl = `data:image/png;base64,${Buffer.from(pngHeader(20000, 20000)).toString('base64')}`;
  const result = await restoreEmbeddedImages([{ id: 'a'.repeat(64), name: 'huge.png', widthPx: 100, heightPx: 100, dataUrl }]);
  assert.equal(result.restored, 0);
  assert.deepEqual(result.refused, ['The embedded image “huge.png” is 20,000 × 20,000 pixels. Images may be at most 8,192 pixels on a side.']);
});

// --- Bound 3: SVG geometry through <use>, and nesting work ---------------------------------------------------------
const ringPath = (count) => `M${Array.from({ length: count }, (_, i) => `${(500 + 300 * Math.cos(2 * Math.PI * i / count)).toFixed(2)} ${(500 + 300 * Math.sin(2 * Math.PI * i / count)).toFixed(2)}`).join(' L')} Z`;
/** One closed path of `points` points, repeated 10^levels times through nested <use> groups, in a small file. */
const useBomb = (points, levels) => {
  const groups = Array.from({ length: levels }, (_, level) => `<g id="g${level + 1}">${`<use href="#${level ? `g${level}` : 'p'}"/>`.repeat(10)}</g>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000mm" height="1000mm" viewBox="0 0 1000 1000"><defs><path id="p" d="${ringPath(points)}"/>${groups}</defs><use href="#g${levels}"/></svg>`;
};

test('bound 3: an SVG that expands past the path budget through <use> is refused before SVGLoader runs', () => {
  const svg = useBomb(1000, 3); // 1,000 points × 1,000 copies = 2 million coordinates, from a file under 25 kB
  assert.ok(svg.length < 25_000, `${svg.length} bytes`);
  assert.ok(1000 * 2000 > SVG_MAX_PATH_COORDINATES);
  assert.doesNotThrow(() => parseSvg(useBomb(1000, 0), 'one.svg'), 'the path itself is an ordinary outline');
  const { value: message, ms } = timed(() => refusal(() => parseSvg(svg, 'bomb.svg')));
  assert.ok(message.includes(`expands to more than ${SVG_MAX_PATH_COORDINATES.toLocaleString('en')} path coordinates, counting every <use> reference`), message);
  assert.ok(ms < 1000, `refused in ${ms.toFixed(0)} ms`);
  // Inside the budget it is read as usual (100 copies of 1,000 points = 200,000 coordinates; the copies in <defs> only count where used).
  assert.ok(100 * 2000 < SVG_MAX_PATH_COORDINATES);
  const { value: hundred, ms: hundredMs } = timed(() => parseSvg(useBomb(1000, 2), 'hundred.svg'));
  assert.ok(hundred.contours.length > 0);
  console.log(`  100 copies of a 1,000-point outline read in ${hundredMs.toFixed(0)} ms`);
});

// Review of Stage 1: the count follows a <use> exactly as SVGLoader does (xlink:href first, ids within the nearest <svg>).
test('bound 3: a <use> is counted where SVGLoader follows it: xlink:href before href, ids within the nearest <svg>', () => {
  const tiny = '<path id="small" d="M0 0 L1 0 L1 1 Z"/>';
  const groups = (levels) => Array.from({ length: levels }, (_, level) => `<g id="g${level + 1}">${`<use href="#${level ? `g${level}` : 'p'}"/>`.repeat(10)}</g>`).join('');
  const head = '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1000mm" height="1000mm" viewBox="0 0 1000 1000">';
  const expected = `expands to more than ${SVG_MAX_PATH_COORDINATES.toLocaleString('en')} path coordinates`;
  // Both attributes: SVGLoader draws the xlink:href target (a million-fold copy), not the small href one.
  const both = `${head}<defs><path id="p" d="${ringPath(1000)}"/>${groups(3)}${tiny}</defs><use href="#small" xlink:href="#g3"/></svg>`;
  assert.ok(refusal(() => parseSvg(both, 'both.svg')).includes(expected));
  // A nested <svg> that reuses an id: its <use> elements find its own large path, not the small one earlier in the file.
  const nested = `${head}<defs><path id="p" d="M0 0 L1 0 L1 1 Z"/></defs><svg><defs><path id="p" d="${ringPath(1000)}"/>${groups(3)}</defs><use href="#g3"/></svg></svg>`;
  assert.ok(refusal(() => parseSvg(nested, 'nested.svg')).includes(expected));
  // The same files with the small target in use open as usual.
  assert.doesNotThrow(() => parseSvg(`${head}<defs><path id="p" d="${ringPath(1000)}"/>${tiny}</defs><use xlink:href="#p"/></svg>`, 'ok.svg'));
});

test('bound 3: nesting stops at its work budget and says so; ordinary files nest as before', () => {
  // 120 concentric rings of 400 points: every ring lies inside every larger one.
  const ring = (radius) => Array.from({ length: 400 }, (_, i) => ({ x: 5000 + radius * Math.cos(i * Math.PI / 200), y: 5000 + radius * Math.sin(i * Math.PI / 200) }));
  const contours = Array.from({ length: 120 }, (_, i) => ({ id: `r${i}`, name: `Ring ${i}`, points: ring(4000 - i * 30), recommended: true }));
  const { value: nesting, ms } = timed(() => nestContours(contours));
  assert.equal(nesting.skipped, true); assert.equal(nesting.size, 0, 'nothing half-nested');
  assert.ok(ms < 3000, `stopped after ${ms.toFixed(0)} ms`);
  const sample = nestContours(samplePreview.contours);
  assert.equal(sample.skipped, undefined); assert.ok(sample.size >= 3);
  assert.equal(nestContours(samplePreview.contours, 10).skipped, true, 'the budget is what stops it');
});

// --- Bound 4: holes in a project file -------------------------------------------------------------------------------
const circle = (cx, cy, r, n) => Array.from({ length: n }, (_, i) => ({ x: cx + r * Math.cos(2 * Math.PI * i / n), y: cy + r * Math.sin(2 * Math.PI * i / n) }));
const square = (size) => [{ x: 0, y: 0 }, { x: size, y: 0 }, { x: size, y: size }, { x: 0, y: size }];
const panel = (id, holes, size = 2000) => ({ id, name: `Panel ${id}`, side: 'front', points: square(size), holes, color: '#ffffff', seamAllowanceMm: 10, seamAllowanceMode: 'none',
  placement3D: { positionMm: [0, 1000, 250], rotationDeg: [0, 0, 0], curvature: { axis: 'x', amount: 0 } } });
const grid = (count, points, pitch = 220, r = 90) => Array.from({ length: count }, (_, i) => circle(150 + (i % 8) * pitch, 150 + Math.floor(i / 8) * pitch, r, points));
const projectWith = (pieces) => JSON.stringify({ ...createProject(), pieces, seamLinks: [] });

test('bound 4: 64 holes of 2,000 points in one piece are refused at once, naming the piece and the limit', () => {
  const source = projectWith([panel('a', grid(64, 2000))]);
  const { value: message, ms } = timed(() => refusal(() => parseProject(source)));
  assert.match(message, /^Panel a: Its holes have 128,000 points in all; a piece's holes may have at most 10,000\./);
  assert.ok(ms < 1000, `refused in ${ms.toFixed(0)} ms`);
});

test('bound 4: the largest allowed piece opens; a piece or a project over its comparison budget is refused', () => {
  // 10,000 hole points in an 800-point outline: an imported lace panel at the limits of the importer.
  const outline = Array.from({ length: 800 }, (_, i) => { const t = i / 200, side = Math.floor(t), f = t - side; return [{ x: f * 2000, y: 0 }, { x: 2000, y: f * 2000 }, { x: 2000 - f * 2000, y: 2000 }, { x: 0, y: 2000 - f * 2000 }][side]; });
  const largest = { ...panel('a', grid(MAX_HOLE_POINTS_PER_PIECE / 2000, 2000)), points: outline };
  const cost = holeCheckCost(largest.points, largest.holes);
  assert.ok(cost > 20_000_000 && cost <= MAX_HOLE_CHECKS_PER_PIECE, `${cost}`);
  const { value: opened, ms } = timed(() => parseProject(projectWith([largest])));
  assert.equal(opened.pieces[0].holes.length, 5);
  console.log(`  largest allowed piece (800-point outline, 5 holes × 2,000 points) opened in ${ms.toFixed(0)} ms`);
  // The same holes in a 1,600-point outline (each edge halved) cost 42 million: refused for the piece.
  const finer = outline.flatMap((p, i) => [p, { x: (p.x + outline[(i + 1) % 800].x) / 2, y: (p.y + outline[(i + 1) % 800].y) / 2 }]);
  assert.ok(refusal(() => parseProject(projectWith([{ ...largest, points: finer }]))).includes(`the limit is ${MAX_HOLE_CHECKS_PER_PIECE.toLocaleString('en')} for one piece`));
  const many = Array.from({ length: Math.floor(MAX_HOLE_CHECKS_PER_PROJECT / cost) + 1 }, (_, i) => ({ ...largest, id: String(i), name: `Panel ${i}` }));
  const { value: message, ms: refusedMs } = timed(() => refusal(() => parseProject(projectWith(many))));
  assert.ok(message.includes(`comparisons; the limit is ${MAX_HOLE_CHECKS_PER_PROJECT.toLocaleString('en')} for one project`), message);
  assert.ok(refusedMs < 1000, `refused in ${refusedMs.toFixed(0)} ms`);
});

// --- Bound 5: a stored pattern over a budget is set aside at start-up -----------------------------------------------
const memoryStore = (entries = [], { failOn = () => false } = {}) => {
  const map = new Map(entries);
  return { map, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { if (failOn(key)) throw new Error('QuotaExceededError'); map.set(key, String(value)); },
    removeItem: (key) => map.delete(key), key: (index) => [...map.keys()][index] ?? null, get length() { return map.size; } };
};
const storedWorkspace = async (options) => {
  const good = ws.splitProject(parseProject(await readFile(new URL('../examples/sample-dress.dresser.json', import.meta.url), 'utf8')));
  const bad = { ...good.doc, name: 'Lace panel', pieces: [panel('lace', grid(64, 2000))], seamLinks: [] };
  const index = { schema: 'dresser-workspace', version: 1, avatar: good.avatar, order: ['good', 'bad'], active: 'bad' };
  return memoryStore([[ws.WORKSPACE_KEY, JSON.stringify(index)], [ws.patternKey('good'), JSON.stringify(good.doc)], [ws.patternKey('bad'), JSON.stringify(bad)]], options);
};

test('bound 5: a saved pattern over a budget is set aside at start-up, the rest opens, and it can be downloaded or discarded', async () => {
  const store = await storedWorkspace();
  const badSource = store.map.get(ws.patternKey('bad'));
  const loaded = ws.loadWorkspace(store, () => assert.fail('the good pattern opens'));
  assert.deepEqual(loaded.workspace.tabs.map((tab) => tab.id), ['good']); assert.equal(loaded.activeId, 'good');
  assert.deepEqual(loaded.skipped, ['Lace panel']);
  assert.match(loaded.failed[0].reason, /128,000 points in all/);
  const setAside = ws.setAsidePatterns(store, loaded);
  assert.deepEqual(setAside.map(({ key, name, source }) => ({ key, name, same: source === badSource })), [{ key: ws.setAsideKey({ id: 'bad', source: badSource }), name: 'Lace panel', same: true }]);
  assert.equal(ws.notOpenedNote(loaded), '“Lace panel” could not be opened. It is set aside below, to download or discard. The other patterns are open.');
  // The next save drops the pattern key; the set-aside copy stays, also through a second start-up.
  assert.deepEqual(ws.saveWorkspace(store, loaded.workspace, loaded.activeId, loaded.written), { ok: true });
  assert.equal(store.map.has(ws.patternKey('bad')), false);
  assert.equal(ws.listSetAside(store).length, 1);
  const again = ws.loadWorkspace(store, () => assert.fail('the good pattern opens'));
  assert.deepEqual(again.skipped, []); assert.equal(ws.setAsidePatterns(store, again).length, 1);
  ws.discardSetAside(store, setAside[0].key);
  assert.deepEqual(ws.listSetAside(store), []);
  ws.discardSetAside(store, ws.WORKSPACE_KEY); assert.ok(store.map.has(ws.WORKSPACE_KEY), 'only set-aside keys can be discarded');
});

// Review of Stage 1: held across start-ups until a copy is stored, then set aside; the notice says which.
test('bound 5: when the copy cannot be stored, the pattern keeps its own key through every start-up until it can be', async () => {
  let full = true;
  const store = await storedWorkspace({ failOn: (key) => full && key.startsWith(ws.SET_ASIDE_PREFIX) });
  const badSource = store.map.get(ws.patternKey('bad'));
  for (let startUp = 1; startUp <= 3; startUp++) {
    const loaded = ws.loadWorkspace(store, () => assert.fail('the good pattern opens'));
    assert.deepEqual(loaded.skipped, ['Lace panel'], `start-up ${startUp}`);
    assert.deepEqual(ws.setAsidePatterns(store, loaded), []);
    assert.deepEqual(loaded.held, ['bad']);
    assert.equal(ws.notOpenedNote(loaded), '“Lace panel” could not be opened. This browser\'s storage is too full to set aside “Lace panel”, so it stays stored as it was and is tried again at the next start-up. The other patterns are open.');
    assert.deepEqual(ws.saveWorkspace(store, loaded.workspace, loaded.activeId, loaded.written, loaded.held), { ok: true });
    assert.equal(store.map.get(ws.patternKey('bad')), badSource, `kept after start-up ${startUp}`);
    assert.deepEqual(JSON.parse(store.map.get(ws.WORKSPACE_KEY)).held, ['bad']);
  }
  full = false;
  const loaded = ws.loadWorkspace(store, () => assert.fail('the good pattern opens'));
  assert.equal(ws.setAsidePatterns(store, loaded).length, 1);
  assert.deepEqual(loaded.held, []);
  ws.saveWorkspace(store, loaded.workspace, loaded.activeId, loaded.written, loaded.held);
  assert.equal(store.map.has(ws.patternKey('bad')), false, 'its own key goes once the copy is stored');
  assert.equal(JSON.parse(store.map.get(ws.WORKSPACE_KEY)).held, undefined);
  assert.equal(ws.listSetAside(store)[0].source, badSource);
});

test('bound 5: an autosave that cannot be opened or set aside is not written over; a newer one gets its own copy', async () => {
  const good = await readFile(new URL('../examples/sample-dress.dresser.json', import.meta.url), 'utf8');
  const bad = projectWith([panel('lace', grid(64, 2000))]);
  let full = true;
  const store = memoryStore([[AUTOSAVE_KEY, bad]], { failOn: (key) => full && key.startsWith(ws.SET_ASIDE_PREFIX) });
  const autosaveKey = AUTOSAVE_KEY;
  const first = ws.loadWorkspace(store, () => parseProject(good));
  assert.equal(first.source, 'new');
  ws.setAsidePatterns(store, first);
  assert.deepEqual(first.held, [ws.HELD_AUTOSAVE]);
  assert.match(ws.notOpenedNote(first), /could not be opened\. This browser's storage is too full to set aside .* A new pattern is open\.$/);
  ws.saveWorkspace(store, first.workspace, first.activeId, first.written, first.held);
  // The next start-up opens the workspace, tries the autosave again, and holds it again.
  const second = ws.loadWorkspace(store, () => assert.fail('the workspace opens'));
  assert.equal(second.source, 'workspace');
  ws.setAsidePatterns(store, second);
  assert.deepEqual(second.held, [ws.HELD_AUTOSAVE]);
  assert.equal(store.map.get(autosaveKey), bad);
  // With room, it is set aside; a different failing autosave later gets a copy of its own beside it.
  full = false;
  const third = ws.loadWorkspace(store, () => assert.fail('the workspace opens'));
  ws.setAsidePatterns(store, third);
  assert.deepEqual(third.held, []);
  const newer = projectWith([panel('lace', grid(64, 2001))]);
  store.map.set(autosaveKey, newer); store.map.delete(ws.WORKSPACE_KEY);
  const fourth = ws.loadWorkspace(store, () => parseProject(good));
  assert.deepEqual(ws.setAsidePatterns(store, fourth).map((item) => item.source === bad ? 'older' : item.source === newer ? 'newer' : '?').sort(), ['newer', 'older']);
});

// --- Stage 6 review: the files that held the page, findings F1 to F7 ------------------------------------------------
/** A comb of `count` points (every vertex a sharp turn: 998 darts at 2,000 points), or a small one as a hole. */
const sawtooth = (count, x = 0, y = 0, pitch = 3, height = 20, drop = 100) => {
  const teeth = (count - 2) / 2, points = [];
  for (let i = 0; i < teeth; i++) points.push({ x: x + i * pitch, y }, { x: x + i * pitch + pitch / 2, y: y + height });
  return [...points, { x: x + teeth * pitch, y }, { x: x + teeth * pitch, y: y - drop }];
};
/** 2,000 points alternating between the rim and near the centre: every edge spans the piece both ways. */
const spiky = (count = 2000, radius = 1500) => Array.from({ length: count }, (_, i) => ({ x: +((i % 2 ? radius : radius * 0.05) * Math.cos(2 * Math.PI * i / count)).toFixed(3), y: +((i % 2 ? radius : radius * 0.05) * Math.sin(2 * Math.PI * i / count)).toFixed(3) }));

test('F1: sewing checks reuse each piece\'s outlines and topology; the review\'s projects open at once, within the sewing budget', () => {
  // The review: 50 seams between two 2,000-point sawtooth pieces took 80 s; a piece with 10,000 sawtooth hole points 17.5 s.
  const saw = (id) => ({ id, name: id, points: sawtooth(2000) });
  const seams = Array.from({ length: 50 }, (_, k) => ({ id: `s${k}`, fromPieceId: 'a', toPieceId: 'b', fromEdge: k, toEdge: k }));
  const { value: sawn, ms } = timed(() => parseProject(JSON.stringify({ pieces: [saw('a'), saw('b')], seamLinks: seams })));
  assert.equal(sawn.seamLinks.length, 50);
  assert.ok(ms < SLOW_MS, `50 seams on sawtooth pieces opened in ${ms.toFixed(0)} ms`);
  const holed = (id) => ({ id, name: id, points: square(400).map(({ x, y }) => ({ x, y: y * 0.65 })), holes: Array.from({ length: 5 }, (_, h) => sawtooth(2000, 10, 30 + h * 40, 0.3, 2, 10)) });
  const { value: lace, ms: laceMs } = timed(() => parseProject(JSON.stringify({ pieces: [holed('a'), holed('b')], seamLinks: [{ id: 's0', fromPieceId: 'a', toPieceId: 'b', fromEdge: 0, toEdge: 0 }] })));
  assert.equal(lace.pieces[0].holes.length, 5);
  assert.ok(laceMs < SLOW_MS, `two pieces with 10,000 hole points and a seam opened in ${laceMs.toFixed(0)} ms`);
  // The most sewing the other limits allow (400 seams, each along 1,999 hole edges of two 10,800-edge pieces) is counted and stays within the budget.
  const outline = Array.from({ length: 800 }, (_, i) => { const t = i / 200, side = Math.floor(t), f = t - side; return [{ x: f * 2000, y: 0 }, { x: 2000, y: f * 2000 }, { x: 2000 - f * 2000, y: 2000 }, { x: 0, y: 2000 - f * 2000 }][side]; });
  const largest = (id) => ({ ...panel(id, grid(5, 2000)), points: outline });
  const chain = (k) => Array.from({ length: 1999 }, (_, i) => 800 + (k % 5) * 2000 + i);
  const most = Array.from({ length: 400 }, (_, k) => ({ id: `m${k}`, fromPieceId: 'a', toPieceId: 'b', fromEdge: chain(k)[0], toEdge: chain(k)[0], fromEdges: chain(k), toEdges: chain(k) }));
  const { value: opened, ms: mostMs } = timed(() => parseProject(projectWith([largest('a'), largest('b')]).replace('"seamLinks":[]', `"seamLinks":${JSON.stringify(most)}`)));
  const cost = sewingCheckCost(opened.pieces, opened.seamLinks);
  assert.ok(cost > 8_000_000 && cost <= MAX_SEWING_CHECKS_PER_PROJECT, `${cost}`);
  assert.ok(mostMs < SLOW_MS, `400 seams on the largest pieces opened in ${mostMs.toFixed(0)} ms`);
});

test('F2: outline, allowance and hole checks are counted; a piece or a project over its budget is refused, naming it', () => {
  // The review: 64 pieces of 2,000 points with allowances took 22 s.
  const round = (id) => ({ id, name: id, points: circle(0, 0, 1500, 2000), seamAllowanceMode: 'outside', seamAllowanceMm: 10 });
  const { value: opened, ms } = timed(() => parseProject(JSON.stringify({ pieces: Array.from({ length: 64 }, (_, i) => round(`p${i}`)), seamLinks: [] })));
  assert.equal(opened.pieces.length, 64);
  assert.ok(ms < SLOW_MS, `64 round pieces with allowances opened in ${ms.toFixed(0)} ms`);
  // A spiky outline with a spiky hole defeats the sweep: refused for the piece, quickly.
  const hole = spiky().map(({ x, y }) => ({ x: x * 0.4, y: y * 0.4 }));
  const { value: message, ms: refusedMs } = timed(() => refusal(() => parseProject(JSON.stringify({ pieces: [{ id: 'a', name: 'Star', points: spiky(), holes: [hole], seamAllowanceMode: 'outside', seamAllowanceMm: 1 }], seamLinks: [] }))));
  assert.equal(message, `Star: Checking its outline, seam allowance and holes would take more than the ${MAX_OUTLINE_CHECKS_PER_PIECE.toLocaleString('en')} comparisons allowed for one piece. Simplify the outline or its holes.`);
  assert.ok(refusedMs < SLOW_MS, `refused in ${refusedMs.toFixed(0)} ms`);
  // Six spiky pieces each within the piece budget (about 6 million) pass the project's.
  const stars = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, name: `Star ${i}`, points: spiky(), seamAllowanceMode: 'outside', seamAllowanceMm: 1 }));
  const { value: projectMessage, ms: projectMs } = timed(() => refusal(() => parseProject(JSON.stringify({ pieces: stars, seamLinks: [] }))));
  assert.ok(projectMessage.startsWith(`Checking this project's outlines, seam allowances and holes would take more than the ${MAX_OUTLINE_CHECKS_PER_PROJECT.toLocaleString('en')} comparisons allowed for one project.`), projectMessage);
  assert.ok(projectMs < SLOW_MS, `refused in ${projectMs.toFixed(0)} ms`);
  assert.equal(parseProject(JSON.stringify({ pieces: stars.slice(0, 1), seamLinks: [] })).pieces.length, 1, 'one such piece opens, as before');
});

test('F3: notches are matched near their outlines; past the budget none are read and the notes say why', async () => {
  // The review's SVG: 250 outlines of 800 points and 2,000 short ticks far from them took 35 s.
  const star = (cx) => `M${Array.from({ length: 800 }, (_, i) => { const a = 2 * Math.PI * i / 800, r = 400 + (i % 2) * 40; return `${(cx + r * Math.cos(a)).toFixed(1)} ${(r * Math.sin(a)).toFixed(1)}`; }).join(' L')} Z`;
  let ticks = ''; for (let k = 0; k < 2000; k++) ticks += `M${k * 30} 9000l20 0`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg"><path d="${ticks}"/>${Array.from({ length: 250 }, (_, c) => `<path d="${star(c * 1000)}"/>`).join('')}</svg>`;
  const { value: preview, ms } = timed(() => parseSvg(svg, 'ticks.svg'));
  assert.equal(preview.contours.length, 250);
  assert.ok(ms < SLOW_MS, `read in ${ms.toFixed(0)} ms`);
  // 10,000 ticks on the shared edge of 250 overlapping outlines: no notches, a note naming the budget, quickly.
  const ring = circle(500, 500, 300, 800);
  const outlines = () => Array.from({ length: 250 }, (_, c) => ({ id: `c${c}`, name: 'c', recommended: true, points: ring.map(({ x, y }) => ({ x: x + c * 0.01, y })) }));
  const tick = (k, count) => { const a = 2 * Math.PI * k / count; return [{ x: 500 + 302 * Math.cos(a), y: 500 + 302 * Math.sin(a) }, { x: 500 + 296 * Math.cos(a), y: 500 + 296 * Math.sin(a) }]; };
  const warnings = [], contours = outlines();
  const { value: used, ms: budgetMs } = timed(() => attachNotches(contours, Array.from({ length: MAX_NOTCH_STROKES + 1 }, (_, k) => tick(k, MAX_NOTCH_STROKES + 1)), warnings));
  assert.equal(used, 0); assert.ok(contours.every((contour) => !contour.notches));
  assert.equal(warnings[0], `Only the first ${MAX_NOTCH_STROKES.toLocaleString('en')} short open strokes were checked for notches; 1 more were left out.`);
  assert.match(warnings[1], new RegExp(`^No notches were read: matching 10,000 short strokes to these outlines would take more than ${MAX_NOTCH_CHECKS.toLocaleString('en')} comparisons\\.`));
  assert.ok(budgetMs < SLOW_MS, `stopped in ${budgetMs.toFixed(0)} ms`);
  // The same ticks on ten of the outlines (nested sizes) are all read.
  const sizes = outlines().slice(0, 10);
  assert.equal(attachNotches(sizes, Array.from({ length: 400 }, (_, k) => tick(k, 400)), []), 400);
  assert.equal(sizes[0].notches.length, 400);
  // One more stroke than the cap, on one outline and well within the budget: exactly the first 10,000 are matched.
  const one = outlines().slice(0, 1), capped = [];
  assert.equal(attachNotches(one, Array.from({ length: MAX_NOTCH_STROKES + 1 }, (_, k) => tick(k, MAX_NOTCH_STROKES + 1)), capped), MAX_NOTCH_STROKES);
  assert.deepEqual(capped, [`Only the first ${MAX_NOTCH_STROKES.toLocaleString('en')} short open strokes were checked for notches; 1 more were left out.`]);
});

test('F3: a PDF page is read up to its path-point budget; the paths after it are left out with a note', async () => {
  // pdf.js needs these names to load in Node; the extractor itself uses none of them.
  globalThis.DOMMatrix ??= class { constructor() { Object.assign(this, { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }); } };
  globalThis.Path2D ??= class {}; globalThis.ImageData ??= class {};
  const { extractPdfContours } = await sampleSourceModule('../src/import/pdf.ts');
  const { OPS } = await import('pdfjs-dist');
  // 23 open paths of 99,000 points: the 21st passes 2 million, so the last two are not read.
  const open = (row) => { const d = [0, 0, row]; for (let i = 1; i < 99_000; i++) d.push(1, i % 400, row + (i % 2)); return new Float32Array(d); };
  const fnArray = Array(23).fill(OPS.constructPath), argsArray = Array.from({ length: 23 }, (_, p) => [OPS.stroke, [open(p * 10)], null]);
  const { value: page, ms } = timed(() => extractPdfContours(fnArray, argsArray, [1, 0, 0, -1, 0, 842], 210, 297, 1));
  assert.equal(MAX_PDF_PAGE_PATH_POINTS, 2_000_000);
  assert.deepEqual(page.notes, ['This page has more than 2,000,000 path points; the paths after them were not read. Use tracing for outlines that are missing.']);
  assert.equal(page.openPaths, 21);
  assert.ok(ms < SLOW_MS, `read in ${ms.toFixed(0)} ms`);
});

test('F4: a native draft or measurement file is held to bounded names and formula steps', () => {
  // The review: 1,000 points with 1,000-character names and one Line_ variable took 44 s.
  const draft = (count, name) => `<pattern><unit>mm</unit><increments><increment name="Line_A_B" formula="1"/></increments><draw><calculation>${Array.from({ length: count }, (_, i) => `<point type="single" id="${i + 1}" name="${name(i)}" x="${i}" y="0"/>`).join('')}</calculation></draw></pattern>`;
  const { value: message, ms } = timed(() => refusal(() => parseNativePattern(draft(1000, (i) => `P${i}${'x'.repeat(1000)}`), 'long.val')));
  assert.equal(message, `Point names may be at most ${MAX_POINT_NAME_LENGTH} characters; this draft has one of 1,002. Rename it in Valentina/Seamly and save again.`);
  assert.ok(ms < SLOW_MS, `refused in ${ms.toFixed(0)} ms`);
  const { ms: namedMs } = timed(() => parseNativePattern(draft(5000, (i) => `P${i}${'x'.repeat(95)}`), 'named.val'));
  assert.ok(namedMs < SLOW_MS, `5,000 points with 100-character names read in ${namedMs.toFixed(0)} ms`);
  // Lines are measured only between the points a variable names, with the same values as before.
  const lines = `<pattern><unit>mm</unit><increments><increment name="#d" formula="Line_A_B_C"/><increment name="#e" formula="AngleLine_A_B_C"/></increments><draw><calculation><point type="single" id="1" name="A" x="0" y="0"/><point type="single" id="2" name="B" x="99" y="99"/><point type="single" id="3" name="B_C" x="30" y="40"/><point type="endLine" id="4" name="D" basePoint="1" length="#d" angle="#e"/></calculation></draw><pieces><piece id="p" name="P"><nodes><node idObject="1"/><node idObject="3"/><node idObject="2"/></nodes></piece></pieces></pattern>`;
  assert.deepEqual(parseNativePattern(lines, 'lines.val').warnings.filter((warning) => /could not be resolved|Unresolved/.test(warning)), []);
  // The review: 500 measurements of 2,000 characters, one resolving per pass, took 13 s.
  const tail = '+1'.repeat(990);
  const chain = `<vit><unit>cm</unit><body-measurements>${Array.from({ length: 500 }, (_, i) => `<m name="m${i}" value="m${i + 1}${tail}"/>`).join('')}<m name="m500" value="1"/></body-measurements></vit>`;
  const { value: chainMessage, ms: chainMs } = timed(() => refusal(() => parseMeasurements(chain, 'chain.vit')));
  assert.equal(chainMessage, `Resolving the formulas in this file would take more than the ${MAX_FORMULA_STEPS.toLocaleString('en')} steps allowed for one file. Simplify the formulas, or split the file.`);
  assert.ok(chainMs < SLOW_MS, `refused in ${chainMs.toFixed(0)} ms`);
  // Line_ and AngleLine_ variables: at most 10,000 different ones are read.
  const lineDraft = (count) => `<pattern><unit>mm</unit><increments><increment name="#many" formula="${Array.from({ length: count }, (_, i) => `Line_A${i}_B${i}`).join('+')}"/></increments><draw><calculation><point type="single" id="1" name="A" x="0" y="0"/></calculation></draw></pattern>`;
  assert.equal(refusal(() => parseNativePattern(lineDraft(MAX_LINE_VARIABLES + 1), 'many.val')), `This draft refers to 10,001 different Line_ and AngleLine_ variables; at most ${MAX_LINE_VARIABLES.toLocaleString('en')} are read. Export the finished pieces as SVG.`);
  assert.doesNotThrow(() => parseNativePattern(lineDraft(MAX_LINE_VARIABLES), 'limit.val'));
});

test('F5: names such as "constructor" in a file map to nothing', () => {
  const vit = '<vit><unit>cm</unit><body-measurements><m name="constructor" value="90"/><m name="toString" value="70"/><m name="__proto__" value="5"/><m name="bust_circ" value="88"/></body-measurements></vit>';
  const preview = parseMeasurements(vit, 'names.vit');
  assert.deepEqual(preview.measurementRows.map((row) => [row.name, row.mappedTo]), [['constructor', undefined], ['toString', undefined], ['__proto__', undefined], ['bust_circ', 'bustCm']]);
  assert.deepEqual(Object.keys(preview.measurementValues), ['bustCm']);
  const print = sanitizePrint({ kind: 'polka', params: { constructor: 5, toString: 1, hasOwnProperty: 2, dot: 0.4 } }, '#ffffff');
  assert.equal(print.params.dot, 0.4);
  for (const key of ['constructor', 'toString', 'hasOwnProperty']) assert.equal(Object.hasOwn(print.params, key), false, key);
  // in a formula, such a name is an unknown variable, not an inherited function
  for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) assert.throws(() => evaluateExpression(`${name} + 1`, { x: 1 }), new RegExp(`^Error: Unresolved variable ${name}$`));
});

test('F6: an SVG style sheet is not read (it could write to Object.prototype); the import notes say so', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100"><style>__proto__ { fill: red } .hidden { visibility: hidden }</style><path class="hidden" d="M10 10 L90 10 L90 90 L10 90 Z"/></svg>';
  const preview = parseSvg(svg, 'styled.svg');
  assert.equal(({}).fill, undefined); assert.equal(Object.prototype.fill, undefined);
  assert.equal(preview.contours.length, 1, 'a shape hidden only by the style sheet is read as an outline');
  assert.ok(preview.warnings.some((warning) => warning.startsWith('Style sheets (<style>) are not read')));
});

test('F7: images are decoded one at a time', async () => {
  let active = 0, most = 0;
  const original = globalThis.createImageBitmap;
  globalThis.createImageBitmap = async (_blob, options) => {
    active++; most = Math.max(most, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active--; return { width: options.resizeWidth, height: options.resizeHeight, close() {} };
  };
  try {
    const decoded = await Promise.all(Array.from({ length: 5 }, (_, i) => decodeScaled(new Blob([]), { type: 'image/png', width: 100 + i, height: 100 + i }, 2048)));
    assert.deepEqual(decoded.map((bitmap) => bitmap.width), [100, 101, 102, 103, 104]);
    assert.equal(most, 1);
  } finally { globalThis.createImageBitmap = original; }
});
