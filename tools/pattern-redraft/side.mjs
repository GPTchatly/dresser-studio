// Side by side at one height with captions, as a sheet (sheet-style.mjs). A caption "Lead: detail" sets the lead in bold.
// Usage: [TITLE="what the sheet shows"] node side.mjs out.png height "caption a" a.png "caption b" b.png ...
import fs from 'node:fs'; import { createRequire } from 'node:module';
import { sheetHtml, figures, shoot } from './sheet-style.mjs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright-core');
const [out, h, ...rest] = process.argv.slice(2); const items = [];
for (let i = 0; i < rest.length; i += 2) items.push({ caption: rest[i], height: +h, src: `data:image/png;base64,${fs.readFileSync(rest[i + 1]).toString('base64')}` });
const b = await chromium.launch({ channel: 'chrome', headless: true });
try { await shoot(b, sheetHtml({ title: process.env.TITLE, body: figures(items) }), out); } finally { await b.close(); }
console.log('written', out);
