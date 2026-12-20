// NEW: exercise the shipped App placement callbacks against the user's actual Outline 5 SVG.
// This validates project/history/save wiring, not browser rendering or WebGL interaction.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import { componentCallbacks, findElements } from './component-callback-harness.mjs';
import { samplePreview } from './sample-fixture.mjs';
register('./offline-loader.mjs', import.meta.url);
const { App } = await import('../.test-build/src/App.js');
const { PatternEditor2D } = await import('../.test-build/src/components/PatternEditor2D.js');
const { PiecesPanel } = await import('../.test-build/src/components/WorkspacePanels.js');
const { Viewport3D } = await import('../.test-build/src/components/Viewport3D.js');
const { contourToPiece } = await import('../.test-build/src/import/geometry.js');
const { getPatternOutlines } = await import('../.test-build/src/project/seamAllowance.js');
const { mapPatternPointToInitial3D } = await import('../.test-build/src/physics/clothMesh.js');
const { analyzePatternTopology } = await import('../.test-build/src/project/sewingTopology.js');
const { createDartConnection } = await import('../.test-build/src/project/sewingOperations.js');
const { createMirroredCopy } = await import('../.test-build/src/project/patternTransforms.js');
const { DEFAULT_COPY_PLACEMENT } = await import('../.test-build/src/project/placementActions.js');
const { getPiecePlacementBoundsMm } = await import('../.test-build/src/project/patternPlacement.js');
const { AUTOSAVE_KEY, MAX_PIECES, createProject, parseProject } = await import('../.test-build/src/project/project.js');
const savedExample = JSON.parse(await readFile(new URL('../examples/sample-dress.dresser.json', import.meta.url), 'utf8'));
const noop = () => {};
const close = (actual, expected, message = '') => assert.ok(Math.abs(actual - expected) < 1e-6, `${message}: ${actual} != ${expected}`);
const component = (tree, type) => findElements(tree, element => element.type === type)[0];
function textOf(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(textOf).join('');
  return value?.props ? textOf(value.props.children) : '';
}
const button = (tree, label) => findElements(tree, element => element.type === 'button' && textOf(element.props.children) === label)[0];
const titleButton = (tree, title) => findElements(tree, element => element.type === 'button' && element.props.title === title)[0];

// NEW: Outline 5 has 55 source points and its centre-back reference is edge 54.
// This is the newly reported half, distinct from Outline 3 in the pre-sewn demo.
function outlineFiveProject(extraPieces = []) {
  assert.equal(samplePreview.contours[4].name, 'Outline 5');
  const front = { ...contourToPiece(samplePreview.contours[0], 0, 1, 'front', true), id: 'placement-front', seamAllowanceMode: 'none' };
  const back = { ...contourToPiece(samplePreview.contours[4], 1, 1, 'back', true), id: 'placement-back', seamAllowanceMode: 'none' };
  assert.equal(back.points.length, 55);
  const pieces = [front, back, ...extraPieces];
  const dart = analyzePatternTopology(back, []).darts[0];
  const seam = createDartConnection(pieces, [], back.id, dart.id, 'placement-back-dart');
  return parseProject(JSON.stringify({ ...savedExample, name: 'Outline 5 placement regression', templateId: 'custom', pieces, seamLinks: [seam] }));
}

// NEW: use the solver's actual initial mapping as the geometry oracle. Flat input
// extrema are exact at boundary vertices; this does not reuse the placement helper under test.
function worldBounds(piece) {
  const outlines = getPatternOutlines(piece);
  assert.equal(outlines.error, null);
  const mapping = { ...piece, points: outlines.stitch };
  const points = outlines.cut.map(point => mapPatternPointToInitial3D(mapping, point).map(value => value * 1000));
  return { min: [0, 1, 2].map(axis => Math.min(...points.map(point => point[axis]))), max: [0, 1, 2].map(axis => Math.max(...points.map(point => point[axis]))) };
}
function tableBounds(piece) {
  const cut = getPatternOutlines(piece).cut, offset = piece.layoutOffsetMm ?? { x: piece.side === 'back' ? 1000 : 0, y: 0 };
  return { minX: Math.min(...cut.map(point => point.x + offset.x)), maxX: Math.max(...cut.map(point => point.x + offset.x)), minY: Math.min(...cut.map(point => point.y + offset.y)), maxY: Math.max(...cut.map(point => point.y + offset.y)) };
}
function centerEdgeWorldX(piece) {
  return mapPatternPointToInitial3D(piece, piece.points[54])[0] * 1000;
}

// NEW: minimal host adapters exercise App callbacks and real JSON download/save.
// Timers are captured, so notification/autosave effects cannot leak into other checks.
function session(project = outlineFiveProject()) {
  const keys = ['document', 'HTMLInputElement', 'HTMLTextAreaElement', 'localStorage', 'window', 'setTimeout', 'clearTimeout'];
  const previous = Object.fromEntries(keys.map(key => [key, globalThis[key]]));
  const urls = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  const timers = new Map(), storage = new Map([[AUTOSAVE_KEY, JSON.stringify(project)]]), listeners = new Map(), downloads = [];
  let timerId = 0;
  globalThis.setTimeout = (callback, delay) => { const id = ++timerId; timers.set(id, { callback, delay }); return id; };
  globalThis.clearTimeout = id => timers.delete(id);
  globalThis.HTMLInputElement = class {};
  globalThis.HTMLTextAreaElement = class {};
  globalThis.document = {
    activeElement: null,
    createElement: tag => { assert.equal(tag, 'a'); return { href: '', download: '', click: noop, remove: noop }; },
    body: { appendChild: noop },
  };
  globalThis.window = { setTimeout: globalThis.setTimeout, addEventListener: (type, callback) => listeners.set(type, callback), removeEventListener: type => listeners.delete(type) };
  globalThis.localStorage = { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) };
  URL.createObjectURL = blob => { downloads.push(blob); return `blob:placement-test-${downloads.length}`; };
  URL.revokeObjectURL = noop;
  const app = componentCallbacks(App);
  let tree = app.render(); app.flushEffects();
  const render = () => (tree = app.render());
  const editor = () => component(tree, PatternEditor2D).props;
  const viewport = () => component(tree, Viewport3D).props;
  const panel = () => component(tree, PiecesPanel).props;
  const choose = id => { editor().onAllowanceEdgeSelect({ pieceId: id, edgeIndex: 0 }); render(); return panel(); };
  choose(project.pieces[1]?.id ?? project.pieces[0].id);
  return {
    project, render, editor, viewport, panel, choose, storage, downloads,
    tree: () => tree,
    dispose: () => { app.dispose(); timers.clear(); URL.createObjectURL = urls.create; URL.revokeObjectURL = urls.revoke; for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } },
  };
}

test('App explicit manual duplication separates Outline 5 in both 3D and 2D, including repeated copies', () => {
  const app = session();
  try {
    const source = app.editor().pieces[1], original = JSON.stringify(source), seams = app.editor().seamLinks;
    app.panel().onDuplicate(source.id, { ...DEFAULT_COPY_PLACEMENT, placement: 'x-positive' }); app.render();
    let pieces = app.editor().pieces, first = pieces.at(-1);
    close(worldBounds(first).min[0] - worldBounds(source).max[0], 40, 'first 3D copy gap');
    close(tableBounds(first).minX - tableBounds(source).maxX, 40, 'first table gap');
    assert.deepEqual(first.points, source.points); assert.notEqual(first.id, source.id);
    assert.equal(app.panel().selectedId, first.id); assert.equal(app.viewport().focusRequest.pieceId, first.id);
    assert.equal(app.viewport().isSimulating, false);
    app.panel().onDuplicate(source.id, { ...DEFAULT_COPY_PLACEMENT, placement: 'x-positive' }); app.render();
    pieces = app.editor().pieces; const second = pieces.at(-1);
    close(worldBounds(second).min[0] - worldBounds(first).max[0], 40, 'repeat 3D copy skips first copy');
    close(tableBounds(second).minX - tableBounds(first).maxX, 40, 'repeat table copy skips first copy');
    assert.equal(JSON.stringify(pieces.find(piece => piece.id === source.id)), original);
    assert.strictEqual(app.editor().seamLinks, seams, 'copy creation must not rewrite established sewing');
    assert.equal(pieces.length, 4);
  } finally { app.dispose(); }
});

test('App mirrored-copy placement honors the chosen world direction independently of table direction', () => {
  const app = session();
  try {
    const source = app.editor().pieces[1];
    app.panel().onMirror(source.id, 'horizontal', true, { placement: 'z-negative', gapMm: 75, tableDirection: 'above', tableGapMm: 120 });
    app.render(); const copy = app.editor().pieces.at(-1);
    close(worldBounds(source).min[2] - worldBounds(copy).max[2], 75, 'copy is behind the source');
    close(tableBounds(copy).minY - tableBounds(source).maxY, 120, 'table copy is above source');
    const minX = Math.min(...source.points.map(point => point.x)), maxX = Math.max(...source.points.map(point => point.x));
    copy.points.forEach((point, index) => { close(point.x, minX + maxX - source.points[index].x); close(point.y, source.points[index].y); });
    assert.deepEqual(copy.placement3D.rotationDeg, source.placement3D.rotationDeg);
    assert.equal(app.viewport().focusRequest.pieceId, copy.id);
  } finally { app.dispose(); }
});

test('centred mirrored-pair creation updates both Outline 5 halves in one undo and redo step', () => {
  const app = session();
  try {
    const before = app.editor().pieces, seams = app.editor().seamLinks, source = before[1];
    app.panel().onMirror(source.id, 'horizontal', true, { ...DEFAULT_COPY_PLACEMENT, placement: 'paired', gapMm: 20 });
    app.render(); const after = app.editor().pieces, arranged = after.find(piece => piece.id === source.id), copy = after.at(-1);
    assert.equal(after.length, before.length + 1);
    assert.notDeepEqual(arranged.placement3D.positionMm, source.placement3D.positionMm);
    assert.notDeepEqual(copy.placement3D.positionMm, source.placement3D.positionMm);
    close(centerEdgeWorldX(arranged), -10); close(centerEdgeWorldX(copy), 10);
    assert.deepEqual(arranged.points, source.points); assert.strictEqual(app.editor().seamLinks, seams);
    titleButton(app.tree(), 'Undo (Ctrl/⌘ Z)').props.onClick(); app.render();
    assert.strictEqual(app.editor().pieces, before, 'one Undo restores both the source and copy creation');
    assert.equal(titleButton(app.tree(), 'Undo (Ctrl/⌘ Z)').props.disabled, true);
    titleButton(app.tree(), 'Redo (Ctrl/⌘ Shift Z)').props.onClick(); app.render();
    assert.strictEqual(app.editor().pieces, after, 'one Redo reapplies the complete pair operation');
    assert.deepEqual(app.editor().seamLinks, seams);
  } finally { app.dispose(); }
});

test('an existing overlapping duplicate can be flipped and repaired with the explicitly chosen partner', () => {
  const initial = outlineFiveProject();
  const other = createMirroredCopy(initial.pieces[1], 'horizontal', 'unrelated-mirrored-instance');
  other.placement3D.positionMm[0] = 900; other.layoutOffsetMm.x += 900;
  initial.pieces.push(other);
  const app = session(initial);
  try {
    const source = app.editor().pieces[1], unrelated = app.editor().pieces[2], seams = app.editor().seamLinks;
    app.panel().onDuplicate(source.id, { ...DEFAULT_COPY_PLACEMENT, placement: 'same' }); app.render();
    const copy = app.editor().pieces.at(-1);
    assert.deepEqual(worldBounds(copy), worldBounds(source), 'reproduce the old overlapping duplicate before repairing it');
    app.panel().onMirror(copy.id, 'horizontal', false, { ...DEFAULT_COPY_PLACEMENT, placement: 'same' }); app.render();
    app.panel().onArrangePair(source.id, copy.id, 0); app.render();
    const arranged = app.editor().pieces.find(piece => piece.id === source.id), repaired = app.editor().pieces.find(piece => piece.id === copy.id);
    close(centerEdgeWorldX(arranged), 0); close(centerEdgeWorldX(repaired), 0);
    assert.ok(worldBounds(arranged).max[0] < worldBounds(repaired).max[0]);
    assert.strictEqual(app.editor().pieces.find(piece => piece.id === unrelated.id), unrelated, 'a different recognized mirrored instance is untouched');
    assert.strictEqual(app.editor().seamLinks, seams);
  } finally { app.dispose(); }
});

test('relative placement and body presets survive the actual Save project callback and validated reload', async () => {
  const app = session();
  try {
    const before = app.editor().pieces, source = before[1], reference = before[0], seams = app.editor().seamLinks;
    app.panel().onPlaceRelative(source.id, reference.id, 'x-negative', 60); app.render();
    let moved = app.editor().pieces.find(piece => piece.id === source.id);
    close(worldBounds(reference).min[0] - worldBounds(moved).max[0], 60);
    const x = moved.placement3D.positionMm[0], y = moved.placement3D.positionMm[1];
    for (const side of ['front', 'back']) {
      app.panel().onPlaceBody(source.id, side); app.render();
      moved = app.editor().pieces.find(piece => piece.id === source.id);
      close(moved.placement3D.positionMm[0], x); close(moved.placement3D.positionMm[1], y);
      assert.equal(moved.side, side); assert.equal(moved.placement3D.rotationDeg[1], side === 'front' ? 0 : 180);
      assert.ok(side === 'front' ? moved.placement3D.positionMm[2] > 0 : moved.placement3D.positionMm[2] < 0);
      assert.deepEqual(moved.points, source.points); assert.deepEqual(app.editor().seamLinks, seams);
    }
    button(app.tree(), 'Save pattern').props.onClick();
    const downloaded = parseProject(await app.downloads.at(-1).text()), autosaved = parseProject(app.storage.get(AUTOSAVE_KEY));
    assert.deepEqual(downloaded, autosaved);
    assert.deepEqual(downloaded.pieces, app.editor().pieces);
    assert.deepEqual(downloaded.seamLinks, seams);
    assert.deepEqual(downloaded.pieces[1].points, before[1].points);
    const reread = parseProject(JSON.stringify(downloaded)); assert.deepEqual(reread, downloaded);
  } finally { app.dispose(); }
});

test('Find in 3D reveals and refocuses a piece without editing the project or stopping simulation', () => {
  const app = session();
  try {
    const original = app.viewport(), source = original.pieces[1];
    original.onToggleSimulation(); app.render();
    button(app.tree(), '2D').props.onClick(); app.render();
    assert.equal(app.viewport().isVisible, false); assert.equal(app.viewport().isSimulating, true);
    app.panel().onFocusPiece(source.id); app.render();
    const focused = app.viewport();
    assert.equal(focused.isVisible, true); assert.equal(button(app.tree(), 'Split view').props['aria-pressed'], true);
    assert.equal(focused.isSimulating, true); assert.equal(focused.focusRequest.pieceId, source.id);
    assert.strictEqual(focused.pieces, original.pieces); assert.strictEqual(focused.seamLinks, original.seamLinks);
    assert.strictEqual(focused.body, original.body); assert.strictEqual(focused.fabric, original.fabric);
    assert.equal(titleButton(app.tree(), 'Undo (Ctrl/⌘ Z)').props.disabled, true);
    focused.onFocusPiece(source.id); app.render();
    assert.equal(app.viewport().focusRequest.sequence, focused.focusRequest.sequence + 1);
    assert.strictEqual(app.viewport().pieces, original.pieces);
  } finally { app.dispose(); }
});

test('invalid copy or placement options fail atomically without altering either half, sewing, or history', () => {
  const app = session();
  try {
    const original = app.viewport(), source = original.pieces[1];
    original.onToggleSimulation(); app.render();
    const actions = [
      () => app.panel().onDuplicate(source.id, { ...DEFAULT_COPY_PLACEMENT, placement: 'x-positive', gapMm: -1 }),
      () => app.panel().onMirror(source.id, 'horizontal', true, { ...DEFAULT_COPY_PLACEMENT, placement: 'paired', tableGapMm: -1 }),
      () => app.panel().onMirror(source.id, 'vertical', true, { ...DEFAULT_COPY_PLACEMENT, placement: 'paired' }),
      () => app.panel().onPlaceRelative(source.id, source.id, 'x-positive', 40),
      () => app.panel().onArrangePair(source.id, original.pieces[0].id, 0),
    ];
    for (const action of actions) {
      action(); app.render();
      assert.strictEqual(app.editor().pieces, original.pieces); assert.strictEqual(app.editor().seamLinks, original.seamLinks);
      assert.equal(app.viewport().isSimulating, true);
      assert.equal(titleButton(app.tree(), 'Undo (Ctrl/⌘ Z)').props.disabled, true);
      assert.equal(app.viewport().focusRequest, null);
      assert.ok(findElements(app.tree(), element => element.props.className === 'workspace-toast').length);
    }
  } finally { app.dispose(); }
});

test('a project at the piece limit refuses duplication without disturbing the current project', () => {
  const initial = outlineFiveProject(), source = initial.pieces[1];
  for (let index = initial.pieces.length; index < MAX_PIECES; index++) initial.pieces.push({ ...structuredClone(source), id: `at-limit-${index}` });
  const app = session(initial);
  try {
    const original = app.viewport();
    app.panel().onDuplicate(source.id, { ...DEFAULT_COPY_PLACEMENT, placement: 'x-positive' }); app.render();
    assert.equal(app.editor().pieces.length, MAX_PIECES); assert.strictEqual(app.editor().pieces, original.pieces);
    assert.strictEqual(app.editor().seamLinks, original.seamLinks);
    assert.equal(app.viewport().focusRequest, null);
    assert.equal(titleButton(app.tree(), 'Undo (Ctrl/⌘ Z)').props.disabled, true);
    assert.match(textOf(app.tree()), /already contains 64 pieces/);
  } finally { app.dispose(); }
});

// NEW: demo wrapping ignores stored XYZ, so a nudge must start at its visible envelope.
test('App nudges a wrapped demo piece from its existing envelope rather than its unused stored position', () => {
  const initial = createProject(), source = initial.pieces.find(piece => piece.id === 'dress-front');
  assert.ok(source); assert.notEqual(source.arrangement, 'flat');
  const app = session(initial);
  try {
    app.choose(source.id);
    const before = app.editor().pieces.find(piece => piece.id === source.id), seams = app.editor().seamLinks;
    const bounds = getPiecePlacementBoundsMm(before, { bodyHeightCm: initial.body.measurements.heightCm });
    app.panel().onNudge(source.id, 'x-positive', 50); app.render();
    const after = app.editor().pieces.find(piece => piece.id === source.id), moved = getPiecePlacementBoundsMm(after);
    close(moved.center[0], bounds.center[0] + 50); close(moved.center[1], bounds.center[1]); close(moved.center[2], bounds.center[2]);
    assert.equal(after.arrangement, 'flat'); assert.deepEqual(after.points, before.points);
    assert.deepEqual(app.editor().seamLinks, seams); assert.equal(app.viewport().focusRequest, null, 'nudging preserves the current camera view');
    titleButton(app.tree(), 'Undo (Ctrl/⌘ Z)').props.onClick(); app.render();
    assert.strictEqual(app.editor().pieces.find(piece => piece.id === source.id), before);
  } finally { app.dispose(); }
});
