// NEW (i18n): the language list in the top bar. It lists the 11 languages by their own
// names, shows the page's language, and hands a language chosen from the table to the App, which switches in place:
// the catalog loads, then <html lang>, the title and the address change (history.replaceState, the query and hash
// kept) and the App renders again in that language. No page opens and nothing is stored at the switch: work in memory
// stays, and the 0.7 s autosave stores it as before. A catalog that cannot load changes nothing, and the App's notice
// says so (the reload banner is for the app's other chunks). Only the latest choice applies: an earlier one whose
// catalog arrives or fails later changes nothing and says nothing. A notice the App shows after a dialog is written
// then, in the language chosen meanwhile, and one shown during a switch reads in the new language, closing when it
// would have. The callbacks run in Node (tests/component-callback-harness.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import { componentCallbacks, findElements } from './component-callback-harness.mjs';
import { PAGES } from '../scripts/site-pages.mjs';
register('./offline-loader.mjs', import.meta.url);
// The catalogs as this file's network serves them: Finnish never arrives (a dropped connection); Portuguese, Italian and
// Russian are slow, held until the test lets them load or fail (settleCatalog); the others load at once. A catalog that
// fails does what Vite's preload helper does in the built app: it fires `vite:preloadError` on the window with the error
// as `payload`, then the import rejects with that same error. The hooks run on their own thread (node:module register),
// so the test reaches them through a message port.
const CATALOG_HOOKS = String.raw`
const outcomes = new Map(), waiting = new Map();
const FAILED = "const error = new TypeError('Failed to fetch dynamically imported module'); const event = new Event('vite:preloadError', { cancelable: true }); event.payload = error; globalThis.window?.dispatchEvent?.(event); throw error;";
export function initialize({ port }) {
  port.on('message', ({ code, outcome }) => { const settle = waiting.get(code); if (settle) settle(outcome); else outcomes.set(code, outcome); });
}
export async function load(url, context, next) {
  const code = /\/src\/i18n\/messages\/(\w+)\.js$/.exec(url)?.[1];
  const outcome = code === 'fi' ? 'fail' : ['pt', 'it', 'ru'].includes(code) ? outcomes.get(code) ?? await new Promise((settle) => waiting.set(code, settle)) : 'load';
  if (outcome === 'fail') return { format: 'module', source: FAILED, shortCircuit: true };
  return next(url, context);
}`;
const { port1: catalogGate, port2: catalogPort } = new MessageChannel();
catalogGate.unref();
register(`data:text/javascript,${encodeURIComponent(CATALOG_HOOKS)}`, { data: { port: catalogPort }, transferList: [catalogPort] });
/** Lets a held catalog (pt, it or ru) arrive (`load`) or fail (`fail`). */
const settleCatalog = (code, outcome) => catalogGate.postMessage({ code, outcome });
const { LanguageSelect } = await import('../.test-build/src/i18n/LanguageSelect.js');
const { LOCALES } = await import('../.test-build/src/i18n/locales.js');
const { loadMessages, setPageTitles } = await import('../.test-build/src/i18n/index.js');
const { reportUnlessSwitcherFailure } = await import('../.test-build/src/i18n/core.js');
const { getNotices, noticeLoadFailed, dismissLoadFailed } = await import('../.test-build/src/boot/notices.js');
const { default: es } = await import('../.test-build/src/i18n/messages/es.js');
const { default: en } = await import('../.test-build/src/i18n/messages/en.js');
const { App } = await import('../.test-build/src/App.js');
const { PatternTabs } = await import('../.test-build/src/components/PatternTabs.js');
const { AvatarChoiceDialog } = await import('../.test-build/src/components/AvatarChoiceDialog.js');
const { WORKSPACE_KEY, patternKey } = await import('../.test-build/src/project/workspace.js');
const { AUTOSAVE_KEY } = await import('../.test-build/src/project/project.js');
setPageTitles(PAGES);

/** Renders the list on a page whose <html lang> is `lang` (no document for undefined); returns the select, the
 *  languages handed to the App and the addresses opened. */
async function renderOn(lang, run) {
  const saved = { document: globalThis.document, location: globalThis.location };
  const calls = { chosen: [], assigned: [] };
  if (lang === undefined) delete globalThis.document; else globalThis.document = { documentElement: { lang } };
  globalThis.location = { assign: (path) => calls.assigned.push(path) };
  try {
    await loadMessages();
    const view = componentCallbacks(LanguageSelect, { onChoose: (code) => calls.chosen.push(code) });
    const select = findElements(view.render(), (element) => element.type === 'select')[0];
    await run(select, calls);
  } finally { for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } }
}
const choose = (select, value) => select.props.onChange({ target: { value } });

test('the list names the 11 languages in their own words, each marked with its language, the page\'s one chosen', async () => {
  await renderOn('en', (select) => {
    assert.equal(select.props['aria-label'], 'Language');
    assert.equal(select.props.value, 'en');
    const options = findElements(select.props.children, (element) => element.type === 'option');
    assert.deepEqual(options.map((option) => [option.props.value, option.props.lang, option.props.children]), LOCALES.map((locale) => [locale.code, locale.htmlLang, locale.nativeName]));
  });
});

test('choosing a language hands its code to the App and opens no page; the list shows the page\'s language until it changes', async () => {
  await renderOn('en', (select, calls) => {
    choose(select, 'es');
    choose(select, 'zh');
    assert.deepEqual(calls, { chosen: ['es', 'zh'], assigned: [] });
    assert.equal(select.props.value, 'en', 'a controlled select: React puts the page\'s language back');
  });
  await renderOn('de', (select, calls) => {
    choose(select, 'en');
    assert.deepEqual(calls, { chosen: ['en'], assigned: [] });
  });
});

test('the page\'s own language or a value outside the table is not handed to the App', async () => {
  await renderOn('en', (select, calls) => {
    for (const value of ['en', 'xx', '/evil/', 'https://example.com/', '']) choose(select, value);
    assert.deepEqual(calls, { chosen: [], assigned: [] });
  });
});

test('on /es/ the list is labelled in Spanish and shows Spanish chosen; with no page at all it is English', async () => {
  await renderOn('es', (select) => {
    assert.equal(select.props['aria-label'], 'Idioma');
    assert.equal(select.props.value, 'es');
  });
  await renderOn(undefined, (select) => assert.equal(select.props.value, 'en'));
});

const LOAD_FAILED = 'This language could not be loaded. Check your connection and try again, or reload the page.';
const ENGLISH_TITLE = PAGES.find((page) => page.code === 'en').title;
const memoryStore = () => {
  const map = new Map(), writes = [];
  return { map, writes, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => { writes.push(key); map.set(key, String(value)); }, removeItem: (key) => map.delete(key),
    key: (index) => [...map.keys()][index] ?? null, get length() { return map.size; } };
};
/** The App as tests/workspace.test.mjs runs it (no DOM; effects, the 0.7 s autosave and other timers run when the test
 *  says) on the root page at /?from=test#pattern, with its language list: `choose` picks a language in the list the App
 *  renders and resolves once the App has switched and rendered again. The window listens for failed chunks as
 *  src/boot/boot.ts has it listen (boot.ts itself starts the whole site when imported, so it is not loaded here). */
function appSession(store) {
  const keys = ['document', 'HTMLInputElement', 'HTMLTextAreaElement', 'localStorage', 'window', 'setTimeout', 'clearTimeout', 'location', 'history'];
  const previous = Object.fromEntries(keys.map((key) => [key, globalThis[key]]));
  const timers = new Map(), assigned = [], replaced = [];
  let timerId = 0;
  globalThis.setTimeout = (callback, delay) => { const id = ++timerId; timers.set(id, { callback, delay }); return id; };
  globalThis.clearTimeout = (id) => timers.delete(id);
  globalThis.HTMLInputElement = class {}; globalThis.HTMLTextAreaElement = class {};
  globalThis.document = { activeElement: null, documentElement: { lang: 'en' }, title: ENGLISH_TITLE };
  globalThis.window = Object.assign(new EventTarget(), { setTimeout: globalThis.setTimeout });
  window.addEventListener('vite:preloadError', (event) => reportUnlessSwitcherFailure(event.payload, noticeLoadFailed));
  globalThis.localStorage = store;
  globalThis.location = { pathname: '/', search: '?from=test', hash: '#pattern', assign: (path) => assigned.push(path) };
  globalThis.history = { state: { kept: true }, replaceState: (state, unused, url) => replaced.push({ state, url }) };
  const app = componentCallbacks(App); let tree = app.render();
  const find = (predicate) => findElements(tree, predicate)[0];
  const render = () => { app.flushEffects(); tree = app.render(); app.flushEffects(); };
  const list = () => findElements(componentCallbacks(LanguageSelect, find((element) => element.type === LanguageSelect).props).render(), (element) => element.type === 'select')[0];
  render();
  return { assigned, replaced,
    autosave: () => { for (const [id, timer] of [...timers]) if (timer.delay === 700) { timers.delete(id); timer.callback(); } render(); },
    /** Runs the timers set for the next task (delay 0), such as the failed-chunk check. */
    nextTask: () => { for (const [id, timer] of [...timers]) if (timer.delay === 0) { timers.delete(id); timer.callback(); } render(); },
    /** The timers set to close the notice (5.5 s); `expireToast` runs them, as when that time is up. */
    toastTimers: () => [...timers].filter(([, timer]) => timer.delay === 5500).map(([id]) => id),
    expireToast: () => { for (const [id, timer] of [...timers]) if (timer.delay === 5500) { timers.delete(id); timer.callback(); } render(); },
    shownId: () => find((element) => element.type === PatternTabs).props.activeId,
    shownName: () => { const tabs = find((element) => element.type === PatternTabs).props; return tabs.tabs.find((tab) => tab.id === tabs.activeId).name; },
    rename: (name) => { find((element) => element.type === PatternTabs).props.onRename(name); render(); },
    /** The App's Undo button, found by its place in the header (its title is in the page's language). */
    undoButton: () => find((element) => element.props?.className === 'header-tools').props.children[0],
    listValue: () => list().props.value,
    choose: (code) => {
      const onChoose = find((element) => element.type === LanguageSelect).props.onChoose;
      let switching;
      const shown = componentCallbacks(LanguageSelect, { onChoose: (chosen) => { switching = onChoose(chosen); } });
      choose(findElements(shown.render(), (element) => element.type === 'select')[0], code);
      return { whileLoading: list().props.value, done: Promise.resolve(switching).then(render) };
    },
    /** Opens `file` as the top bar's Open does, then lets the App read it (a few turns of the event loop) until `ready`. */
    open: async (file, ready) => {
      find((element) => element.type === 'input' && element.props.type === 'file').props.onChange({ target: { files: [file] } });
      for (let turn = 0; turn < 200 && !ready(); turn += 1) { await new Promise((resolve) => setImmediate(resolve)); render(); }
    },
    avatarChoice: () => find((element) => element.type === AvatarChoiceDialog)?.props ?? null,
    chooseAvatar: (choice) => { find((element) => element.type === AvatarChoiceDialog).props.onChoose(choice); render(); },
    toast: () => { const box = find((element) => element.props.className === 'workspace-toast'); return box ? findElements(box.props.children, (element) => element.type === 'span')[0].props.children : null; },
    dispose: () => { app.dispose(); for (const [key, value] of Object.entries(previous)) { if (value === undefined) delete globalThis[key]; else globalThis[key] = value; } } };
}

test('the App: choosing Spanish loads its catalog, sets lang, title and address in place, writes nothing and renders in Spanish', async () => {
  const store = memoryStore(), app = appSession(store);
  try {
    app.autosave();
    const written = store.writes.length;
    assert.equal(app.undoButton().props.title, 'Undo (Ctrl/⌘ Z)');
    const { whileLoading, done } = app.choose('es');
    assert.equal(whileLoading, 'en', 'while the catalog loads the list shows the current language');
    await done;
    assert.equal(document.documentElement.lang, 'es');
    assert.equal(document.title, PAGES.find((page) => page.code === 'es').title);
    assert.deepEqual(app.replaced, [{ state: { kept: true }, url: '/es/?from=test#pattern' }], 'the address is replaced, its query and hash kept');
    assert.deepEqual(app.assigned, [], 'no page opens');
    assert.equal(store.writes.length, written, 'nothing is written at the switch');
    assert.notEqual(es['shell.undoTitle'], 'Undo (Ctrl/⌘ Z)');
    assert.equal(app.undoButton().props.title, es['shell.undoTitle'], 'the App renders again in Spanish');
    assert.equal(app.listValue(), 'es');
    assert.equal(app.toast(), null);
  } finally { app.dispose(); }
});

test('the App: a rename, then a switch: the name stays, Undo still has it, nothing is written then, and the autosave stores it', async () => {
  const store = memoryStore(), app = appSession(store);
  try {
    app.autosave();
    const written = store.writes.length, name = `${app.shownName()} renamed`;
    app.rename(name);
    await app.choose('es').done;
    assert.equal(app.shownName(), name);
    assert.equal(app.undoButton().props.disabled, false, 'the undo history is kept');
    assert.equal(store.writes.length, written, 'the switch writes nothing');
    app.autosave();
    const pattern = patternKey(app.shownId());
    assert.deepEqual(store.writes.slice(written), [pattern, WORKSPACE_KEY, AUTOSAVE_KEY], 'the 0.7 s autosave stores the rename as before');
    assert.deepEqual([JSON.parse(store.map.get(pattern)).name, JSON.parse(store.map.get(AUTOSAVE_KEY)).name], [name, name]);
  } finally { app.dispose(); }
});

test('the App: a catalog that cannot load leaves the language, title and address; its notice says so, and no reload banner', async () => {
  const store = memoryStore(), app = appSession(store);
  try {
    app.autosave();
    const written = store.writes.length;
    await app.choose('fi').done;
    app.nextTask();
    assert.equal(app.toast(), LOAD_FAILED);
    assert.equal(getNotices().loadFailed, false, 'the App\'s notice alone speaks of the catalog');
    assert.equal(document.documentElement.lang, 'en');
    assert.equal(document.title, ENGLISH_TITLE);
    assert.deepEqual(app.replaced, []);
    assert.equal(app.listValue(), 'en');
    assert.equal(app.undoButton().props.title, 'Undo (Ctrl/⌘ Z)');
    assert.equal(store.writes.length, written);
  } finally { app.dispose(); }
});

test('the App: English chosen while a slower catalog loads wins, whether that catalog then arrives or fails (no notice, no banner)', async () => {
  for (const [slow, outcome] of [['pt', 'load'], ['it', 'fail']]) {
    const store = memoryStore(), app = appSession(store);
    try {
      await app.choose('es').done;
      const late = app.choose(slow);
      assert.equal(late.whileLoading, 'es', `${slow}: while it loads the list shows the latest language applied`);
      await app.choose('en').done;
      settleCatalog(slow, outcome);
      await late.done;
      app.nextTask();
      assert.equal(document.documentElement.lang, 'en', `${slow} ${outcome}: the earlier choice changes nothing`);
      assert.equal(document.title, ENGLISH_TITLE);
      assert.deepEqual(app.replaced.map(({ url }) => url), ['/es/?from=test#pattern', '/?from=test#pattern']);
      assert.equal(app.listValue(), 'en');
      assert.equal(app.undoButton().props.title, 'Undo (Ctrl/⌘ Z)', 'the App stays in English');
      assert.equal(app.toast(), null, 'no notice for a choice already replaced');
      assert.equal(getNotices().loadFailed, false, 'and no reload banner');
    } finally { app.dispose(); }
  }
});

test('the App: any other chunk that fails still raises the reload banner, also while a catalog the list chose is loading', async () => {
  const app = appSession(memoryStore());
  /** What Vite's preload helper does for a chunk of the app that fails (the PDF reader, say). */
  const chunkFails = () => { const event = new Event('vite:preloadError', { cancelable: true }); event.payload = new TypeError('Failed to fetch dynamically imported module'); window.dispatchEvent(event); app.nextTask(); };
  try {
    chunkFails();
    assert.equal(getNotices().loadFailed, true, 'the banner, as before');
    dismissLoadFailed();
    const russian = app.choose('ru');
    chunkFails();
    assert.equal(getNotices().loadFailed, true, 'only the catalog\'s own failure is left to the App');
    settleCatalog('ru', 'load');
    await russian.done;
  } finally { dismissLoadFailed(); app.dispose(); }
});

test('the App: a file opened before a switch and kept on this avatar after it gets its notice whole in the new language', async () => {
  const example = JSON.parse(await readFile(new URL('../examples/sample-dress.dresser.json', import.meta.url), 'utf8'));
  // Saved in another pose, so the avatar choice opens; its embedded print image has no image header, so it is refused.
  const name = 'Opened across a switch', image = { id: 'a'.repeat(64), name: 'tile', widthPx: 8, heightPx: 8, dataUrl: 'data:image/png;base64,AAAAAAAA' };
  const source = JSON.stringify({ ...example, name, pose: 'T-pose', assets: { images: [image] } });
  const store = memoryStore(), app = appSession(store);
  try {
    await app.open({ size: source.length, text: async () => source }, () => app.avatarChoice() !== null);
    assert.ok(app.avatarChoice(), 'the file was saved on another avatar: the choice is asked');
    await app.choose('es').done;
    app.chooseAvatar('keep');
    const refused = 'The embedded image “tile” is not a readable PNG, JPEG or WebP image.';
    assert.equal(app.toast(), es['shell.openedInTab'].replace('{name}', name).replace('{note}', es['shell.imagesRefused'].replace('{refused}', refused)),
      'the App\'s words are Spanish; the refusal itself is the image check\'s own text');
  } finally { app.dispose(); }
});

test('the App: a notice shown in English when Spanish is chosen reads in Spanish, with its content, and closes when it would have', async () => {
  const store = memoryStore(), app = appSession(store);
  try {
    app.autosave();
    // The shown pattern as a file under another name: the same avatar, so it opens at once and the App says so.
    const name = 'Opened before a switch', source = JSON.stringify({ ...JSON.parse(store.map.get(AUTOSAVE_KEY)), name });
    await app.open({ size: source.length, text: async () => source }, () => app.toast() !== null);
    const opened = (messages) => messages['shell.openedInTab'].replace('{name}', name).replace('{note}', '');
    assert.equal(app.toast(), opened(en));
    const timers = app.toastTimers();
    assert.equal(timers.length, 1);
    await app.choose('es').done;
    assert.notEqual(opened(es), opened(en));
    assert.equal(app.toast(), opened(es), 'the notice is written again in Spanish, with the same name');
    assert.deepEqual(app.toastTimers(), timers, 'the switch neither restarts nor ends its timer');
    app.expireToast();
    assert.equal(app.toast(), null, 'it closes when that timer ends');
  } finally { app.dispose(); }
});
