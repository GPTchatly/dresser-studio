// NEW (prints, PLAN-appearance-and-prints.md §5 and §7): print maths, tiles, project round trip, physics untouched, export.
import assert from 'node:assert/strict';
import test from 'node:test';
import { compileSource } from './mannequin-harness.mjs';
import { solver, noBody, GARMENT_TEMPLATES, FABRIC_PRESETS } from './physics-harness.mjs';
import { exporter, parseGlb } from './export-harness.mjs';
import { register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);

const prints = await compileSource('../src/fabric/prints.ts');
const { readEmbeddedImages } = await compileSource('../src/fabric/printImages.ts');
const { nedoControls } = await compileSource('../src/physics/nedoScene.ts');
const { createProject, parseProject } = await import('../.test-build/src/project/project.js');
const near = (a, b, tolerance, message) => assert.ok(Math.abs(a - b) <= tolerance, `${message}: ${a} against ${b}`);
const at = (mm) => [mm[0] / prints.PATTERN_UV_MM, mm[1] / prints.PATTERN_UV_MM];
const stripes = { kind: 'stripes', colors: ['#ffffff', '#000000'], repeatMm: 20, angleDeg: 0, params: { ratio: 0.5 } };

test('print coordinates: repeat, grain and print angle, offset and mirror', () => {
  const uv = (point, piece = {}, print = stripes, mirrored = false) => Array.from(prints.printUvs(at(point), piece, print, mirrored));
  assert.deepEqual(uv([20, 40]), [1, 2], 'one repeat across and two along');
  const turned = uv([0, 20], { grainDeg: 90 });
  near(turned[0], 1, 1e-9, 'a grain turned 90° runs along −x, so +y is across'); near(turned[1], 0, 1e-9, 'and nothing along');
  const bias = uv([20, 0], {}, { ...stripes, angleDeg: 45 });
  near(bias[0], Math.SQRT1_2, 1e-6, '45° bias, across'); near(bias[1], -Math.SQRT1_2, 1e-6, '45° bias, along');
  assert.deepEqual(uv([25, 40], { printOffsetMm: { x: 5, y: 0 } }), [1, 2], 'the offset slides the print');
  assert.deepEqual(uv([20, 40], {}, stripes, true), [-1, 2], 'mirrored: u reverses');
  const image = { kind: 'image', colors: ['#ffffff'], repeatMm: 100, angleDeg: 0, params: {}, image: { id: 'a'.repeat(64), name: 'x', widthPx: 400, heightPx: 200 } };
  assert.equal(prints.tileAspect(image), 0.5);
  assert.deepEqual(uv([100, 50], {}, image), [1, 1], 'your image keeps its proportions: 100 × 50 mm');
});

test('the pattern table fill is the exact inverse of the 3D print coordinates', () => {
  for (const [piece, print, mirrored] of [[{}, stripes, false], [{ grainDeg: 30, printOffsetMm: { x: 12, y: -7 } }, { ...stripes, angleDeg: 45, repeatMm: 37 }, true]]) {
    const m = prints.tileToPattern(piece, print, mirrored, 1024);
    for (const [px, py] of [[0, 0], [512, 100], [1000, 900]]) {
      const x = m.a * px + m.c * py + m.e, y = m.b * px + m.d * py + m.f;
      const [u, v] = prints.printUvs(at([x, y]), piece, print, mirrored);
      near(u, px / 1024, 1e-6, 'u'); near(v, 1 - py / 1024, 1e-6, 'v');
    }
  }
});

test('right side out: a drawing that faces the body when worn is mirrored, unless the piece says otherwise', () => {
  const square = [0, 0, 1, 0, 1, 1], flipped = [0, 0, -1, 0, -1, 1];
  const ccw = prints.patternWinding(square, [0, 1, 2]), cw = prints.patternWinding(flipped, [0, 1, 2]);
  assert.ok(ccw > 0 && cw < 0, 'a mirrored copy of a piece winds the other way');
  // Display winding kept (front faces outward as solved): counter-clockwise drawings read as drawn.
  assert.equal(prints.resolvePrintMirror('auto', ccw, false), false);
  assert.equal(prints.resolvePrintMirror('auto', ccw, true), true);
  assert.equal(prints.resolvePrintMirror('auto', cw, false), true);
  assert.equal(prints.resolvePrintMirror('auto', cw, true), false);
  assert.equal(prints.resolvePrintMirror('as-drawn', ccw, true), false);
  assert.equal(prints.resolvePrintMirror('mirrored', ccw, false), true);
});

test('stripes stay continuous across the seams of a garment drawn in one frame', async () => {
  // ONLINE (default pattern redraft): the first default dress cut joins equal pattern heights at every seam; the
  // redrafted default has darts and walked seams, which join different heights as a real darted dress does.
  const { readFile } = await import('node:fs/promises');
  const template = JSON.parse(await readFile(new URL('./fixtures/dress-cut-v1.json', import.meta.url), 'utf8')), fabric = GARMENT_TEMPLATES[0].fabric;
  const state = solver.createClothSimulationState(template.pieces, template.seamLinks, fabric, 26, { bodyCollider: noBody });
  const owner = (vertex) => state.pieceMetas.find((meta) => vertex >= meta.startVertex && vertex < meta.startVertex + meta.vertexCount);
  // Horizontal stripes (turned 90°): u runs up the body, so every seam sewn at one height must match.
  const horizontal = { ...stripes, repeatMm: 13, angleDeg: 90 }, all = { ...stripes, repeatMm: 13, angleDeg: 30 };
  const uvsOf = (print) => new Map(state.pieceMetas.map((meta) => [meta.pieceId, prints.printUvs(meta.localUvs, {}, print, false)]));
  const horizontalUvs = uvsOf(horizontal), allUvs = uvsOf(all);
  let checked = 0, worstAcross = 0, worstCentreBack = 0, centreBack = 0;
  for (const { a, b } of state.stitchPairs) {
    const ma = owner(a), mb = owner(b);
    if (!ma || !mb || ma === mb) continue;
    const ia = (a - ma.startVertex) * 2, ib = (b - mb.startVertex) * 2, ids = [ma.pieceId, mb.pieceId];
    // The straps wrap over the shoulder to the back bodice: that seam joins two heights by design.
    if (!(ids.some((id) => id.includes('strap')) && ids.includes('back-bodice'))) {
      const ua = horizontalUvs.get(ma.pieceId), ub = horizontalUvs.get(mb.pieceId);
      worstAcross = Math.max(worstAcross, Math.abs(ua[ia] - ub[ib]) * horizontal.repeatMm); checked++;
    }
    // The centre back is one straight line in both halves: a print at any angle must run straight across it.
    if (ids.includes('left-back-skirt') && ids.includes('right-back-skirt')) {
      const ua = allUvs.get(ma.pieceId), ub = allUvs.get(mb.pieceId);
      worstCentreBack = Math.max(worstCentreBack, Math.hypot(ua[ia] - ub[ib], ua[ia + 1] - ub[ib + 1]) * all.repeatMm); centreBack++;
    }
  }
  assert.ok(checked > 50 && centreBack > 10, `seam pairs checked: ${checked}, centre back: ${centreBack}`);
  assert.ok(worstAcross < 1, `horizontal stripes may not jump more than 1 mm across a seam: ${worstAcross.toFixed(3)} mm`);
  assert.ok(worstCentreBack < 1, `a 30° print may not jump more than 1 mm across the centre back: ${worstCentreBack.toFixed(3)} mm`);
});

test('tiles: seamless geometric prints with the coverage their settings ask for', () => {
  const size = 96, share = (print, colour) => {
    const pixels = prints.geometricTilePixels(print, size), [r, g, b] = [1, 3, 5].map((k) => parseInt(colour.slice(k, k + 2), 16));
    let match = 0; for (let k = 0; k < pixels.length; k += 4) if (Math.abs(pixels[k] - r) + Math.abs(pixels[k + 1] - g) + Math.abs(pixels[k + 2] - b) < 6) match++;
    return match / (size * size);
  };
  near(share({ ...stripes, params: { ratio: 0.3 } }, '#ffffff'), 0.3, 0.03, 'stripes: ground share');
  near(share({ kind: 'gingham', colors: ['#ffffff', '#000000'], repeatMm: 10, angleDeg: 0, params: {} }, '#000000'), 0.25, 0.03, 'gingham: full checks');
  near(share({ kind: 'houndstooth', colors: ['#ffffff', '#000000'], repeatMm: 10, angleDeg: 0, params: {} }, '#000000'), 0.5, 0.03, 'houndstooth: half dark');
  near(share({ kind: 'polka', colors: ['#ffffff', '#000000'], repeatMm: 10, angleDeg: 0, params: { dot: 0.4, halfDrop: 0 } }, '#000000'), Math.PI * 0.04, 0.03, 'polka: dot area');
  for (let sett = 0; sett < prints.TARTAN_SETTS.length; sett++) assert.equal(prints.tartanThreads(sett).length % 4, 0, 'tartan setts close the twill');
  // Seamless by construction: a tile's first column continues its last one exactly as its inner columns continue each other.
  for (const print of [stripes, { kind: 'tartan', colors: ['#1f3352', '#2f5d45', '#a8343a', '#e8dcb0'], repeatMm: 120, angleDeg: 0, params: { sett: 2 } }, { kind: 'polka', colors: ['#ffffff', '#000000'], repeatMm: 10, angleDeg: 0, params: { dot: 0.45, halfDrop: 1 } }]) {
    const pixels = prints.geometricTilePixels(print, size), step = (x0, x1) => { let sum = 0; for (let row = 0; row < size; row++) for (let c = 0; c < 3; c++) sum += Math.abs(pixels[(row * size + x0) * 4 + c] - pixels[(row * size + x1) * 4 + c]); return sum; };
    let inner = 0; for (let x = 0; x < size - 1; x++) inner = Math.max(inner, step(x, x + 1));
    assert.ok(step(size - 1, 0) <= inner, `${print.kind}: the wrap is no harsher than any inner step`);
  }
});

test('print settings are validated: unknown kinds drop, numbers clamp, the ground defaults to the fabric colour', () => {
  assert.equal(prints.sanitizePrint({ kind: 'paisley' }, '#123456'), undefined);
  assert.equal(prints.sanitizePrint(null, '#123456'), undefined);
  const print = prints.sanitizePrint({ kind: 'stripes', colors: ['#ffffff', 'red', '#000000', '#111111', '#222222'], repeatMm: 9000, angleDeg: 'x', params: { ratio: 3, evil: 1 } }, '#123456');
  assert.deepEqual(print, { kind: 'stripes', colors: ['#ffffff', '#000000', '#111111', '#222222'], repeatMm: 600, angleDeg: 0, params: { ratio: 0.95 } });
  assert.deepEqual(prints.sanitizePrint({ kind: 'gingham' }, '#123456').colors, ['#123456', '#b8463f']);
  assert.equal(prints.sanitizePrint({ kind: 'image', image: { id: 'nothex', widthPx: 5, heightPx: 5 } }, '#123456').image, undefined);
  assert.deepEqual(readEmbeddedImages({ assets: { images: [{ id: 'a'.repeat(64), name: 'n', widthPx: 2, heightPx: 2, dataUrl: 'data:image/png;base64,AAAA' }, { id: 'b'.repeat(64), widthPx: 2, heightPx: 2, dataUrl: 'javascript:alert(1)' }] } }).map((image) => image.id), ['a'.repeat(64)]);
});

test('project: print, grainline, print offset and side survive save and open; older projects open unchanged', () => {
  const project = createProject(), old = parseProject(JSON.stringify(project));
  assert.equal(old.fabric.print, undefined);
  assert.ok(old.pieces.every((piece) => !('grainDeg' in piece) && !('printOffsetMm' in piece) && !('printFace' in piece)));
  const print = { kind: 'floral', colors: ['#f4f1ea', '#c4566e', '#f2c14e', '#4f7d5c'], repeatMm: 90, angleDeg: 45, params: { density: 0.6, seed: 8 } };
  const edited = { ...project, fabric: { ...project.fabric, print }, pieces: project.pieces.map((piece, index) => index ? piece : { ...piece, grainDeg: 90, printOffsetMm: { x: 4, y: -3 }, printFace: 'mirrored' }) };
  const reopened = parseProject(JSON.stringify({ ...edited, assets: { images: [] } }));
  assert.deepEqual(reopened.fabric.print, print);
  assert.deepEqual({ grainDeg: reopened.pieces[0].grainDeg, printOffsetMm: reopened.pieces[0].printOffsetMm, printFace: reopened.pieces[0].printFace }, { grainDeg: 90, printOffsetMm: { x: 4, y: -3 }, printFace: 'mirrored' });
  assert.equal('assets' in reopened, false, 'images are restored into the browser store, not kept in the project');
});

test('project: a saved print of a kind no longer offered opens as plain fabric and keeps the garment', () => {
  const project = createProject(), removedKind = ['rain', 'bow'].join('');
  const saved = { ...project, fabric: { ...project.fabric, print: { kind: removedKind, colors: ['#ffffff'], repeatMm: 120, angleDeg: 0, params: {} } } };
  const opened = parseProject(JSON.stringify(saved));
  assert.deepEqual(opened.pieces, parseProject(JSON.stringify(project)).pieces);
  assert.deepEqual(opened.seamLinks, parseProject(JSON.stringify(project)).seamLinks);
  assert.equal(opened.fabric.print, undefined);
});

test('a print never reaches the physics: same cloth mesh and the same NeDO controls', () => {
  const template = GARMENT_TEMPLATES[0], fabric = FABRIC_PRESETS[0];
  const plain = solver.createClothSimulationState(template.pieces, template.seamLinks, fabric, 26, { bodyCollider: noBody });
  const printedPieces = template.pieces.map((piece) => ({ ...piece, grainDeg: 45, printOffsetMm: { x: 3, y: 9 }, printFace: 'mirrored' }));
  const printedFabric = { ...fabric, print: { ...stripes } };
  const printed = solver.createClothSimulationState(printedPieces, template.seamLinks, printedFabric, 26, { bodyCollider: noBody });
  assert.deepEqual(Array.from(printed.positions), Array.from(plain.positions));
  assert.deepEqual(printed.pieceMetas.map((meta) => meta.indices), plain.pieceMetas.map((meta) => meta.indices));
  assert.deepEqual(nedoControls(printed, printedFabric), nedoControls(plain, fabric));
});

test('export: the print coordinates become the main texture coordinates and the tile travels with the model', async () => {
  const template = GARMENT_TEMPLATES[0];
  const state = solver.createClothSimulationState(template.pieces.slice(0, 1), [], template.fabric, 40, { bodyCollider: noBody });
  const fabric = { ...template.fabric, print: { ...stripes, repeatMm: 25 } }, tile = { width: 512, height: 512 };
  const options = { type: 'Static', density: 'Low Poly', format: 'GLB', solidify: false, includeMannequin: false, includeMaxDistance: false, includeTextures: true, texturePlacement: 'Separate', textureSize: 512 };
  const built = exporter.buildExportSceneGroup([], null, fabric, 'fabric', options, state, tile);
  assert.equal(built.separateTextureCanvas, tile, 'the print tile is the separate PNG');
  const parsed = parseGlb(await exporter.exportGroupToGLB(built.group));
  const attributes = parsed.json.meshes[0].primitives[0].attributes;
  assert.equal(attributes.TEXCOORD_1, undefined, 'only one set of texture coordinates');
  const accessor = parsed.json.accessors[attributes.TEXCOORD_0], view = parsed.json.bufferViews[accessor.bufferView];
  const data = new DataView(parsed.binary.buffer, parsed.binary.byteOffset + (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0));
  const expected = prints.printUvs(state.pieceMetas[0].localUvs, {}, fabric.print, false);
  for (let k = 0; k < 20; k++) near(data.getFloat32(k * 4, true), expected[k], 1e-6, 'baked print coordinate');
  const plain = exporter.buildExportSceneGroup([], null, fabric, 'fabric', { ...options, includeTextures: false }, state);
  const plainUv = plain.group.children[0].geometry.getAttribute('uv').array;
  near(plainUv[0], state.pieceMetas[0].localUvs[0], 1e-9, 'without the texture the pattern coordinates stay');
});

// NEW (custom prints, PLAN-custom-prints.md): new kinds, the ready-made designs and My prints.
const library = await compileSource('../src/fabric/printLibrary.ts');
const kindPrint = (kind, params = {}, colors) => { const info = prints.kindInfo(kind); return { kind, colors: colors ?? info.colors.slice(), repeatMm: info.repeatMm, angleDeg: 0, params: { ...info.params, ...params } }; };

test('new prints: seamless tiles with the coverage their settings ask for, and the fast sampler matches full supersampling', () => {
  // Share of the tile nearest to one of the print's colours (edge pixels count for the nearer colour).
  const size = 96, share = (print, index) => {
    const pixels = prints.geometricTilePixels(print, size), colours = print.colors.map((hex) => [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16)));
    let match = 0;
    for (let k = 0; k < pixels.length; k += 4) {
      const distance = colours.map(([r, g, b]) => Math.abs(pixels[k] - r) + Math.abs(pixels[k + 1] - g) + Math.abs(pixels[k + 2] - b));
      if (distance.indexOf(Math.min(...distance)) === index) match++;
    }
    return match / (size * size);
  };
  near(share(kindPrint('chevron', { ratio: 0.3 }), 0), 0.3, 0.03, 'chevron: ground share');
  near(share(kindPrint('windowpane', { line: 0.1 }), 1), 1 - 0.9 * 0.9, 0.03, 'windowpane: line share');
  near(share(kindPrint('herringbone'), 1), 0.5, 0.03, 'herringbone: half twill');
  near(share(kindPrint('argyle', { line: 0.005 }), 1), 0.5, 0.04, 'argyle: half diamond');
  near(share(kindPrint('motif', { shape: 0, layout: 0, size: 0.8, outline: 0 }), 1), Math.PI * 0.36 ** 2, 0.03, 'motif: one dot of the asked size');
  near(share(kindPrint('motif', { shape: 2, layout: 1, size: 0.8, outline: 0 }), 1), 2 * 2 * (0.8 * Math.SQRT1_2 / 2) ** 2, 0.03, 'motif: two diamonds per tile in half-drop');
  const withOutline = kindPrint('motif', { shape: 1, layout: 0, size: 1, outline: 0.25, alt: 0 });
  assert.ok(share(withOutline, 2) > 0.05 && share(withOutline, 1) > 0.05, 'motif: the outline is drawn in the accent colour around the fill');
  const animal = kindPrint('animal');
  assert.ok(share(animal, 1) > 0.05 && share(animal, 2) > 0.05 && share(animal, 0) > 0.5, 'animal: spots and centres on a mostly plain ground');
  const prints2 = [kindPrint('chevron'), kindPrint('argyle'), kindPrint('windowpane', { line: 0.06 }), kindPrint('herringbone'), animal, ...[0, 1, 2, 3].map((layout) => kindPrint('motif', { layout, shape: 3, outline: 0.2, alt: 1 }))];
  for (const print of prints2) {
    const pixels = prints.geometricTilePixels(print, size), step = (x0, x1) => { let sum = 0; for (let row = 0; row < size; row++) for (let c = 0; c < 3; c++) sum += Math.abs(pixels[(row * size + x0) * 4 + c] - pixels[(row * size + x1) * 4 + c]); return sum; };
    const stepY = (y0, y1) => { let sum = 0; for (let col = 0; col < size; col++) for (let c = 0; c < 3; c++) sum += Math.abs(pixels[(y0 * size + col) * 4 + c] - pixels[(y1 * size + col) * 4 + c]); return sum; };
    let inner = 0, innerY = 0; for (let x = 0; x < size - 1; x++) { inner = Math.max(inner, step(x, x + 1)); innerY = Math.max(innerY, stepY(x, x + 1)); }
    assert.ok(step(size - 1, 0) <= inner && stepY(size - 1, 0) <= innerY, `${print.kind} ${print.params.layout ?? ''}: the wrap is no harsher than any inner step`);
  }
  // The sampler skips the extra samples only where a pixel's corners and centre agree: compare with all nine everywhere.
  for (const print of [stripes, kindPrint('tartan'), kindPrint('polka'), ...prints2]) {
    const fast = prints.geometricTilePixels(print, 64), colourAt = prints.printColorFunction(print), samples = [1 / 6, 0.5, 5 / 6];
    let worst = 0;
    for (let row = 0; row < 64; row++) for (let column = 0; column < 64; column++) for (let c = 0; c < 3; c++) {
      let sum = 0; for (const sy of samples) for (const sx of samples) sum += colourAt((column + sx) / 64, 1 - (row + sy) / 64)[c];
      worst = Math.max(worst, Math.abs(fast[(row * 64 + column) * 4 + c] - Math.trunc(sum / 9)));
    }
    assert.ok(worst <= (print.kind === 'animal' || print.kind === 'motif' ? 64 : 2), `${print.kind}: the fast tile matches full supersampling (worst ${worst} of 255; on this tiny tile only star points and ring gaps thinner than a pixel may differ)`);
  }
});

test('ready-made designs: unique, valid as they stand, and each one draws', () => {
  const ids = library.PRINT_DESIGNS.map((design) => design.id);
  assert.equal(new Set(ids).size, ids.length, 'unique ids');
  assert.ok(library.PRINT_DESIGNS.length >= 20, 'a real choice of designs');
  for (const design of library.PRINT_DESIGNS) {
    assert.deepEqual(prints.sanitizePrint(design.print, design.print.colors[0]), design.print, `${design.name} is already a valid print`);
    if (design.print.kind !== 'floral') assert.ok(prints.geometricTilePixels(design.print, 16), `${design.name} draws a tile`);
  }
  const kinds = new Set(library.PRINT_DESIGNS.map((design) => design.print.kind));
  for (const kind of ['chevron', 'argyle', 'windowpane', 'herringbone', 'animal', 'motif']) assert.ok(kinds.has(kind), `a ready-made ${kind}`);
  assert.deepEqual(prints.sanitizePrint({ kind: 'motif', params: { dot: 0.3, shape: 42, layout: -3, size: 0.5 } }, '#123456').params,
    { shape: 8, layout: 0, size: 0.5, turn: 0, outline: 0, alt: 0, seed: 1 }, 'motif settings clamp, and settings of other kinds are dropped');
});

test('My prints: save, validate, merge an imported library and survive the browser store', () => {
  const store = new Map(), storage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value) };
  assert.deepEqual(library.loadLibrary(storage), [], 'an empty browser has no saved prints');
  const motif = kindPrint('motif', { shape: 4 });
  let saved = library.addToLibrary([], '  Sample hearts  ', motif, 5);
  saved = library.addToLibrary(saved, '', kindPrint('chevron'), 6);
  assert.deepEqual(saved.map((entry) => entry.name), ['My print', 'Sample hearts'], 'newest first, names trimmed, a blank name gets a default');
  saved[1].print.colors[0] = saved[1].print.colors[0]; motif.colors[1] = '#000000';
  assert.notEqual(saved[1].print.colors[1], '#000000', 'a saved print is a copy, not the live print');
  assert.ok(library.storeLibrary(saved, storage));
  assert.deepEqual(library.loadLibrary(storage), saved, 'the browser store round-trips the library');
  store.set(library.LIBRARY_KEY, '{not json'); assert.deepEqual(library.loadLibrary(storage), [], 'a damaged store reads as empty');
  const messy = library.sanitizeLibrary([null, { name: 'x', print: { kind: 'paisley' } }, { id: 'BAD ID!', name: 'a'.repeat(80), print: kindPrint('windowpane') }, { id: 'same', print: kindPrint('stripes') }, { id: 'same', print: kindPrint('argyle') }]);
  assert.equal(messy.length, 3, 'unknown kinds and junk are dropped');
  assert.equal(messy[0].name.length, 40); assert.equal(new Set(messy.map((entry) => entry.id)).size, 3, 'ids are made unique');
  assert.equal(library.sanitizeLibrary(Array.from({ length: 80 }, () => ({ print: kindPrint('chevron') }))).length, library.MAX_SAVED_PRINTS, 'at most 60 are kept');
  const file = JSON.parse(JSON.stringify({ format: library.LIBRARY_FORMAT, version: 1, prints: [...saved, { id: 'new-one', name: 'Argyle', print: kindPrint('argyle') }] }));
  assert.deepEqual(library.readLibraryFile({ prints: saved }), [], 'a file without the library format is not read');
  const merged = library.mergeLibrary(saved, library.readLibraryFile(file));
  assert.equal(merged.added, 1, 'designs already in the library are not added twice');
  assert.deepEqual(merged.library.map((entry) => entry.name), ['My print', 'Sample hearts', 'Argyle']);
  const image = { kind: 'image', colors: ['#ffffff'], repeatMm: 100, angleDeg: 0, params: {}, image: { id: 'c'.repeat(64), name: 'logo.png', widthPx: 10, heightPx: 10 } };
  assert.deepEqual(library.libraryImageIds(library.addToLibrary(saved, 'Logo', image)), ['c'.repeat(64)], 'an image print brings its image into an export');
});
