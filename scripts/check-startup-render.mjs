// Real browser regression for the fitting room's first visible frames.
// Run after npm run build: node scripts/check-startup-render.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from './serve-dist.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const report = path.join(root, '.build-report', 'startup-render');
fs.mkdirSync(report, { recursive: true });
const model = JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8'));
const bodyCounts = [model.render.indices.length, model.groups.find(group => group.name === 'body').count];
const server = createServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu'] });
  for (const delayBody of [true, false]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: delayBody ? 'block' : 'allow' });
    let releaseBody;
    const bodyGate = new Promise(resolve => { releaseBody = resolve; });
    try {
      await context.route('**/*', async route => {
        const url = route.request().url();
        if (!url.startsWith(`${origin}/`) && !url.startsWith('blob:') && !url.startsWith('data:')) return route.abort();
        if (delayBody && /\/assets\/makehuman-female-[^/]+\.part\d+\.bin$/.test(url)) await bodyGate;
        return route.continue();
      });
      await context.addInitScript(({ bodyCounts, captureFrames }) => {
        // Observe every triangle draw to the visible framebuffer, excluding shadow passes, the floor and ring.
        // Track the index buffers too: a first frame of preview panels does not prove that the fitted dress was drawn.
        const buffers = new WeakMap(); let nextBuffer = 0;
        const frames = []; window.startupFrames = frames;
        let frameTime = null;
        const request = window.requestAnimationFrame.bind(window);
        window.requestAnimationFrame = callback => request(timestamp => {
          frameTime = timestamp;
          try { callback(timestamp); } finally {
            frameTime = null;
            const frame = frames.at(-1);
            if (captureFrames && frame?.time === timestamp && !frame.snapshot) {
              frame.snapshot = document.querySelector('.three-canvas-container canvas')?.toDataURL('image/png');
            }
          }
        });
        const draw = WebGL2RenderingContext.prototype.drawElements;
        WebGL2RenderingContext.prototype.drawElements = function(mode, count, type, offset) {
          if (frameTime !== null && mode === this.TRIANGLES && count > 0 && count !== 192 && count !== 576 && this.canvas instanceof HTMLCanvasElement &&
              this.canvas.parentElement?.classList.contains('three-canvas-container') && this.getParameter(this.FRAMEBUFFER_BINDING) === null) {
            let frame = frames.at(-1);
            if (!frame || frame.time !== frameTime) { frame = { time: frameTime, fabric: false, body: false, panels: [] }; frames.push(frame); }
            if (bodyCounts.includes(count)) frame.body = true;
            else if (count < Math.min(...bodyCounts)) {
              const buffer = this.getParameter(this.ELEMENT_ARRAY_BUFFER_BINDING);
              if (buffer) {
                if (!buffers.has(buffer)) buffers.set(buffer, ++nextBuffer);
                frame.panels.push({ id: buffers.get(buffer), count });
                frame.fabric = true;
              }
            }
          }
          return draw.call(this, mode, count, type, offset);
        };
      }, { bodyCounts, captureFrames: delayBody });
      const page = await context.newPage();
      const errors = []; page.on('pageerror', error => errors.push(error.message));
      const modelRequested = delayBody ? page.waitForRequest(/\/assets\/makehuman-female-[^/]+\.part\d+\.bin$/, { timeout: 30000 }) : null;
      await page.goto(origin, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => window.startupFrames.some(frame => frame.fabric), undefined, { timeout: 30000 });
      if (delayBody) {
        const before = await page.evaluate(() => window.startupFrames.map(({ snapshot, ...frame }) => frame));
        await modelRequested;
        assert.ok(before.every(frame => !frame.body), 'body must not draw while its model is held back');
        await page.locator('.three-canvas-container').screenshot({ path: path.join(report, 'fabric-first.png') });
      }
      releaseBody();
      const verifyFrames = async () => {
        await page.waitForFunction(() => window.startupFrames.some(frame => frame.body), undefined, { timeout: 30000 });
        await page.locator('.viewport-message').waitFor({ state: 'hidden', timeout: 30000 });
        // Let the prepared cloth and remembered-drape lookup settle before comparing all panel draws.
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const frames = await page.evaluate(() => window.startupFrames.map(({ snapshot, ...frame }) => frame));
        const fabric = frames.findIndex(frame => frame.fabric), body = frames.findIndex(frame => frame.body);
        assert.ok(fabric >= 0 && body > fabric && frames[body].fabric, 'the first body frame follows a fabric-only frame and contains cloth');
        const panels = frame => frame.panels.map(({ id, count }) => `${id}:${count}`).sort();
        const fitted = frames.findLast(frame => frame.body);
        assert.equal(fitted.panels.length, 6, 'all six panels of the default dress must be drawn');
        assert.deepEqual(panels(frames[body]), panels(fitted), 'the first mannequin frame must already have every final fabric panel');
        assert.deepEqual(panels(frames[body - 1]), panels(fitted), 'every final fabric panel, including the front, must draw in the frame before the mannequin');
        assert.deepEqual(errors, [], 'no uncaught page errors');
        return { frames, fabric, body };
      };
      const { frames, fabric, body } = await verifyFrames();
      if (delayBody) {
        await page.locator('.three-canvas-container').screenshot({ path: path.join(report, 'fabric-and-body.png') });
        const snapshots = await page.evaluate(index => [window.startupFrames[index - 1].snapshot, window.startupFrames[index].snapshot], body);
        for (const [index, name] of ['fitted-fabric-first.png', 'first-dressed-frame.png'].entries()) {
          assert.ok(snapshots[index]?.startsWith('data:image/png;base64,'), 'capture the exact rendered frame');
          fs.writeFileSync(path.join(report, name), Buffer.from(snapshots[index].split(',')[1], 'base64'));
        }
      }
      console.log(`ok: ${delayBody ? 'held model requests' : 'normal startup'}; first fabric frame precedes the body by ${Math.round(frames[body].time - frames[fabric].time)} ms`);
      if (!delayBody) {
        await page.waitForFunction(() => !!navigator.serviceWorker.controller, undefined, { timeout: 30000 });
        await page.reload({ waitUntil: 'domcontentloaded' });
        const cached = await verifyFrames();
        console.log(`ok: cached reload; all fitted panels precede the body, ${Math.round(cached.frames[cached.body].time - cached.frames[cached.fabric].time)} ms after the first fabric frame`);
      }
    } finally { releaseBody(); await context.close(); }
  }
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
