// Real app (dist, own port, throwaway profiles): load each variant as the open pattern, Simulate until it pauses itself,
// then photograph the upper body close up from several sides. Never touches the user's 4176 tab.
// Usage: node appcompare.mjs <outdir> <variant.mjs> [<variant.mjs> ...]
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { sheetHtml, figures, shoot } from './sheet-style.mjs';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const require = createRequire(path.join(root, 'package.json'));
const { chromium } = require('playwright-core');
const { createServer } = await import(pathToFileURL(path.join(root, 'scripts/serve-dist.mjs')).href);
await import(pathToFileURL(path.join(root, 'tests/nedo-fixtures.mjs')).href);
const { validatePiece } = await import(pathToFileURL(path.join(root, '.test-build/src/project/project.js')).href);
const [outDir, ...variants] = process.argv.slice(2);
fs.mkdirSync(outDir, { recursive: true });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
const server = createServer({ log: () => {} }); await new Promise((r) => server.listen(0, '127.0.0.1', r));
const origin = `http://127.0.0.1:${server.address().port}`;
const sim = '[title="Space to simulate or pause NeDO"]';
const cells = [];
try {
  for (const file of variants) {
    const name = path.basename(file, '.mjs');
    const v = await import(pathToFileURL(path.resolve(file)).href);
    const pieces = v.pieces.map((piece, i) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, i));
    const seamLinks = v.seamLinks.map((s) => ({ ...s, reverse: s.reverse === true }));
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    await context.route('**/*', (route) => { const u = route.request().url(); return u.startsWith(origin) || u.startsWith('blob:') || u.startsWith('data:') ? route.continue() : route.abort(); });
    const page = await context.newPage();
    page.on('pageerror', (e) => log(name, 'pageerror', e.message));
    await page.goto(`${origin}/`);
    await page.waitForFunction((s) => { const b = document.querySelector(s); return b && !b.disabled; }, sim, { timeout: 120000 });
    await page.waitForTimeout(1500);
    // Swap the open pattern's pieces and seams for the variant's, then reload so the app opens it as saved.
    const swapped = await page.evaluate(({ pieces, seamLinks }) => {
      const index = JSON.parse(localStorage.getItem('dresser.workspace.v1'));
      const key = `dresser.workspace.v1.pattern.${index.active}`, doc = JSON.parse(localStorage.getItem(key));
      doc.pieces = pieces; doc.seamLinks = seamLinks; localStorage.setItem(key, JSON.stringify(doc));
      return `${doc.name}: ${pieces.length} pieces`;
    }, { pieces, seamLinks });
    await page.reload();
    await page.waitForFunction((s) => { const b = document.querySelector(s); return b && !b.disabled; }, sim, { timeout: 120000 });
    await page.waitForTimeout(1500);
    const shown = await page.evaluate(() => document.querySelector('.save-status')?.parentElement?.textContent?.slice(0, 80));
    log(name, 'loaded', swapped, '|', (await page.locator('body').innerText()).match(/\d[\d,]* cloth vertices/)?.[0]);
    await page.locator('button', { hasText: /^3D$/ }).first().click().catch(() => {});
    await page.click(sim);
    await page.waitForFunction((s) => /Resume/.test(document.querySelector(s)?.textContent ?? ''), sim, { timeout: 900000, polling: 2000 });
    log(name, 'settled:', await page.evaluate(() => document.querySelector('[data-testid="simulation-status"]')?.textContent?.replace(/\s+/g, ' ')));
    const canvas = page.locator('canvas').first(), box = await canvas.boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    const view = async (label, preset, dragX, zoom, focusY) => {
      await page.locator('button', { hasText: new RegExp(`^${preset}$`) }).first().click(); await page.waitForTimeout(400);
      if (dragX) { await page.mouse.move(cx, cy); await page.mouse.down(); await page.mouse.move(cx + dragX, cy, { steps: 8 }); await page.mouse.up(); await page.waitForTimeout(300); }
      if (zoom) { await page.mouse.move(cx, box.y + box.height * focusY); for (let k = 0; k < zoom; k++) { await page.mouse.wheel(0, -240); await page.waitForTimeout(120); } await page.waitForTimeout(500); }
      const buf = await page.screenshot({ clip: { x: box.x + box.width * 0.2, y: box.y, width: box.width * 0.6, height: box.height * 0.75 } });
      fs.writeFileSync(path.join(outDir, `${name}-${label}.png`), buf);
      cells.push({ label: `${name} ${label}`, src: `data:image/png;base64,${buf.toString('base64')}` });
    };
    await view('front', 'Front', 0, 4, 0.3);
    await view('side-left', 'Side', 0, 4, 0.3);
    await view('three-quarter', 'Front', 160, 4, 0.3);
    await view('side-other', 'Side', 640, 4, 0.3);
    await view('back', 'Back', 0, 4, 0.3);
    await context.close();
  }
  // One sheet (sheet-style.mjs), the five views of each variant in a row.
  await shoot(browser, sheetHtml({ title: 'Variants in the app after Simulate', body: figures(cells.map((c) => ({ src: c.src, caption: c.label, small: true })), { columns: 5, width: 360 }) }), path.join(outDir, 'compare.png'));
  log('sheet written');
} finally {
  await browser.close(); server.close();
}
