// ONLINE: the site's service worker. vite.config.ts (dresserServiceWorker) publishes this
// template as /sw.js with the release written in: RELEASE (a hash of every published file), ENTRY (the start-up
// script the release's page loads) and FILES (every file the release may save, by path: its group and stored size).
//  - It saves only this release's files, fetched from this site with GET, without a query string, with status 200.
//  - On install it saves the editor (what a first visit loads, mostly from the browser's cache by then). The page asks
//    for the fitting room in the background (Normal) or gets it on the first drape; other files are saved on first use.
//  - When it takes over it deletes every cache but its own, so a withdrawn release's files go with it (first it saves
//    the editor again, should an older worker have deleted its cache while it installed).
//  - A new release's worker waits until the next start, or until the visitor accepts "Update ready" (skipWaiting).
//  - (i18n) A language page (/<code>/, saved as /<code>/index.html) is answered like the root page once this release
//    lists it; its group (lang-<code>: the page and its catalog) is saved when that page asks, and on install and again
//    at takeover when an older release had saved that page, so the language still starts offline afterwards.
//  - The per-network request limit (429) is waited out and tried again, and open pages are told how long. A 429 it
//    stops waiting out is marked (X-Dresser-Retried), so the page does not wait it out a second time.
// Classic script, no imports: it must run in every browser that offers service workers. tests/service-worker.test.mjs
// runs it against fake caches.
'use strict';
const RELEASE = '__DRESSER_RELEASE__';
const ENTRY = '__DRESSER_ENTRY__';
const FILES = __DRESSER_FILES__;
const CACHE = `dresser-${RELEASE}`;
const SAVED_GROUPS = ['editor', 'fitting', 'pdf', 'examples'];
const DEFAULT_WAIT_S = 10, MAX_WAIT_S = 60, MAX_ATTEMPTS = 6;
const HTTP_DATE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;
const own = (path) => Object.prototype.hasOwnProperty.call(FILES, path);
/** A page of this release: the root page, or a language page this release lists. */
const isPage = (path) => path === '/index.html' || (/^\/[a-z]{2}\/index\.html$/.test(path) && own(path));
/** The groups a page may ask to save: the saved groups but the editor (saved on install), and a language's group. */
const askable = (group) => (SAVED_GROUPS.includes(group) && group !== 'editor') || (/^lang-[a-z]{2}$/.test(group) && Object.keys(FILES).some((path) => FILES[path][0] === group));

// The same rules as src/boot/rateLimit.ts.
function retryAfterSeconds(header, nowMs) {
  let seconds = DEFAULT_WAIT_S;
  const value = (header || '').trim();
  if (/^\d{1,6}$/.test(value)) seconds = Number(value);
  else if (HTTP_DATE.test(value)) { const at = Date.parse(value); if (Number.isFinite(at)) seconds = Math.ceil((at - nowMs) / 1000); }
  return Math.max(1, Math.min(MAX_WAIT_S, seconds));
}
async function tellPages(message) {
  for (const client of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) client.postMessage(message);
}
/** A 429 this worker has stopped waiting out: the page does not wait it out again (src/boot/rateLimit.ts). */
function givenUp(response) {
  const headers = new Headers(response.headers);
  headers.set('X-Dresser-Retried', String(MAX_ATTEMPTS));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
async function fetchRetrying(request, init) {
  for (let attempt = 1; ; attempt++) {
    const response = await fetch(request, init);
    if (response.status !== 429) return response;
    if (attempt >= MAX_ATTEMPTS) return givenUp(response);
    const seconds = retryAfterSeconds(response.headers.get('Retry-After'), Date.now());
    if (response.body) await response.body.cancel().catch(() => undefined);
    await tellPages({ type: 'rate-limited', seconds });
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  }
}
const savable = (response) => response.status === 200 && response.type === 'basic' && !response.redirected;

/** Saves one file of this release unless it is saved already; the page must be this release's own. */
async function saveFile(cache, path) {
  if (await cache.match(path)) return;
  const response = await fetchRetrying(path, { cache: isPage(path) ? 'no-cache' : 'default', credentials: 'same-origin' });
  if (!savable(response)) throw new Error(`${path}: HTTP ${response.status}`);
  if (isPage(path) && !(await response.clone().text()).includes(ENTRY)) throw new Error('the page is not this release\'s');
  await cache.put(path, response);
}
async function saveGroup(group) {
  const cache = await caches.open(CACHE);
  const paths = Object.keys(FILES).filter((path) => FILES[path][0] === group);
  for (let at = 0; at < paths.length; at += 4) await Promise.all(paths.slice(at, at + 4).map((path) => saveFile(cache, path)));
}
async function groupStatus() {
  const cache = await caches.open(CACHE), saved = new Set((await cache.keys()).map((request) => new URL(request.url).pathname));
  const groups = {};
  for (const group of SAVED_GROUPS) {
    const paths = Object.keys(FILES).filter((path) => FILES[path][0] === group);
    const savedFiles = paths.filter((path) => saved.has(path)).length;
    groups[group] = { saved: paths.length > 0 && savedFiles === paths.length, bytes: paths.reduce((sum, path) => sum + FILES[path][1], 0), files: paths.length, savedFiles };
  }
  return groups;
}

/** Cache first; a file fetched from the network is saved for next time when it is this release's. */
async function serve(path, request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(path);
  if (hit) return hit;
  const response = await fetchRetrying(request);
  if (savable(response)) {
    const copy = response.clone();
    const mine = !isPage(path) || (await copy.clone().text()).includes(ENTRY);
    if (mine) await cache.put(path, copy).catch(() => undefined);
  }
  return response;
}

/** (i18n) The groups of this release's language pages that an older release's cache holds: the languages this device
 *  has saved. A language never saved stays unsaved. */
async function savedLanguages() {
  const older = [];
  for (const name of await caches.keys()) if (name !== CACHE && name.startsWith('dresser-')) older.push(await caches.open(name));
  const groups = [];
  for (const path of Object.keys(FILES).filter((file) => file !== '/index.html' && isPage(file))) {
    for (const cache of older) if (await cache.match(path)) { groups.push(FILES[path][0]); break; }
  }
  return groups;
}

// The editor, then (i18n) every language an older release saved: activate deletes the older caches, so without this a
// saved language would need the network once this release takes over. A failed save fails the install, and the older
// release stays in charge (and offline); the browser tries the update again later.
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    await saveGroup('editor');
    for (const group of await savedLanguages()) await saveGroup(group);
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // An older worker that took over while this one installed deleted this cache with the others: save the editor
    // again (what is still saved is kept; offline, the next start tries again).
    await saveGroup('editor').catch(() => undefined);
    // (i18n) The install's carry-over once more, just before the older caches go: a language the older release saved
    // after that scan is kept too. Best effort, as the editor above: offline, the page's next start asks for it again.
    for (const group of await savedLanguages().catch(() => [])) await saveGroup(group).catch(() => undefined);
    for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.search || url.hash) return;
  if (request.mode === 'navigate') {
    const path = url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname;
    if (isPage(path)) event.respondWith(serve(path, request));
    return;
  }
  if (isPage(url.pathname) || !own(url.pathname)) return;
  event.respondWith(serve(url.pathname, request));
});

self.addEventListener('message', (event) => {
  const data = event.data, port = event.ports && event.ports[0];
  if (!data || typeof data !== 'object') return;
  if (data.type === 'skipWaiting') { event.waitUntil(self.skipWaiting()); return; }
  if (!port) return;
  if (data.type === 'status') { event.waitUntil(groupStatus().then((groups) => port.postMessage({ release: RELEASE, groups }), () => port.postMessage(null))); return; }
  if (data.type === 'save' && typeof data.group === 'string' && askable(data.group)) {
    event.waitUntil(saveGroup(data.group).then(() => port.postMessage({ ok: true }), () => port.postMessage({ ok: false })));
  }
});
