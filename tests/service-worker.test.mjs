// ONLINE: the service worker and the release list it is built with. The
// worker (src/sw/serviceWorker.js, with a release written in by scripts/release-files.mjs) runs here in a Node VM
// against fake caches, clients and a fake site; the browser check (scripts/check-limits.mjs) runs the built one in
// Chrome. The unregistering worker kept for a fault in the worker itself runs the same way.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { renderServiceWorker, readServiceWorker, readSizes, releaseFiles, releaseId, siteHeaders, workerFileList, writeServiceWorker } from '../scripts/release-files.mjs';

const root = new URL('..', import.meta.url);
const TEMPLATE = fs.readFileSync(new URL('src/sw/serviceWorker.js', root), 'utf8');
const UNREGISTER = fs.readFileSync(new URL('src/sw/unregisterWorker.js', root), 'utf8');
const ORIGIN = 'https://dresser.test';
const ENTRY = '/assets/index-AAAA.js';
const PAGE = `<!doctype html><script type="module" src="${ENTRY}"></script>`;
const FILES = {
  '/index.html': ['editor', PAGE.length], [ENTRY]: ['editor', 10], '/assets/main-BBBB.js': ['editor', 10],
  '/assets/sim-library-CCCC.js': ['fitting', 20], '/assets/nedo-2026.fp32-DDDD.nedw': ['fitting', 30],
  '/assets/pdf-EEEE.js': ['pdf', 40], '/assets/sample-dress.dresser-FFFF.json': ['examples', 50],
  '/pdfjs-6.5.438/cmaps/78-H.bcmap': ['ondemand', 60],
};

/** Objects made inside the VM have its prototypes; what crosses to a page is a structured copy anyway. */
const plainCopy = (value) => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

// --- A fake browser for one worker ------------------------------------------------------------------------------------
function site(overrides = {}) {
  const served = { '/index.html': PAGE, '/': PAGE };
  for (const file of Object.keys(FILES)) if (file !== '/index.html') served[file] = `content of ${file}`;
  return { served, overrides, requests: [] };
}
function response(body, { status = 200, type = 'basic', redirected = false, headers = {} } = {}) {
  const value = new Response(status === 204 || status === 304 ? null : body, { status, headers });
  Object.defineProperty(value, 'type', { value: type });
  Object.defineProperty(value, 'redirected', { value: redirected });
  return value;
}
class FakeCache {
  constructor() { this.entries = new Map(); }
  key(request) { return new URL(typeof request === 'string' ? request : request.url, ORIGIN).pathname; }
  async match(request) { const hit = this.entries.get(this.key(request)); return hit ? hit.clone() : undefined; }
  async put(request, value) { this.entries.set(this.key(request), value); }
  async keys() { return [...this.entries.keys()].map((pathname) => new Request(`${ORIGIN}${pathname}`)); }
}
function browser(script, web = site(), existing = {}) {
  const stores = new Map(Object.entries(existing).map(([name, paths]) => { const cache = new FakeCache(); for (const p of paths) cache.entries.set(p, response('old')); return [name, cache]; }));
  const handlers = {}, messages = [], waits = [], log = { claimed: 0, skipped: 0, unregistered: 0, navigated: [] };
  const clients = [{ url: `${ORIGIN}/`, postMessage: (message) => messages.push(plainCopy(message)), navigate: async (url) => { log.navigated.push(url); } }];
  const self = {
    location: new URL(`${ORIGIN}/sw.js`),
    addEventListener: (type, handler) => { handlers[type] = handler; },
    skipWaiting: async () => { log.skipped++; },
    clients: { matchAll: async () => clients, claim: async () => { log.claimed++; } },
    registration: { unregister: async () => { log.unregistered++; return true; } },
  };
  const caches = {
    open: async (name) => { if (!stores.has(name)) stores.set(name, new FakeCache()); return stores.get(name); },
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  };
  const fetch = async (input) => {
    const url = new URL(typeof input === 'string' ? input : input.url, ORIGIN);
    web.requests.push(url.pathname);
    const queued = web.overrides[url.pathname];
    if (Array.isArray(queued) && queued.length) return queued.shift()();
    if (typeof queued === 'function') return queued();
    return url.pathname in web.served ? response(web.served[url.pathname]) : response('missing', { status: 404 });
  };
  const context = vm.createContext({ self, caches, fetch, URL, Response, Headers, console, setTimeout: (run, ms) => { waits.push(ms); run(); return 0; } });
  vm.runInContext(script, context, { filename: 'sw.js' });
  const run = async (type, event) => {
    const pending = [];
    let answer = null;
    handlers[type]?.({ ...event, waitUntil: (promise) => pending.push(promise), respondWith: (promise) => { answer = promise; } });
    await Promise.all(pending);
    return answer ? await answer : null;
  };
  const request = (pathname, extra = {}) => ({ method: 'GET', url: `${ORIGIN}${pathname}`, mode: 'cors', ...extra });
  const ask = async (data) => { const replies = []; await run('message', { data, ports: [{ postMessage: (reply) => replies.push(plainCopy(reply)) }] }); return replies; };
  return { stores, handlers, messages, waits, log, web, run, request, ask };
}
const worker = (release = 'aaaaaaaaaaaaaaaa', files = FILES) => renderServiceWorker(TEMPLATE, { release, entry: ENTRY, files });
const cached = (b, name = 'dresser-aaaaaaaaaaaaaaaa') => [...(b.stores.get(name)?.entries.keys() ?? [])].sort();

test('the release is written into the template as data; a `$` in it is not a replacement pattern', () => {
  const text = renderServiceWorker(TEMPLATE, { release: '0123456789abcdef', entry: '/assets/index-$&$1.js', files: { '/a$\'b.js': ['editor', 1] } });
  assert.deepEqual(readServiceWorker(text), { release: '0123456789abcdef', entry: '/assets/index-$&$1.js', files: { '/a$\'b.js': ['editor', 1] } });
  assert.throws(() => renderServiceWorker(TEMPLATE.replace('__DRESSER_FILES__', '{}'), { release: 'x', entry: 'y', files: {} }), /must hold __DRESSER_FILES__ once/);
  assert.equal(readServiceWorker(UNREGISTER), null, 'the unregistering worker names no release');
});

test('install saves the editor only, from this site, and refuses a page that is not this release\'s', async () => {
  const b = browser(worker());
  await b.run('install', {});
  assert.deepEqual(cached(b), ['/assets/index-AAAA.js', '/assets/main-BBBB.js', '/index.html']);
  assert.equal(b.log.skipped, 0, 'a new release waits for the next start or "Update ready"');
  const old = site({ '/index.html': () => response('<script src="/assets/index-OLD.js"></script>') });
  const stale = browser(worker(), old);
  await assert.rejects(stale.run('install', {}), /not this release's/);
  const failing = browser(worker(), site({ '/assets/main-BBBB.js': () => response('gone', { status: 404 }) }));
  await assert.rejects(failing.run('install', {}), /HTTP 404/);
});

test('cache first for this release\'s files; anything else goes to the network untouched', async () => {
  const b = browser(worker());
  await b.run('install', {});
  b.web.requests.length = 0;
  assert.equal(await (await b.run('fetch', { request: b.request('/assets/main-BBBB.js') })).text(), 'content of /assets/main-BBBB.js');
  assert.equal(await (await b.run('fetch', { request: b.request('/', { mode: 'navigate' }) })).text(), PAGE);
  assert.equal(await (await b.run('fetch', { request: b.request('/index.html', { mode: 'navigate' }) })).text(), PAGE);
  assert.deepEqual(b.web.requests, [], 'a second start is served from the cache');
  for (const request of [b.request('/assets/main-BBBB.js?v=2'), b.request('/assets/main-BBBB.js', { method: 'POST' }), { method: 'GET', url: 'https://usage.invalid/usage.json', mode: 'cors' },
    b.request('/assets/unknown.js'), b.request('/index.html'), b.request('/other', { mode: 'navigate' }), b.request('/sw.js')]) {
    assert.equal(await b.run('fetch', { request }), null, `${request.method} ${request.url} is not answered by the worker`);
  }
});

test('a file used for the first time is saved when it is this release\'s and answered 200 by this site; others are passed on unsaved', async () => {
  const web = site({
    '/assets/pdf-EEEE.js': [() => response('redirected', { redirected: true }), () => response('opaque', { type: 'opaqueredirect' }), () => response('busy', { status: 503 })],
  });
  const b = browser(worker(), web);
  assert.equal((await b.run('fetch', { request: b.request('/pdfjs-6.5.438/cmaps/78-H.bcmap') })).status, 200);
  assert.ok(cached(b).includes('/pdfjs-6.5.438/cmaps/78-H.bcmap'));
  for (let i = 0; i < 3; i++) await b.run('fetch', { request: b.request('/assets/pdf-EEEE.js') });
  assert.ok(!cached(b).includes('/assets/pdf-EEEE.js'), 'a redirected, opaque or failed answer is not saved');
  await b.run('fetch', { request: b.request('/assets/pdf-EEEE.js') });
  assert.ok(cached(b).includes('/assets/pdf-EEEE.js'));
  const wrongPage = browser(worker(), site({ '/': () => response('<script src="/assets/index-NEW.js"></script>') }));
  assert.match(await (await wrongPage.run('fetch', { request: wrongPage.request('/', { mode: 'navigate' }) })).text(), /index-NEW/, 'the newer page is shown');
  assert.ok(!cached(wrongPage).includes('/index.html'), 'but not saved as this release\'s page');
});

test('a new release takes over at the next start and deletes every other cache', async () => {
  const b = browser(worker('bbbbbbbbbbbbbbbb'), site(), { 'dresser-aaaaaaaaaaaaaaaa': ['/index.html', '/assets/old.js'], 'something-else': ['/x'] });
  await b.run('install', {});
  assert.deepEqual([...b.stores.keys()].sort(), ['dresser-aaaaaaaaaaaaaaaa', 'dresser-bbbbbbbbbbbbbbbb', 'something-else'], 'the old release stays while it may still be in use');
  await b.run('activate', {});
  assert.deepEqual([...b.stores.keys()], ['dresser-bbbbbbbbbbbbbbbb']);
  assert.equal(b.log.claimed, 1);
  await b.ask({ type: 'skipWaiting' });
  assert.equal(b.log.skipped, 1, '"Update now" makes the waiting worker take over');
});

test('the page asks what is saved and asks for the fitting room; the editor and unknown groups are not taken as requests', async () => {
  const b = browser(worker());
  await b.run('install', {});
  const [before] = await b.ask({ type: 'status' });
  assert.deepEqual(before, { release: 'aaaaaaaaaaaaaaaa', groups: {
    editor: { saved: true, bytes: PAGE.length + 20, files: 3, savedFiles: 3 }, fitting: { saved: false, bytes: 50, files: 2, savedFiles: 0 }, pdf: { saved: false, bytes: 40, files: 1, savedFiles: 0 }, examples: { saved: false, bytes: 50, files: 1, savedFiles: 0 } } });
  assert.deepEqual(await b.ask({ type: 'save', group: 'fitting' }), [{ ok: true }]);
  assert.deepEqual(cached(b).filter((p) => /sim-library|nedw/.test(p)), ['/assets/nedo-2026.fp32-DDDD.nedw', '/assets/sim-library-CCCC.js']);
  const [after] = await b.ask({ type: 'status' });
  assert.deepEqual(after.groups.fitting, { saved: true, bytes: 50, files: 2, savedFiles: 2 });
  b.stores.get('dresser-aaaaaaaaaaaaaaaa').entries.delete('/assets/sim-library-CCCC.js');
  const [partly] = await b.ask({ type: 'status' });
  assert.deepEqual(partly.groups.fitting, { saved: false, bytes: 50, files: 2, savedFiles: 1 }, 'a group is saved only when every file of it is');
  for (const data of [{ type: 'save', group: 'editor' }, { type: 'save', group: 'ondemand' }, { type: 'save', group: 'constructor' }, { type: 'nothing' }, null, 'status']) assert.deepEqual(await b.ask(data), [], JSON.stringify(data));
  const broken = browser(worker(), site({ '/assets/sim-library-CCCC.js': () => response('', { status: 500 }) }));
  assert.deepEqual(await broken.ask({ type: 'save', group: 'fitting' }), [{ ok: false }]);
});

test('429: the worker waits as told, tells the open pages, and tries again, at most six times', async () => {
  const limited = (seconds) => () => response('slow down', { status: 429, headers: seconds === null ? {} : { 'Retry-After': String(seconds) } });
  const b = browser(worker(), site({ '/assets/main-BBBB.js': [limited(4), limited(null), limited(600)] }));
  const answer = await b.run('fetch', { request: b.request('/assets/main-BBBB.js') });
  assert.equal(answer.status, 200);
  assert.deepEqual(b.waits, [4000, 10_000, 60_000]);
  assert.deepEqual(b.messages, [{ type: 'rate-limited', seconds: 4 }, { type: 'rate-limited', seconds: 10 }, { type: 'rate-limited', seconds: 60 }]);
  const stuck = browser(worker(), site({ '/assets/main-BBBB.js': limited(1) }));
  const refused = await stuck.run('fetch', { request: stuck.request('/assets/main-BBBB.js') });
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get('X-Dresser-Retried'), '6', 'the page is told not to wait it out again');
  assert.equal(refused.headers.get('Retry-After'), '1');
  assert.equal(await refused.text(), 'slow down');
  assert.equal(stuck.web.requests.length, 6);
  assert.ok(!cached(stuck).includes('/assets/main-BBBB.js'));
});

test('a worker whose cache an older one deleted while it installed saves the editor again when it takes over', async () => {
  const b = browser(worker('bbbbbbbbbbbbbbbb'), site(), { 'dresser-aaaaaaaaaaaaaaaa': ['/index.html'] });
  await b.run('install', {});
  b.stores.delete('dresser-bbbbbbbbbbbbbbbb'); // the older worker, taking over on "Update now", deleted it
  b.web.requests.length = 0;
  await b.run('activate', {});
  assert.deepEqual([...b.stores.keys()], ['dresser-bbbbbbbbbbbbbbbb']);
  assert.deepEqual(cached(b, 'dresser-bbbbbbbbbbbbbbbb'), ['/assets/index-AAAA.js', '/assets/main-BBBB.js', '/index.html']);
  // an intact cache costs no request; offline, the takeover still happens
  const intact = browser(worker(), site());
  await intact.run('install', {});
  intact.web.requests.length = 0;
  await intact.run('activate', {});
  assert.deepEqual(intact.web.requests, []);
  const offline = browser(worker('bbbbbbbbbbbbbbbb'), site({ '/assets/main-BBBB.js': () => { throw new TypeError('offline'); } }), { 'dresser-aaaaaaaaaaaaaaaa': ['/x'] });
  await offline.run('activate', {});
  assert.deepEqual([offline.log.claimed, [...offline.stores.keys()]], [1, ['dresser-bbbbbbbbbbbbbbbb']]);
});

test('the unregistering worker takes over at once, deletes every cache, unregisters and reloads the open pages', async () => {
  const b = browser(UNREGISTER, site(), { 'dresser-aaaaaaaaaaaaaaaa': ['/index.html'], 'dresser-bbbbbbbbbbbbbbbb': ['/x'] });
  await b.run('install', {});
  assert.equal(b.log.skipped, 1);
  await b.run('activate', {});
  assert.deepEqual([...b.stores.keys()], []);
  assert.deepEqual([b.log.claimed, b.log.unregistered, b.log.navigated], [1, 1, [`${ORIGIN}/`]]);
  assert.equal(await b.run('fetch', { request: b.request('/index.html', { mode: 'navigate' }) }), null, 'it answers nothing');
});

// NEW (i18n, plan M1): a language page is answered like the root page, from its own key, once the release lists it; its
// group (the page and its catalog) is saved when the page asks, and the status names only the groups it always has.
const ES_PAGE = `<!doctype html><html lang="es"><script type="module" src="${ENTRY}"></script>`;
const WITH_ES = { ...FILES, '/es/index.html': ['lang-es', ES_PAGE.length], '/assets/es-GGGG.js': ['lang-es', 10] };
const esSite = (overrides = {}) => site({ '/es/': () => response(ES_PAGE), '/es/index.html': () => response(ES_PAGE), '/assets/es-GGGG.js': () => response('catalog'), ...overrides });

test('a navigation to a language page is answered from /<code>/index.html with the release check; others are not answered', async () => {
  const b = browser(worker(undefined, WITH_ES), esSite());
  assert.equal(await (await b.run('fetch', { request: b.request('/es/', { mode: 'navigate' }) })).text(), ES_PAGE);
  assert.ok(cached(b).includes('/es/index.html'), 'saved under /es/index.html');
  b.web.requests.length = 0;
  assert.equal(await (await b.run('fetch', { request: b.request('/es/', { mode: 'navigate' }) })).text(), ES_PAGE);
  assert.equal(await (await b.run('fetch', { request: b.request('/es/index.html', { mode: 'navigate' }) })).text(), ES_PAGE);
  assert.deepEqual(b.web.requests, [], 'the next start is answered from the cache');
  for (const request of [b.request('/es', { mode: 'navigate' }), b.request('/de/', { mode: 'navigate' }), b.request('/assets/', { mode: 'navigate' }), b.request('/other', { mode: 'navigate' }), b.request('/es/index.html')]) {
    assert.equal(await b.run('fetch', { request }), null, `${request.mode} ${request.url} is not answered by the worker`);
  }
  const older = browser(worker(), esSite());
  assert.equal(await older.run('fetch', { request: older.request('/es/', { mode: 'navigate' }) }), null, 'a release that does not list the page leaves it to the network');
  const stale = browser(worker(undefined, WITH_ES), esSite({ '/es/': () => response('<script src="/assets/index-NEW.js"></script>') }));
  assert.match(await (await stale.run('fetch', { request: stale.request('/es/', { mode: 'navigate' }) })).text(), /index-NEW/);
  assert.ok(!cached(stale).includes('/es/index.html'), 'a page of another release is shown but not saved');
});

test('a language page asks for its group with the save message; the status still names only the four groups', async () => {
  const b = browser(worker(undefined, WITH_ES), esSite());
  await b.run('install', {});
  assert.ok(!cached(b).includes('/es/index.html'), 'install saves the editor only');
  assert.deepEqual(await b.ask({ type: 'save', group: 'lang-es' }), [{ ok: true }]);
  assert.ok(cached(b).includes('/es/index.html') && cached(b).includes('/assets/es-GGGG.js'), 'the page and its catalog');
  const [status] = await b.ask({ type: 'status' });
  assert.deepEqual(Object.keys(status.groups), ['editor', 'fitting', 'pdf', 'examples']);
  for (const data of [{ type: 'save', group: 'lang-de' }, { type: 'save', group: 'lang-' }, { type: 'save', group: 'lang-es/../editor' }, { type: 'save', group: 'LANG-ES' }]) assert.deepEqual(await b.ask(data), [], JSON.stringify(data));
  const stale = browser(worker(undefined, WITH_ES), esSite({ '/es/index.html': () => response('<script src="/assets/index-OLD.js"></script>') }));
  assert.deepEqual(await stale.ask({ type: 'save', group: 'lang-es' }), [{ ok: false }], 'a page of another release is refused');
});

// NEW (i18n, S2): a new release saves on install the languages an older release had saved, so they start offline once
// it takes over (activate deletes the older caches); a language this device never saved is not downloaded.
const DE_PAGE = `<!doctype html><html lang="de"><script type="module" src="${ENTRY}"></script>`;
const WITH_ES_DE = { ...WITH_ES, '/de/index.html': ['lang-de', DE_PAGE.length], '/assets/de-HHHH.js': ['lang-de', 10] };
const esDeSite = (overrides = {}) => esSite({ '/de/index.html': () => response(DE_PAGE), '/assets/de-HHHH.js': () => response('katalog'), ...overrides });

test('install saves again the languages an older release saved, and only those; a failed save fails the install', async () => {
  const older = { 'dresser-aaaaaaaaaaaaaaaa': ['/index.html', '/es/index.html'], 'something-else': ['/de/index.html'] };
  const b = browser(worker('bbbbbbbbbbbbbbbb', WITH_ES_DE), esDeSite(), older);
  await b.run('install', {});
  const saved = cached(b, 'dresser-bbbbbbbbbbbbbbbb');
  assert.ok(saved.includes('/es/index.html') && saved.includes('/assets/es-GGGG.js'), 'the Spanish page and its catalog');
  assert.ok(!saved.includes('/de/index.html') && !saved.includes('/assets/de-HHHH.js'), 'German was never saved by a release (another cache is not one)');
  assert.ok(!b.web.requests.some((p) => p.startsWith('/de/') || p.includes('de-HHHH')), 'and is not downloaded');
  await b.run('activate', {});
  b.web.requests.length = 0;
  assert.equal(await (await b.run('fetch', { request: b.request('/es/', { mode: 'navigate' }) })).text(), ES_PAGE);
  assert.deepEqual(b.web.requests, [], 'the Spanish page starts offline after the takeover');
  const fresh = browser(worker('bbbbbbbbbbbbbbbb', WITH_ES_DE), esDeSite(), { 'dresser-aaaaaaaaaaaaaaaa': ['/index.html'] });
  await fresh.run('install', {});
  assert.deepEqual(cached(fresh, 'dresser-bbbbbbbbbbbbbbbb'), ['/assets/index-AAAA.js', '/assets/main-BBBB.js', '/index.html'], 'no language saved before: the editor only');
  const failing = browser(worker('bbbbbbbbbbbbbbbb', WITH_ES_DE), esDeSite({ '/assets/es-GGGG.js': () => response('gone', { status: 404 }) }), older);
  await assert.rejects(failing.run('install', {}), /HTTP 404/);
});

// NEW (i18n, S3): a language the older release saves after the install's scan (while the new one waits) is saved at
// takeover, before the older cache goes; a failed save there does not stop the takeover.
test('takeover saves a language the older release saved after install, and a failed save does not stop it', async () => {
  const b = browser(worker('bbbbbbbbbbbbbbbb', WITH_ES_DE), esDeSite(), { 'dresser-aaaaaaaaaaaaaaaa': ['/index.html'] });
  await b.run('install', {});
  assert.ok(!cached(b, 'dresser-bbbbbbbbbbbbbbbb').includes('/es/index.html'), 'nothing to carry over at install');
  b.stores.get('dresser-aaaaaaaaaaaaaaaa').entries.set('/es/index.html', response('old')); // the older worker saves Spanish
  await b.run('activate', {});
  const saved = cached(b, 'dresser-bbbbbbbbbbbbbbbb');
  assert.ok(saved.includes('/es/index.html') && saved.includes('/assets/es-GGGG.js'), 'the Spanish page and its catalog');
  assert.ok(!saved.includes('/de/index.html'), 'German stays unsaved');
  assert.deepEqual([b.log.claimed, [...b.stores.keys()]], [1, ['dresser-bbbbbbbbbbbbbbbb']]);
  const offline = browser(worker('bbbbbbbbbbbbbbbb', WITH_ES_DE), esDeSite({ '/assets/es-GGGG.js': () => { throw new TypeError('offline'); } }), { 'dresser-aaaaaaaaaaaaaaaa': ['/index.html', '/es/index.html'] });
  await offline.run('activate', {});
  assert.deepEqual([offline.log.claimed, [...offline.stores.keys()]], [1, ['dresser-bbbbbbbbbbbbbbbb']], 'the takeover still happens; the page asks again at its next start');
});

// --- The release list -------------------------------------------------------------------------------------------------
const budgets = JSON.parse(fs.readFileSync(new URL('limits/hobby.json', root), 'utf8')).budgets;
function fakeBuild(change = {}) {
  const dist = fs.mkdtempSync(path.join(os.tmpdir(), 'dresser-release-'));
  const files = {
    'index.html': '<!doctype html><html><head><link rel="icon" href="./favicon.svg"/><script type="module" crossorigin src="/assets/index-AAAA.js"></script></head><body></body></html>',
    'favicon.svg': '<svg/>', 'assets/index-AAAA.js': 'boot', 'assets/boot-BBBB.js': 'stores', 'assets/main-CCCC.js': 'app entry', 'assets/app-DDDD.js': 'app',
    'assets/app-EEEE.css': 'css', 'assets/sim-worker-FFFF.js': 'worker', 'assets/sim-library-GGGG.js': 'library', 'assets/sim-shaders-HHHH.js': 'shaders',
    'assets/nedo-2026.fp32-IIII.nedw': 'weights', 'assets/makehuman-female-1.part0.bin': 'body', 'assets/makehuman-female-rig-2.json': 'rig',
    'assets/makehuman-female-masks-3.png': 'masks', 'assets/pdf-JJJJ.js': 'pdf', 'assets/pdf.worker-4.part0.bin': 'pdf worker',
    'assets/sample-dress.dresser-KKKK.json': 'example', 'pdfjs-6.5.438/cmaps/78-H.bcmap': 'cmap', ...change.files,
  };
  for (const [name, content] of Object.entries(files)) { if (content === null) continue; fs.mkdirSync(path.dirname(path.join(dist, name)), { recursive: true }); fs.writeFileSync(path.join(dist, name), content); }
  const manifest = {
    'index.html': { file: 'assets/index-AAAA.js', src: 'index.html', isEntry: true, imports: ['_boot-BBBB.js'], dynamicImports: ['src/main.tsx'] },
    '_boot-BBBB.js': { file: 'assets/boot-BBBB.js' },
    'src/main.tsx': { file: 'assets/main-CCCC.js', src: 'src/main.tsx', isDynamicEntry: true, imports: ['_app-DDDD.js'] },
    '_app-DDDD.js': { file: 'assets/app-DDDD.js', css: ['assets/app-EEEE.css'] },
    'src/import/pdf.ts': { file: 'assets/pdf-JJJJ.js', src: 'src/import/pdf.ts', isDynamicEntry: true, imports: ['_app-DDDD.js'] },
    ...change.manifest,
  };
  return { dist, manifest };
}

test('every published file belongs to exactly one group; the closed page holds no app code', () => {
  const { dist, manifest } = fakeBuild();
  const result = releaseFiles({ dist, manifest, budgets });
  assert.deepEqual(result.failures, []);
  assert.deepEqual([...result.closed].sort(), ['assets/boot-BBBB.js', 'assets/index-AAAA.js', 'favicon.svg', 'index.html']);
  assert.deepEqual(Object.fromEntries(Object.entries(result.groups).map(([group, set]) => [group, [...set].sort()])), {
    editor: ['assets/app-DDDD.js', 'assets/app-EEEE.css', 'assets/boot-BBBB.js', 'assets/index-AAAA.js', 'assets/main-CCCC.js', 'assets/makehuman-female-1.part0.bin', 'assets/makehuman-female-masks-3.png', 'assets/makehuman-female-rig-2.json', 'assets/sim-worker-FFFF.js', 'favicon.svg', 'index.html'],
    fitting: ['assets/nedo-2026.fp32-IIII.nedw', 'assets/sim-library-GGGG.js', 'assets/sim-shaders-HHHH.js'],
    pdf: ['assets/pdf-JJJJ.js', 'assets/pdf.worker-4.part0.bin'],
    examples: ['assets/sample-dress.dresser-KKKK.json'],
    ondemand: ['pdfjs-6.5.438/cmaps/78-H.bcmap'],
  });
  const list = workerFileList(result);
  assert.deepEqual(Object.keys(list).length, result.names.length);
  assert.deepEqual(list['/index.html'], ['editor', fs.statSync(path.join(dist, 'index.html')).size]);
  const { release } = writeServiceWorker({ dist, manifest, budgets, template: TEMPLATE });
  const published = readServiceWorker(fs.readFileSync(path.join(dist, 'sw.js'), 'utf8'));
  const page = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  assert.deepEqual(readSizes(page), { fitting: 'weights'.length + 'library'.length + 'shaders'.length, pdf: 'pdf'.length + 'pdf worker'.length, examples: 'example'.length });
  assert.deepEqual(published, { release, entry: '/assets/index-AAAA.js', files: { ...list, '/index.html': ['editor', Buffer.byteLength(page)] } }, 'the list counts the page with its sizes');
  writeServiceWorker({ dist, manifest, budgets, template: TEMPLATE });
  assert.equal(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'), page, 'writing again replaces the sizes, never adds a second tag');
  assert.equal(releaseFiles({ dist, manifest, budgets }).names.includes('sw.js'), false, 'the worker does not list itself');
  fs.rmSync(dist, { recursive: true, force: true });
});

test('a release is named by every published file; one changed byte names a new release', () => {
  const a = fakeBuild(), b = fakeBuild({ files: { 'assets/pdf-JJJJ.js': 'pdf!' } });
  const ids = [a, b].map(({ dist, manifest }) => releaseId(dist, releaseFiles({ dist, manifest, budgets }).names));
  assert.notEqual(ids[0], ids[1]);
  assert.equal(releaseId(a.dist, releaseFiles({ dist: a.dist, manifest: a.manifest, budgets }).names), ids[0]);
  // Stage 6: a saved page keeps the headers it was saved with, so the same files served with other headers are a new
  // release too; the same headers give the same release.
  const names = releaseFiles({ dist: a.dist, manifest: a.manifest, budgets }).names, served = siteHeaders(fileURLToPath(root));
  assert.notEqual(releaseId(a.dist, names, served), ids[0]);
  assert.equal(releaseId(a.dist, names, served), releaseId(a.dist, names, served));
  assert.notEqual(releaseId(a.dist, names, served.replace("frame-ancestors 'none'", "frame-ancestors 'self'")), releaseId(a.dist, names, served));
  const { release } = writeServiceWorker({ dist: a.dist, manifest: a.manifest, budgets, template: TEMPLATE, headers: served });
  assert.equal(release, releaseId(a.dist, releaseFiles({ dist: a.dist, manifest: a.manifest, budgets }).names, served), 'the worker is named with the headers it is given');
  for (const { dist } of [a, b]) fs.rmSync(dist, { recursive: true, force: true });
});

test('the build refuses a release whose closed page would load the app, or whose app is not loaded on demand', () => {
  const statically = fakeBuild({ manifest: { 'index.html': { file: 'assets/index-AAAA.js', src: 'index.html', isEntry: true, imports: ['_boot-BBBB.js', 'src/main.tsx'] } } });
  const failures = releaseFiles({ dist: statically.dist, manifest: statically.manifest, budgets }).failures.join(' ');
  assert.match(failures, /does not load the app \(src\/main\.tsx\) on demand/);
  assert.match(failures, /The closed page loads the app/);
  assert.throws(() => writeServiceWorker({ dist: statically.dist, manifest: statically.manifest, budgets, template: TEMPLATE }), /cannot be written/);
  const merged = fakeBuild({ manifest: { 'src/main.tsx': undefined } });
  delete merged.manifest['src/main.tsx'];
  assert.match(releaseFiles({ dist: merged.dist, manifest: merged.manifest, budgets }).failures.join(' '), /not a chunk of its own/);
  const twice = fakeBuild({ files: { 'assets/sim-library-GGGG.js': null, 'assets/sample-sim-library-x.js': 'x' } });
  assert.match(releaseFiles({ dist: twice.dist, manifest: twice.manifest, budgets }).failures.join(' '), /No published file matches the fitting-room pattern assets\/sim-library-\*\.js/);
  for (const { dist } of [statically, merged, twice]) fs.rmSync(dist, { recursive: true, force: true });
});

// NEW (i18n, plan M1): each published language page is a closed page of its own, names the same download sizes, and is
// saved in its own group with its catalog; robots.txt and sitemap.xml are saved on first use.
const ES_BUILT = '<!doctype html><html lang="es"><head><link rel="icon" href="/favicon.svg"/><script type="module" crossorigin src="/assets/index-AAAA.js"></script></head><body></body></html>';
const ES_CATALOG = { 'src/i18n/messages/es.ts': { file: 'assets/es-LLLL.js', src: 'src/i18n/messages/es.ts', isDynamicEntry: true } };

test('a language page has its own closed page and group, with its catalog, and names the root page\'s download sizes', () => {
  const { dist, manifest } = fakeBuild({ files: { 'es/index.html': ES_BUILT, 'assets/es-LLLL.js': 'catalogue', 'robots.txt': 'robots', 'sitemap.xml': '<urlset/>' }, manifest: ES_CATALOG });
  const result = releaseFiles({ dist, manifest, budgets });
  assert.deepEqual(result.failures, []);
  assert.deepEqual([...result.pages.keys()], ['index.html', 'es/index.html'], 'only published pages');
  assert.deepEqual([...result.pages.get('es/index.html')].sort(), ['assets/boot-BBBB.js', 'assets/index-AAAA.js', 'es/index.html', 'favicon.svg']);
  assert.deepEqual([...result.groups['lang-es']].sort(), ['assets/es-LLLL.js', 'es/index.html']);
  assert.ok(!('lang-de' in result.groups), 'no group for a language without a page');
  assert.ok(!result.groups.editor.has('es/index.html') && !result.groups.editor.has('assets/es-LLLL.js'), 'the first visit loads neither');
  assert.deepEqual([...result.groups.ondemand].sort(), ['pdfjs-6.5.438/cmaps/78-H.bcmap', 'robots.txt', 'sitemap.xml']);
  writeServiceWorker({ dist, manifest, budgets, template: TEMPLATE });
  const tags = ['index.html', 'es/index.html'].map((name) => fs.readFileSync(path.join(dist, name), 'utf8').match(/<meta name="dresser-download-sizes"[^>]*>/g));
  assert.equal(tags[0].length, 1);
  assert.deepEqual(tags[1], tags[0], 'the same sizes, once');
  const published = readServiceWorker(fs.readFileSync(path.join(dist, 'sw.js'), 'utf8'));
  assert.deepEqual(published.files['/es/index.html'], ['lang-es', fs.statSync(path.join(dist, 'es/index.html')).size]);
  assert.deepEqual(published.files['/assets/es-LLLL.js'], ['lang-es', 'catalogue'.length]);
  fs.rmSync(dist, { recursive: true, force: true });
});

test('the build refuses a release whose first visit loads a language\'s catalog', () => {
  const { dist, manifest } = fakeBuild({ files: { 'es/index.html': ES_BUILT, 'assets/es-LLLL.js': 'catalogue' }, manifest: { ...ES_CATALOG,
    'src/main.tsx': { file: 'assets/main-CCCC.js', src: 'src/main.tsx', isDynamicEntry: true, imports: ['_app-DDDD.js', 'src/i18n/messages/es.ts'] } } });
  assert.match(releaseFiles({ dist, manifest, budgets }).failures.join(' '), /The es catalog \(assets\/es-LLLL\.js\) is loaded on the first visit/);
  fs.rmSync(dist, { recursive: true, force: true });
});
