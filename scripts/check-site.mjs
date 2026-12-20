// ONLINE: the built site in a real browser. Serves dist/ with the headers of
// vercel.json on 127.0.0.1, opens it in the installed Chrome with a new, temporary profile, and checks:
// the response headers, no Content Security Policy violation and no request leaving the machine, the first
// visit's requests and bytes against limits/hobby.json, the examples, an edit, SVG and PDF import, a GLB export,
// the opened-file bounds (each refused file named with its limit while the page keeps responding, the
// largest allowed image still opening), and a stored pattern set aside at start-up. NEW (i18n, plan M1): robots.txt and
// the sitemap, /es/ in Spanish, and a rename on /es/ kept when English is chosen at once. NEW (i18n, M2/M3): the tab panels
// and the dock on /es/ in Spanish, / switched to Spanish in place with the same 3D canvas, and the German, Finnish and
// Russian texts fitting the tabs, the tool strip, the dock and the dialogs.
// Usage: npm run build && npm run check:site            Writes .build-report/site-check.json.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from './serve-dist.mjs';
import { PAGES, SITE_ORIGIN } from './site-pages.mjs';
import { readCatalog } from './read-catalog.mjs';
// The Spanish words the page must show, from the catalog itself.
const spanish = await readCatalog('es'), english = await readCatalog('en');
// NEW (i18n, M2/M3, AC-7): the longer languages, whose texts must fit the controls.
const longer = { de: await readCatalog('de'), fi: await readCatalog('fi'), ru: await readCatalog('ru') };

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (file) => fs.readFileSync(path.join(root, file));
const vercel = JSON.parse(read('vercel.json')), limits = JSON.parse(read('limits/hobby.json'));
// Stage 2: the engine status is either the GPU's name ("… (WebGPU)") or why draping is not available here.
const ENGINE_REPORTED = /\(WebGPU\)|Draping needs WebGPU/;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'dresser-site-check-'));
const report = { started: new Date().toISOString(), checks: [], firstVisit: null, cspViolations: [], pageErrors: [], consoleErrors: [], offSiteRequests: [] };
let failed = 0;
const check = (name, ok, detail = '') => { report.checks.push({ name, ok, detail }); if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };

// --- Files made for the checks -------------------------------------------------------------------------------------
const pngChunk = (type, data) => { const body = Buffer.concat([Buffer.from(type, 'latin1'), data]); const out = Buffer.alloc(8 + data.length + 4); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(zlib.crc32(body), 8 + data.length); return out; };
function png(width, height, pixels = true) {
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type, 'latin1'), data]); const out = Buffer.alloc(8 + data.length + 4); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(zlib.crc32(body), 8 + data.length); return out; };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 0;
  const idat = pixels ? zlib.deflateSync(Buffer.alloc((width + 1) * height), { level: 9 }) : Buffer.alloc(0);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}
// Review of Stage 1: a PNG whose eXIf orientation (6) tells the browser to turn it a quarter turn clockwise.
function turnedPng(width, height) {
  const plain = png(width, height);
  const tiff = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
  return Buffer.concat([plain.subarray(0, 33), pngChunk('eXIf', tiff), plain.subarray(33)]);
}
function pdfWithImage(width, height) {
  const image = zlib.deflateSync(Buffer.alloc(width * height));
  const content = 'q 200 0 0 160 300 600 cm /Im1 Do Q 0 0 0 RG 1 w 100 100 283.465 566.929 re S';
  const parts = [], offsets = []; let length = 0;
  const push = (part) => { const bytes = typeof part === 'string' ? Buffer.from(part, 'latin1') : part; parts.push(bytes); length += bytes.length; };
  const object = (n, ...body) => { offsets[n] = length; push(`${n} 0 obj\n`); body.forEach(push); push('\nendobj\n'); };
  push('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>'); object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.276 841.89] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>');
  object(4, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  object(5, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${image.length} >>\nstream\n`, image, '\nendstream');
  const xref = length;
  push(`xref\n0 6\n0000000000 65535 f \n${[1, 2, 3, 4, 5].map((n) => `${String(offsets[n]).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}
const ring = (cx, cy, r, n) => Array.from({ length: n }, (_, i) => ({ x: +(cx + r * Math.cos(2 * Math.PI * i / n)).toFixed(3), y: +(cy + r * Math.sin(2 * Math.PI * i / n)).toFixed(3) }));
const holes = (count, points) => Array.from({ length: count }, (_, i) => ring(150 + (i % 8) * 220, 150 + Math.floor(i / 8) * 220, 90, points));
const useBomb = () => {
  const d = `M${Array.from({ length: 1000 }, (_, i) => `${(500 + 300 * Math.cos(2 * Math.PI * i / 1000)).toFixed(2)} ${(500 + 300 * Math.sin(2 * Math.PI * i / 1000)).toFixed(2)}`).join(' L')} Z`;
  const groups = [1, 2, 3].map((level) => `<g id="g${level}">${`<use href="#${level > 1 ? `g${level - 1}` : 'p'}"/>`.repeat(10)}</g>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1000mm" height="1000mm" viewBox="0 0 1000 1000"><defs><path id="p" d="${d}"/>${groups}</defs><use href="#g3"/></svg>`;
};
const sample = JSON.parse(read('examples/sample-dress.dresser.json'));
const hugeImage = { id: 'a'.repeat(64), name: 'huge.png', widthPx: 100, heightPx: 100, dataUrl: `data:image/png;base64,${png(20000, 20000, false).toString('base64')}` };
const files = {
  bomb: ['use-bomb.svg', useBomb()],
  // ONLINE (Stage 6 final review): a style-sheet rule for "__proto__", which three.js's SVGLoader would file on Object.prototype.
  styled: ['styled.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="100mm" height="100mm" viewBox="0 0 100 100"><style>__proto__ { fill: red; stroke-width: 7 }</style><path d="M10 10 L90 10 L90 90 L10 90 Z" fill="none" stroke="black"/></svg>'],
  holes: ['lace-64-holes.dresser.json', JSON.stringify({ ...sample, name: 'Lace 64 holes', pieces: [{ ...sample.pieces[0], holes: holes(64, 2000) }, ...sample.pieces.slice(1)] })],
  embedded: ['embedded-huge-image.dresser.json', JSON.stringify({ ...sample, name: 'Huge embedded image', assets: { images: [hugeImage] } })],
  library: ['huge-prints.json', JSON.stringify({ format: 'dresser-prints', version: 1, prints: [{ id: 'p-huge', name: 'Huge', print: { kind: 'stripes', colors: ['#f4f1ea', '#334455'], repeatMm: 20, params: {} }, savedAt: 1 }], assets: { images: [hugeImage] } })],
  tooWide: ['too-wide.png', png(9000, 10)],
  largest: ['largest-8192.png', png(8192, 8192)],
  turned: ['turned-3000x1000.png', turnedPng(3000, 1000)],
  pdfHuge: ['huge-image.pdf', pdfWithImage(5000, 4000)],
};
const filePath = {};
for (const [key, [name, data]] of Object.entries(files)) { filePath[key] = path.join(scratch, name); fs.writeFileSync(filePath[key], data); }

// --- Server and browser -------------------------------------------------------------------------------------------------
const served = [];
const server = createServer({ log: (request, status, bytes) => served.push({ url: request.url, status, bytes, at: Date.now() }) });
await new Promise((resolve) => server.listen(Number(process.argv[2] ?? 0), '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  // Stage 5: this check measures the app as such, with the service worker blocked; scripts/check-limits.mjs checks the
  // worker, the first visit with its background saving, and the second visit.
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' });
  await context.route('**/*', (route) => { const url = route.request().url(); if (url.startsWith(origin) || url.startsWith('blob:') || url.startsWith('data:')) return route.continue(); report.offSiteRequests.push(url); return route.abort(); });
  await context.addInitScript(() => {
    window.__csp = []; window.__long = [];
    document.addEventListener('securitypolicyviolation', (event) => window.__csp.push({ directive: event.violatedDirective, blocked: event.blockedURI, source: event.sourceFile, line: event.lineNumber }));
    try { new PerformanceObserver((list) => { for (const entry of list.getEntries()) window.__long.push(entry.duration); }).observe({ type: 'longtask', buffered: true }); } catch { /* not offered */ }
  });
  const page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') report.consoleErrors.push(message.text().slice(0, 300)); });
  const toast = (text, timeout = 30000) => page.locator('.workspace-toast').filter({ hasText: text }).first().waitFor({ timeout }).then(() => true, () => false);
  const keepAvatar = async () => { const keep = page.getByRole('button', { name: 'Keep the current avatar' }); if (await keep.isVisible().catch(() => false) || await keep.waitFor({ timeout: 2500 }).then(() => true, () => false)) await keep.click(); };
  const responsive = async () => { const start = Date.now(); await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)))); return Date.now() - start; };
  const longest = async () => { const value = await page.evaluate(() => { const max = Math.max(0, ...window.__long); window.__long = []; return max; }); return Math.round(value); };
  const panel = async (label) => { const button = page.locator('.workspace-rail button', { hasText: label }); if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click(); };
  // NEW (i18n, M2/M3): a tab chosen by its step id, the same in every language; and the first of `texts` that the element
  // `selector` comes to show within 10 s (its DOM text, as React wrote it), or null.
  const tab = async (step) => { const button = page.locator(`.workspace-rail button[data-step="${step}"]`); if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click(); };
  const shows = (selector, texts) => page.waitForFunction(({ selector, texts }) => { const text = document.querySelector(selector)?.textContent ?? ''; return texts.find((item) => text.includes(item)) ?? false; },
    { selector, texts }, { timeout: 10000 }).then((handle) => handle.jsonValue(), () => null);
  // NEW (i18n, M2/M3): check 8's set-aside pattern can show its panel again at a later start-up (its stored original goes
  // only at the next autosave), and the panel then covers the rail. Checks 10–12 note it and discard each item through its
  // own Discard button before they click; this is not a failure.
  const clearSetAside = async (where, words) => {
    const panel = page.locator('.set-aside-panel');
    if (await panel.count() === 0) return;
    (report.setAsideSeen ??= []).push({ page: where, text: (await panel.innerText()).replace(/\s+/g, ' ').trim() });
    const discard = panel.getByRole('button', { name: words['shell.discard'], exact: true });
    for (let left = await discard.count(); left > 0; left--) await discard.first().click();
    await panel.waitFor({ state: 'detached', timeout: 5000 });
  };

  // 1. First visit: headers, the engine notice, requests and bytes.
  const response = await page.goto(`${origin}/`);
  const expected = vercel.headers.find((rule) => rule.source === '/(.*)').headers;
  const got = response.headers();
  check('security headers on the page are those of vercel.json', expected.every(({ key, value }) => got[key.toLowerCase()] === value), expected.filter(({ key, value }) => got[key.toLowerCase()] !== value).map(({ key }) => key).join(', '));
  check('the page itself is not cached', /no-cache/.test(got['cache-control'] ?? ''), got['cache-control'] ?? 'none');
  const engineStatus = page.locator('.nedo-engine-status').filter({ hasText: ENGINE_REPORTED });
  const notice = await engineStatus.waitFor({ timeout: 60000 }).then(() => true, () => false);
  check('the 3D view reports the cloth engine (ready on WebGPU, or why draping is not available)', notice, notice ? (await engineStatus.innerText()).replace(/\s+/g, ' ').slice(0, 120) : '');
  await page.waitForLoadState('networkidle'); await page.waitForTimeout(1500);
  const solverFiles = served.filter((entry) => /\/assets\/(sim-library|sim-shaders)-|\.nedw$/.test(entry.url)).map((entry) => entry.url);
  check('the first visit starts the sim worker but loads neither the solver nor its weights', served.some((entry) => /\/assets\/sim-worker-/.test(entry.url)) && solverFiles.length === 0, solverFiles.join(', '));
  const firstVisit = { requests: served.length, bytes: served.reduce((sum, entry) => sum + entry.bytes, 0), files: served.map((entry) => `${entry.status} ${entry.bytes} ${entry.url}`) };
  report.firstVisit = firstVisit;
  const budget = limits.budgets.firstVisit, estimate = JSON.parse(fs.readFileSync(path.join(root, '.build-report/budget.json'), 'utf8'));
  check('first visit within the budget', firstVisit.requests <= budget.maxRequests && firstVisit.bytes <= budget.maxBytes,
    `${firstVisit.requests} requests, ${(firstVisit.bytes / 1e6).toFixed(2)} MB (budget ${budget.maxRequests}, ${budget.maxBytes / 1e6} MB; the build check estimated ${estimate.firstVisit.requests}, ${(estimate.firstVisit.bytes / 1e6).toFixed(2)} MB)`);
  const cacheRule = vercel.headers.find((rule) => rule.source === '/assets/(.*)').headers.find(({ key }) => key === 'Cache-Control').value;
  const asset = served.find((entry) => entry.url.startsWith('/assets/'));
  const assetResponse = asset ? await page.request.get(`${origin}${asset.url}`) : null;
  check('built files are cached for a year', assetResponse?.headers()['cache-control'] === cacheRule, asset?.url ?? 'no asset was loaded');

  // 2. The three examples, then an edit.
  await panel('Guide');
  for (const [button, text] of [['Open automatic body-alignment example', 'Opened Outline 1 and both'], ['Open back-placement example', 'Opened the Outline 5 placement'], ['Open Sample dress example', 'Opened the Sample dress']]) {
    await panel('Guide');
    await page.getByRole('button', { name: button }).click(); await keepAvatar();
    check(`example: ${button.replace('Open ', '')}`, await toast(text));
  }
  await page.getByLabel('Mannequin pose').selectOption('T-pose');
  await page.waitForTimeout(1200);
  check('an edit is saved on this device', await page.locator('.save-status', { hasText: 'Saved on this device' }).waitFor({ timeout: 10000 }).then(() => true, () => false));

  // 3. SVG and PDF import.
  await page.locator('.header-actions').getByRole('button', { name: 'Import pattern' }).click();
  await page.getByLabel('Pattern files').setInputFiles(path.join(root, 'examples/sample-pattern.svg'));
  check('SVG import lists the outlines', await page.getByRole('button', { name: /^Import [1-9]\d* pieces?$/ }).and(page.locator(':enabled')).waitFor({ timeout: 30000 }).then(() => true, () => false));
  await page.locator('#import-mode').selectOption('new');
  await page.getByRole('button', { name: /^Import \d+ pieces?$/ }).click();
  check('SVG pieces imported as a new pattern', await page.getByRole('dialog', { name: 'Import patterns & measurements' }).waitFor({ state: 'detached', timeout: 15000 }).then(() => true, () => false));
  await page.locator('.header-actions').getByRole('button', { name: 'Import pattern' }).click();
  await page.getByLabel('Pattern files').setInputFiles(path.join(root, 'examples/vector-pattern.pdf'));
  check('PDF import shows the page and its outlines (pdf.js worker from the packed parts)', await page.locator('svg image[href^="data:image/png"]').first().waitFor({ timeout: 60000 }).then(() => true, () => false));
  await page.getByLabel('Pattern files').setInputFiles(filePath.pdfHuge);
  const pdfNote = await page.getByText('embedded image of 5,000 × 4,000 pixels').first().waitFor({ timeout: 60000 }).then(() => true, () => false);
  check('PDF with a 20-megapixel image: opened, the image left out with a note', pdfNote, `longest task ${await longest()} ms`);

  // 4. Opened-file bounds in the import dialog: the SVG that expands through <use>.
  await page.getByLabel('Pattern files').setInputFiles(filePath.bomb);
  const bomb = await page.getByRole('alert').filter({ hasText: 'path coordinates, counting every <use> reference' }).waitFor({ timeout: 30000 }).then(() => true, () => false);
  check('SVG expanding past the path budget through <use> is refused with its message', bomb, `longest task ${await longest()} ms, page answered in ${await responsive()} ms`);
  await page.getByLabel('Pattern files').setInputFiles(filePath.styled);
  const styledNote = await page.getByText('Style sheets (<style>) are not read').first().waitFor({ timeout: 30000 }).then(() => true, () => false);
  const listed = await page.getByRole('button', { name: /^Import 1 piece$/ }).waitFor({ timeout: 15000 }).then(() => true, () => false);
  const polluted = await page.evaluate(() => Object.hasOwn(Object.prototype, 'fill') || Object.hasOwn(Object.prototype, 'stroke-width'));
  check('an SVG style sheet is not read: its "__proto__" rule leaves Object.prototype alone, the outline is listed, the dialog says so', styledNote && listed && !polluted, `note ${styledNote ? 'shown' : 'missing'}; outline ${listed ? 'listed' : 'missing'}; Object.prototype ${polluted ? 'written to' : 'unchanged'}`);
  await page.getByRole('button', { name: 'Close pattern import' }).click();

  // 5. GLB export.
  await page.getByRole('button', { name: 'Export 3D' }).click();
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 60000 }), page.getByRole('button', { name: 'Download model' }).click()]);
  const glbPath = path.join(scratch, download.suggestedFilename()); await download.saveAs(glbPath);
  const glb = fs.readFileSync(glbPath);
  check('GLB export downloads a binary glTF', glb.subarray(0, 4).toString('latin1') === 'glTF' && glb.length > 1000, `${download.suggestedFilename()}, ${glb.length} bytes`);
  if (await page.getByRole('button', { name: 'Close export dialog' }).isVisible().catch(() => false)) await page.getByRole('button', { name: 'Close export dialog' }).click();

  // 6. Project files: 64 holes of 2,000 points, and an embedded image above the limit.
  await page.getByLabel('Open project file').setInputFiles(filePath.holes);
  check('project with 64 holes of 2,000 points in one piece is refused with its message', await toast('128,000 points in all'), `longest task ${await longest()} ms, page answered in ${await responsive()} ms`);
  await page.getByLabel('Open project file').setInputFiles(filePath.embedded); await keepAvatar();
  check('project with an embedded 20,000 × 20,000 image opens; the image is refused with its message', await toast('20,000 × 20,000 pixels'), `longest task ${await longest()} ms`);

  // 7. Prints: a library with that image, an image chosen directly, and the largest allowed image.
  await panel('Fabric');
  await page.getByLabel('Import a print library').setInputFiles(filePath.library);
  check('prints library with an image above the limit: the image is refused with its message', await page.getByText('20,000 × 20,000 pixels').first().waitFor({ timeout: 15000 }).then(() => true, () => false));
  await page.getByLabel('Fabric print', { exact: true }).selectOption('image');
  await page.getByLabel('Print image').setInputFiles(filePath.tooWide);
  check('print image of 9,000 × 10 pixels chosen directly is refused with its message', await toast('9,000 × 10 pixels'), `page answered in ${await responsive()} ms`);
  await page.getByLabel('Print image').setInputFiles(filePath.largest);
  const largestOpened = await page.locator('.print-image-button', { hasText: 'Image: largest-8192.png' }).waitFor({ timeout: 60000 }).then(() => true, () => false);
  check('the largest allowed image (8,192 × 8,192) still opens as a print', largestOpened, `longest task ${await longest()} ms`);
  // Review of Stage 1: the downscaled size follows the browser's turn, so a turned photo is stored upright, not squashed.
  await page.getByLabel('Print image').setInputFiles(filePath.turned);
  const turnedOpened = await page.locator('.print-image-button', { hasText: 'Image: turned-3000x1000.png' }).waitFor({ timeout: 60000 }).then(() => true, () => false);
  const turnedSize = await page.evaluate(() => new Promise((resolve) => {
    const request = indexedDB.open('dresser-assets', 1);
    request.onerror = () => resolve('unreadable');
    request.onsuccess = () => { const all = request.result.transaction('images').objectStore('images').getAll(); all.onerror = () => resolve('unreadable');
      all.onsuccess = () => { const found = all.result.find((item) => item.name === 'turned-3000x1000.png'); resolve(found ? `${found.widthPx} × ${found.heightPx}` : 'not stored'); }; };
  }));
  check('a 3,000 × 1,000 image turned by its EXIF orientation is stored upright at 683 × 2,048, not squashed', turnedOpened && turnedSize === '683 × 2048', turnedSize);

  // 8. A stored pattern over a budget is set aside at start-up; the rest opens.
  await page.waitForTimeout(1500);
  // The open patterns as the page shows them: tabs, or the count on the drop-down when they are crowded.
  const shownTabs = () => page.evaluate(() => { const list = document.querySelectorAll('[role=tablist][aria-label="Open patterns"] .pattern-tab'); if (list.length) return list.length; const match = document.querySelector('.tab-menu-button small')?.textContent?.match(/(\d+) patterns/); return match ? Number(match[1]) : 0; });
  const tabsBefore = await shownTabs();
  await page.evaluate((lace) => {
    const index = JSON.parse(localStorage.getItem('dresser.workspace.v1'));
    const doc = JSON.parse(localStorage.getItem(`dresser.workspace.v1.pattern.${index.order[0]}`));
    localStorage.setItem('dresser.workspace.v1.pattern.setasidecheck', JSON.stringify({ ...doc, name: 'Lace set aside', pieces: [{ ...doc.pieces[0], holes: lace }], seamLinks: [] }));
    index.order.push('setasidecheck'); localStorage.setItem('dresser.workspace.v1', JSON.stringify(index));
  }, holes(6, 2000));
  await page.reload();
  const aside = page.getByRole('region', { name: 'Patterns set aside' });
  check('a stored pattern over a budget is set aside at start-up, with its reason', await aside.filter({ hasText: 'Lace set aside' }).filter({ hasText: '12,000 points in all' }).waitFor({ timeout: 60000 }).then(() => true, () => false));
  const tabsAfter = await shownTabs();
  check('the other stored patterns open', tabsBefore > 0 && tabsAfter === tabsBefore, `${tabsBefore} open before, ${tabsAfter} open after start-up`);
  const [asideDownload] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), aside.getByRole('button', { name: 'Download' }).click()]);
  check('the set-aside pattern downloads', /set-aside\.dresser\.json$/.test(asideDownload.suggestedFilename()), asideDownload.suggestedFilename());
  await aside.getByRole('button', { name: 'Discard' }).click();
  check('discarding removes it', await aside.waitFor({ state: 'detached', timeout: 5000 }).then(() => true, () => false));

  // 9. NEW (i18n): the files for search engines, the Spanish page, and the language list keeping a change made just before.
  const robots = await page.request.get(`${origin}/robots.txt`), robotsText = await robots.text();
  // With SITE_ORIGIN set, robots.txt names the sitemap at that address and sitemap.xml lists the pages; with it blank,
  // robots.txt names no sitemap and none is published.
  const robotsOk = robots.status() === 200 && /^text\/plain/.test(robots.headers()['content-type'] ?? '');
  const sitemap = await page.request.get(`${origin}/sitemap.xml`), locs = ((await sitemap.text()).match(/<loc>/g) ?? []).length;
  if (SITE_ORIGIN) {
    check('robots.txt answers as text and names the sitemap', robotsOk && robotsText.includes(`Sitemap: ${SITE_ORIGIN}/sitemap.xml`), `${robots.status()} ${robots.headers()['content-type']}`);
    check('sitemap.xml answers as XML and lists the 11 pages', sitemap.status() === 200 && /xml/.test(sitemap.headers()['content-type'] ?? '') && locs === 11, `${sitemap.status()} ${sitemap.headers()['content-type']}, ${locs} <loc>`);
  } else {
    check('robots.txt answers as text and names no sitemap (SITE_ORIGIN is blank)', robotsOk && !robotsText.includes('Sitemap:'), `${robots.status()} ${robots.headers()['content-type']}`);
    check('sitemap.xml is not published (SITE_ORIGIN is blank)', sitemap.status() === 404, `${sitemap.status()}`);
  }
  // Each page load starts a new list of policy violations (the init script), so the page's list is kept before leaving it.
  report.cspViolations.push(...await page.evaluate(() => window.__csp));
  await page.goto(`${origin}/es/`);
  const spanishStep = spanish['shell.stepSeams'];
  const stepShown = await page.locator('.workspace-rail .step-name', { hasText: spanishStep }).first().waitFor({ timeout: 60000 }).then(() => true, () => false);
  const shownLang = await page.evaluate(() => document.documentElement.lang), shownTitle = await page.title(), chosenLanguage = await page.locator('.language-select').inputValue();
  check('/es/ opens in Spanish: its lang, its title, a Spanish step and Spanish chosen in the language list',
    shownLang === 'es' && shownTitle === PAGES.find((row) => row.code === 'es').title && stepShown && chosenLanguage === 'es', `lang ${shownLang}, title "${shownTitle}", step "${spanishStep}" ${stepShown ? 'shown' : 'missing'}, list ${chosenLanguage}`);
  // A rename, then English chosen at once, inside the 0.7 s autosave: the language switches in place. No page loads (a
  // marker put on the window stays), the address is /, the page and the rail are English and the new name is shown;
  // the autosave then stores the rename as before, so / opened again shows it.
  const renamed = `Renamed on es ${Date.now()}`;
  await page.locator('.tab-button[aria-selected="true"], .tab-menu-button').first().dblclick();
  // UPDATED (i18n, M2/M3): the rename field is labelled in Spanish on /es/, as the catalog writes it.
  await page.getByLabel(spanish['tabs.patternName']).fill(renamed);
  await page.evaluate(() => { window.__sameDocument = true; });
  await page.locator('.language-select').selectOption('en');
  const englishStep = await page.locator('.workspace-rail .step-name', { hasText: english['shell.stepSeams'] }).first().waitFor({ timeout: 30000 }).then(() => true, () => false);
  const switched = await page.evaluate(() => ({ marker: window.__sameDocument === true, path: location.pathname, lang: document.documentElement.lang }));
  // Choosing from the list does not move focus, so the rename input may still be open: the new name counts as shown in
  // the tab's label or in that input, within a few seconds.
  const nameShownIn = (name) => [...document.querySelectorAll('.pattern-tabs .tab-name')].some((label) => label.textContent.includes(name) && label.getBoundingClientRect().width > 0)
    || [...document.querySelectorAll('.pattern-tabs .tab-name-input')].some((input) => input.value === name && input.getBoundingClientRect().width > 0);
  let nameShown = await page.evaluate(nameShownIn, renamed);
  for (const until = Date.now() + 5000; !nameShown && Date.now() < until;) { await page.waitForTimeout(200); nameShown = await page.evaluate(nameShownIn, renamed); }
  check('a rename on /es/ followed at once by English: switched in place to / in English, the new name shown',
    switched.marker && switched.path === '/' && switched.lang === 'en' && englishStep && nameShown, `${JSON.stringify(switched)}, English step ${englishStep ? 'shown' : 'missing'}, name ${nameShown ? 'shown' : 'missing'}`);
  const saved = await page.locator('.save-status.saved').waitFor({ state: 'attached', timeout: 10000 }).then(() => true, () => false);
  report.cspViolations.push(...await page.evaluate(() => window.__csp));
  await page.reload();
  const storedName = await page.locator('.pattern-tabs .tab-name', { hasText: renamed }).first().waitFor({ timeout: 60000 }).then(() => true, () => false);
  check('the autosave stored the rename: / opened again shows the new name', saved && storedName && new URL(page.url()).pathname === '/', `${saved ? 'saved' : 'not saved'}, ${page.url()}`);

  // 10. NEW (i18n, M2/M3, AC-1): on /es/, each tab panel and the fitting room's dock show a Spanish text of the catalog.
  const TAB_TEXTS = { avatar: ['body.intro'], pieces: ['pieces.front', 'pieces.back'], seams: ['seams.intro'], fabric: ['fabric.intro'], drape: ['drape.intro'], export: ['export.intro'], help: ['help.intro'] };
  report.cspViolations.push(...await page.evaluate(() => window.__csp));
  await page.goto(`${origin}/es/`);
  await page.locator('.workspace-rail .step-name', { hasText: spanish['shell.stepSeams'] }).first().waitFor({ timeout: 60000 });
  await clearSetAside('/es/', spanish);
  const spanishShown = [];
  for (const [step, keys] of Object.entries(TAB_TEXTS)) {
    await tab(step);
    spanishShown.push(`${step} ${await shows('.workspace-panel .panel-scroll', keys.map((key) => spanish[key])) === null ? 'missing' : 'shown'}`);
  }
  spanishShown.push(`dock ${await shows('.room-dock', [spanish['viewport.reset']]) === null ? 'missing' : 'shown'}`);
  check('/es/: each tab panel and the fitting room\'s dock show Spanish text from the catalog', spanishShown.every((row) => row.endsWith('shown')), spanishShown.join(', '));

  // 11. NEW (i18n, M2/M3, AC-4): / switched to Spanish with the language list, in place: the Avatar tab and the dock's main
  // button read Spanish, the 3D canvas is the same element (a property put on it stays) with the Spanish label, and the
  // page did not load again (a property put on the window stays).
  report.cspViolations.push(...await page.evaluate(() => window.__csp));
  await page.goto(`${origin}/`);
  await page.locator('.workspace-rail .step-name', { hasText: english['shell.stepSeams'] }).first().waitFor({ timeout: 60000 });
  await clearSetAside('/', english);
  await tab('avatar');
  const canvas = '.three-canvas-container canvas', mainButton = '.room-dock .simulation-tools > .button.primary', mainLabels = ['shell.simulate', 'shell.pause', 'shell.resume'];
  const labelled = (label) => page.waitForFunction(({ canvas, label }) => document.querySelector(canvas)?.getAttribute('aria-label') === label, { canvas, label }, { timeout: 60000 }).then(() => true, () => false);
  const englishCanvas = await labelled(english['viewport.canvas']);
  await page.evaluate((canvas) => { const element = document.querySelector(canvas); if (element) element.__sameCanvas = true; window.__sameDocument = true; }, canvas);
  await page.locator('.language-select').selectOption('es');
  const spanishTab = await shows('.workspace-panel .panel-scroll', [spanish['body.intro']]) !== null, spanishCanvas = await labelled(spanish['viewport.canvas']);
  const spanishButton = await page.waitForFunction(({ mainButton, labels }) => labels.includes(document.querySelector(mainButton)?.textContent.trim()), { mainButton, labels: mainLabels.map((key) => spanish[key]) }, { timeout: 10000 }).then(() => true, () => false);
  const kept = await page.evaluate((canvas) => ({ canvas: document.querySelector(canvas)?.__sameCanvas === true, page: window.__sameDocument === true, lang: document.documentElement.lang }), canvas);
  check('/ switched to Spanish in place: the tab and the dock button in Spanish, the same 3D canvas with its Spanish label, no page load',
    englishCanvas && spanishTab && spanishButton && spanishCanvas && kept.canvas && kept.page && kept.lang === 'es',
    `English canvas label ${englishCanvas ? 'shown' : 'missing'}, Spanish tab ${spanishTab ? 'shown' : 'missing'}, Spanish dock button ${spanishButton ? 'shown' : 'missing'}, Spanish canvas label ${spanishCanvas ? 'shown' : 'missing'}, ${JSON.stringify(kept)}`);

  // 12. NEW (i18n, M2/M3, AC-7): German, Finnish and Russian fit their controls at 1440×900 and at 1280×720. Each page
  // visits every tab (a piece selected, so the Arrangement fold is there, and every fold open, Shortcuts too), the tool strip
  // and the dock, the dock's main button with each of its three labels, and the dialogs that open without a drape: Import
  // (empty, then with the SVG example listed), Download model, Drape sizes (as it opens, then with every size picked), the
  // avatar choice (size 36 chosen, then the Sample example opened), and Drape patterns when the lineup offers its button
  // (the report says on how many pages). UPDATED (i18n, M2/M3, AC-7): the Pin and Grab hints above the dock are measured
  // too, in the normal layout and with the mesh inspector open: a hint must stay inside the fitting view, and its text
  // inside its own box. And the SVG example is imported as a new pattern, its cutouts kept as holes, so that the Pieces
  // tab is measured with a hole edge in its allowance-edge list; Undo then closes that pattern again. UPDATED (i18n, M2/M3,
  // AC-7): the dock is measured with the mesh inspector open too, and in both layouts its captions must not overlap their
  // neighbours or leave the fitting view; where English itself fails that at a size, no language may do worse. A text is
  // clipped when a nowrap element without an ellipsis is wider inside than its box, or when a button, label or heading leaves
  // the box of its nearest ancestor that clips (across; down only where that ancestor hides what overflows). Hidden and
  // visually hidden (1 px) elements, form fields and icons are not measured as boxes. A shown select is measured by its
  // options: each option's text, in the select's font, must fit the select's content box less the room of its arrow.
  // An option that is a catalog message fails; one that is a name or data (templates, fabrics, sizes, pieces: English on
  // every page, M5) is a note in the report.
  const SCOPES = ['.workspace-panel', '.tool-strip', '.room-dock', '[role=dialog]'];
  // Chrome keeps 4 px before a closed select's text and 1 px plus its arrow (at least 15 px, a scrollbar arrow's width)
  // after it, inside the content box; 20 px is the least of that, so a select sized to its widest option never fails.
  const SELECT_ARROW = 20;
  // UPDATED (i18n, M2/M3, AC-7, R8): each finding also says how far (`over`, px) its text runs out, for the surfaces below
  // that are held to no further than English.
  const clippedTexts = (scopes, labels = []) => page.evaluate(({ scopes, mainButton, labels, arrow }) => {
    const found = [];
    const name = (element) => `${element.tagName.toLowerCase()}${[...element.classList].slice(0, 3).map((item) => `.${item}`).join('')}`;
    const measure = (scope, element) => {
      if (element.closest('svg, input, select, textarea')) return;
      const box = element.getBoundingClientRect(), text = element.textContent.replace(/\s+/g, ' ').trim();
      if (box.width <= 1 || box.height <= 1 || !text || !element.checkVisibility({ visibilityProperty: true })) return;
      const style = getComputedStyle(element);
      if (style.whiteSpace === 'nowrap' && style.textOverflow !== 'ellipsis' && element.scrollWidth > element.clientWidth + 1) found.push({ selector: `${scope} ${name(element)}`, text: text.slice(0, 120), problem: `${element.scrollWidth} px of text in ${element.clientWidth} px`, over: element.scrollWidth - element.clientWidth });
      if (!element.matches('button, label, h1, h2, h3, h4, h5, h6')) return;
      let clip = element.parentElement;
      while (clip && getComputedStyle(clip).overflowX === 'visible' && getComputedStyle(clip).overflowY === 'visible') clip = clip.parentElement;
      if (!clip) return;
      const outer = clip.getBoundingClientRect(), left = outer.left + clip.clientLeft, top = outer.top + clip.clientTop;
      const across = box.left < left - 1 || box.right > left + clip.clientWidth + 1;
      const down = /hidden|clip/.test(getComputedStyle(clip).overflowY) && (box.top < top - 1 || box.bottom > top + clip.clientHeight + 1);
      const over = Math.max(across ? Math.max(left - box.left, box.right - left - clip.clientWidth) : 0, down ? Math.max(top - box.top, box.bottom - top - clip.clientHeight) : 0);
      if (across || down) found.push({ selector: `${scope} ${name(element)}`, text: text.slice(0, 120), problem: `outside ${name(clip)}`, over: Math.round(over) });
    };
    for (const scope of scopes) for (const root of document.querySelectorAll(scope)) for (const element of [root, ...root.querySelectorAll('*')]) measure(scope, element);
    const context = document.createElement('canvas').getContext('2d');
    for (const scope of scopes) for (const select of document.querySelectorAll(`${scope} select`)) {
      const box = select.getBoundingClientRect();
      if (box.width <= 1 || box.height <= 1 || !select.checkVisibility({ visibilityProperty: true })) continue;
      const style = getComputedStyle(select);
      context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - (style.appearance === 'none' ? 0 : arrow);
      const named = `${scope} select${select.id ? `#${select.id}` : ''}${select.getAttribute('aria-label') ? `[aria-label="${select.getAttribute('aria-label')}"]` : ''}`;
      for (const option of select.options) {
        const text = option.textContent.replace(/\s+/g, ' ').trim(), width = context.measureText(text).width;
        if (text && width > room + 1) found.push({ option: true, selector: named, text, problem: `${Math.round(width)} px of option text in ${Math.round(room)} px`, over: Math.round(width - room) });
      }
    }
    const button = document.querySelector(mainButton);
    const label = button && [...button.childNodes].reverse().find((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
    if (label && labels.length) {
      const original = label.data;
      for (const text of labels) { label.data = text; measure('dock main button', button); }
      label.data = original;
    }
    return found;
  }, { scopes, mainButton, labels, arrow: SELECT_ARROW });
  // NEW (i18n, M2/M3, AC-7): each language's catalog messages as patterns, a {placeholder} standing for any value.
  const MESSAGES = Object.fromEntries(Object.entries(longer).map(([code, words]) => [code, Object.values(words).flatMap((value) => typeof value === 'string' ? [value] : Object.values(value))
    .filter((text) => /\p{L}/u.test(text.replace(/\{\w+\}/g, '')))
    .map((text) => new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\w+\\\}/g, '.+')}$`, 'su'))]));
  // NEW (i18n, M2/M3, AC-7): a dock hint fits when its box stays inside the fitting view and its text inside its box.
  const hintFit = (selector) => page.evaluate((selector) => {
    const hint = document.querySelector(selector), view = hint?.closest('.fitting-view');
    if (!hint || !view) return null;
    const box = hint.getBoundingClientRect(), room = view.getBoundingClientRect(), problems = [];
    if (box.left < room.left - 1 || box.right > room.right + 1 || box.top < room.top - 1) problems.push(`a ${Math.round(box.width)} px box leaves the ${Math.round(room.width)} px fitting view`);
    if (hint.scrollWidth > hint.clientWidth + 1) problems.push(`${hint.scrollWidth} px of text in ${hint.clientWidth} px`);
    return { text: hint.textContent.replace(/\s+/g, ' ').trim(), problem: problems.join('; ') };
  }, selector);
  // NEW (i18n, M2/M3, AC-7): the regular dock's captions (the main button's label, each dock tool's word), measured with a
  // Range over each text node: neighbours must not intersect, and each must lie inside the fitting view. The main button
  // is measured with its label as shown and then with each of `labels`, set back in the same task. For the self-test,
  // `probe` is put into the first dock tool's caption with that tool held at its narrowest, and taken out again.
  const dockFit = (labels = [], probe = null) => page.evaluate(({ labels, probe }) => {
    const view = document.querySelector('.fitting-view'), tools = view?.querySelector('.room-dock .simulation-tools');
    if (!tools) return null;
    const words = (control) => { const holder = control.matches('.dock-tool') ? control.querySelector('span') : control; return holder ? [...holder.childNodes].reverse().find((node) => node.nodeType === Node.TEXT_NODE && node.data.trim()) : undefined; };
    const controls = [...tools.children].filter((child) => child.matches('button') && words(child));
    const main = tools.querySelector(':scope > .button.primary'), mainText = main ? words(main) : undefined, mainOriginal = mainText?.data;
    const probed = probe === null ? undefined : controls.find((control) => control.matches('.dock-tool')), probeText = probed ? words(probed) : undefined;
    const probeOriginal = probeText?.data, probeStyle = probed?.getAttribute('style');
    if (probeText) { probeText.data = probe; probed.style.flex = '0 0 38px'; probed.style.minWidth = '38px'; probed.style.maxWidth = '38px'; }
    const room = view.getBoundingClientRect(), range = document.createRange(), problems = new Set();
    let worst = 0;
    for (const label of [null, ...labels]) {
      if (label !== null && mainText) mainText.data = label;
      const captions = controls.map((control) => { const node = words(control); range.selectNodeContents(node); return { name: node.data.trim().slice(0, 40), box: range.getBoundingClientRect() }; });
      captions.forEach(({ name, box }, index) => {
        const outside = Math.max(room.left - box.left, box.right - room.right, room.top - box.top, box.bottom - room.bottom);
        if (outside > 1) { problems.add(`outside: "${name}" leaves the fitting view by ${Math.round(outside)} px`); worst = Math.max(worst, outside); }
        const next = captions[index + 1];
        if (!next) return;
        const across = Math.min(box.right, next.box.right) - Math.max(box.left, next.box.left), down = Math.min(box.bottom, next.box.bottom) - Math.max(box.top, next.box.top);
        if (across > 0.5 && down > 0.5) { problems.add(`overlap: "${name}" and "${next.name}" overlap by ${Math.round(across)} px`); worst = Math.max(worst, across); }
      });
    }
    if (mainText) mainText.data = mainOriginal;
    if (probeText) { probeText.data = probeOriginal; if (probeStyle === null) probed.removeAttribute('style'); else probed.setAttribute('style', probeStyle); }
    return { problems: [...problems], worst: Math.round(worst) };
  }, { labels, probe });
  // NEW (i18n, M2/M3, AC-7): how many patterns are open, in either layout of the tab bar.
  const patternCount = () => page.evaluate(() => {
    const tabs = document.querySelectorAll('.pattern-tabs .pattern-tab').length;
    const count = document.querySelector('.pattern-tabs .tab-menu-button small')?.textContent.match(/\d+/);
    return tabs || (count ? Number(count[0]) : 0);
  });
  const openFolds = () => page.evaluate(() => { for (const summary of document.querySelectorAll('.workspace-panel details:not([open]) > summary')) summary.click(); });
  const opened = (locator, timeout = 15000) => locator.waitFor({ timeout }).then(() => true, () => false);
  // NEW (i18n, M2/M3, AC-7, R8): the surfaces outside the scopes above, where the page shows catalog words too: the
  // header with the pattern tabs and their + menu, the rail, both panes' bars, the sheet key, the status strip, and the
  // overlays of the fitting view and the pattern table (the camera buttons, the selected piece, the messages, the Fit
  // patterns and Compare sizes bars with their cards, the lineup's checklist, the stretch legend, the table's tools and
  // the hints of its tools), and the notice and the set-aside panel when they show. Each shown text, measured as a
  // Range, must lie inside its own surface's box and inside every ancestor that clips it; a text that ends in an
  // ellipsis, or a clamped note, is measured by the box that cuts it, as that is on purpose. A surface inside another
  // (the checklist in its bar, the + menu in the header) is measured as its own. Each miss says how far it runs out, so
  // that where English itself runs out of a surface at a size and in a state, a language is held to no further than
  // English's furthest miss in that surface (judgeSurfaces). A
  // Compare card is measured against its own box only: it has the same width in every language and stands where its
  // figure stands, so where it meets the view's edge depends on how many patterns are lined up, not on the language.
  const SURFACES = ['.workspace-header', '.tab-popover', '.workspace-side', '.pane-bar', '.sheet-key', '.workspace-footer', '.camera-controls',
    '.selected-piece-caption', '.viewport-message', '.viewport-error', '.lineup-bar', '.lineup-checklist', '.compare-bar', '.compare-card', '.compare-drape',
    '.stretch-legend', '.table-tools', '.table-hint', '.draft-controls', '.workspace-toast', '.set-aside-panel'];
  // `probe` ({ into, text }) puts an overlong nowrap button into the element `into` for the self-test, and takes it out again.
  const surfaceFit = (roots, probe = null) => page.evaluate(({ roots, probe }) => {
    const any = roots.join(', '), found = [], range = document.createRange(), boxOnly = new Set(['.compare-card']);
    const name = (element) => `${element.tagName.toLowerCase()}${[...element.classList].slice(0, 3).map((item) => `.${item}`).join('')}`;
    let probed = null;
    if (probe) {
      probed = document.createElement('button'); probed.type = 'button'; probed.className = 'fit-self-test'; probed.style.whiteSpace = 'nowrap'; probed.textContent = probe.text;
      document.querySelector(probe.into)?.append(probed);
    }
    for (const selector of roots) for (const root of document.querySelectorAll(selector)) {
      const outer = root.getBoundingClientRect(), rootStyle = getComputedStyle(root);
      if (outer.width <= 1 || outer.height <= 1 || !root.checkVisibility({ visibilityProperty: true })) continue;
      const scrolls = /auto|scroll/.test(rootStyle.overflowY);
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const holder = node.parentElement, text = node.data.replace(/\s+/g, ' ').trim();
        if (!text || !holder || holder.closest(any) !== root || holder.closest('svg, select, option, textarea')) continue;
        const own = holder.getBoundingClientRect();
        if (own.width <= 1 || own.height <= 1 || !holder.checkVisibility({ visibilityProperty: true })) continue;
        let cut = null;
        for (let element = holder; element && root.contains(element); element = element.parentElement) {
          const style = getComputedStyle(element);
          if ((style.textOverflow === 'ellipsis' && style.overflowX !== 'visible') || (style.webkitLineClamp && style.webkitLineClamp !== 'none')) { cut = element; break; }
        }
        let box;
        if (cut) box = cut.getBoundingClientRect(); else { range.selectNodeContents(node); box = range.getBoundingClientRect(); }
        if (box.width <= 0.5 || box.height <= 0.5) continue;
        const misses = [];
        // UPDATED (i18n, M2/M3, AC-7, R10): nor is a text held to the root's height when an element between it and the root scrolls up and
        // down (the mesh inspector's .panel-scroll): below its fold it is scrolled to, not cut. Across it is held as before.
        let scrolled = scrolls;
        for (let element = holder; !scrolled && element && element !== root; element = element.parentElement) scrolled = /auto|scroll/.test(getComputedStyle(element).overflowY);
        const across = Math.max(outer.left - box.left, box.right - outer.right), down = scrolled ? 0 : Math.max(outer.top - box.top, box.bottom - outer.bottom);
        if (Math.max(across, down) > 1) misses.push({ over: Math.max(across, down), where: name(root) });
        // UPDATED (i18n, M2/M3, AC-7, R11): once the walk up has passed an element that scrolls up and down, no ancestor above
        // it holds the text vertically either (it is scrolled to, not cut); across, each is still held.
        let below = scrolled;
        for (let clip = (cut ?? holder).parentElement; clip && clip !== document.documentElement && !boxOnly.has(selector); clip = clip.parentElement) {
          const style = getComputedStyle(clip);
          if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
          const edge = clip.getBoundingClientRect(), left = edge.left + clip.clientLeft, top = edge.top + clip.clientTop;
          const sideways = style.overflowX === 'visible' ? 0 : Math.max(left - box.left, box.right - left - clip.clientWidth);
          const upright = !below && /hidden|clip/.test(style.overflowY) ? Math.max(top - box.top, box.bottom - top - clip.clientHeight) : 0; // UPDATED (i18n, M2/M3, AC-7, R11)
          if (/auto|scroll/.test(style.overflowY)) below = true; // NEW (i18n, M2/M3, AC-7, R11)
          if (Math.max(sideways, upright) > 1) misses.push({ over: Math.max(sideways, upright), where: name(clip) });
        }
        if (!misses.length) continue;
        const worst = misses.reduce((most, miss) => (miss.over > most.over ? miss : most));
        found.push({ selector: `${selector} ${name(cut ?? holder)}`, text: text.slice(0, 120), problem: `${Math.round(worst.over)} px outside ${worst.where}`, over: Math.round(worst.over) });
      }
    }
    if (probed) probed.remove();
    return found;
  }, { roots, probe });
  // NEW (i18n, M2/M3, AC-7, R9): the overlays of the pattern table (its tools' hints, the drawing controls) and of the fitting view
  // (the Fit patterns and Compare sizes bars, the cloth hint, the selected piece's caption, the stretch legend, the camera
  // controls). Where an overlay's box overlaps a shown button, list or field that is not its own, that control lies under
  // it: each such overlap says which control and how deep (the shorter side of the box they share), so that, as with the
  // surfaces, a language is held to no deeper than English in the same overlay, state and step (judgeSurfaces). `probe`
  // ({ into, text }) puts an overlong caption into the overlay `into`, placed as the style sheet places it, for the
  // self-test, and takes it out again.
  const OVERLAYS = ['.draft-controls', '.table-hint', '.lineup-bar', '.compare-bar', '.cloth-hint', '.selected-piece-caption', '.stretch-legend', '.camera-controls'];
  const overlayFit = (probe = null) => page.evaluate(({ overlays, probe }) => {
    const found = [], seen = new Set();
    const name = (element) => `${element.tagName.toLowerCase()}${[...element.classList].slice(0, 2).map((item) => `.${item}`).join('')}`;
    const shown = (element) => { const box = element.getBoundingClientRect(); return box.width > 1 && box.height > 1 && element.checkVisibility({ visibilityProperty: true }) ? box : null; };
    let probed = null, host = null, prior = '';
    if (probe) {
      host = document.querySelector(probe.into);
      if (host) {
        prior = host.style.cssText; host.style.cssText = '';
        probed = document.createElement('span'); probed.className = 'fit-self-test'; probed.style.whiteSpace = 'nowrap'; probed.textContent = probe.text; host.append(probed);
      }
    }
    const controls = [...document.querySelectorAll('button, select, input')].map((control) => ({ control, box: shown(control) })).filter((item) => item.box);
    for (const selector of overlays) for (const overlay of document.querySelectorAll(selector)) {
      if (seen.has(overlay)) continue;
      seen.add(overlay);
      const box = shown(overlay);
      if (!box) continue;
      for (const { control, box: under } of controls) {
        if (overlay.contains(control) || control.contains(overlay)) continue;
        const depth = Math.min(Math.min(box.right, under.right) - Math.max(box.left, under.left), Math.min(box.bottom, under.bottom) - Math.max(box.top, under.top));
        if (depth <= 1) continue;
        const label = (control.getAttribute('aria-label') || control.title || control.textContent || '').replace(/\s+/g, ' ').trim();
        const group = control.closest('.tool-strip, .camera-controls, .table-tools, .room-dock, .pane-bar, .compare-bar, .selected-piece-caption, .compare-card');
        found.push({ selector: `${selector} ${group ? `${name(group)} ` : ''}${name(control)}`, text: label.slice(0, 120), control: label, problem: `${Math.round(depth)} px over it`, over: Math.round(depth) });
      }
    }
    if (probed) { probed.remove(); host.style.cssText = prior; }
    return found;
  }, { overlays: OVERLAYS, probe });
  // NEW (i18n, M2/M3, AC-7, R9): the self-test of the overlap check, the clicks of the surface pass that did not go through, English's
  // overlaps by size (the reference), and the languages' overlaps beyond English's.
  let overlapTest = null;
  // NEW (i18n, M2/M3, AC-7, R10): the self-tests of the scrolling-panel rule (the mesh inspector) and of the usage panel's rows, and English's
  // two dialogs by size (the reference for the languages').
  let scrollTest = null, usageTest = null;
  const englishDialogs = {};
  const blockedClicks = [], englishOverlaps = {}, overlapMisses = new Set();
  let surfaceTest = null, surfacesMeasured = 0, lineupExits = 0, compareExits = 0, usageMeasured = 0, startMeasured = 0, setAsideMeasured = 0;
  const englishSurfaces = {}, surfaceClipped = new Set(), surfaceUnopened = [];
  // NEW (i18n, M2/M3, AC-7, R8): the surfaces in their narrowest states, all with a piece selected: P a panel open, C no
  // panel, I a panel and the mesh inspector open, each in split view, and T the 3D view with a panel open (where the Fit
  // patterns bar has room for its chips). In each: the fitting room with the stretch map shown (in I the inspector's own
  // contents too), the pattern table with
  // each tool that shows a hint (Allowance, Notch, Print, Sew, and Draw with its controls), the + menu (P), and Fit
  // patterns with its checklist, opened from the header's side-by-side button; in C it is left through its Back button,
  // which must bring the fitting room back (its tool strip and dock). Then Compare sizes, opened in P and measured in P,
  // C and I, and left through its Back button too. At the end: split view, no inspector, the Select tool, the stretch
  // map as before, the Avatar tab. Returns each measurement by state and step, and what could not be opened.
  const surfacePass = async (words, where) => {
    const results = {}, overlaps = {}, missed = []; // UPDATED (i18n, M2/M3, AC-7, R9): and the overlaps of each measurement
    // The overflow scan's clip test would hold a Compare card's Edit button to the view's edge too: cards go to surfaceFit only.
    // UPDATED (i18n, M2/M3, AC-7, R9): each measurement takes the overlays' overlaps too.
    const measure = async (key) => { results[key] = [...await clippedTexts(SURFACES.filter((scope) => scope !== '.compare-card')), ...await surfaceFit(SURFACES)]; overlaps[key] = await overlayFit(); surfacesMeasured++; };
    // NEW (i18n, M2/M3, AC-7, R9): each click of the pass. One that is blocked (a control over it) or does not go through in 5 s is listed
    // with the step, the language and the size (a FAIL line, blockedClicks), and the page is put back: Escape, then the
    // Select tool, by an event of its own, which no overlay can block. The pass goes on as where a step could not open.
    const select = page.locator(`.pattern-table .tool-strip button[aria-label="${words['editor.toolSelectTitle']}"]`);
    const press = async (locator, step) => {
      try { await locator.click({ timeout: 5000 }); return true; } catch (error) {
        const lines = String(error?.message ?? error).replace(/\x1b\[[0-9;]*m/g, '').split('\n').map((line) => line.trim());
        blockedClicks.push(`${where} ${step}: ${lines.find((line) => /intercepts pointer events/.test(line)) ?? lines[0]}`);
        await page.keyboard.press('Escape'); await select.dispatchEvent('click');
        return false;
      }
    };
    const inspector = page.locator(`aside.workspace-panel[aria-label="${words['inspector.title']}"]`);
    // UPDATED (i18n, M2/M3, AC-7, R9): the helpers' clicks go through press().
    const closeInspector = async () => { if (await inspector.count() && await press(inspector.locator('.panel-close'), 'closing the mesh inspector')) await inspector.waitFor({ state: 'detached', timeout: 5000 }); };
    const openInspector = async () => { await tab('export'); return await press(page.locator('.workspace-panel').getByRole('button', { name: words['export.inspect'], exact: true }), 'opening the mesh inspector') && opened(inspector); };
    const closePanel = async () => { const shown = page.locator('.workspace-rail button[aria-pressed="true"]'); if (await shown.count()) await press(shown.first(), 'closing the panel'); };
    const view = async (index) => { const button = page.locator('.view-switch button').nth(index); if ((await button.getAttribute('aria-pressed')) !== 'true') await press(button, `the view switch, button ${index + 1}`); };
    const room = async () => opened(page.locator('.fitting-view .tool-strip'), 10000) && opened(page.locator('.fitting-view .room-dock .simulation-tools'), 10000);
    const settle = () => page.waitForTimeout(300);
    await tab('pieces');
    if (!await page.locator('.workspace-panel .piece-row').first().click({ timeout: 5000 }).then(() => true, () => false)) missed.push('a piece to select');
    // The Print tool works only on a fabric with a print: stripes are chosen for the pass where there is none, and taken
    // off again at the end.
    await tab('fabric'); await openFolds();
    const prints = page.locator(`.workspace-panel select[aria-label="${words['prints.fabricPrint']}"]`), printBefore = await prints.inputValue({ timeout: 5000 }).catch(() => null);
    if (printBefore === 'none') await prints.selectOption('stripes'); else if (printBefore === null) missed.push('the fabric print list');
    for (const state of ['P', 'C', 'I', 'T']) {
      await closeInspector();
      await view(state === 'T' ? 0 : 1);
      if (state === 'C') await closePanel();
      else if (state === 'I') { if (!await openInspector()) { missed.push('I the mesh inspector'); continue; } }
      else await tab('avatar');
      await settle();
      const stretch = page.locator(`.fitting-view .room-dock button[aria-label="${words['fit.stretch']}"]`);
      const showStretch = await stretch.isVisible() && (await stretch.getAttribute('aria-pressed')) !== 'true';
      // UPDATED (i18n, M2/M3, AC-7, R9): the stretch map's clicks go through press().
      const stretched = showStretch && await press(stretch, `${state} the stretch map on`);
      await measure(`${state} the fitting room`);
      if (stretched) await press(stretch, `${state} the stretch map off`);
      // The inspector's own contents (check 12 opens it only to measure the dock beside it).
      if (state === 'I') {
        const panel = '.workspace-canvases ~ aside.workspace-panel'; results['I the mesh inspector'] = [...await clippedTexts([panel]), ...await surfaceFit([panel])]; surfacesMeasured++;
        // NEW (i18n, M2/M3, AC-7, R10): once, an overlong nowrap button put at the end of the inspector's scrolling list, below its fold, must
        // still be flagged for running out across.
        if (scrollTest === null) scrollTest = (await surfaceFit([panel], { into: `${panel} .panel-scroll`, text: 'An overlong row put in to test the surface check. '.repeat(4) })).some((item) => item.selector.endsWith('button.fit-self-test'));
      }
      if (state !== 'T') {
        const tool = (key) => page.locator(`.pattern-table .tool-strip button[aria-label="${words[key]}"]`);
        for (const [step, key] of [['Allowance', 'editor.toolAllowanceTitle'], ['Notch', 'editor.toolNotchTitle'], ['Print', 'editor.toolPrintTitle'], ['Sew', 'editor.toolSewTitle'], ['Draw', 'editor.toolDrawTitle']]) {
          if (!await tool(key).isVisible() || !await tool(key).isEnabled()) { missed.push(`${state} the ${step} tool`); continue; }
          if (!await press(tool(key), `${state} the ${step} tool`)) continue; // UPDATED (i18n, M2/M3, AC-7, R9): through press()
          if (state === 'C') { await closePanel(); await settle(); } // UPDATED (i18n, M2/M3, AC-7, R9): the overlays placed again for the wider pane
          if (!await opened(page.locator('.pattern-table .table-hint, .pattern-table .draft-controls').first(), 5000)) missed.push(`${state} the ${step} tool's hint`);
          await measure(`${state} the ${step} tool`);
          // NEW (i18n, M2/M3, AC-7, R9): the overlap check's self-test, once: an overlong caption in the drawing controls, placed as the style
          // sheet places them, must be found over the Select tool.
          if (step === 'Draw' && overlapTest === null) {
            const text = 'An overlong caption put in to test the overlap check. '.repeat(4);
            overlapTest = (await overlayFit({ into: '.pattern-table .draft-controls', text })).some((item) => item.selector.startsWith('.draft-controls ') && item.control === words['editor.toolSelectTitle']);
          }
        }
        await press(select, `${state} the Select tool, after the tools`); // UPDATED (i18n, M2/M3, AC-7, R9): through press()
      }
      if (state === 'P') {
        // UPDATED (i18n, M2/M3, AC-7, R9): the + menu's click goes through press().
        if (await press(page.locator('.tab-add > button'), 'P the + menu') && await opened(page.locator('.tab-add-menu'), 5000)) await measure('P the + menu'); else missed.push('P the + menu');
        await page.keyboard.press('Escape');
      }
      const side = page.locator('.workspace-header .tab-side-by-side'), bar = page.locator('.fitting-view .lineup-bar');
      if (await side.count() === 0) { missed.push(`${state} Fit patterns (one pattern open)`); continue; }
      if (!await press(side, `${state} Fit patterns`)) continue; // UPDATED (i18n, M2/M3, AC-7, R9): through press()
      if (!await opened(bar, 10000)) { missed.push(`${state} the Fit patterns bar`); continue; }
      await settle();
      await measure(`${state} Fit patterns`);
      if (surfaceTest === null) {
        const text = 'An overlong caption put in to test the surface check. '.repeat(4), flags = (items) => items.some((item) => item.selector.endsWith('button.fit-self-test'));
        surfaceTest = flags(await surfaceFit(['.lineup-bar'], { into: '.lineup-bar', text })) && flags(await surfaceFit(['.pane-bar'], { into: '.fitting-pane .pane-bar', text }));
      }
      const picker = bar.locator('.lineup-picker > button');
      if (await picker.count() && await press(picker, `${state} the lineup checklist`)) { // UPDATED (i18n, M2/M3, AC-7, R9): through press()
        if (await opened(bar.locator('.lineup-checklist'), 5000)) { await settle(); await measure(`${state} the lineup checklist`); } else missed.push(`${state} the lineup checklist`);
        await page.keyboard.press('Escape');
      }
      if (state === 'C') {
        // UPDATED (i18n, M2/M3, AC-7, R9): Back's click goes through press().
        if (await press(bar.getByRole('button', { name: words['fit.back'], exact: true }), `C Fit patterns' "${words['fit.back']}"`) && await bar.waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false) && await room()) lineupExits++;
        else missed.push(`C the fitting room back through "${words['fit.back']}"`);
      } else {
        // UPDATED (i18n, M2/M3, AC-7, R9): the closing click goes through press().
        if (!await press(side, `${state} Fit patterns closed`) || !await bar.waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false)) missed.push(`${state} Fit patterns closed again`);
      }
    }
    await closeInspector(); await view(1); await tab('avatar'); await openFolds();
    const sizesBar = page.locator('.fitting-view .compare-bar:not(.lineup-bar)');
    // UPDATED (i18n, M2/M3, AC-7, R9): the Compare sizes clicks go through press().
    if (await press(page.locator('.workspace-panel .compare-sizes-button:not(.fit-patterns-button)'), 'Compare sizes') && await opened(sizesBar, 10000)) {
      await settle(); await measure('P Compare sizes');
      await closePanel(); await settle(); await measure('C Compare sizes');
      if (await openInspector()) { await settle(); await measure('I Compare sizes'); await closeInspector(); } else missed.push('I the mesh inspector with Compare sizes');
      if (await press(sizesBar.getByRole('button', { name: words['fit.back'], exact: true }), `Compare sizes' "${words['fit.back']}"`) && await sizesBar.waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false) && await room()) compareExits++;
      else missed.push(`the fitting room back from Compare sizes through "${words['fit.back']}"`);
    } else missed.push('Compare sizes');
    if (printBefore === 'none') { await tab('fabric'); await openFolds(); await prints.selectOption('none'); }
    await tab('avatar');
    return { results, overlaps, missed }; // UPDATED (i18n, M2/M3, AC-7, R9): and the overlaps
  };
  // NEW (i18n, M2/M3, AC-7, R10): the two dialogs the visits do not open, for English (the reference) and each language: the usage panel,
  // from the status strip, and the question before a starting pattern replaces the shown one (cancelled). Returns what
  // each measured and what could not be opened. The first usage panel also takes the self-test: an overlong nowrap row
  // put into it must be flagged.
  const dialogPass = async (words) => {
    const results = {}, missed = [];
    await page.locator('.workspace-footer .usage-indicator').click();
    const usage = page.locator('[role=dialog].usage-panel');
    if (await opened(usage)) {
      results['the usage panel'] = await clippedTexts(['[role=dialog]']); usageMeasured++;
      if (usageTest === null) {
        await page.evaluate((text) => { const row = document.createElement('p'); row.className = 'fit-self-test'; row.style.whiteSpace = 'nowrap'; row.textContent = text; document.querySelector('.usage-panel')?.append(row); }, 'An overlong row put in to test the dialog check. '.repeat(4));
        usageTest = (await clippedTexts(['[role=dialog]'])).some((item) => item.selector.endsWith('p.fit-self-test'));
        await page.evaluate(() => document.querySelector('.usage-panel .fit-self-test')?.remove());
      }
      await usage.locator('.usage-close').click(); await usage.waitFor({ state: 'detached', timeout: 5000 });
    } else missed.push('the usage panel');
    await tab('pieces'); await openFolds();
    const start = page.locator(`.workspace-panel select[aria-label="${words['shell.templateLabel']}"]`);
    const shownStart = await start.inputValue({ timeout: 5000 }).catch(() => null);
    const otherStart = shownStart === null ? null : await start.locator('option').evaluateAll((options, shown) => options.map((option) => option.value).find((value) => value !== shown && value !== 'custom') ?? null, shownStart);
    const ask = page.locator(`[role=dialog][aria-label="${words['shell.changeStartLabel']}"]`);
    if (otherStart && (await start.selectOption(otherStart), await opened(ask, 5000))) {
      results['the starting-pattern question'] = await clippedTexts(['[role=dialog]']); startMeasured++;
      await ask.getByRole('button', { name: words['shell.cancel'], exact: true }).click(); await ask.waitFor({ state: 'detached', timeout: 5000 });
    } else missed.push('the question before a starting pattern');
    await tab('avatar');
    return { results, missed };
  };
  // NEW (i18n, M2/M3, AC-7, R8): a language's surfaces against English's at the same size, state and step. Where English
  // fits a surface, any miss in it fails; where English runs out of it, a miss fails when it runs out further than
  // English's furthest in that surface (1 px of rounding allowed). The surface, not the element: a longer title moves the
  // controls after it along, so in a bar English overruns, a control can stand further out while the bar ends shorter.
  // UPDATED (i18n, M2/M3, AC-7, R9): `into` is where the misses go: the surfaces' (surfaceClipped) or the overlays' overlaps (overlapMisses).
  const judgeSurfaces = (where, results, english = {}, into = surfaceClipped) => {
    const surface = (item) => item.selector.split(' ')[0];
    for (const [key, items] of Object.entries(results)) for (const root of new Set(items.map(surface))) {
      const theirs = Math.max(-Infinity, ...(english[key] ?? []).filter((item) => surface(item) === root).map((item) => item.over));
      for (const item of items) if (surface(item) === root && !(item.over <= theirs + 1)) into.add(`${where} ${key}: ${item.selector} "${item.text.slice(0, 100)}" (${item.problem}${theirs > -Infinity ? `; English ${theirs} px` : ''})`);
    }
  };
  const clipped = new Set(), dataOptions = new Set(), unopened = [];
  let selfTest = null, optionTest = null, hintTest = null, dockTest = null, patternsMeasured = 0, pages = 0, hintsMeasured = 0, holesMeasured = 0, docksMeasured = 0;
  const englishDock = {};
  for (const [width, height] of [[1440, 900], [1280, 720]]) {
    await page.setViewportSize({ width, height });
    // NEW (i18n, M2/M3, AC-7): English's dock at this size, in both layouts: the reference where English itself fails.
    report.cspViolations.push(...await page.evaluate(() => window.__csp));
    await page.goto(`${origin}/`);
    await page.locator('.workspace-rail .step-name', { hasText: english['shell.stepSeams'] }).first().waitFor({ timeout: 60000 });
    await clearSetAside(`/ ${width}×${height}`, english);
    const reference = englishDock[`${width}×${height}`] = { normal: await dockFit(mainLabels.map((key) => english[key])), inspector: null };
    await tab('export');
    await page.locator('.workspace-panel').getByRole('button', { name: english['export.inspect'], exact: true }).click();
    const englishInspector = page.locator(`aside.workspace-panel[aria-label="${english['inspector.title']}"]`);
    if (await opened(englishInspector)) {
      reference.inspector = await dockFit(mainLabels.map((key) => english[key]));
      await englishInspector.locator('.panel-close').click();
      await englishInspector.waitFor({ state: 'detached', timeout: 5000 });
    } else unopened.push(`en ${width}×${height} the mesh inspector`);
    // NEW (i18n, M2/M3, AC-7, R8): English's surfaces at this size, in every state and step the languages are measured in:
    // the reference where English itself runs out. As on the language pages by then: size 36 chosen and at least two
    // patterns open (one more from the + menu if needed); these stay for the pages after, as the pages' own do.
    await tab('avatar'); await openFolds();
    await page.locator('.workspace-panel .size-chip', { hasText: /^36$/ }).click();
    if (await patternCount() < 2) {
      await page.locator('.tab-add > button').click();
      await page.locator('.tab-add-menu button[role=menuitem]').first().click();
      for (let wait = 0; wait < 20 && await patternCount() < 2; wait++) await page.waitForTimeout(500);
    }
    const englishPass = await surfacePass(english, `en ${width}×${height}`);
    englishSurfaces[`${width}×${height}`] = englishPass.results;
    englishOverlaps[`${width}×${height}`] = englishPass.overlaps; // NEW (i18n, M2/M3, AC-7, R9)
    for (const item of englishPass.missed) surfaceUnopened.push(`en ${width}×${height} ${item}`);
    // NEW (i18n, M2/M3, AC-7, R10): English's two dialogs at this size, the reference for the languages'.
    const englishDialogPass = await dialogPass(english);
    englishDialogs[`${width}×${height}`] = englishDialogPass.results;
    for (const item of englishDialogPass.missed) surfaceUnopened.push(`en ${width}×${height} ${item}`);
    for (const [code, words] of Object.entries(longer)) {
      const where = `${code} ${width}×${height}`;
      const note = (items) => {
        for (const item of items) {
          const row = `${where} ${item.selector} "${item.text.slice(0, 120)}" (${item.problem})`;
          if (item.option && !MESSAGES[code].some((pattern) => pattern.test(item.text))) dataOptions.add(row); else clipped.add(row);
        }
      };
      // NEW (i18n, M2/M3, AC-7, R8): a surface held to fit as it is (not against English).
      const noteSurface = (key, items) => { for (const item of items) surfaceClipped.add(`${where} ${key}: ${item.selector} "${item.text.slice(0, 100)}" (${item.problem})`); };
      report.cspViolations.push(...await page.evaluate(() => window.__csp));
      await page.goto(`${origin}/${code}/`);
      await page.locator('.workspace-rail .step-name', { hasText: words['shell.stepSeams'] }).first().waitFor({ timeout: 60000 });
      // NEW (i18n, M2/M3, AC-7, R8): the set-aside panel, when it shows at the start, before it is cleared.
      if (await page.locator('.set-aside-panel').count()) { noteSurface('the set-aside panel', [...await clippedTexts(['.set-aside-panel']), ...await surfaceFit(['.set-aside-panel'])]); setAsideMeasured++; }
      await clearSetAside(`/${code}/ ${width}×${height}`, words);
      pages++;
      for (const step of await page.locator('.workspace-rail button[data-step]').evaluateAll((buttons) => buttons.map((button) => button.dataset.step))) {
        await tab(step);
        if (step === 'pieces' && !await page.locator('.workspace-panel .piece-row').first().click({ timeout: 5000 }).then(() => true, () => false)) unopened.push(`${where} a piece to select`);
        await openFolds();
        note(await clippedTexts(SCOPES));
      }
      note(await clippedTexts([], mainLabels.map((key) => words[key])));
      if (selfTest === null) {
        await page.evaluate(() => { const label = document.createElement('label'); label.className = 'fit-self-test'; label.style.display = 'block'; label.style.whiteSpace = 'nowrap'; label.textContent = 'An overlong label put in to test the overflow scan. '.repeat(8); document.querySelector('.workspace-panel .panel-scroll').append(label); });
        selfTest = (await clippedTexts(['.workspace-panel'])).some((item) => item.selector.endsWith('label.fit-self-test'));
        await page.evaluate(() => document.querySelector('.fit-self-test').remove());
      }
      // NEW (i18n, M2/M3, AC-7): the Pin and Grab hints, in the normal layout and with the mesh inspector open (it narrows
      // the fitting view); then the tool chosen before, no inspector and the tab shown before, as without this step.
      const strip = page.locator('.tool-strip'), shownStep = await page.locator('.workspace-rail button[data-step][aria-pressed="true"]').first().getAttribute('data-step');
      const chosenTool = await strip.locator('button[aria-pressed="true"]').first().getAttribute('aria-label');
      const hints = async (layout) => {
        for (const [toolKey, hintKey] of [['viewport.toolPinTitle', 'viewport.pinHint'], ['viewport.toolGrabTitle', 'viewport.grabHint']]) {
          await strip.getByRole('button', { name: words[toolKey], exact: true }).click();
          if (!await opened(page.locator('.fitting-view .cloth-hint', { hasText: words[hintKey] }), 5000)) { unopened.push(`${where} the ${hintKey} hint ${layout}`); continue; }
          const hint = await hintFit('.fitting-view .cloth-hint');
          hintsMeasured++;
          if (hint?.problem) clipped.add(`${where} ${layout} .room-dock .cloth-hint "${hint.text.slice(0, 120)}" (${hint.problem})`);
        }
      };
      // NEW (i18n, M2/M3, AC-7): the dock's captions; a problem fails unless English has one as bad at this size.
      const dock = (layout, result, english) => {
        docksMeasured++;
        if (result === null) { unopened.push(`${where} the dock ${layout}`); return; }
        if (result.problems.length && (!english?.problems.length || result.worst > english.worst + 1)) for (const problem of result.problems) clipped.add(`${where} ${layout} .room-dock ${problem}`);
      };
      const shownLabels = mainLabels.map((key) => words[key]);
      dock('in the normal layout', await dockFit(shownLabels), englishDock[`${width}×${height}`]?.normal);
      if (dockTest === null) dockTest = Boolean((await dockFit([], 'An overlong caption put in to test the overlap check'))?.problems.some((problem) => problem.startsWith('overlap')));
      await hints('in the normal layout');
      await tab('export');
      await page.locator('.workspace-panel').getByRole('button', { name: words['export.inspect'], exact: true }).click();
      const inspector = page.locator(`aside.workspace-panel[aria-label="${words['inspector.title']}"]`);
      if (await opened(inspector)) {
        // NEW (i18n, M2/M3, AC-7): the dock as the tab loop measures it, its main button with each of its three labels.
        note(await clippedTexts(['.room-dock'], shownLabels));
        dock('with the mesh inspector open', await dockFit(shownLabels), englishDock[`${width}×${height}`]?.inspector);
        await hints('with the mesh inspector open');
        await inspector.locator('.panel-close').click();
        await inspector.waitFor({ state: 'detached', timeout: 5000 });
      } else unopened.push(`${where} the mesh inspector`);
      if (hintTest === null) {
        await page.evaluate(() => { const hint = document.createElement('div'); hint.className = 'cloth-hint fit-self-test'; hint.style.whiteSpace = 'nowrap'; hint.textContent = 'An overlong hint put in to test the hint check. '.repeat(8); document.querySelector('.fitting-view .room-dock').append(hint); });
        hintTest = Boolean((await hintFit('.fitting-view .cloth-hint.fit-self-test'))?.problem);
        await page.evaluate(() => document.querySelector('.cloth-hint.fit-self-test').remove());
      }
      if (chosenTool) await strip.getByRole('button', { name: chosenTool, exact: true }).click();
      if (shownStep) await tab(shownStep);
      let imported = false, patternsBefore = 0;
      await page.locator('.header-actions').getByRole('button', { name: words['shell.importPattern'] }).click();
      const importer = page.locator('[data-testid="pattern-import-modal"]');
      if (await opened(importer)) {
        note(await clippedTexts(['[role=dialog]']));
        await importer.getByLabel(words['importer.filesLabel'], { exact: true }).setInputFiles(path.join(root, 'examples/sample-pattern.svg'));
        if (await opened(importer.locator('.pi-contours input[type=checkbox]').first(), 30000)) {
          note(await clippedTexts(['[role=dialog]']));
          // The mode list with Replace chosen, which shows its note too; then back to the default.
          await importer.locator('#import-mode').selectOption('replace');
          note(await clippedTexts(['[role=dialog]']));
          await importer.locator('#import-mode').selectOption('append');
          if (optionTest === null) {
            const probe = Object.values(words).filter((value) => typeof value === 'string').reduce((longest, text) => (text.length > longest.length ? text : longest));
            await page.evaluate((text) => { const option = document.createElement('option'); option.className = 'fit-self-test'; option.textContent = text; document.querySelector('#import-mode').append(option); }, probe);
            optionTest = (await clippedTexts(['[role=dialog]'])).some((item) => item.option && item.text === probe.replace(/\s+/g, ' ').trim() && MESSAGES[code].some((pattern) => pattern.test(item.text)));
            await page.evaluate(() => document.querySelector('option.fit-self-test').remove());
          }
          // NEW (i18n, M2/M3, AC-7): imported as a new pattern, every nested outline kept as a hole of its piece.
          for (const role of await importer.locator('select.pi-role').all()) await role.selectOption('hole');
          await importer.locator('#import-mode').selectOption('new');
          patternsBefore = await patternCount();
          await importer.locator('.pi-footer button').last().click();
          imported = await importer.waitFor({ state: 'detached', timeout: 15000 }).then(() => true, () => false);
          if (!imported) unopened.push(`${where} the SVG imported as a new pattern`);
        } else unopened.push(`${where} the import list`);
        if (!imported) await importer.getByRole('button', { name: words['importer.close'], exact: true }).click();
      } else unopened.push(`${where} Import`);
      if (imported) {
        // NEW (i18n, M2/M3, AC-7): a piece of it whose allowance-edge select lists a hole edge, then the Pieces tab measured
        // with that select; Undo then closes the imported pattern, so what follows starts as before.
        const holeOption = new RegExp(`^${words['pieces.holeEdge'].replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\w+\\\}/g, '.+')}`, 'u');
        const rows = page.locator('.workspace-panel .piece-row'), edges = page.locator(`.workspace-panel select[aria-label="${words['pieces.allowanceEdge']}"]`);
        let holeShown = false;
        await tab('pieces');
        for (let index = 0, count = await rows.count(); index < count && !holeShown; index++) {
          await rows.nth(index).click();
          await openFolds();
          if (await opened(edges, 5000)) holeShown = (await edges.locator('option').allTextContents()).some((text) => holeOption.test(text.replace(/\s+/g, ' ').trim()));
        }
        if (holeShown) { note(await clippedTexts(SCOPES)); holesMeasured++; } else unopened.push(`${where} an allowance-edge select with a hole edge`);
        const undo = page.locator(`.header-tools button[title="${words['shell.undoTitle']}"]`);
        for (let step = 0; step < 5 && await patternCount() > patternsBefore && await undo.isEnabled(); step++) await undo.click();
        if (await patternCount() !== patternsBefore) unopened.push(`${where} the imported pattern closed again by Undo`);
        if (shownStep) await tab(shownStep);
      }
      await page.locator('.header-actions').getByRole('button', { name: words['shell.export3d'] }).click();
      const exporter = page.locator('[role=dialog][aria-labelledby="export-title"]');
      if (await opened(exporter)) { note(await clippedTexts(['[role=dialog]'])); await exporter.getByRole('button', { name: words['download.close'], exact: true }).click(); } else unopened.push(`${where} Download model`);
      await tab('avatar'); await openFolds();
      await page.locator('.workspace-panel').getByRole('button', { name: words['body.drapeSizes'], exact: true }).click();
      const sizes = page.getByRole('dialog', { name: words['batch.sizesTitle'] });
      if (await opened(sizes)) {
        note(await clippedTexts(['[role=dialog]']));
        await sizes.getByLabel(words['batch.firstSize'], { exact: true }).selectOption({ index: 0 });
        const last = sizes.getByLabel(words['batch.lastSize'], { exact: true });
        await last.selectOption({ index: await last.locator('option').count() - 1 });
        note(await clippedTexts(['[role=dialog]']));
        await sizes.getByRole('button', { name: words['shell.cancel'], exact: true }).click();
      } else unopened.push(`${where} Drape sizes`);
      await page.locator('.workspace-panel .size-chip', { hasText: /^36$/ }).click();
      await tab('help');
      await page.locator('.workspace-panel').getByRole('button', { name: words['help.exampleSample'], exact: true }).click();
      const choice = page.getByRole('dialog', { name: words['avatarChoice.title'] });
      if (await opened(choice)) { note(await clippedTexts(['[role=dialog]'])); await choice.getByRole('button', { name: words['avatarChoice.keep'] }).click(); } else unopened.push(`${where} the avatar choice`);
      await tab('avatar'); await openFolds();
      const lineup = page.locator('.workspace-panel .fit-patterns-button');
      if (await lineup.isEnabled()) {
        await lineup.click();
        if (await opened(page.locator('.compare-drape'), 30000)) {
          await page.locator('.compare-drape').click();
          const patterns = page.getByRole('dialog', { name: words['batch.patternsTitle'] });
          if (await opened(patterns)) { note(await clippedTexts(['[role=dialog]'])); patternsMeasured++; await patterns.getByRole('button', { name: words['shell.cancel'], exact: true }).click(); }
        }
        await lineup.click();
      }
      // NEW (i18n, M2/M3, AC-7, R8): the surfaces outside the scopes, against English's at this size.
      const surfaces = await surfacePass(words, where);
      for (const item of surfaces.missed) surfaceUnopened.push(`${where} ${item}`);
      judgeSurfaces(where, surfaces.results, englishSurfaces[`${width}×${height}`]);
      judgeSurfaces(where, surfaces.overlaps, englishOverlaps[`${width}×${height}`], overlapMisses); // NEW (i18n, M2/M3, AC-7, R9)
      // UPDATED (i18n, M2/M3, AC-7, R10): the two dialogs (dialogPass), now against English's at this size, as the other surfaces are.
      const dialogs = await dialogPass(words);
      for (const item of dialogs.missed) surfaceUnopened.push(`${where} ${item}`);
      judgeSurfaces(where, dialogs.results, englishDialogs[`${width}×${height}`]);
    }
  }
  report.textFit = { clipped: [...clipped], unopened, dataOptions: [...dataOptions], patternsMeasured, pages, hintsMeasured, holesMeasured, docksMeasured, englishDock };
  check('German, Finnish and Russian fit the tabs, the tool strip, the dock and the dialogs at 1440×900 and 1280×720', clipped.size === 0 && unopened.length === 0,
    clipped.size || unopened.length ? [...unopened.map((item) => `not opened: ${item}`), ...clipped].slice(0, 30).join(' | ') : `${pages} pages; the Drape patterns dialog measured on ${patternsMeasured} of them; ${hintsMeasured} dock hints; ${docksMeasured} docks; a hole-edge list on ${holesMeasured}; English docks ${Object.entries(englishDock).map(([size, row]) => `${size} ${row.normal?.problems.length ?? '?'}/${row.inspector?.problems.length ?? '?'} problems (worst ${row.normal?.worst ?? '?'}/${row.inspector?.worst ?? '?'} px)`).join(', ')}`);
  check('the overflow scan flags an overlong nowrap label put into the panel', selfTest === true);
  check('the overflow scan flags an overlong translated option put into the import dialog\'s mode list', optionTest === true);
  check('the hint check flags an overlong hint put above the dock', hintTest === true);
  check('the dock check flags two dock captions that overlap', dockTest === true);
  // NEW (i18n, M2/M3, AC-7, R8): the surfaces outside check 12's scopes, English's own misses listed by size and step.
  const englishMisses = Object.fromEntries(Object.entries(englishSurfaces).map(([size, results]) => [size, Object.fromEntries(Object.entries(results)
    .filter(([, items]) => items.length).map(([key, items]) => [key, items.map((item) => `${item.selector} ${item.over} px`)]))]));
  // UPDATED (i18n, M2/M3, AC-7, R9): English's own overlaps by size and step (englishOverlaps), the languages' beyond them, the blocked clicks.
  const englishCovers = Object.fromEntries(Object.entries(englishOverlaps).map(([size, results]) => [size, Object.fromEntries(Object.entries(results)
    .filter(([, items]) => items.length).map(([key, items]) => [key, items.map((item) => `${item.selector} "${item.text.slice(0, 60)}" ${item.over} px`)]))]));
  report.surfaceFit = { clipped: [...surfaceClipped], unopened: surfaceUnopened, measured: surfacesMeasured, lineupExits, compareExits, usageMeasured, startMeasured, setAsideMeasured, englishMisses,
    englishOverlaps: englishCovers, overlaps: [...overlapMisses], blockedClicks,
    englishDialogs: Object.fromEntries(Object.entries(englishDialogs).map(([size, results]) => [size, Object.fromEntries(Object.entries(results).map(([key, items]) => [key, items.map((item) => `${item.selector} ${item.over} px`)]))])) }; // UPDATED (i18n, M2/M3, AC-7, R10): and English's dialogs
  check('German, Finnish and Russian fit the header and its + menu, the rail, the panes\' bars, the sheet key, the status strip and the overlays of the fitting view and the pattern table (Fit patterns and Compare sizes too) at 1440×900 and 1280×720, in every state no further out than English',
    surfaceClipped.size === 0 && surfaceUnopened.length === 0,
    surfaceClipped.size || surfaceUnopened.length ? [...surfaceUnopened.map((item) => `not opened: ${item}`), ...surfaceClipped].slice(0, 30).join(' | ')
      : `${surfacesMeasured} measurements; the usage panel on ${usageMeasured} pages, the starting-pattern question on ${startMeasured}, the set-aside panel on ${setAsideMeasured}; English runs out at ${Object.entries(englishMisses).map(([size, keys]) => `${size}: ${Object.values(keys).flat().length} texts in ${Object.keys(keys).length} steps`).join(', ')}`);
  check('Fit patterns and Compare sizes are left through their Back buttons and the fitting room returns, on every page and in English', lineupExits === pages + 2 && compareExits === pages + 2,
    `Fit patterns ${lineupExits}, Compare sizes ${compareExits}, of ${pages + 2}`);
  check('the surface check flags an overlong caption put into the Fit patterns bar and one put into the fitting room\'s bar', surfaceTest === true);
  // NEW (i18n, M2/M3, AC-7, R9): the overlays over the controls, the clicks of the surface pass, and the overlap check's self-test.
  const englishCovered = Object.values(englishCovers).flatMap((keys) => Object.values(keys).flat()).length;
  check('German, Finnish and Russian overlays of the pattern table and the fitting view cover no button, list or field English leaves clear, and none deeper than English, at 1440×900 and 1280×720, in every state and step',
    overlapMisses.size === 0, overlapMisses.size ? [...overlapMisses].slice(0, 30).join(' | ') : `${surfacesMeasured} measurements; English's own overlaps: ${englishCovered} (report.surfaceFit.englishOverlaps)`);
  check('every click of the surface pass went through: none blocked by an overlay, none timed out', blockedClicks.length === 0, blockedClicks.slice(0, 20).join(' | '));
  check('the overlap check flags an overlong caption put into the drawing controls over the Select tool', overlapTest === true);
  // NEW (i18n, M2/M3, AC-7, R10): the self-tests of the scrolling-panel rule and of the usage panel's rows.
  check('the surface check still flags an overlong row below the fold of the mesh inspector\'s scrolling list', scrollTest === true);
  check('the dialog check flags an overlong nowrap row put into the usage panel', usageTest === true);

  // 13. Across all of it.
  report.cspViolations.push(...await page.evaluate(() => window.__csp));
  check('no Content Security Policy violation', report.cspViolations.length === 0 && !report.consoleErrors.some((text) => /Content Security Policy/i.test(text)), JSON.stringify(report.cspViolations).slice(0, 300));
  check('no request left this machine', report.offSiteRequests.length === 0, report.offSiteRequests.slice(0, 5).join(' '));
  check('no uncaught page error', report.pageErrors.length === 0, report.pageErrors.slice(0, 3).join(' | '));
  await context.close();
} finally {
  await browser.close();
  server.close();
  fs.mkdirSync(path.join(root, '.build-report'), { recursive: true });
  report.finished = new Date().toISOString();
  fs.writeFileSync(path.join(root, '.build-report/site-check.json'), `${JSON.stringify(report, null, 2)}\n`);
  fs.rmSync(scratch, { recursive: true, force: true });
}
console.log(`${report.checks.length - failed}/${report.checks.length} site checks passed; console errors: ${report.consoleErrors.length}. Report: .build-report/site-check.json`);
process.exit(failed ? 1 : 0);
