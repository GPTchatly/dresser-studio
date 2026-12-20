// NEW: production component callback integration, separate from live-browser verification.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import { componentCallbacks, findElements } from './component-callback-harness.mjs';
register('./offline-loader.mjs', import.meta.url);
const { App } = await import('../.test-build/src/App.js');
const { PatternEditor2D } = await import('../.test-build/src/components/PatternEditor2D.js');
const { SeamsPanel } = await import('../.test-build/src/components/WorkspacePanels.js');
const { Viewport3D } = await import('../.test-build/src/components/Viewport3D.js');
const { pieceOffset } = await import('../.test-build/src/project/patternGeometry.js');
const { getPatternOutlines } = await import('../.test-build/src/project/seamAllowance.js');
const project = JSON.parse(await readFile(new URL('../examples/sample-dress.dresser.json', import.meta.url), 'utf8'));
const component = (tree, type) => findElements(tree, element => element.type === type)[0];
const noop = () => {};
const editorProps = {
  pieces: project.pieces, selectedPieceId: null, seamLinks: project.seamLinks, selectedEdges: [], selectedSeamId: null,
  onSelectPiece: noop, onUpdatePiecePoints: noop, onUpdatePieceLayout: noop, onCreatePiece: () => false,
  keyboardEnabled: true, patternFilter: 'ALL', onEdgeSelect: noop, onSeamSelect: noop, tool: 'seam',
  onToolChange: noop, onNotify: noop, allowanceEdge: null, onAllowanceEdgeSelect: noop, onMirrorPiece: noop,
};
function pointerAt(piece, edgeIndex, inset = 0) {
  const edge = getPatternOutlines(piece).stitchEdges[edgeIndex], offset = pieceOffset(piece);
  return { button: 0, pointerId: 1, altKey: false, shiftKey: false,
    clientX: 150 + ((edge.a.x + edge.b.x) / 2 + offset.x) * .25 + inset,
    clientY: 460 - ((edge.a.y + edge.b.y) / 2 + offset.y) * .25,
    currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0 }), setPointerCapture: noop },
  };
}

test('actual Sew tool handler finds the saved shoulder from its second joined segment', () => {
  const seam = project.seamLinks.find(item => item.id === 'sample-right-shoulder');
  const piece = project.pieces.find(item => item.id === seam.toPieceId), inspected = [], authoring = [];
  const editor = componentCallbacks(PatternEditor2D, { ...editorProps, onSeamSelect: id => inspected.push(id), onEdgeSelect: edge => authoring.push(edge) });
  const canvas = findElements(editor.render(), item => item.type === 'canvas')[0];
  canvas.props.onPointerDown(pointerAt(piece, seam.toEdges[1]));
  assert.equal(inspected.at(-1), seam.id);
  assert.deepEqual(authoring[0].edgeIndices, seam.toEdges);
});

test('normal Select tool can inspect a sewn side and closed darts remain clickable in Sew mode', () => {
  const side = project.seamLinks.find(item => item.id === 'sample-right-side');
  const piece = project.pieces.find(item => item.id === side.fromPieceId), inspected = [];
  const editor = componentCallbacks(PatternEditor2D, { ...editorProps, selectedPieceId: piece.id, tool: 'select', onSeamSelect: id => inspected.push(id) });
  const canvas = findElements(editor.render(), item => item.type === 'canvas')[0];
  canvas.props.onPointerDown(pointerAt(piece, side.fromEdges[1])); canvas.props.onPointerUp();
  assert.equal(inspected.at(-1), side.id);
  const dart = project.seamLinks.find(item => item.kind === 'dart' && item.fromPieceId === 'sample-back');
  const back = project.pieces.find(item => item.id === dart.fromPieceId), authoring = [];
  const dartEditor = componentCallbacks(PatternEditor2D, { ...editorProps, onSeamSelect: id => inspected.push(id), onEdgeSelect: edge => authoring.push(edge) });
  findElements(dartEditor.render(), item => item.type === 'canvas')[0].props.onPointerDown(pointerAt(back, dart.fromEdge));
  assert.equal(inspected.at(-1), dart.id);
  assert.equal(authoring.length, 0, 'closed dart inspection does not add its removed leg to a new seam');
});

test('App wires right selection to the sidebar and preserves unfinished authoring selections', () => {
  const previous = { document: globalThis.document, HTMLInputElement: globalThis.HTMLInputElement, HTMLTextAreaElement: globalThis.HTMLTextAreaElement, localStorage: globalThis.localStorage };
  globalThis.document = { activeElement: null };
  globalThis.HTMLInputElement = class {};
  globalThis.HTMLTextAreaElement = class {};
  globalThis.localStorage = { getItem: () => JSON.stringify(project), setItem: noop };
  try {
    const app = componentCallbacks(App), draft = { pieceId: 'sample-front', edgeIndex: 6, edgeIndices: [6] };
    let tree = app.render();
    component(tree, PatternEditor2D).props.onEdgeSelect(draft);
    tree = app.render();
    component(tree, PatternEditor2D).props.onSeamSelect('sample-right-shoulder');
    tree = app.render();
    assert.equal(component(tree, SeamsPanel).props.selectedSeamId, 'sample-right-shoulder');
    assert.deepEqual(component(tree, PatternEditor2D).props.selectedEdges, [draft]);
    component(tree, SeamsPanel).props.onSelectSeam('sample-left-side');
    tree = app.render();
    assert.equal(component(tree, PatternEditor2D).props.selectedSeamId, 'sample-left-side');
    assert.deepEqual(component(tree, PatternEditor2D).props.selectedEdges, [draft]);
    component(tree, SeamsPanel).props.onDelete('sample-left-side');
    tree = app.render();
    assert.equal(component(tree, PatternEditor2D).props.selectedSeamId, null);
    assert.equal(component(tree, PatternEditor2D).props.seamLinks.some(item => item.id === 'sample-left-side'), false);
  } finally { for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } }
});

test('matching sidebar row is selected, keyboard reachable and revealed again on repeated requests', () => {
  const selected = 'sample-right-shoulder', selectedIds = [], scrolls = [];
  const props = { pieces: project.pieces, seams: project.seamLinks, selectedEdges: [], selectedSeamId: selected, selectionRequest: 1,
    onSelectSeam: id => selectedIds.push(id), onStart: noop, onCreate: noop, onDelete: noop, onReverse: noop, onCloseDart: noop, onPreviewDart: noop, onCloseAllDarts: noop };
  const panel = componentCallbacks(SeamsPanel, props);
  let tree = panel.render();
  const row = findElements(tree, item => item.props['data-seam-id'] === selected)[0];
  assert.match(row.props.className, /selected/);
  const locate = findElements(row, item => item.type === 'button' && item.props.className === 'seam-locate')[0];
  assert.equal(locate.props['aria-pressed'], true);
  locate.props.onClick(); assert.deepEqual(selectedIds, [selected]);
  assert.equal(findElements(locate, item => item.type === 'button').length, 1, 'edit actions must not be nested in the locate button');
  row.props.ref({ scrollIntoView: options => scrolls.push(options) }); panel.flushEffects();
  assert.deepEqual(scrolls, [{ block: 'nearest', inline: 'nearest' }]);
  tree = panel.render({ ...props, selectionRequest: 2 }); panel.flushEffects();
  assert.equal(scrolls.length, 2);
});

// NEW: selecting a connection must not sacrifice the existing point/layout editing gestures.
test('dragging a vertex or a whole piece does not invoke sewn-edge inspection', () => {
  const piece = { ...structuredClone(project.pieces[0]), id: 'square', points: [{ x: -100, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: -100, y: 200 }], layoutOffsetMm: { x: 0, y: 0 } };
  const seam = { id: 'square-seam', fromPieceId: piece.id, toPieceId: piece.id, fromEdge: 0, toEdge: 2 };
  const inspections = [], points = [], layouts = [];
  const props = { ...editorProps, tool: 'select', pieces: [piece], selectedPieceId: piece.id, seamLinks: [seam], onSeamSelect: id => inspections.push(id), onUpdatePiecePoints: (id, value) => points.push(value), onUpdatePieceLayout: (id, value) => layouts.push(value) };
  const vertexEditor = componentCallbacks(PatternEditor2D, props), canvas = findElements(vertexEditor.render(), item => item.type === 'canvas')[0];
  const event = { ...pointerAt(piece, 0), clientX: 125, clientY: 460 };
  canvas.props.onPointerDown(event); canvas.props.onPointerMove({ ...event, clientX: 129 }); canvas.props.onPointerUp();
  assert.equal(points.length, 1); assert.equal(points[0][0].x, -84); assert.deepEqual(inspections, []);
  const pieceEditor = componentCallbacks(PatternEditor2D, { ...props, selectedPieceId: null }), pieceCanvas = findElements(pieceEditor.render(), item => item.type === 'canvas')[0];
  const inside = { ...pointerAt(piece, 0), clientY: 459 };
  pieceCanvas.props.onPointerDown(inside); pieceCanvas.props.onPointerMove({ ...inside, clientX: inside.clientX + 10 }); pieceCanvas.props.onPointerUp();
  assert.equal(layouts.length, 1); assert.equal(layouts[0].x, 40); assert.deepEqual(inspections, []);
});

test('Space on a sidebar button stays a button action and Space outside controls toggles simulation', () => {
  const keys = ['document', 'HTMLInputElement', 'HTMLTextAreaElement', 'localStorage', 'window'];
  const previous = Object.fromEntries(keys.map(key => [key, globalThis[key]])), listeners = new Map();
  globalThis.document = { activeElement: null };
  globalThis.HTMLInputElement = class {}; globalThis.HTMLTextAreaElement = class {};
  globalThis.localStorage = { getItem: () => JSON.stringify(project), setItem: noop };
  globalThis.window = { addEventListener: (type, callback) => listeners.set(type, callback), removeEventListener: type => listeners.delete(type), setTimeout };
  const app = componentCallbacks(App);
  try {
    app.render(); app.flushEffects();
    const keydown = listeners.get('keydown'); assert.equal(typeof keydown, 'function');
    let prevented = 0;
    const event = { target: { closest: selector => selector.includes('button') ? {} : null }, code: 'Space', key: ' ', preventDefault: () => prevented++ };
    keydown(event);
    assert.equal(component(app.render(), Viewport3D).props.isSimulating, false);
    assert.equal(prevented, 0, 'the browser retains the default Space activation on a focused button');
    keydown({ ...event, target: { closest: () => null } });
    assert.equal(component(app.render(), Viewport3D).props.isSimulating, true); assert.equal(prevented, 1);
  } finally { app.dispose(); for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } }
});
