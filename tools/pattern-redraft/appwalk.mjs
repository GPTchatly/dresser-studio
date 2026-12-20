// Real app (dist, own port, throwaway profile): new default dress, Simulate until it pauses itself, record a walk,
// then scrub the playback and photograph front/side/back. Never touches the user's 4176 tab.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { sheetHtml, figures, shoot } from './sheet-style.mjs';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const require = createRequire(path.join(root, 'package.json'));
const { chromium } = require('playwright-core');
const { createServer } = await import(pathToFileURL(path.join(root, 'scripts/serve-dist.mjs')).href);
const out = new URL('./app-walk', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
fs.mkdirSync(out, { recursive: true });
const times = (process.argv[2] ?? '').split(',').filter(Boolean).map(Number);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
const server = createServer({ log: () => {} }); await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
try {
  const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  await context.route('**/*', (route) => { const u = route.request().url(); return u.startsWith(origin) || u.startsWith('blob:') || u.startsWith('data:') ? route.continue() : route.abort(); });
  const page = await context.newPage();
  page.on('pageerror', (e) => log('pageerror', e.message));
  page.on('console', (m) => { if (m.type() === 'error') log('console', m.text().slice(0, 200)); });
  await page.goto(`${origin}/`);
  const sim = '[title="Space to simulate or pause NeDO"]';
  await page.waitForFunction((s) => { const b = document.querySelector(s); return b && !b.disabled; }, sim, { timeout: 120000 });
  await page.waitForTimeout(1500);
  // 3D only, for a bigger picture.
  await page.locator('button', { hasText: /^3D$/ }).first().click().catch(() => {});
  const readout = () => page.evaluate(() => document.querySelector('[data-testid="simulation-status"]')?.textContent?.replace(/\s+/g, ' '));
  await page.click(sim);
  await page.waitForFunction((s) => /Resume/.test(document.querySelector(s)?.textContent ?? ''), sim, { timeout: 900000, polling: 2000 });
  log('drape paused itself:', await readout());
  await page.screenshot({ path: path.join(out, 'drape.png') });
  const walk = page.getByRole('button', { name: 'Record a walk' });
  await page.waitForFunction(() => { const b = document.querySelector('[aria-label="Record a walk"]'); return b && !b.disabled; }, null, { timeout: 60000 });
  await walk.click();
  log('walk recording started');
  await page.waitForFunction(() => !!document.querySelector('[title="Leave the recording and return to the draped garment"]'), null, { timeout: 1800000, polling: 3000 });
  log('recording done:', await readout());
  const playing = page.getByRole('button', { name: 'Pause' }); if (await playing.count()) await playing.first().click();
  const duration = await page.evaluate(() => Number(document.querySelector('[aria-label="Playback time"]')?.max ?? 0));
  log('duration', duration);
  const at = times.length ? times : [0.3, 1, 2, 3, 4, 5, 6, 7, 8, duration - 0.1].filter((t) => t <= duration);
  const viewport = page.locator('canvas').first();
  const box = await viewport.boundingBox();
  const clip = { x: box.x + box.width * 0.25, y: box.y, width: box.width * 0.5, height: box.height };
  const cells = [];
  for (const t of at) {
    await page.locator('[aria-label="Playback time"]').fill(String(Math.max(0, t)));
    for (const view of ['Front', 'Side', 'Back']) {
      await page.locator('button', { hasText: new RegExp(`^${view}$`) }).first().click();
      await page.waitForTimeout(500);
      const buf = await page.screenshot({ clip });
      const name = `w${t.toFixed(1)}-${view.toLowerCase()}.png`; fs.writeFileSync(path.join(out, name), buf);
      cells.push({ label: `${t.toFixed(1)} s ${view}`, src: `data:image/png;base64,${buf.toString('base64')}` });
    }
  }
  log('readout', await readout());
  // Contact sheets (sheet-style.mjs), 3 views x 4 times each.
  for (let s = 0; s * 12 < cells.length; s++) {
    const part = cells.slice(s * 12, s * 12 + 12);
    await shoot(browser, sheetHtml({ title: 'Walk playback in the app', meta: `Sheet ${s + 1} of ${Math.ceil(cells.length / 12)} · default dress redraft`, body: figures(part.map((c) => ({ src: c.src, caption: c.label, small: true })), { columns: 6, width: 280 }) }), path.join(out, `sheet-${s}.png`));
    log('sheet', s);
  }
} finally {
  await browser.close(); server.close();
}
