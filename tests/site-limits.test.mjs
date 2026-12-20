// ONLINE: the page's side of the limits. The usage snapshot and its refusals, the start-up gate,
// the 429 wait, the downloads that wait for the visitor's word in Saver, and the device's garment limit in the panel.
// The browser check (scripts/check-limits.mjs) runs the same controls in Chrome with the built site.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);
const snapshotModule = await import('../.test-build/src/boot/snapshot.js');
const { parseSnapshot, loadSnapshot, highestPct, SNAPSHOT_MAX_AGE_MS } = snapshotModule;
const { decideStart, viewOf, refreshAllowance, getAllowance, setAllowance, savingAllowance } = await import('../.test-build/src/boot/allowance.js');
const { retryAfterSeconds, fetchRetrying } = await import('../.test-build/src/boot/rateLimit.js');
const { saveFittingRoom } = await import('../.test-build/src/boot/fittingRoom.js');
const notices = await import('../.test-build/src/boot/notices.js');
const { allowDownload, resetDownloadAnswers, DownloadDeclined, parseDownloadSizes } = await import('../.test-build/src/limits/downloads.js');
const { askingBeforeDownload } = await import('../.test-build/src/physics/sim/defaultTransport.js');
const { indicatorText, secondsLeft, megabytes, groupText, PRINTS_LIBRARY_MAX_BYTES } = await import('../.test-build/src/limits/LimitsBanners.js');
const { hoursAgo } = await import('../.test-build/src/boot/closedPage.js');
const { SNAPSHOT_URL, RATE_LIMIT } = await import('../.test-build/src/boot/siteConfig.js');

const NOW = Date.parse('2026-12-15T12:00:00Z');
const GOOD = { v: 1, state: 'normal', updatedAt: '2026-12-15T11:20:00Z', metrics: [{ id: 'transfer', usedPct: 41 }, { id: 'requests', usedPct: 18 }, { id: 'other', usedPct: 2 }] };
const text = (value) => JSON.stringify(value);
const refusedWith = (result, reason) => { assert.equal(result.ok, false); assert.match(result.reason, reason); };

test('the snapshot of plan 5.4 is read; it is under 1 KB and names no project, identifier or absolute figure', () => {
  const result = parseSnapshot(text(GOOD), NOW);
  assert.equal(result.ok, true);
  assert.deepEqual(result.snapshot, { ...GOOD, updatedMs: Date.parse(GOOD.updatedAt) });
  assert.equal(highestPct(result.snapshot), 41);
  assert.ok(text(GOOD).length < 1024);
  for (const state of ['saver', 'closed', 'paused']) assert.equal(parseSnapshot(text({ ...GOOD, state }), NOW).snapshot.state, state);
  assert.equal(parseSnapshot(text({ ...GOOD, updatedAt: '2026-12-15T11:20:00.123Z' }), NOW).ok, true, 'milliseconds are accepted');
});

test('a snapshot that is malformed, out of range, oversized, dated ahead or older than 48 hours is refused with a reason', () => {
  refusedWith(parseSnapshot('{', NOW), /not valid JSON/);
  refusedWith(parseSnapshot('[]', NOW), /expected fields/);
  refusedWith(parseSnapshot(text({ ...GOOD, project: 'dresser' }), NOW), /expected fields/);
  refusedWith(parseSnapshot(text({ ...GOOD, v: 2 }), NOW), /unknown version/);
  refusedWith(parseSnapshot(text({ ...GOOD, state: 'open' }), NOW), /unknown state/);
  refusedWith(parseSnapshot(text({ ...GOOD, updatedAt: '2026-12-15 11:20' }), NOW), /no valid time/);
  refusedWith(parseSnapshot(text({ ...GOOD, updatedAt: '2026-02-30T11:20:00Z' }), NOW), /no valid time|older than 48 hours/);
  refusedWith(parseSnapshot(text({ ...GOOD, updatedAt: new Date(NOW + 6 * 60_000).toISOString() }), NOW), /in the future/);
  assert.equal(parseSnapshot(text({ ...GOOD, updatedAt: new Date(NOW + 4 * 60_000).toISOString() }), NOW).ok, true, 'five minutes of clock skew are allowed');
  refusedWith(parseSnapshot(text({ ...GOOD, updatedAt: new Date(NOW - SNAPSHOT_MAX_AGE_MS - 1000).toISOString() }), NOW), /older than 48 hours/);
  assert.equal(parseSnapshot(text({ ...GOOD, updatedAt: new Date(NOW - SNAPSHOT_MAX_AGE_MS + 1000).toISOString() }), NOW).ok, true);
  refusedWith(parseSnapshot(text({ ...GOOD, metrics: GOOD.metrics.slice(0, 2) }), NOW), /expected figures/);
  refusedWith(parseSnapshot(text({ ...GOOD, metrics: [GOOD.metrics[0], GOOD.metrics[0], GOOD.metrics[2]] }), NOW), /expected figures/);
  refusedWith(parseSnapshot(text({ ...GOOD, metrics: [{ id: 'transfer', usedPct: 41, bytes: 1 }, ...GOOD.metrics.slice(1)] }), NOW), /expected figures/);
  refusedWith(parseSnapshot(text({ ...GOOD, metrics: [{ id: 'disk', usedPct: 1 }, ...GOOD.metrics.slice(1)] }), NOW), /expected figures/);
  for (const usedPct of [-1, 101, 4.5, '41', null]) refusedWith(parseSnapshot(text({ ...GOOD, metrics: [{ id: 'transfer', usedPct }, ...GOOD.metrics.slice(1)] }), NOW), /out of range/);
  refusedWith(parseSnapshot(`${text(GOOD)}${' '.repeat(1024)}`, NOW), /larger than 1 KB/);
});

const response = (body, init = {}) => new Response(body, init);
test('the snapshot is fetched without cookies, referrer or redirects, and a missing, slow, oversized or broken answer is a reason, never a throw', async () => {
  let seen;
  const good = await loadSnapshot('https://usage.invalid/usage.json', { nowMs: () => NOW, fetchImpl: async (url, init) => { seen = { url, init }; return response(text(GOOD)); } });
  assert.equal(good.ok, true);
  assert.equal(seen.url, 'https://usage.invalid/usage.json');
  assert.deepEqual({ ...seen.init, signal: undefined }, { signal: undefined, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-cache', mode: 'cors' });
  refusedWith(await loadSnapshot('u', { nowMs: () => NOW, fetchImpl: async () => response('missing', { status: 404 }) }), /HTTP 404/);
  refusedWith(await loadSnapshot('u', { nowMs: () => NOW, fetchImpl: async () => { throw new TypeError('offline'); } }), /could not be fetched/);
  const slow = await loadSnapshot('u', { nowMs: () => NOW, timeoutMs: 30, fetchImpl: (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))) });
  refusedWith(slow, /did not arrive within/);
  // A body that keeps coming past 1 KB is cut off and refused, not read to the end.
  let pulled = 0;
  const endless = new ReadableStream({ pull(controller) { pulled++; controller.enqueue(new Uint8Array(400).fill(32)); } });
  refusedWith(await loadSnapshot('u', { nowMs: () => NOW, fetchImpl: async () => response(endless) }), /larger than 1 KB/);
  assert.ok(pulled <= 5, `read ${pulled} chunks`);
  refusedWith(await loadSnapshot('u', { nowMs: () => NOW, fetchImpl: async () => response(new Uint8Array([0x7b, 0xff, 0x7d])) }), /not valid text/);
  // A body that stalls after the headers is cut off by the same 2 s limit.
  const stalled = await loadSnapshot('u', { nowMs: () => NOW, timeoutMs: 30, fetchImpl: async (url, init) => response(new ReadableStream({ start(controller) { init.signal.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError'))); } })) });
  refusedWith(stalled, /did not arrive within/);
});

test('the start-up gate: Normal, Saver and Unavailable load the app; Closed and Paused show the page; a saved copy always runs and is not checked', () => {
  const url = 'https://usage.invalid/usage.json';
  const ok = (state) => ({ ok: true, snapshot: { ...GOOD, state, updatedMs: NOW } });
  assert.equal(decideStart({ saved: false, snapshotUrl: url, result: ok('normal'), nowMs: NOW }).load, 'app');
  assert.equal(decideStart({ saved: false, snapshotUrl: url, result: ok('saver'), nowMs: NOW }).load, 'app');
  assert.equal(decideStart({ saved: false, snapshotUrl: url, result: ok('closed'), nowMs: NOW }).load, 'closed');
  assert.equal(decideStart({ saved: false, snapshotUrl: url, result: ok('paused'), nowMs: NOW }).load, 'closed');
  const stale = decideStart({ saved: false, snapshotUrl: url, result: { ok: false, reason: 'the usage file is older than 48 hours' }, nowMs: NOW });
  assert.deepEqual(stale, { load: 'app', view: { state: 'unavailable', snapshot: null, reason: 'the usage file is older than 48 hours', checkedAtMs: NOW } });
  const saved = decideStart({ saved: true, snapshotUrl: url, result: ok('closed'), nowMs: NOW });
  assert.deepEqual(saved, { load: 'app', view: { state: 'unchecked', snapshot: null, reason: null, checkedAtMs: null } });
  assert.equal(decideStart({ saved: false, snapshotUrl: null, result: null, nowMs: NOW }).view.state, 'unavailable', 'no published file yet: the app loads');
  assert.deepEqual(['normal', 'saver', 'closed', 'paused', 'unavailable', 'unchecked'].map(savingAllowance), [false, true, true, true, false, false]);
  assert.equal(viewOf(null, null, NOW).reason, 'no usage file is published for this site yet');
});

test('the address of the snapshot and the page\'s CSP agree, and the request limit shown is the edge rule\'s', async () => {
  const vercel = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  const csp = vercel.headers.flatMap((rule) => rule.headers).find((header) => header.key === 'Content-Security-Policy').value;
  const connect = /connect-src ([^;]+)/.exec(csp)[1].trim().split(/\s+/);
  if (SNAPSHOT_URL === null) assert.deepEqual(connect, ["'self'", 'blob:', 'data:'], 'no other address may be reached while no snapshot is published');
  else {
    assert.match(SNAPSHOT_URL, /^https:\/\/[^/?#]+\/[^?#]*\.json$/);
    assert.deepEqual(connect, ["'self'", 'blob:', 'data:', SNAPSHOT_URL], 'the CSP names exactly the snapshot\'s file');
  }
  const hobby = JSON.parse(await readFile(new URL('../limits/hobby.json', import.meta.url), 'utf8'));
  assert.deepEqual([RATE_LIMIT.requests, RATE_LIMIT.periodSeconds], [hobby.rateLimit.requests, hobby.rateLimit.windowSeconds]);
  const panels = await readFile(new URL('../src/components/WorkspacePanels.tsx', import.meta.url), 'utf8');
  assert.ok(panels.includes('if (file.size > 16 * 1024 * 1024) throw new Error(\'too large\');') && PRINTS_LIBRARY_MAX_BYTES === 16 * 1024 * 1024, 'the panel shows the prints library\'s real cap');
});

test('refreshAllowance reads the snapshot again and shares the answer with the page', async () => {
  const seen = [];
  const unsubscribe = (await import('../.test-build/src/boot/allowance.js')).subscribeAllowance(() => seen.push(getAllowance().state));
  const view = await refreshAllowance({ nowMs: () => NOW, fetchImpl: async () => response(text({ ...GOOD, state: 'saver' })) }, 'https://usage.invalid/usage.json');
  assert.equal(view.state, 'saver'); assert.equal(getAllowance().state, 'saver'); assert.deepEqual(seen, ['saver']);
  assert.equal((await refreshAllowance({}, null)).state, 'unavailable');
  unsubscribe();
  setAllowance({ state: 'unchecked', snapshot: null, reason: null, checkedAtMs: null });
});

test('429: Retry-After is read as seconds or a date, defaults to the edge rule\'s 10 s and stays within 1 to 60 s', () => {
  assert.equal(retryAfterSeconds('7', NOW), 7);
  assert.equal(retryAfterSeconds(' 7 ', NOW), 7);
  assert.equal(retryAfterSeconds(null, NOW), 10);
  assert.equal(retryAfterSeconds('soon', NOW), 10);
  assert.equal(retryAfterSeconds('0', NOW), 1);
  assert.equal(retryAfterSeconds('3600', NOW), 60);
  assert.equal(retryAfterSeconds(new Date(NOW + 20_500).toUTCString(), NOW), 20);
  assert.equal(retryAfterSeconds(new Date(NOW - 5000).toUTCString(), NOW), 1);
  assert.equal(retryAfterSeconds('-5', NOW), 10, 'a negative figure is no figure');
});

// A timeout, so that a retry loop without an end fails the test instead of hanging the run.
test('429: a running app waits as told, tries again, says so, and gives up after six attempts', { timeout: 10_000 }, async () => {
  const waits = [], told = [], answers = [429, 429, 200];
  let calls = 0, done = 0, cancelled = 0;
  const body = () => new ReadableStream({ cancel() { cancelled++; } });
  const result = await fetchRetrying('/assets/a.js', undefined, {
    fetchImpl: async () => { const status = answers[calls++]; return response(status === 200 ? 'ok' : body(), { status, headers: status === 429 ? { 'Retry-After': '3' } : {} }); },
    sleep: async (ms) => { waits.push(ms); }, nowMs: () => NOW, onWait: (seconds) => told.push(seconds), onDone: () => done++,
  });
  assert.equal(result.status, 200); assert.equal(calls, 3);
  assert.deepEqual(waits, [3000, 3000]); assert.deepEqual(told, [3, 3]); assert.equal(done, 1);
  assert.equal(cancelled, 2, 'each refused body is let go before the wait');
  calls = 0;
  // The fake refuses past 20 calls: a loop without an end then fails here instead of spinning on resolved promises.
  const refused = await fetchRetrying('/x', undefined, { fetchImpl: async () => { if (++calls > 20) throw new Error('more than six attempts'); return response('', { status: 429 }); }, sleep: async () => {}, nowMs: () => NOW });
  assert.equal(refused.status, 429); assert.equal(calls, 6);
  const failed = await fetchRetrying('/x', undefined, { fetchImpl: async () => response('', { status: 500 }), sleep: async () => { throw new Error('no wait for a 500'); } });
  assert.equal(failed.status, 500);
  // a 429 the service worker has already waited out six times is not waited out again
  calls = 0;
  const givenUp = await fetchRetrying('/x', undefined, { fetchImpl: async () => { calls++; return response('', { status: 429, headers: { 'X-Dresser-Retried': '6', 'Retry-After': '1' } }); }, sleep: async () => { throw new Error('no second wait'); } });
  assert.equal(givenUp.status, 429); assert.equal(calls, 1);
});

test('the fitting room is saved in the background in Normal, on a device that can drape, and a saved copy resumes it', async () => {
  const run = async (state, { saved = false, drape = true, now = 'normal', worker = true } = {}) => {
    const calls = [];
    const ok = await saveFittingRoom(state, {
      fittingSaved: async () => { calls.push('status'); return worker ? saved : null; },
      canDrape: async () => { calls.push('gpu'); return drape; },
      refresh: async () => { calls.push('snapshot'); return { state: now }; },
      save: async (group) => { calls.push(`save ${group}`); return true; },
    });
    return { ok, calls };
  };
  assert.deepEqual(await run('normal'), { ok: true, calls: ['gpu', 'save fitting'] });
  assert.deepEqual(await run('unavailable'), { ok: true, calls: ['gpu', 'save fitting'] });
  for (const state of ['saver', 'closed', 'paused']) assert.deepEqual(await run(state), { ok: false, calls: [] }, state);
  assert.deepEqual(await run('normal', { drape: false }), { ok: false, calls: ['gpu'] }, 'no WebGPU: never downloaded');
  // a saved copy starts unchecked: it reads the figures only when its fitting room is not saved yet
  assert.deepEqual(await run('unchecked', { saved: true }), { ok: false, calls: ['status'] });
  assert.deepEqual(await run('unchecked', { worker: false }), { ok: false, calls: ['status'] });
  assert.deepEqual(await run('unchecked'), { ok: true, calls: ['status', 'gpu', 'snapshot', 'save fitting'] });
  assert.deepEqual(await run('unchecked', { now: 'saver' }), { ok: false, calls: ['status', 'gpu', 'snapshot'] });
  assert.deepEqual(await run('unchecked', { now: 'unavailable' }), { ok: true, calls: ['status', 'gpu', 'snapshot', 'save fitting'] });
  assert.deepEqual(await run('unchecked', { drape: false }), { ok: false, calls: ['status', 'gpu'] }, 'no snapshot request for a device that cannot drape');
});

test('the 429 banner counts down and disappears when the wait is over; the notice keeps the longest wait', () => {
  assert.equal(secondsLeft(null, NOW), null);
  assert.equal(secondsLeft(NOW + 9_100, NOW), 10);
  assert.equal(secondsLeft(NOW + 1, NOW), 1);
  assert.equal(secondsLeft(NOW, NOW), null);
  notices.noticeRateLimited(5, NOW); notices.noticeRateLimited(2, NOW);
  assert.equal(notices.getNotices().rateLimitedUntilMs, NOW + 5000);
  notices.noticeRateLimited(500, NOW);
  assert.equal(notices.getNotices().rateLimitedUntilMs, NOW + 60_000, 'at most 60 s');
  notices.clearRateLimited();
  assert.equal(notices.getNotices().rateLimitedUntilMs, null);
});

const status = (saved) => ({ release: 'r', groups: { editor: { saved: true, bytes: 1, files: 1 }, fitting: { saved, bytes: 1_380_434, files: 4 }, pdf: { saved: false, bytes: 781_301, files: 2 }, examples: { saved: false, bytes: 71_110, files: 3 } } });
const deps = (state, workerStatus, answer, log = [], pageSizes = {}) => ({
  sizes: () => pageSizes,
  allowance: () => ({ state, snapshot: null, reason: null, checkedAtMs: null }),
  refresh: async () => { log.push('refresh'); return { state: 'saver', snapshot: null, reason: null, checkedAtMs: NOW }; },
  status: async () => workerStatus,
  ask: async (request) => { log.push(request); return answer; },
});

test('Saver: a download not yet on this device waits for a yes that states its size; Normal and saved files never ask', async () => {
  resetDownloadAnswers();
  const log = [];
  assert.equal(await allowDownload('fitting', deps('normal', status(false), false, log)), true);
  assert.equal(await allowDownload('fitting', deps('unavailable', status(false), false, log)), true);
  assert.equal(await allowDownload('fitting', deps('saver', status(true), false, log)), true, 'saved on this device');
  assert.deepEqual(log, []);
  assert.equal(await allowDownload('fitting', deps('saver', status(false), false, log)), false);
  assert.deepEqual(log, [{ group: 'fitting', label: 'the fitting room (the cloth simulator)', bytes: 1_380_434 }]);
  assert.equal(await allowDownload('fitting', deps('closed', status(false), true, log)), true);
  assert.equal(await allowDownload('fitting', deps('paused', status(false), false, log)), true, 'a yes holds for the visit');
  assert.equal(log.length, 2);
  assert.equal(await allowDownload('pdf', deps('saver', null, false, log)), false);
  assert.deepEqual(log.at(-1), { group: 'pdf', label: 'the PDF reader', bytes: null });
  assert.equal(await allowDownload('pdf', deps('saver', null, false, log, { pdf: 781_301 })), false);
  assert.deepEqual(log.at(-1), { group: 'pdf', label: 'the PDF reader', bytes: 781_301 }, 'before the worker runs, the page\'s own figure is stated');
  resetDownloadAnswers();
  assert.deepEqual(parseDownloadSizes('fitting=1380434;pdf=781301;examples=71110'), { fitting: 1_380_434, pdf: 781_301, examples: 71_110 });
  assert.deepEqual(parseDownloadSizes('fitting=-1;pdf=1e9;editor=5;examples=7;;x'), { examples: 7 });
  assert.deepEqual(parseDownloadSizes(null), {});
});

test('Saver: a saved copy, unchecked at start-up, reads the figures before it decides', async () => {
  resetDownloadAnswers();
  const log = [];
  assert.equal(await allowDownload('examples', deps('unchecked', status(false), false, log)), false);
  assert.deepEqual(log, ['refresh', { group: 'examples', label: 'the example projects', bytes: 71_110 }]);
  resetDownloadAnswers();
});

test('Saver: concurrent callers share one question; answers go to the group asked; the next question follows', { timeout: 10_000 }, async () => {
  const first = notices.askDownload({ group: 'fitting', label: 'f', bytes: 1 }), again = notices.askDownload({ group: 'fitting', label: 'f', bytes: 1 });
  const other = notices.askDownload({ group: 'pdf', label: 'p', bytes: 2 });
  assert.equal(notices.getNotices().download.group, 'fitting');
  notices.answerDownload(true);
  const unanswered = new Promise((_, reject) => setTimeout(() => reject(new Error('a caller was never answered')), 1000));
  assert.deepEqual(await Promise.race([Promise.all([first, again]), unanswered]), [true, true]);
  assert.equal(notices.getNotices().download.group, 'pdf');
  notices.answerDownload(false);
  assert.equal(await other, false);
  assert.equal(notices.getNotices().download, null);
  notices.answerDownload(true);
});

test('Saver: the first drape asks before the fitting room is fetched, and a no stops it as a refused scene', async () => {
  let opened = 0;
  const inner = { help: 'h', health: async () => ({}), open: async () => { opened++; return { ok: true }; }, step: async () => ({}), check: async () => ({}), motion: async () => ({}), close: async () => {} };
  const declined = askingBeforeDownload(inner, async (group) => { assert.equal(group, 'fitting'); return false; });
  await assert.rejects(declined.open({}), (error) => error.status === 422 && error.code === 'download_declined' && error.message === new DownloadDeclined('fitting').message);
  assert.equal(opened, 0, 'nothing is fetched or built');
  assert.equal(declined.help, 'h'); assert.equal(declined.step, inner.step);
  const allowed = askingBeforeDownload(inner, async () => true);
  assert.deepEqual(await allowed.open({}), { ok: true }); assert.equal(opened, 1);
});

test('the usage indicator and panel wording', () => {
  assert.equal(indicatorText({ state: 'normal', snapshot: { ...GOOD, updatedMs: NOW }, reason: null, checkedAtMs: NOW }), 'Free hosting: 41% used');
  assert.equal(indicatorText({ state: 'unavailable', snapshot: null, reason: 'x', checkedAtMs: NOW }), 'Free hosting: figures unavailable');
  assert.equal(indicatorText({ state: 'unchecked', snapshot: null, reason: null, checkedAtMs: null }), 'Free hosting');
  assert.deepEqual([megabytes(1_380_434), megabytes(71_110), megabytes(12_400_000)], ['1.4 MB', '0.1 MB', '12 MB']);
  assert.deepEqual([groupText({ saved: true, bytes: 1, files: 3, savedFiles: 3 }), groupText({ saved: false, bytes: 71_110, files: 3, savedFiles: 1 }), groupText({ saved: false, bytes: 781_301, files: 2, savedFiles: 0 })],
    ['saved', '1 of 3 saved', 'not yet · 0.8 MB']);
  assert.deepEqual([hoursAgo(NOW - 59 * 60_000, NOW), hoursAgo(NOW - 61 * 60_000, NOW), hoursAgo(NOW - 3 * 3600_000, NOW), hoursAgo(NOW + 60_000, NOW)], ['less than an hour ago', '1 hour ago', '3 hours ago', 'less than an hour ago']);
});

test('the PDF reader and the examples ask first, and the app\'s own files wait out a 429', async () => {
  const read = (file) => readFile(new URL(`../${file}`, import.meta.url), 'utf8');
  const modal = await read('src/components/PatternImportModal.tsx'), app = await read('src/App.tsx');
  assert.match(modal, /if\(!\(await allowDownload\('pdf'\)\)\)throw new DownloadDeclined\('pdf'\);\r?\n\s*const \{openPdf,previewPdfPage\}=await import\('\.\.\/import\/pdf'\);/);
  assert.match(app, /if \(!\(await allowDownload\('examples'\)\)\) throw new DownloadDeclined\('examples'\);\r?\n\s*const response = await appFetch\(appAssetUrls\(\)\.examples\[file\]\);/);
  for (const file of ['src/assets/registry.ts', 'src/mannequin/rig.ts', 'src/appearance/skin.ts', 'src/App.tsx']) assert.doesNotMatch(await read(file), /(?<![\w.])fetch\(/, `${file} fetches through appFetch`);
  assert.doesNotMatch(await read('src/engine/libraryWorld.ts'), /(?<![\w.])fetch\(WEIGHTS_URL/);
});
