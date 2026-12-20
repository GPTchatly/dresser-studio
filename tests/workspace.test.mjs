// NEW (multi-pattern, PLAN-multi-pattern.md §10): several open patterns on one avatar. The workspace model, its storage and
// migration, the shared Undo history, the tab layout rule, the lineup choice, and the App wiring through the callback harness.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import { componentCallbacks, findElements } from './component-callback-harness.mjs';
register('./offline-loader.mjs', import.meta.url);
const ws = await import('../.test-build/src/project/workspace.js');
const { pushEdit, undoEdit, redoEdit, startHistory, shownTab } = await import('../.test-build/src/project/workspaceHistory.js');
const { AUTOSAVE_KEY, createProject, parseProject } = await import('../.test-build/src/project/project.js');
const { GARMENT_TEMPLATES } = await import('../.test-build/src/data/templates.js');
const { App } = await import('../.test-build/src/App.js');
const { PatternTabs } = await import('../.test-build/src/components/PatternTabs.js');
const { PatternEditor2D } = await import('../.test-build/src/components/PatternEditor2D.js');
const { Viewport3D } = await import('../.test-build/src/components/Viewport3D.js');
const source = await readFile(new URL('../examples/sample-dress.dresser.json', import.meta.url), 'utf8');
const sample = parseProject(source);

function twoTabs() {
  const first = ws.splitProject(sample), second = ws.splitProject(createProject(GARMENT_TEMPLATES[1].id));
  return { avatar: first.avatar, tabs: [{ id: 'one', doc: first.doc }, { id: 'two', doc: second.doc }] };
}
const memoryStore = (entries = []) => {
  const map = new Map(entries), writes = [];
  return { map, writes, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { writes.push(key); map.set(key, String(value)); }, removeItem: (key) => map.delete(key),
    key: (index) => [...map.keys()][index] ?? null, get length() { return map.size; } };
};

test('a pattern composed with the avatar is the saved project, and splitting it gives both parts back', () => {
  const { avatar, doc } = ws.splitProject(sample);
  assert.equal('body' in doc || 'pose' in doc || 'appearance' in doc, false);
  const composed = ws.composeDocument(avatar, doc);
  assert.deepEqual(composed, sample);
  assert.equal(JSON.stringify(composed), JSON.stringify(sample), 'same keys in the same order, so files and autosaves read as before');
  assert.equal(composed.pieces, sample.pieces, 'no copy is made');
});

test('an avatar edit reaches every pattern, a pattern edit one, and unchanged parts keep their objects', () => {
  const workspace = twoTabs(), project = ws.composeProject(workspace, 'one');
  assert.equal(ws.applyProjectEdit(workspace, 'one', { ...project }), workspace, 'nothing changed: the same workspace');
  const renamed = ws.applyProjectEdit(workspace, 'one', { ...project, name: 'Renamed' });
  assert.equal(renamed.avatar, workspace.avatar); assert.equal(renamed.tabs[1], workspace.tabs[1]);
  assert.equal(renamed.tabs[0].doc.name, 'Renamed'); assert.equal(renamed.tabs[0].doc.pieces, workspace.tabs[0].doc.pieces);
  const body = { ...project.body, measurements: { ...project.body.measurements, waistCm: 80 } };
  const taller = ws.applyProjectEdit(workspace, 'one', { ...project, body });
  assert.equal(taller.tabs, workspace.tabs, 'an avatar edit leaves every pattern as it was');
  assert.equal(ws.composeProject(taller, 'two').body.measurements.waistCm, 80, 'and the other pattern is on the new body');
  assert.equal(ws.composeProject(taller, 'two').fabric, workspace.tabs[1].doc.fabric, 'with its own fabric');
});

test('tabs: add after the shown one, close (never the last), duplicate, neighbours', () => {
  const workspace = twoTabs();
  const added = ws.addTab(workspace, workspace.tabs[1].doc, 'one', 'three');
  assert.deepEqual(added.workspace.tabs.map((tab) => tab.id), ['one', 'three', 'two']);
  const closed = ws.closeTab(added.workspace, 'three');
  assert.deepEqual(closed.workspace.tabs.map((tab) => tab.id), ['one', 'two']); assert.equal(closed.next, 'two');
  assert.equal(ws.closeTab(workspace, 'two').next, 'one', 'the last tab hands over to its left neighbour');
  assert.throws(() => ws.closeTab({ ...workspace, tabs: [workspace.tabs[0]] }, 'one'), /last open pattern/);
  const copy = ws.duplicateTab(workspace, 'one', 'copy');
  assert.deepEqual(copy.workspace.tabs.map((tab) => tab.id), ['one', 'copy', 'two']);
  assert.equal(copy.workspace.tabs[1].doc.name, `${sample.name} copy`);
  assert.notEqual(copy.workspace.tabs[1].doc.pieces, workspace.tabs[0].doc.pieces); assert.deepEqual(copy.workspace.tabs[1].doc.pieces, workspace.tabs[0].doc.pieces);
  assert.equal(ws.neighbourTab(workspace, 'two', 1), 'one'); assert.equal(ws.neighbourTab(workspace, 'one', -1), 'two');
  let full = workspace;
  while (full.tabs.length < ws.MAX_PATTERNS) full = ws.addTab(full, workspace.tabs[0].doc).workspace;
  assert.throws(() => ws.addTab(full, workspace.tabs[0].doc), /At most 24/);
});

test('one Undo history: steps name the tab they changed, merging stays within one tab', () => {
  const start = twoTabs(), edit = (workspace, tab, name) => ws.applyProjectEdit(workspace, tab, { ...ws.composeProject(workspace, tab), name });
  let history = startHistory(start);
  history = pushEdit(history, edit(history.present, 'one', 'A'), 'one', 'project-name', 1000);
  history = pushEdit(history, edit(history.present, 'one', 'AB'), 'one', 'project-name', 1500);
  assert.equal(history.past.length, 1, 'typing in one pattern is one step');
  history = pushEdit(history, edit(history.present, 'two', 'X'), 'two', 'project-name', 1700);
  assert.equal(history.past.length, 2, 'the same control in another pattern is another step');
  const back = undoEdit(history);
  assert.equal(back.tabId, 'two'); assert.equal(back.history.present.tabs[1].doc.name, start.tabs[1].doc.name);
  const again = undoEdit(back.history);
  assert.equal(again.tabId, 'one'); assert.equal(again.history.present, start);
  const forward = redoEdit(again.history);
  assert.equal(forward.tabId, 'one'); assert.equal(forward.history.present.tabs[0].doc.name, 'AB');
  // Undo of a new tab shows the tab it was opened from; a tab that no longer exists falls back.
  const opened = ws.addTab(start, start.tabs[0].doc, 'one', 'new');
  const undone = undoEdit(pushEdit(startHistory(start), opened.workspace, 'one', '', 0, 'new'));
  assert.equal(shownTab(undone.history.present, undone.tabId, 'new'), 'one');
  assert.equal(redoEdit(undone.history).tabId, 'new');
  assert.equal(shownTab(start, 'gone', 'also-gone'), 'one');
});

test('tabs become one dropdown above 8 patterns or when they do not fit, and come back only with room to spare', () => {
  assert.equal(ws.tabLayout(8, 5000), 'tabs'); assert.equal(ws.tabLayout(9, 5000), 'menu');
  const fits = 3 * ws.TAB_MIN_PX + ws.TAB_ADD_PX;
  assert.equal(ws.tabLayout(3, fits), 'tabs'); assert.equal(ws.tabLayout(3, fits - 1), 'menu');
  assert.equal(ws.tabLayout(3, fits, 'menu'), 'menu', 'no flicker at the edge');
  assert.equal(ws.tabLayout(3, fits + ws.TAB_HYSTERESIS_PX, 'menu'), 'tabs');
});

test('the lineup: the user’s choice in tab order, at most 4; without one, the shown pattern and the next ones', () => {
  const order = ['a', 'b', 'c', 'd', 'e', 'f'];
  assert.deepEqual(ws.lineupPatterns(order, null, 'b', 4), ['b', 'c', 'd', 'e']);
  assert.deepEqual(ws.lineupPatterns(order, null, 'f', 4), ['c', 'd', 'e', 'f'], 'the last tab takes the ones before it');
  assert.deepEqual(ws.lineupPatterns(order, ['e', 'a'], 'c', 4), ['a', 'e'], 'tab order, whatever order they were picked in');
  assert.deepEqual(ws.lineupPatterns(['a', 'c'], ['b', 'c'], 'a', 4), ['c'], 'a closed tab drops out of the choice');
  assert.deepEqual(ws.lineupPatterns(['a', 'c'], ['b'], 'c', 4), ['a', 'c'], 'with none of the choice left, the default lineup');
  assert.deepEqual(ws.lineupPatterns(order, order, 'a', 4), ['a', 'b', 'c', 'd']);
});

test('storage: a v2 autosave becomes the only tab and is left untouched; only changed patterns are written; a broken one is skipped', () => {
  const store = memoryStore([[AUTOSAVE_KEY, source]]);
  const migrated = ws.loadWorkspace(store, () => assert.fail('the autosave is used'));
  assert.equal(migrated.source, 'autosave'); assert.equal(migrated.workspace.tabs.length, 1);
  assert.deepEqual(ws.composeProject(migrated.workspace, migrated.activeId), sample);
  assert.equal(store.writes.length, 0, 'reading writes nothing');
  assert.deepEqual(ws.saveWorkspace(store, migrated.workspace, migrated.activeId, migrated.written), { ok: true });
  assert.equal(store.map.get(AUTOSAVE_KEY), source, 'the v2 autosave is not rewritten by the workspace');
  assert.deepEqual(store.writes.sort(), [ws.patternKey(migrated.activeId), ws.WORKSPACE_KEY].sort());
  // Another pattern and a rename: only those documents are written again.
  const added = ws.addTab(migrated.workspace, ws.splitProject(createProject(GARMENT_TEMPLATES[1].id)).doc, migrated.activeId, 'second').workspace;
  store.writes.length = 0; ws.saveWorkspace(store, added, 'second', migrated.written);
  assert.deepEqual(store.writes, [ws.patternKey('second'), ws.WORKSPACE_KEY]);
  store.writes.length = 0; ws.saveWorkspace(store, added, 'second', migrated.written);
  assert.deepEqual(store.writes, [ws.WORKSPACE_KEY], 'nothing changed: only the index');
  // Reload: both patterns, the order and the shown one come back; the stored documents are not written again.
  const reloaded = ws.loadWorkspace(store, () => assert.fail('the workspace is used'));
  assert.equal(reloaded.source, 'workspace'); assert.equal(reloaded.activeId, 'second');
  assert.deepEqual(reloaded.workspace.tabs.map((tab) => tab.id), [migrated.activeId, 'second']);
  assert.deepEqual(ws.composeProject(reloaded.workspace, migrated.activeId), sample);
  store.writes.length = 0; ws.saveWorkspace(store, reloaded.workspace, reloaded.activeId, reloaded.written);
  assert.deepEqual(store.writes, [ws.WORKSPACE_KEY]);
  // A closed pattern's key goes; a broken pattern is skipped and named, the others open.
  ws.saveWorkspace(store, ws.closeTab(reloaded.workspace, 'second').workspace, migrated.activeId, reloaded.written);
  assert.equal(store.map.has(ws.patternKey('second')), false);
  ws.saveWorkspace(store, added, 'second', reloaded.written);
  store.map.set(ws.patternKey('second'), JSON.stringify({ name: 'Broken one', pieces: [{ points: [] }] }));
  const partial = ws.loadWorkspace(store, () => assert.fail('one pattern still opens'));
  assert.deepEqual(partial.skipped, ['Broken one']); assert.deepEqual(partial.workspace.tabs.map((tab) => tab.id), [migrated.activeId]);
  assert.equal(partial.activeId, migrated.activeId);
  // Nothing stored at all: a new project.
  assert.equal(ws.loadWorkspace(memoryStore(), () => createProject()).source, 'new');
});

// The App with the callback harness: no DOM, no WebGL; effects and timers run when the test says so.
function appSession() {
  const keys = ['document', 'HTMLInputElement', 'HTMLTextAreaElement', 'localStorage', 'window', 'setTimeout', 'clearTimeout'];
  const previous = Object.fromEntries(keys.map((key) => [key, globalThis[key]]));
  const timers = new Map(), store = memoryStore([[AUTOSAVE_KEY, source]]), noop = () => {};
  let timerId = 0;
  globalThis.setTimeout = (callback, delay) => { const id = ++timerId; timers.set(id, { callback, delay }); return id; };
  globalThis.clearTimeout = (id) => timers.delete(id);
  globalThis.HTMLInputElement = class {}; globalThis.HTMLTextAreaElement = class {};
  globalThis.document = { activeElement: null };
  globalThis.window = { setTimeout: globalThis.setTimeout, addEventListener: noop, removeEventListener: noop };
  globalThis.localStorage = store;
  const app = componentCallbacks(App); let tree = app.render();
  const component = (type) => findElements(tree, (element) => element.type === type)[0]?.props;
  const render = () => { app.flushEffects(); tree = app.render(); app.flushEffects(); };
  const autosave = () => { for (const [id, timer] of [...timers]) if (timer.delay === 700) { timers.delete(id); timer.callback(); } render(); };
  render();
  return { store, render, autosave, tabs: () => component(PatternTabs), editor: () => component(PatternEditor2D), viewport: () => component(Viewport3D),
    pose: (value) => findElements(tree, (element) => element.type === 'select' && element.props['aria-label'] === 'Mannequin pose')[0].props.onChange({ target: { value } }),
    undo: () => findElements(tree, (element) => element.type === 'button' && element.props.title === 'Undo (Ctrl/⌘ Z)')[0].props.onClick(),
    dispose: () => { app.dispose(); for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } } };
}

test('the App: a new tab, a rename in it, an avatar edit seen by both, Undo across tabs, and what is stored', () => {
  const app = appSession();
  try {
    const first = app.tabs().activeId;
    assert.equal(app.tabs().tabs.length, 1); assert.equal(app.editor().documentKey, first); assert.equal(app.viewport().documentKey, first);
    app.autosave();
    assert.equal(app.store.map.get(AUTOSAVE_KEY), source, 'the migrated autosave is untouched until the first edit');
    assert.ok(app.store.map.has(ws.WORKSPACE_KEY) && app.store.map.has(ws.patternKey(first)), 'the workspace keys are added');
    app.tabs().onNew(GARMENT_TEMPLATES[1].id); app.render();
    const second = app.tabs().activeId;
    assert.notEqual(second, first); assert.equal(app.tabs().tabs.length, 2);
    assert.equal(app.editor().pieces.length, createProject(GARMENT_TEMPLATES[1].id).pieces.length);
    assert.deepEqual(app.viewport().body, sample.body, 'the new pattern is on the same avatar');
    assert.equal(app.tabs().onSideBySide !== undefined, true, 'Side by side is offered with two patterns');
    app.tabs().onRename('Second pattern'); app.render();
    assert.equal(app.tabs().tabs[1].name, 'Second pattern');
    app.tabs().onActivate(first); app.render();
    assert.deepEqual(app.editor().pieces, sample.pieces, 'the first pattern is shown again, unchanged');
    app.pose('T-pose'); app.render();
    app.tabs().onActivate(second); app.render();
    assert.equal(app.viewport().pose, 'T-pose', 'the avatar edit made in the first tab is the second one’s too');
    app.undo(); app.render();
    assert.equal(app.tabs().activeId, first, 'Undo shows the pattern it changes');
    assert.equal(app.viewport().pose, sample.pose);
    app.undo(); app.render();
    assert.equal(app.tabs().activeId, second); assert.equal(app.tabs().tabs[1].name, createProject(GARMENT_TEMPLATES[1].id).name);
    app.tabs().onClose(second); app.render();
    assert.equal(app.tabs().tabs.length, 1); assert.equal(app.tabs().activeId, first);
    app.undo(); app.render();
    assert.equal(app.tabs().tabs.length, 2); assert.equal(app.tabs().activeId, second, 'Undo brings a closed pattern back and shows it');
    app.autosave();
    const index = JSON.parse(app.store.map.get(ws.WORKSPACE_KEY));
    assert.deepEqual(index.order, [first, second]); assert.equal(index.active, second);
    assert.equal(JSON.parse(app.store.map.get(AUTOSAVE_KEY)).name, createProject(GARMENT_TEMPLATES[1].id).name, 'the v2 autosave follows the shown pattern');
  } finally { app.dispose(); }
});
