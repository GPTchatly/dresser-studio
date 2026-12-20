// Crop a region of a PNG and scale it: node crop2.mjs in.png out.png x y w h scale
import fs from 'node:fs'; import { createRequire } from 'node:module';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('playwright-core');
const [src, out, x, y, w, h, s] = process.argv.slice(2); const k = +s;
const b = await chromium.launch({ channel: 'chrome', headless: true }); const p = await b.newPage({ viewport: { width: Math.round(w * k), height: Math.round(h * k) } });
await p.setContent(`<body style="margin:0;overflow:hidden"><img id=i style="position:absolute;transform-origin:0 0;transform:scale(${k});left:${-x * k}px;top:${-y * k}px" src="data:image/png;base64,${fs.readFileSync(src).toString('base64')}"></body>`);
await p.evaluate(() => i.decode()); await p.screenshot({ path: out }); await b.close(); console.log('written', out);
