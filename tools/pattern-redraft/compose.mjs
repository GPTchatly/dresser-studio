// before/after sheet: rows = drapes, columns = chosen cells of the 3-column drape renders (460x560 cells), as a sheet
// (sheet-style.mjs). Each cell is cut out below its label (y + 24) and past the rule between cells (x + 1).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { sheetHtml, heading, figures, shoot } from './sheet-style.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright-core');
const rows = [['Before (current default)', 'out/baseline-r-balanced.drape.png', 'out/baseline-balanced.walk-upper.png'], ['After (new draft)', 'out/final-balanced.drape.png', 'out/final-balanced.walk-upper.png']];
const cells = [[1, 1, 'Whole front'], [2, 1, 'Whole side'], [0, 2, 'Close front'], [1, 2, 'Close side'], [0, 3, 'Close back']];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage();
  const data = rows.map(([label, drape, walk]) => [label, 'data:image/png;base64,' + fs.readFileSync(drape).toString('base64'), fs.existsSync(walk) ? 'data:image/png;base64,' + fs.readFileSync(walk).toString('base64') : null]);
  const cut = await page.evaluate(async ({ data, cells }) => {
    const load = (src) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = src; });
    const crop = (img, x, y) => { const c = document.createElement('canvas'); c.width = 459; c.height = 536; c.getContext('2d').drawImage(img, x, y, 459, 536, 0, 0, 459, 536); return c.toDataURL('image/png'); };
    const out = [];
    for (const [label, drapeSrc, walkSrc] of data) {
      const img = await load(drapeSrc), row = { label, cells: cells.map(([cx, cy, name]) => ({ name, src: crop(img, cx * 460 + 1, cy * 560 + 24) })) };
      // walk-upper: 3 columns, row 2 = 9.1 s; take the back view (col 2)
      if (walkSrc) row.cells.push({ name: 'After walking, back', src: crop(await load(walkSrc), 2 * 460 + 1, 560 + 24) });
      out.push(row);
    }
    return out;
  }, { data, cells });
  const body = cut.map((row) => `<section>${heading(row.label)}${figures(row.cells.map((c) => ({ src: c.src, caption: c.name, small: true, width: 300 })))}</section>`).join('');
  await shoot(browser, sheetHtml({ title: 'The old default against the new draft', meta: 'Balanced quality · default dress redraft', body }), 'out/before-after.png');
} finally { await browser.close(); }
console.log('ok');
