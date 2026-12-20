// Drive the real app (dist, own port, throwaway profile): fresh workspace = new default dress, press Simulate,
// screenshot the 3D view over time and from front/side/back. Never touches the user's 4176 tab.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const require = createRequire(path.join(root, 'package.json'));
const { chromium } = require('playwright-core');
const { createServer } = await import(pathToFileURL(path.join(root, 'scripts/serve-dist.mjs')).href);
const out = process.argv[2] ?? new URL('./app-out', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
fs.mkdirSync(out, { recursive: true });
const quality = process.argv[3] ?? null;

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
const server = createServer({ log: () => {} }); await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  await context.route('**/*', (route) => { const u = route.request().url(); return u.startsWith(origin) || u.startsWith('blob:') || u.startsWith('data:') ? route.continue() : route.abort(); });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text().slice(0, 200)); });
  await page.goto(`${origin}/`);
  const sim = '[title="Space to simulate or pause NeDO"]';
  await page.waitForFunction((s) => { const b = document.querySelector(s); return b && !b.disabled; }, sim, { timeout: 120000 });
  await page.waitForTimeout(1500);
  const stored = await page.evaluate(() => { const i = JSON.parse(localStorage.getItem('dresser.workspace.v1') ?? 'null'); return { index: i, keys: Object.keys(localStorage) }; });
  console.log('storage', JSON.stringify(stored).slice(0, 400));
  const shot = async (name) => { await page.screenshot({ path: path.join(out, `${name}.png`) }); console.log('shot', name); };
  await shot('00-before');
  const status = async () => page.evaluate((s) => ({ button: document.querySelector(s)?.textContent, engine: document.querySelector('.nedo-engine-status')?.textContent?.replace(/\s+/g, ' ').slice(0, 200) }), sim);
  await page.click(sim);
  const t0 = Date.now();
  for (const t of [2, 5, 10, 20, 35, 60]) {
    await page.waitForTimeout(Math.max(0, t * 1000 - (Date.now() - t0)));
    console.log(t, JSON.stringify(await status()));
    await shot(`t${String(t).padStart(2, '0')}`);
    if (/Simulate|Resume/.test((await status()).button ?? '') && t >= 10) break;
  }
  // Views
  for (const view of ['Front', 'Side', 'Back']) {
    const b = page.locator('button', { hasText: new RegExp(`^${view}$`) }).first();
    if (await b.count()) { await b.click(); await page.waitForTimeout(800); await shot(`view-${view.toLowerCase()}`); }
  }
  console.log('final', JSON.stringify(await status()));
} finally {
  await browser.close(); server.close();
}
