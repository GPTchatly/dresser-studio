// ONLINE: the limits and the service worker in a real browser. Builds three copies
// of the site into a temporary folder (vite.config.ts): release A, whose start-up code reads a test usage file on
// this computer; release B, the same with one byte changed in the page; and the release that removes the worker.
// Serves them on 127.0.0.1:4176 with the headers of vercel.json, and the usage file on 127.0.0.1:4177 (another
// origin, as GitHub Pages will be), then checks in the installed Chrome:
//   1. the start-up gate with each state of the usage file, and with a missing, slow, stale or malformed one;
//   2. the service worker: the first visit with its background saving, a second visit, a saved copy while closed,
//      the usage panel, an offline start that drapes, a new release at the next start, the unregistering worker;
//      (i18n) /es/ saved for offline use, starting in Spanish offline, and again once a new release took over;
//   3. the 429 answers: in the app, through the service worker, and when the app itself is refused.
// Usage: npm run check:limits [-- --no-drape]      Writes .build-report/limits-check.json. Needs ports 4176 and 4177.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from './serve-dist.mjs';
import { readServiceWorker, siteHeaders, writeServiceWorker } from './release-files.mjs';
import { readCatalog } from './read-catalog.mjs';
// The Spanish words the page must show, from the catalog itself.
const spanish = await readCatalog('es');

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const SITE_PORT = 4176, USAGE_PORT = 4177;
const origin = `http://127.0.0.1:${SITE_PORT}`, usageUrl = `http://127.0.0.1:${USAGE_PORT}/usage.json`;
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const limits = JSON.parse(read('limits/hobby.json')), vercel = JSON.parse(read('vercel.json'));
const report = { started: new Date().toISOString(), checks: [], steps: {}, pageErrors: [], offSiteRequests: [] };
let failed = 0;
const check = (name, ok, detail = '') => { report.checks.push({ name, ok, detail }); if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };

// --- Three builds ---------------------------------------------------------------------------------------------------
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dresser-limits-check-'));
const dists = { a: path.join(scratch, 'a'), b: path.join(scratch, 'b'), unregister: path.join(scratch, 'unregister') };
const vite = path.join(root, 'node_modules/vite/bin/vite.js');
const build = (outDir, env) => {
  const run = spawnSync(process.execPath, [vite, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'], { cwd: root, env: { ...process.env, DRESSER_CHECK_SNAPSHOT_URL: usageUrl, ...env }, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`vite build for ${path.basename(outDir)} failed:\n${run.stderr}`);
};
build(dists.a, {});
build(dists.unregister, { DRESSER_UNREGISTER_WORKER: '1' });
fs.cpSync(dists.a, dists.b, { recursive: true });
fs.writeFileSync(path.join(dists.b, 'index.html'), fs.readFileSync(path.join(dists.b, 'index.html'), 'utf8').replace('</head>', '<!-- release B --></head>'));
writeServiceWorker({ dist: dists.b, manifest: JSON.parse(fs.readFileSync(path.join(dists.b, '.vite/manifest.json'), 'utf8')), budgets: limits.budgets, template: read('src/sw/serviceWorker.js'), headers: siteHeaders(root) });
const releaseOf = (dist) => readServiceWorker(fs.readFileSync(path.join(dist, 'sw.js'), 'utf8')).release;
const release = { a: releaseOf(dists.a), b: releaseOf(dists.b) };
check('three releases were built (A, B differing in one byte of the page, and the unregistering one)', release.a !== release.b && /self\.registration\.unregister\(\)/.test(fs.readFileSync(path.join(dists.unregister, 'sw.js'), 'utf8')), `A ${release.a}, B ${release.b}`);

// --- The site and the usage file --------------------------------------------------------------------------------------
// The page may reach exactly the usage file's address, as vercel.json will once SNAPSHOT_URL is set.
const config = structuredClone(vercel);
for (const rule of config.headers) for (const header of rule.headers) if (header.key === 'Content-Security-Policy') header.value = header.value.replace("connect-src 'self' blob: data:", `connect-src 'self' blob: data: ${usageUrl}`);
let served = [];
const handlers = Object.fromEntries(Object.entries(dists).map(([name, dist]) => [name, createServer({ dist, config, log: (request, status, bytes) => served.push({ url: request.url, status, bytes }) }).listeners('request')[0]]));
let current = 'a';
/** Refusals to make: up to `count` requests whose path matches answer 429, while `when()` (if given) holds. */
let gates = [];
const site = http.createServer((request, response) => {
  const url = new URL(request.url, origin).pathname;
  const gate = gates.find((entry) => entry.count > 0 && entry.test.test(url) && (!entry.when || entry.when()));
  if (gate) {
    gate.count--; gate.fired = (gate.fired ?? 0) + 1; served.push({ url: request.url, status: 429, bytes: 0 });
    response.writeHead(429, { 'Retry-After': String(gate.retryAfter), 'Content-Type': 'text/plain; charset=utf-8' });
    response.end('Too many requests');
    return;
  }
  handlers[current](request, response);
});
let usage = { kind: 'json', state: 'normal', pct: 41 }, usageRequests = 0;
const snapshot = ({ state, pct, ageHours = 0.5 }) => JSON.stringify({ v: 1, state, updatedAt: new Date(Date.now() - ageHours * 3600_000).toISOString().replace(/\.\d+Z$/, 'Z'),
  metrics: [{ id: 'transfer', usedPct: pct }, { id: 'requests', usedPct: Math.round(pct / 2) }, { id: 'other', usedPct: 2 }] });
const usageServer = http.createServer((request, response) => {
  usageRequests++;
  const headers = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' };
  if (new URL(request.url, usageUrl).pathname !== '/usage.json' || usage.kind === 'missing') { response.writeHead(404, headers); response.end('{}'); return; }
  const body = usage.kind === 'malformed' ? '{"v":1,"state":"normal"' : snapshot(usage);
  const send = () => { response.writeHead(200, headers); response.end(body); };
  if (usage.kind === 'slow') setTimeout(send, 3500); else send();
});
const listen = (server, port) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); }); });
const stopSite = () => new Promise((resolve) => { site.close(() => resolve()); site.closeAllConnections(); });
await listen(site, SITE_PORT);
await listen(usageServer, USAGE_PORT);

const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
const contexts = [];
async function visitor({ worker = true } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: worker ? 'allow' : 'block' });
  contexts.push(context);
  // No route: Playwright's routing turns the HTTP cache off, and the worker's install reads the editor from that cache.
  // Requests are watched instead; none may leave this computer (the CSP allows none).
  context.on('request', (request) => { const url = request.url(); if (!(url.startsWith(origin) || url.startsWith(usageUrl) || url.startsWith('blob:') || url.startsWith('data:'))) report.offSiteRequests.push(url); });
  const page = await context.newPage();
  watch(page);
  return { context, page };
}
const watch = (page) => page.on('pageerror', (error) => report.pageErrors.push(error.message.slice(0, 300)));
const appShown = (page, timeout = 60000) => page.locator('.workspace-header').waitFor({ timeout }).then(() => true, () => false);
const heading = (page) => page.locator('main h1').innerText({ timeout: 15000 }).catch(() => '');
const indicator = (page) => page.locator('.usage-indicator').innerText({ timeout: 15000 }).catch(() => '');
const toast = (page, text, timeout = 30000) => page.locator('.workspace-toast').filter({ hasText: text }).first().waitFor({ timeout }).then(() => true, () => false);
const banner = (page, text, timeout = 15000) => page.locator('.limits-banner').filter({ hasText: text }).first().waitFor({ timeout }).then(() => true, () => false);
const rail = async (page, label) => { const button = page.locator('.workspace-rail button', { hasText: label }); if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click(); };
const openExample = async (page) => {
  await rail(page, 'Guide');
  await page.getByRole('button', { name: 'Open Sample dress example' }).click();
  const keep = page.getByRole('button', { name: 'Keep the current avatar' });
  if (await keep.waitFor({ timeout: 2500 }).then(() => true, () => false)) await keep.click();
};
const controlled = async (page) => {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.reload();
  return page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 30000 }).then(() => true, () => false);
};
const workerStatus = (page) => page.evaluate(() => new Promise((resolve) => {
  const worker = navigator.serviceWorker.controller;
  if (!worker) { resolve(null); return; }
  const channel = new MessageChannel();
  channel.port1.onmessage = (event) => resolve(event.data);
  setTimeout(() => resolve(null), 3000);
  worker.postMessage({ type: 'status' }, [channel.port2]);
}));
const until = async (probe, timeoutMs, everyMs = 500) => { const end = Date.now() + timeoutMs; for (;;) { const value = await probe(); if (value || Date.now() > end) return value; await new Promise((resolve) => setTimeout(resolve, everyMs)); } };
const settle = (page, ms = 1500) => page.waitForLoadState('networkidle').catch(() => undefined).then(() => page.waitForTimeout(ms));
// NEW (i18n): what each cache of the worker holds (served paths), whether a list of them holds the Spanish page and its
// catalog, and whether the page shows Spanish (its lang and a step of the rail in Spanish).
const cachedPaths = (page) => page.evaluate(async () => {
  const held = {};
  for (const name of await caches.keys()) held[name] = (await (await caches.open(name)).keys()).map((request) => new URL(request.url).pathname);
  return held;
}).catch(() => ({}));
const holdsSpanish = (paths = []) => paths.includes('/es/index.html') && paths.some((path) => /^\/assets\/es-[\w-]+\.js$/.test(path));
const speaksSpanish = async (page) => await page.locator('.workspace-rail .step-name', { hasText: spanish['shell.stepSeams'] }).first().waitFor({ timeout: 30000 }).then(() => true, () => false)
  && await page.evaluate(() => document.documentElement.lang).catch(() => '') === 'es';
const APP_CODE = /^\/assets\/(main|app|react|three|icons|sim-|makehuman|pdf)/;
const sum = (entries) => entries.reduce((total, entry) => total + entry.bytes, 0);

try {
  // 1. The start-up gate, a visitor without a saved copy in each case.
  const gate = async (name, setUsage, expectApp) => {
    usage = setUsage; served = []; usageRequests = 0;
    const { context, page } = await visitor();
    const started = Date.now();
    await page.goto(`${origin}/`);
    const shown = expectApp ? await appShown(page) : false;
    const text = expectApp ? await indicator(page) : await heading(page);
    await settle(page);
    const step = { requests: served.length, bytes: sum(served), usageRequests, ms: Date.now() - started, text, appCode: served.filter((entry) => APP_CODE.test(entry.url)).map((entry) => entry.url) };
    report.steps[`gate ${name}`] = step;
    // Stage 6: the short page links to the privacy note and the licences page; each is followed and must be served.
    const notices = [];
    if (!expectApp) for (const href of await page.locator('main a').evaluateAll((links) => links.map((link) => link.getAttribute('href')))) {
      const response = await page.goto(`${origin}${href}`);
      notices.push(`${href} ${response?.status()} ${await page.locator('h1').innerText().catch(() => '')}`);
    }
    await context.close();
    return { shown, text, step, notices };
  };
  const normal = await gate('normal', { kind: 'json', state: 'normal', pct: 41 }, true);
  check('gate, Normal: the app loads and the top bar shows the figure', normal.shown && normal.text === 'Free hosting: 41% used' && normal.step.usageRequests === 1, normal.text);
  {
    // The page's own line, for a start-up script that never arrives, gives way to the app.
    const { context, page } = await visitor({ worker: false });
    await page.route(/\/assets\/index-[^/]+\.js$/, (route) => route.abort());
    await page.goto(`${origin}/`);
    const waiting = (await page.locator('#root').innerText().catch(() => '')).trim();
    await page.unroute(/\/assets\/index-[^/]+\.js$/);
    await page.reload();
    const shown = await appShown(page);
    const after = await page.locator('body').innerText().catch(() => '');
    check('a start-up script that does not arrive leaves a line to reload, not an empty page; the app replaces it', /^Loading Dresser… If this page stays like this, reload it in a few seconds\.$/.test(waiting) && shown && !after.includes('Loading Dresser'), waiting || 'empty');
    await context.close();
  }
  for (const state of ['closed', 'paused']) {
    const result = await gate(state, { kind: 'json', state, pct: state === 'closed' ? 87 : 96 }, false);
    check(`gate, ${state}: no saved copy gets the short page and no app code`, result.text === 'Dresser is closed to new visitors for now' && result.step.appCode.length === 0 && result.step.bytes <= limits.budgets.closedPage.maxBytes,
      `${result.step.requests} requests, ${result.step.bytes} bytes (budget ${limits.budgets.closedPage.maxBytes}); app code: ${result.step.appCode.join(', ') || 'none'}`);
    check(`gate, ${state}: the short page links to the privacy note and the licences page, and both are served`, result.notices.join('; ') === '/privacy.html 200 Privacy; /licences.html 200 Licences', result.notices.join('; ') || 'no links');
  }
  for (const [name, setUsage] of [['stale', { kind: 'json', state: 'closed', pct: 90, ageHours: 49 }], ['missing', { kind: 'missing' }], ['malformed', { kind: 'malformed' }], ['slow', { kind: 'slow', state: 'closed', pct: 90 }]]) {
    const result = await gate(name, setUsage, true);
    check(`gate, ${name} usage file: shown as unavailable, and the app loads`, result.shown && result.text === 'Free hosting: figures unavailable', `${result.text}; ${result.step.ms} ms`);
  }

  // Saver: the banner, and an example that waits for a yes stating its size.
  {
    usage = { kind: 'json', state: 'saver', pct: 66 }; served = [];
    const { context, page } = await visitor();
    await page.goto(`${origin}/`);
    const shown = await appShown(page);
    const saverBanner = await banner(page, 'Saver: the site is saving its allowance');
    await settle(page, 3000);
    await openExample(page);
    const asked = page.locator('.limits-banner.ask');
    const askedText = await asked.innerText({ timeout: 15000 }).catch(() => '');
    await page.getByRole('button', { name: 'Not now' }).click();
    const refused = await toast(page, 'Not downloaded: the example projects waits for your word');
    const fetchedBefore = served.filter((entry) => /sample-/.test(entry.url)).length;
    await openExample(page);
    await page.locator('.limits-banner.ask').getByRole('button', { name: /^Download/ }).click();
    const opened = await toast(page, 'Opened the Sample dress');
    const solver = served.filter((entry) => /\/assets\/(sim-library|sim-shaders)-|\.nedw$/.test(entry.url)).map((entry) => entry.url);
    check('gate, Saver: the app loads with the Saver banner', shown && saverBanner);
    check('Saver: an example waits behind a button that states its size; no is not downloaded, yes is', /Download the example projects \(0\.1 MB\) now\?/.test(askedText) && refused && fetchedBefore === 0 && opened, askedText.replace(/\s+/g, ' '));
    check('Saver: the fitting room is not saved in the background', solver.length === 0, solver.join(', '));
    await context.close();
  }

  // 2. The service worker, one visitor from a first visit on.
  usage = { kind: 'json', state: 'normal', pct: 41 }; served = []; usageRequests = 0;
  const { context: home, page } = await visitor();
  await page.goto(`${origin}/`);
  await appShown(page);
  const fitting = await until(async () => (await workerStatus(page).catch(() => null))?.groups?.fitting?.saved || (await page.evaluate(() => navigator.serviceWorker.ready.then(() => false))), 5000);
  void fitting;
  const savedAll = await until(async () => {
    const state = await page.evaluate(() => new Promise((resolve) => { navigator.serviceWorker.ready.then((registration) => {
      const channel = new MessageChannel(); channel.port1.onmessage = (event) => resolve(event.data); setTimeout(() => resolve(null), 3000);
      registration.active.postMessage({ type: 'status' }, [channel.port2]); }); }));
    return state?.groups?.editor?.saved && state.groups.fitting.saved ? state : null;
  }, 120000, 1000);
  await settle(page);
  const first = { requests: served.length, bytes: sum(served) };
  report.steps['first visit with the worker'] = { ...first, files: served.map((entry) => `${entry.status} ${entry.bytes} ${entry.url}`) };
  const firstBudget = limits.budgets.firstVisit;
  check('first visit: the editor and, in Normal, the fitting room are saved in the background', Boolean(savedAll), savedAll ? `release ${savedAll.release}` : 'not saved within 120 s');
  check('first visit with the worker within the first-visit budget', first.requests <= firstBudget.maxRequests && first.bytes <= firstBudget.maxBytes, `${first.requests} requests, ${(first.bytes / 1e6).toFixed(2)} MB (budget ${firstBudget.maxRequests}, ${firstBudget.maxBytes / 1e6} MB)`);
  check('first visit: the service worker controls the page from the next start', await controlled(page));
  await appShown(page);
  await openExample(page);
  check('the example opens and is kept for later', await toast(page, 'Opened the Sample dress'));
  await settle(page);

  served = [];
  await page.reload();
  await appShown(page);
  await settle(page, 2500);
  const second = { requests: served.length, bytes: sum(served), files: served.map((entry) => `${entry.status} ${entry.bytes} ${entry.url}`) };
  report.steps['second visit'] = second;
  const returnBudget = limits.budgets.returnVisit;
  check('a second load makes at most 3 requests', second.requests <= returnBudget.maxRequests && second.bytes <= returnBudget.maxBytes, `${second.requests} requests, ${second.bytes} bytes: ${second.files.join(', ')}`);

  usage = { kind: 'json', state: 'closed', pct: 88 }; usageRequests = 0; served = [];
  await page.reload();
  const savedRuns = await appShown(page);
  await settle(page);
  check('gate, closed with a saved copy: the app runs and the usage file is not requested', savedRuns && usageRequests === 0 && (await indicator(page)) === 'Free hosting', `usage requests ${usageRequests}`);
  await page.locator('.usage-indicator').click();
  const panel = page.locator('.usage-panel');
  await panel.waitFor({ timeout: 10000 });
  await page.waitForFunction(() => !/Checking/.test(document.querySelector('.usage-panel')?.textContent ?? 'Checking'), null, { timeout: 20000 }).catch(() => undefined);
  const panelText = (await panel.innerText()).replace(/\s+/g, ' ');
  report.steps.panel = panelText;
  check('the panel lists what is saved on this device', /Editor saved/.test(panelText) && /Fitting room saved/.test(panelText) && /PDF import not yet · 0\.8 MB/.test(panelText) && /Examples 1 of 3 saved/.test(panelText), (/Saved on this device(.*?)Limits/.exec(panelText)?.[1] ?? panelText).trim());
  check('the panel reads the figures when opened, and shows the state and the device', usageRequests === 1 && /closed to new visitors/.test(panelText) && /Downloads 88%/.test(panelText) && /Requests from one network 100 in 10 seconds/.test(panelText) && /WebGPU (yes|no)/.test(panelText), `usage requests ${usageRequests}`);
  check('the panel links to the privacy note and the licences page', JSON.stringify(await panel.locator('a').evaluateAll((links) => links.map((link) => [link.textContent, link.getAttribute('href')]))) === JSON.stringify([['Privacy', '/privacy.html'], ['Licences', '/licences.html']]), /Privacy · Licences/.test(panelText) ? 'shown' : 'missing');
  await page.keyboard.press('Escape');
  // A hard reload (Shift+Reload) starts the page without the worker: the copy is still saved, so the app runs.
  usageRequests = 0;
  const cdp = await home.newCDPSession(page);
  await cdp.send('Page.reload', { ignoreCache: true });
  const hardShown = await appShown(page);
  await settle(page);
  const bypassed = await page.evaluate(() => !navigator.serviceWorker.controller).catch(() => false);
  check('gate, closed, a hard reload of a saved copy: the app runs and the usage file is not requested', hardShown && bypassed && usageRequests === 0, `worker bypassed: ${bypassed}; usage requests ${usageRequests}; ${await heading(page) || 'no closed page'}`);
  await cdp.detach();
  usage = { kind: 'json', state: 'normal', pct: 41 };

  // Offline: the site is gone; a new start runs from the saved copy and drapes.
  await stopSite();
  const offline = await home.newPage(); watch(offline);
  await offline.goto(`${origin}/`);
  const offlineShown = await appShown(offline);
  check('the app starts with the site unreachable', offlineShown);
  if (!args.includes('--no-drape')) {
    const simulate = offline.getByTitle('Space to simulate or pause NeDO');
    const ready = await offline.waitForFunction(() => { const button = document.querySelector('[title="Space to simulate or pause NeDO"]'); return button && !button.disabled; }, null, { timeout: 120000 }).then(() => true, () => false);
    let readout = '';
    if (ready) {
      await offline.waitForTimeout(1500);
      await simulate.click();
      await offline.waitForFunction(() => /Pause/.test(document.querySelector('[title="Space to simulate or pause NeDO"]')?.textContent ?? ''), null, { timeout: 60000 }).catch(() => undefined);
      await offline.waitForTimeout(8000);
      await simulate.click();
      await offline.waitForTimeout(1500);
      readout = (await offline.getByTestId('simulation-status').innerText().catch(() => '')).replace(/\s+/g, ' ');
    }
    const unavailable = await offline.locator('.nedo-engine-status.unavailable').count();
    await offline.screenshot({ path: path.join(root, '.build-report/limits-offline-drape.png') });
    check('offline, after a first visit that never draped: the garment drapes', ready && /^(Paused|Settled)/.test(readout) && unavailable === 0, readout || 'Simulate never became available');
  }
  await offline.close();
  await listen(site, SITE_PORT);

  // A new release: it waits while the old one runs, then takes over at the next start, a reload of the same open page
  // included (a page that only ever reloads would otherwise keep the old release for good), and its old cache is gone.
  current = 'b';
  await page.reload();
  await appShown(page);
  check('release B: the open page offers the update', await banner(page, 'A new version of Dresser is ready.', 30000));
  const next = page;
  let reloads = 0;
  const replaced = await until(async () => {
    reloads++;
    await next.reload().catch(() => undefined); await appShown(next); await next.waitForTimeout(1000);
    const state = await workerStatus(next).catch(() => null);
    return state?.release === release.b ? state : null;
  }, 60000, 2000);
  const names = await next.evaluate(() => caches.keys()).catch(() => []);
  check('release B: a reload of the open page runs B, and A\'s cache is gone', Boolean(replaced) && JSON.stringify(names) === JSON.stringify([`dresser-${release.b}`]), `${reloads} reload(s); caches ${names.join(', ')}`);

  // The unregistering worker.
  current = 'unregister';
  const gone = await until(async () => {
    await next.goto(`${origin}/`).catch(() => undefined);
    await next.waitForTimeout(1500);
    return next.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length === 0 && (await caches.keys()).length === 0 && !navigator.serviceWorker.controller).catch(() => false);
  }, 60000, 2000);
  check('the unregistering worker removes itself and every saved file; the page then comes from the site', Boolean(gone) && await appShown(next), gone ? '' : 'a worker or a cache remained');
  await home.close();
  current = 'a';

  // NEW (i18n, plan M1): a language page offline. A first visit to /es/ saves its page and catalog; with the site gone it
  // starts in Spanish. Then release B installs and waits (an update check, not a start, so it cannot take over online),
  // the site goes again, and the next start takes B over and starts in Spanish from B's own cache.
  {
    const { context, page: visit } = await visitor();
    await visit.goto(`${origin}/es/`);
    await appShown(visit);
    const editorSaved = () => visit.evaluate(() => new Promise((resolve) => { navigator.serviceWorker.ready.then((registration) => {
      const channel = new MessageChannel(); channel.port1.onmessage = (event) => resolve(event.data?.groups?.editor?.saved === true); setTimeout(() => resolve(false), 3000);
      registration.active.postMessage({ type: 'status' }, [channel.port2]); }); })).catch(() => false);
    const savedA = await until(async () => holdsSpanish((await cachedPaths(visit))[`dresser-${release.a}`]) && await editorSaved(), 120000, 1000);
    await stopSite();
    await visit.reload().catch(() => undefined);
    const offlineSpanish = await appShown(visit) && await speaksSpanish(visit);
    check('offline: /es/, saved on its first visit, starts in Spanish', Boolean(savedA) && offlineSpanish, savedA ? `release ${release.a}` : 'the Spanish page and catalog were not saved within 120 s');
    await listen(site, SITE_PORT);
    current = 'b';
    await visit.evaluate(() => navigator.serviceWorker.getRegistration().then((registration) => registration?.update())).catch(() => undefined);
    const waitingB = await until(async () => holdsSpanish((await cachedPaths(visit))[`dresser-${release.b}`])
      && await visit.evaluate(() => navigator.serviceWorker.getRegistration().then((registration) => Boolean(registration?.waiting))).catch(() => false), 60000, 1000);
    await stopSite();
    await visit.reload().catch(() => undefined);
    // B already controls the page while it is still "activating"; its activate step removes A's cache after that. So the
    // takeover counts once B is the controller and the registration's active worker is "activated", and only then are
    // the caches read.
    let controlling = null, activeState = 'unknown';
    const takenOver = await until(async () => {
      controlling = (await workerStatus(visit).catch(() => null))?.release ?? null;
      activeState = await visit.evaluate(() => navigator.serviceWorker.getRegistration().then((registration) => registration?.active?.state ?? 'none')).catch(() => 'unknown');
      return controlling === release.b && activeState === 'activated';
    }, 30000, 1000);
    const spanishFromB = await appShown(visit) && await speaksSpanish(visit);
    const left = await visit.evaluate(() => caches.keys()).catch(() => []);
    check('offline: after release B, waiting with A\'s Spanish carried over, takes over, /es/ starts in Spanish from B\'s cache',
      Boolean(waitingB) && Boolean(takenOver) && spanishFromB && JSON.stringify(left) === JSON.stringify([`dresser-${release.b}`]),
      `B ${waitingB ? 'waited' : 'never waited'}; ${takenOver ? 'took over' : `did not take over (controller ${controlling ?? 'none'}, state ${activeState})`}; ${spanishFromB ? 'Spanish' : 'not Spanish'}; caches ${left.join(', ')}`);
    await listen(site, SITE_PORT);
    current = 'a';
    await context.close();
  }

  // 3. 429: the app waits and says so; through the service worker; and when the app itself is refused.
  {
    const { context, page: plain } = await visitor({ worker: false });
    await plain.goto(`${origin}/`); await appShown(plain); await settle(plain);
    gates = [{ test: /^\/assets\/sample-dress\./, count: 2, retryAfter: 2 }];
    await openExample(plain);
    const told = await banner(plain, 'Too many downloads from your network. Trying again in');
    check('429 in the app: the visitor is told, and the example opens after the wait', told && await toast(plain, 'Opened the Sample dress', 30000) && gates[0].count === 0);
    await context.close();
  }
  {
    const { context, page: viaWorker } = await visitor();
    await viaWorker.goto(`${origin}/`); await appShown(viaWorker);
    await controlled(viaWorker); await appShown(viaWorker); await settle(viaWorker);
    gates = [{ test: /^\/assets\/sample-dress\./, count: 2, retryAfter: 2 }];
    await openExample(viaWorker);
    const told = await banner(viaWorker, 'Too many downloads from your network. Trying again in');
    check('429 through the service worker: the visitor is told, and the example opens after the wait', told && await toast(viaWorker, 'Opened the Sample dress', 30000) && gates[0].count === 0);
    await context.close();
  }
  {
    const { context, page: refused } = await visitor({ worker: false });
    // The app's entry is refused (each fetch of it: preload and import) until the start-up code has asked the site
    // why, which is refused once too; after the countdown everything loads.
    const probe = { test: /^\/$/, count: 1, retryAfter: 2, when: () => (main.fired ?? 0) > 0 };
    const main = { test: /^\/assets\/main-/, count: 10, retryAfter: 2, when: () => probe.count > 0 };
    gates = [main, probe];
    await refused.goto(`${origin}/`);
    const waiting = await refused.locator('main h1', { hasText: 'Dresser is waiting' }).waitFor({ timeout: 15000 }).then(() => true, () => false);
    const line = await refused.locator('main p').last().innerText().catch(() => '');
    check('429 for the app itself: a short page counts down, then the app loads', waiting && /Trying again in \d+ seconds?\./.test(line) && await appShown(refused, 30000), line);
    await context.close();
  }
  gates = [];
  check('no page error', report.pageErrors.length === 0, report.pageErrors.slice(0, 3).join(' | '));
  check('no request left this computer', report.offSiteRequests.length === 0, report.offSiteRequests.slice(0, 3).join(', '));
} finally {
  for (const context of contexts) await context.close().catch(() => undefined);
  await browser.close();
  site.closeAllConnections(); site.close(); usageServer.closeAllConnections(); usageServer.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}
report.finished = new Date().toISOString();
fs.mkdirSync(path.join(root, '.build-report'), { recursive: true });
fs.writeFileSync(path.join(root, '.build-report/limits-check.json'), `${JSON.stringify(report, null, 2)}\n`);
console.log(`check-limits: ${report.checks.length - failed}/${report.checks.length} passed.`);
process.exit(failed ? 1 : 0);
