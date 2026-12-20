// Real app (dist, own port, throwaway profile): fresh workspace = default dress. Close views of the bust/strap area
// before Simulate (starting arrangement) and after the drape settles. Never touches the user's 4176 tab.
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url'; import { createRequire } from 'node:module';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const require = createRequire(path.join(root, 'package.json'));
const { chromium } = require('playwright-core');
const { createServer } = await import(pathToFileURL(path.join(root, 'scripts/serve-dist.mjs')).href);
const out = process.argv[2]; fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
const server = createServer({ log: () => {} }); await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
  await context.route('**/*', (route) => { const u = route.request().url(); return u.startsWith(origin) || u.startsWith('blob:') || u.startsWith('data:') ? route.continue() : route.abort(); });
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.goto(`${origin}/`);
  const sim = '[title="Space to simulate or pause NeDO"]';
  await page.waitForFunction((s) => { const b = document.querySelector(s); return b && !b.disabled; }, sim, { timeout: 120000 });
  await page.waitForTimeout(2000);
  const canvas = await page.evaluateHandle(() => [...document.querySelectorAll('canvas')].sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0]);
  const box = await canvas.boundingBox(); const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const view = async (name) => { const b = page.locator('button', { hasText: new RegExp(`^${name}$`) }).first(); await b.click(); await page.waitForTimeout(900); };
  const pan = async (dx, dy) => { await page.mouse.move(cx, cy); await page.mouse.down({ button: 'right' }); for (let i = 1; i <= 10; i++) await page.mouse.move(cx + dx * i / 10, cy + dy * i / 10); await page.mouse.up({ button: 'right' }); await page.waitForTimeout(400); };
  const orbit = async (dx, dy) => { await page.mouse.move(cx, cy); await page.mouse.down(); for (let i = 1; i <= 10; i++) await page.mouse.move(cx + dx * i / 10, cy + dy * i / 10); await page.mouse.up(); await page.waitForTimeout(400); };
  const zoom = async (n) => { await page.mouse.move(cx, cy); for (let i = 0; i < n; i++) { await page.mouse.wheel(0, -200); await page.waitForTimeout(60); } await page.waitForTimeout(800); };
  const shot = async (name) => { await page.waitForTimeout(600); await page.screenshot({ path: path.join(out, `${name}.png`), clip: box }); console.log('shot', name); };
  const closeUps = async (tag) => {
    await view('Front'); await pan(0, 260); await zoom(+(process.env.ZOOM ?? 9)); await shot(`${tag}-front`);
    await orbit(-170, 0); await shot(`${tag}-34-left`);
    await view('Front'); await pan(0, 260); await zoom(+(process.env.ZOOM ?? 9)); await orbit(170, 0); await shot(`${tag}-34-right`);
    await view('Front'); await shot(`${tag}-whole`);
  };
  await closeUps('start'); if (process.env.START_SIDE) { await view('Side'); await zoom(3); await shot('start-side'); await view('Side'); await orbit(-60,0); await zoom(3); await shot('start-side-34'); process.exit(0); }
  await page.click(sim); const t0 = Date.now();
  while (Date.now() - t0 < 240000) { await page.waitForTimeout(5000); const s = await page.evaluate((s) => ({ b: document.querySelector(s)?.textContent, e: document.querySelector('.nedo-engine-status')?.textContent?.replace(/\s+/g, ' ').slice(0, 120) }), sim); if (/Simulate|Resume/.test(s.b ?? '')) { console.log('stopped', Math.round((Date.now() - t0) / 1000), 's', JSON.stringify(s)); break; } if ((Date.now() - t0) % 30000 < 5000) console.log(Math.round((Date.now() - t0) / 1000), JSON.stringify(s)); }
  const status = await page.evaluate(() => document.body.innerText.match(/Settled[^\n]*|Simulating[^\n]*/)?.[0] ?? '');
  console.log('status', status);
  await closeUps('settled');
} finally { await browser.close(); server.close(); }
