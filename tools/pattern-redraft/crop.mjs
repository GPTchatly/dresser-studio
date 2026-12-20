import fs from 'node:fs'; import path from 'node:path'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright-core');
const [src, outFile, x, y, w, h, s] = process.argv.slice(2); const k = +s;
const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: +w * k, height: +h * k } });
await p.setContent(`<body style="margin:0"><div style="width:${w * k}px;height:${h * k}px;background:url(data:image/png;base64,${fs.readFileSync(src).toString('base64')}) -${x * k}px -${y * k}px / auto ${1000 * k}px;image-rendering:auto"></div></body>`);
await p.screenshot({ path: outFile }); await b.close(); console.log('written', outFile);
