// NEW: exercise the shipped App against the actual Outline 3 and authored mannequin.
// This checks callback/history/body-ready wiring; it does not claim DOM or WebGL rendering.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import { componentCallbacks, findElements } from './component-callback-harness.mjs';
import { samplePreview } from './sample-fixture.mjs';
import { FRONT, BACK } from './trouser-fixture.mjs';
register('./offline-loader.mjs', import.meta.url);
const { App } = await import('../.test-build/src/App.js');
const { PatternEditor2D } = await import('../.test-build/src/components/PatternEditor2D.js');
const { BodyPanel, PiecesPanel } = await import('../.test-build/src/components/WorkspacePanels.js');
const { Viewport3D } = await import('../.test-build/src/components/Viewport3D.js');
const { contourToPiece } = await import('../.test-build/src/import/geometry.js');
const { getPatternOutlines } = await import('../.test-build/src/project/seamAllowance.js');
const { mapPatternPointToInitial3D } = await import('../.test-build/src/physics/clothMesh.js');
const { analyseBodyPattern, createBodyArrangementContext } = await import('../.test-build/src/project/bodyArrangement.js');
const { parseMannequinAssets, createMannequinGeometry } = await import('../.test-build/src/mannequin/mannequin.js');
const { createMirroredCopy } = await import('../.test-build/src/project/patternTransforms.js');
const { analyzePatternTopology } = await import('../.test-build/src/project/sewingTopology.js');
const { createDartConnection } = await import('../.test-build/src/project/sewingOperations.js');
const { DEFAULT_COPY_PLACEMENT } = await import('../.test-build/src/project/placementActions.js');
const { AUTOSAVE_KEY, parseProject } = await import('../.test-build/src/project/project.js');
const example = JSON.parse(await readFile(new URL('../examples/sample-dress.dresser.json', import.meta.url), 'utf8'));
const assets = parseMannequinAssets(JSON.parse(await readFile(new URL('../assets/models/makehuman-female.json', import.meta.url), 'utf8')));
const contexts = new Map(), noop = () => {};
const close = (actual, expected, tolerance = 1e-6) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should equal ${expected}`);
const component = (tree, type) => findElements(tree, element => element.type === type)[0];
const bodySignature = ({ body, pose }) => JSON.stringify({ measurements: body.measurements, breasts: body.breasts, pose });
const textOf = value => typeof value === 'string' || typeof value === 'number' ? String(value) : Array.isArray(value) ? value.map(textOf).join('') : value?.props ? textOf(value.props.children) : '';
const button = (tree, label) => findElements(tree, element => element.type === 'button' && textOf(element.props.children) === label)[0];
const titleButton = (tree, title) => findElements(tree, element => element.type === 'button' && element.props.title === title)[0];
const findPiece = (app, id) => app.editor().pieces.find(piece => piece.id === id);

function contextFor(body, pose = 'T-pose') {
  const key = bodySignature({ body, pose });
  if (!contexts.has(key)) {
    const geometry = createMannequinGeometry(assets, body, pose);
    contexts.set(key, createBodyArrangementContext(geometry)); geometry.dispose();
  }
  return contexts.get(key);
}
function outlineThreeProject(heightCm = 170) {
  assert.equal(samplePreview.contours[2].name, 'Outline 3');
  const front = { ...contourToPiece(samplePreview.contours[0], 0, 1, 'front', true), id: 'auto-front', seamAllowanceMode: 'none' };
  const back = { ...contourToPiece(samplePreview.contours[2], 1, 1, 'back', true), id: 'auto-back', seamAllowanceMode: 'none' };
  assert.equal(back.points.length, 52);
  const pieces = [front, back], dart = analyzePatternTopology(back, []).darts[0];
  const closedDart = createDartConnection(pieces, [], back.id, dart.id, 'auto-back-dart');
  return parseProject(JSON.stringify({ ...example, name: 'Outline 3 automatic placement', templateId: 'custom', pose: 'T-pose',
    body: { ...example.body, measurements: { ...example.body.measurements, heightCm } }, pieces, seamLinks: [closedDart],
  }));
}
// NEW: the physical mapper is the oracle for centre-edge and full-outline position.
function worldBounds(piece) {
  const outlines = getPatternOutlines(piece); assert.equal(outlines.error, null);
  const mapped = { ...piece, points: outlines.stitch };
  const points = outlines.stitch.map(point => mapPatternPointToInitial3D(mapped, point).map(value => value * 1000));
  return { min: [0, 1, 2].map(axis => Math.min(...points.map(point => point[axis]))), max: [0, 1, 2].map(axis => Math.max(...points.map(point => point[axis]))) };
}
function referenceX(piece) {
  const outlines = getPatternOutlines(piece), analysis = analyseBodyPattern(piece);
  assert.equal(analysis.kind, 'half');
  const edge = outlines.stitchEdges[analysis.centerEdges[0]], point = { x: (edge.a.x + edge.b.x) / 2, y: (edge.a.y + edge.b.y) / 2 };
  return mapPatternPointToInitial3D({ ...piece, points: outlines.stitch }, point)[0] * 1000;
}
function assertBodyPair(source, copy, context, top = context.neckYmm + 10) {
  close(Math.abs(referenceX(source) - context.bodyCenterXmm), 2);
  close(Math.abs(referenceX(copy) - context.bodyCenterXmm), 2);
  close(referenceX(source) + referenceX(copy), context.bodyCenterXmm * 2);
  close(worldBounds(source).max[1], top); close(worldBounds(copy).max[1], top);
  close(source.placement3D.positionMm[2], copy.placement3D.positionMm[2]);
  assert.ok(source.placement3D.positionMm[2] < 0 && source.placement3D.positionMm[2] > -200, 'the back plane should follow the actual body, not the old fixed -260 mm');
}

// NEW: mount no browser; provide actual geometry-derived body context through the imperative ref.
function session(initial = outlineThreeProject(), ready = true) {
  const keys = ['document', 'HTMLInputElement', 'HTMLTextAreaElement', 'localStorage', 'window', 'setTimeout', 'clearTimeout'];
  const previous = Object.fromEntries(keys.map(key => [key, globalThis[key]]));
  const urls = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  const timers = new Map(), storage = new Map([[AUTOSAVE_KEY, JSON.stringify(initial)]]), listeners = new Map(), downloads = [], cameraSides = [];
  let timerId = 0, currentContext = ready ? contextFor(initial.body, initial.pose) : null;
  globalThis.setTimeout = (callback, delay) => { const id = ++timerId; timers.set(id, { callback, delay }); return id; };
  globalThis.clearTimeout = id => timers.delete(id);
  globalThis.HTMLInputElement = class {}; globalThis.HTMLTextAreaElement = class {};
  globalThis.document = { activeElement: null, createElement: tag => { assert.equal(tag, 'a'); return { href: '', download: '', click: noop, remove: noop }; }, body: { appendChild: noop } };
  globalThis.window = { setTimeout: globalThis.setTimeout, addEventListener: (type, callback) => listeners.set(type, callback), removeEventListener: type => listeners.delete(type) };
  globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  URL.createObjectURL = blob => { downloads.push(blob); return `blob:auto-body-test-${downloads.length}`; }; URL.revokeObjectURL = noop;
  const app = componentCallbacks(App); let tree = app.render();
  component(tree, Viewport3D).props.ref.current = {
    getBodyArrangementContext: () => currentContext, showBodySide: side => cameraSides.push(side), resetSimulation: noop,
    getExportSources: () => ({ garmentMeshes: [], mannequinGroup: null, meshStats: {}, simState: null }),
  };
  app.flushEffects();
  const render = () => (tree = app.render());
  const editor = () => component(tree, PatternEditor2D).props;
  const viewport = () => component(tree, Viewport3D).props;
  const panel = () => component(tree, PiecesPanel).props;
  const choose = id => { editor().onAllowanceEdgeSelect({ pieceId: id, edgeIndex: 0 }); render(); return panel(); };
  const changeBody = body => { findElements(tree, element => element.type === 'button' && element.props['data-step'] === 'avatar')[0].props.onClick(); render(); component(tree, BodyPanel).props.onChange(body); render(); };
  const readyBody = (context = currentContext, signature = bodySignature(viewport())) => { currentContext = context; viewport().onBodyArrangementReady(context, signature); render(); };
  choose(initial.pieces[1]?.id ?? initial.pieces[0].id);
  return { initial, render, editor, viewport, panel, choose, changeBody, readyBody, storage, downloads, cameraSides,
    context: () => currentContext, setContext: value => { currentContext = value; }, tree: () => tree,
    dispose: () => { app.dispose(); timers.clear(); URL.createObjectURL = urls.create; URL.revokeObjectURL = urls.revoke; for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } },
  };
}

test('default mirrored copies align Outline 3 and its full front to actual 145/170/195 cm bodies', () => {
  for (const height of [145, 170, 195]) {
    const app = session(outlineThreeProject(height));
    try {
      const source = app.editor().pieces[1], front = app.editor().pieces[0], seams = app.editor().seamLinks;
      app.panel().onMirror(source.id, 'horizontal', true); app.render();
      const back = findPiece(app, source.id), copy = app.editor().pieces.at(-1), positionedFront = findPiece(app, front.id), context = app.context();
      assertBodyPair(back, copy, context);
      assert.deepEqual(back.points, source.points); assert.deepEqual(positionedFront.points, front.points);
      close(worldBounds(positionedFront).max[1], context.neckYmm + 10); close(positionedFront.placement3D.positionMm[0], context.bodyCenterXmm);
      assert.equal(back.bodyAlignment, 'upper-body'); assert.equal(copy.bodyAlignment, 'upper-body'); assert.equal(positionedFront.bodyAlignment, 'upper-body');
      assert.deepEqual(back.placement3D.rotationDeg, [0, 180, 0]); assert.deepEqual(copy.placement3D.rotationDeg, [0, 180, 0]);
      assert.strictEqual(app.editor().seamLinks, seams); assert.equal(app.viewport().focusRequest, null);
      assert.deepEqual(app.cameraSides, ['back']); assert.equal(app.viewport().isSimulating, false);
    } finally { app.dispose(); }
  }
});

test('Duplicate then horizontal Flip keeps the half on its body side and restores ordinary facing', () => {
  const app = session();
  try {
    const source = app.editor().pieces[1];
    app.panel().onDuplicate(source.id); app.render();
    const duplicated = app.editor().pieces.at(-1), counterpart = findPiece(app, source.id);
    assert.deepEqual(duplicated.points, source.points); assertBodyPair(counterpart, duplicated, app.context());
    assert.deepEqual(duplicated.placement3D.rotationDeg, [0, 0, 0], 'an equal-hand half turns over only in 3D');
    const initialReferenceX = referenceX(duplicated), beforeFlipBounds = worldBounds(duplicated);
    app.editor().onMirrorPiece(duplicated.id, 'horizontal', false); app.render();
    const flipped = findPiece(app, duplicated.id), unchangedHalf = findPiece(app, source.id);
    assertBodyPair(unchangedHalf, flipped, app.context()); close(referenceX(flipped), initialReferenceX);
    assert.deepEqual(flipped.placement3D.rotationDeg, [0, 180, 0]);
    const afterFlipBounds = worldBounds(flipped);
    beforeFlipBounds.min.forEach((value, axis) => close(afterFlipBounds.min[axis], value));
    beforeFlipBounds.max.forEach((value, axis) => close(afterFlipBounds.max[axis], value));
    assert.deepEqual(app.cameraSides, ['back', 'back']);
  } finally { app.dispose(); }
});

test('the repair action realigns old far-away mirrored halves, retains table positions, and is one undoable edit', () => {
  const initial = outlineThreeProject(145), source = initial.pieces[1];
  source.placement3D.positionMm = [780, 1200, -600]; source.bodyAlignment = 'manual';
  const copy = createMirroredCopy(source, 'horizontal', 'legacy-copy'); copy.placement3D.positionMm = [1200, 1500, -900]; copy.bodyAlignment = 'manual'; initial.pieces.push(copy);
  const app = session(initial);
  try {
    const before = app.editor().pieces, table = before.map(piece => piece.layoutOffsetMm), seams = app.editor().seamLinks;
    app.panel().onAutoAlign('upper-body'); app.render();
    assertBodyPair(findPiece(app, source.id), findPiece(app, copy.id), app.context());
    assert.deepEqual(app.editor().pieces.map(piece => piece.layoutOffsetMm), table);
    assert.deepEqual(app.editor().pieces.map(piece => piece.points), before.map(piece => piece.points));
    assert.strictEqual(app.editor().seamLinks, seams);
    titleButton(app.tree(), 'Undo (Ctrl/⌘ Z)').props.onClick(); app.render();
    assert.strictEqual(app.editor().pieces, before); assert.equal(titleButton(app.tree(), 'Undo (Ctrl/⌘ Z)').props.disabled, true);
  } finally { app.dispose(); }
});

test('repeated automatic copies use body layers rather than a row displaced from the torso', () => {
  const app = session();
  try {
    const sourceId = app.editor().pieces[1].id;
    for (let count = 0; count < 4; count++) { app.panel().onMirror(sourceId, 'horizontal', true); app.render(); }
    const backs = app.editor().pieces.filter(piece => piece.side === 'back');
    assert.equal(backs.length, 5);
    for (const piece of backs) { close(Math.abs(referenceX(piece)), 2); close(worldBounds(piece).max[1], app.context().neckYmm + 10); }
    assert.ok(new Set(backs.map(piece => piece.placement3D.positionMm[2])).size > 1, 'extra instances need separate body-depth layers');
    assert.ok(Math.max(...backs.map(piece => Math.abs(piece.placement3D.positionMm[0]))) < 150, 'automatic copies must not retain the old 327 mm lateral offset');
    assert.equal(new Set(backs.map(piece => JSON.stringify(piece.layoutOffsetMm))).size, backs.length);
  } finally { app.dispose(); }
});

test('one undo/redo restores the full automatic copy transaction, including the repositioned source and front', () => {
  const app = session(outlineThreeProject(195));
  try {
    const before = app.editor().pieces;
    app.panel().onDuplicate(before[1].id); app.render(); const after = app.editor().pieces;
    assert.notDeepEqual(after[0].placement3D, before[0].placement3D); assert.equal(after.length, before.length + 1);
    titleButton(app.tree(), 'Undo (Ctrl/⌘ Z)').props.onClick(); app.render();
    assert.strictEqual(app.editor().pieces, before); assert.equal(titleButton(app.tree(), 'Undo (Ctrl/⌘ Z)').props.disabled, true);
    titleButton(app.tree(), 'Redo (Ctrl/⌘ Shift Z)').props.onClick(); app.render(); assert.strictEqual(app.editor().pieces, after);
  } finally { app.dispose(); }
});

test('mannequin-ready reflow moves only automatic pieces and belongs to the existing body-edit undo step', () => {
  const app = session();
  try {
    const sourceId = app.editor().pieces[1].id;
    app.panel().onDuplicate(sourceId); app.render();
    app.panel().onNudge(sourceId, 'x-positive', 50); app.render();
    const manual = findPiece(app, sourceId), beforeBody = app.viewport(); assert.equal(manual.bodyAlignment, 'manual');
    const changedBody = parseProject(JSON.stringify({ ...app.initial, body: { ...beforeBody.body, measurements: { ...beforeBody.body.measurements, heightCm: 185 } } })).body;
    app.changeBody(changedBody);
    const nextContext = contextFor(changedBody, app.viewport().pose);
    app.readyBody(nextContext);
    assert.deepEqual(findPiece(app, sourceId).placement3D, manual.placement3D); assert.equal(findPiece(app, sourceId).bodyAlignment, 'manual');
    for (const piece of app.editor().pieces.filter(piece => piece.bodyAlignment === 'upper-body')) close(worldBounds(piece).max[1], nextContext.neckYmm + 10);
    titleButton(app.tree(), 'Undo (Ctrl/⌘ Z)').props.onClick(); app.render();
    assert.deepEqual(app.viewport().body, beforeBody.body); assert.deepEqual(app.editor().pieces, beforeBody.pieces);
    assert.equal(app.viewport().body.measurements.heightCm, 170, 'a reflow must not create an extra undo entry');
  } finally { app.dispose(); }
});

test('table edits retain automatic alignment, while explicit numeric, relative, nudge and keep-position flip edits opt out', () => {
  for (const action of ['numeric', 'relative', 'nudge', 'flip']) {
    const app = session();
    try {
      app.panel().onDuplicate(app.editor().pieces[1].id); app.render();
      const piece = app.editor().pieces.at(-1), originalPlacement = structuredClone(piece.placement3D), offset = { x: piece.layoutOffsetMm.x + 123, y: piece.layoutOffsetMm.y + 45 };
      app.editor().onUpdatePieceLayout(piece.id, offset); app.render();
      assert.equal(findPiece(app, piece.id).bodyAlignment, 'upper-body'); assert.deepEqual(findPiece(app, piece.id).placement3D, originalPlacement);
      const current = findPiece(app, piece.id);
      if (action === 'numeric') app.panel().onUpdate({ ...current, placement3D: { ...current.placement3D, positionMm: [300, current.placement3D.positionMm[1], current.placement3D.positionMm[2]] } });
      if (action === 'relative') app.panel().onPlaceRelative(current.id, app.editor().pieces[0].id, 'x-positive', 30);
      if (action === 'nudge') app.panel().onNudge(current.id, 'z-negative', 25);
      if (action === 'flip') app.panel().onMirror(current.id, 'horizontal', false, { ...DEFAULT_COPY_PLACEMENT, placement: 'same' });
      app.render(); const manual = findPiece(app, piece.id);
      assert.equal(manual.bodyAlignment, 'manual', action);
      if (action === 'flip') assert.deepEqual(manual.placement3D, originalPlacement);
      app.readyBody(app.context()); assert.deepEqual(findPiece(app, piece.id).placement3D, manual.placement3D);
    } finally { app.dispose(); }
  }
});

test('body anchors and manual overrides survive the actual Save callback and validated reload', async () => {
  const app = session();
  try {
    app.panel().onAutoAlign('waist'); app.render();
    const source = app.editor().pieces[1];
    app.panel().onDuplicate(source.id); app.render();
    const copy = app.editor().pieces.at(-1);
    assert.equal(copy.bodyAlignment, 'waist'); assertBodyPair(findPiece(app, source.id), copy, app.context(), app.context().waistYmm);
    app.panel().onNudge(app.editor().pieces[0].id, 'z-positive', 10); app.render();
    button(app.tree(), 'Save pattern').props.onClick();
    const downloaded = parseProject(await app.downloads.at(-1).text()), stored = parseProject(app.storage.get(AUTOSAVE_KEY));
    assert.deepEqual(downloaded, stored); assert.deepEqual(downloaded.pieces, app.editor().pieces);
    assert.equal(downloaded.pieces[0].bodyAlignment, 'manual'); assert.equal(downloaded.pieces.at(-1).bodyAlignment, 'waist');
    const invalid = structuredClone(downloaded); invalid.pieces[0].bodyAlignment = 'unrecognised';
    assert.throws(() => parseProject(JSON.stringify(invalid)), /alignment/i);
  } finally { app.dispose(); }
});

test('copying or flipping an upper-body half preserves unrelated automatic waist and hip anchors', () => {
  const initial = outlineThreeProject(), template = initial.pieces[0];
  for (const anchor of ['waist', 'hips']) initial.pieces.push({ ...structuredClone(template), id: `at-${anchor}`, name: `${anchor} panel`, bodyAlignment: anchor,
    points: [{ x: -100, y: 500 }, { x: 100, y: 500 }, { x: 100, y: 900 }, { x: -100, y: 900 }], layoutOffsetMm: { x: anchor === 'waist' ? 1000 : 1500, y: 0 },
  });
  const app = session(initial);
  try {
    app.readyBody(app.context());
    const sourceId = initial.pieces[1].id;
    const baseline = new Map(['waist', 'hips'].map(anchor => [anchor, structuredClone(findPiece(app, `at-${anchor}`))]));
    for (const operation of [
      () => app.panel().onMirror(sourceId, 'horizontal', true, { ...DEFAULT_COPY_PLACEMENT, bodyAnchor: 'upper-body' }),
      () => app.panel().onMirror(sourceId, 'horizontal', false, { ...DEFAULT_COPY_PLACEMENT, bodyAnchor: 'upper-body' }),
    ]) {
      operation(); app.render();
      for (const anchor of ['waist', 'hips']) {
        const piece = findPiece(app, `at-${anchor}`);
        assert.equal(piece.bodyAlignment, anchor);
        assert.deepEqual(piece.placement3D, baseline.get(anchor).placement3D);
        close(worldBounds(piece).max[1], anchor === 'waist' ? app.context().waistYmm : app.context().hipsYmm);
      }
    }
  } finally { app.dispose(); }
});

test('loading and stale mannequin contexts cannot partially edit or reflow the garment', () => {
  const app = session(outlineThreeProject(), false);
  try {
    const before = app.viewport(), sourceId = before.pieces[1].id;
    before.onToggleSimulation(); app.render();
    for (const operation of [() => app.panel().onDuplicate(sourceId), () => app.panel().onMirror(sourceId, 'horizontal', false), () => app.panel().onAutoAlign('upper-body')]) {
      operation(); app.render(); assert.strictEqual(app.editor().pieces, before.pieces); assert.strictEqual(app.editor().seamLinks, before.seamLinks);
      assert.equal(app.viewport().isSimulating, true); assert.equal(titleButton(app.tree(), 'Undo (Ctrl/⌘ Z)').props.disabled, true);
    }
    assert.match(textOf(app.tree()), /mannequin is still updating/i);
    app.setContext(contextFor(before.body, before.pose)); app.panel().onDuplicate(sourceId); app.render();
    const aligned = app.editor().pieces;
    const otherBody = parseProject(JSON.stringify({ ...app.initial, body: { ...before.body, measurements: { ...before.body.measurements, heightCm: 195 } } })).body;
    app.readyBody(contextFor(otherBody, before.pose), bodySignature({ body: otherBody, pose: before.pose }));
    assert.strictEqual(app.editor().pieces, aligned, 'a completed old/new request with the wrong body signature must be ignored');
    assert.equal(app.viewport().body.measurements.heightCm, 170);
  } finally { app.dispose(); }
});

// NEW (12-12): a file saved before trousers keeps its leg pieces flat at the hips, where they reach through the floor and
// NeDO refuses the start. When the mannequin is ready they go round the legs, as Align garment to body puts them.
test('trouser pieces saved flat at the hips go round the legs when the mannequin is ready', () => {
  const front = { ...contourToPiece({ name: 'Front', points: FRONT }, 0, 1, 'front', true), id: 'front', seamAllowanceMode: 'none' };
  const back = { ...contourToPiece({ name: 'Back', points: BACK }, 1, 1, 'back', true), id: 'back', seamAllowanceMode: 'none' };
  const pieces = [front, back, createMirroredCopy(front, 'horizontal', 'front-2'), createMirroredCopy(back, 'horizontal', 'back-2')].map(piece => ({ ...piece, bodyAlignment: 'hips' }));
  const app = session(parseProject(JSON.stringify({ ...example, name: 'Trousers saved flat', templateId: 'custom', pieces, seamLinks: [] })));
  try {
    assert.deepEqual(app.editor().pieces.map(piece => piece.arrangement), ['flat', 'flat', 'flat', 'flat']);
    app.readyBody();
    assert.deepEqual(app.editor().pieces.map(piece => piece.arrangement), ['leg', 'leg', 'leg', 'leg']);
    assert.deepEqual(app.editor().pieces.map(piece => piece.bodyAlignment), ['right-leg', 'left-leg', 'left-leg', 'right-leg']);
  } finally { app.dispose(); }
});
