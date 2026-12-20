// Browser regression for direct sewing-mode selection and the adjacent on-sheet commit button.
// Run after npm run build: node scripts/check-sewing-actions.mjs
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from './serve-dist.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const report = path.join(root, '.build-report', 'sewing-actions'); fs.mkdirSync(report, { recursive: true });
const base = JSON.parse(fs.readFileSync(path.join(root, 'examples/sample-dress.dresser.json'), 'utf8'));
const rectangle = (id, name, width, x, y) => ({ id, name, side: 'front', color: '#ffffff', pinTop: false, symmetry: false,
  arrangement: 'flat', bodyAlignment: 'manual', seamAllowanceMm: 0, seamAllowanceMode: 'none', layoutOffsetMm: { x, y },
  points: [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: 120 }, { x: 0, y: 120 }] });
const fixture = { ...base, name: 'Sewing action fixture', pieces: [rectangle('source', 'Source panel', 240, -120, 250),
  rectangle('target-a', 'Target A', 120, -150, 0), rectangle('target-b', 'Target B', 120, 30, 0)],
  seamLinks: [{ id: 'existing-side', fromPieceId: 'target-a', fromEdge: 1, toPieceId: 'target-b', toEdge: 3, reverse: true }] };
const server = createServer();
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1200, height: 780 }]) {
    for (const multi of [false, true]) {
      const context = await browser.newContext({ viewport, serviceWorkers: 'block' });
      try {
        await context.route('**/*', route => route.request().url().startsWith(`${origin}/`) || /^(blob:|data:)/.test(route.request().url()) ? route.continue() : route.abort());
        await context.addInitScript(project => localStorage.setItem('dresser.autosave.v2', JSON.stringify(project)), fixture);
        const page = await context.newPage(), errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.goto(origin);
        await page.locator('.pattern-table canvas').waitFor();
        await page.locator('.workspace-rail [data-step="seams"]').click();
        const two = page.locator('.sewing-mode-actions button').nth(0), several = page.locator('.sewing-mode-actions button').nth(1);
        assert.equal(await two.evaluate(el => getComputedStyle(el).backgroundColor), await several.evaluate(el => getComputedStyle(el).backgroundColor), 'both modes have the same prominent style');
        const mode = multi ? several : two;
        await mode.click();
        assert.equal(await mode.getAttribute('aria-pressed'), 'true');
        assert.equal(await (multi ? two : several).getAttribute('aria-pressed'), 'false');
        assert.equal(await page.locator('.pattern-canvas').evaluate(el => el.classList.contains('tool-seam')), true, 'the first click activates edge selection');
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const view = await page.locator('.pattern-table').evaluate((table, pieces) => {
          const box = table.getBoundingClientRect(), left = table.querySelector('.tool-strip').offsetWidth + 34, right = 30;
          const points = pieces.flatMap(piece => piece.points.map(p => ({ x: p.x + piece.layoutOffsetMm.x, y: p.y + piece.layoutOffsetMm.y })));
          const minX = Math.min(...points.map(p => p.x)), maxX = Math.max(...points.map(p => p.x)), minY = Math.min(...points.map(p => p.y)), maxY = Math.max(...points.map(p => p.y));
          const zoom = Math.max(0.025, Math.min(1.5, (table.clientWidth - left - right) / Math.max(100, maxX - minX), (table.clientHeight - 155) / Math.max(100, maxY - minY)));
          return { zoom, x: box.left + left + (table.clientWidth - left - right) / 2 - (maxX + minX) / 2 * zoom, y: box.top + (table.clientHeight + 5) / 2 + (maxY + minY) / 2 * zoom };
        }, fixture.pieces);
        const screen = (piece, p) => ({ x: view.x + (piece.layoutOffsetMm.x + p.x) * view.zoom, y: view.y - (piece.layoutOffsetMm.y + p.y) * view.zoom });
        const bounds = fixture.pieces.map(piece => {
          const points = piece.points.map(p => screen(piece, p));
          return { left: Math.min(...points.map(p => p.x)), right: Math.max(...points.map(p => p.x)), top: Math.min(...points.map(p => p.y)), bottom: Math.max(...points.map(p => p.y)) };
        });
        const pick = async (piece, edge, count) => {
          const a = piece.points[edge], b = piece.points[(edge + 1) % piece.points.length];
          const where = screen(piece, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
          await page.mouse.click(where.x, where.y);
          await page.waitForFunction(count => document.querySelectorAll('.seam-selection strong').length === count, count);
          return where;
        };
        const action = page.locator('.sew-edge-action');
        await pick(fixture.pieces[0], multi ? 2 : 3, 1);
        assert.equal(await action.count(), 0);
        let last = await pick(fixture.pieces[1], multi ? 2 : 3, 2);
        if (multi) { assert.equal(await action.count(), 0); last = await pick(fixture.pieces[2], 2, 3); }
        await action.waitFor({ state: 'visible' });
        const lastIndex = multi ? 2 : 1, lastSegment = multi ? 2 : 3;
        await pick(fixture.pieces[lastIndex], lastSegment, multi ? 2 : 1);
        assert.equal(await action.count(), 0, 'removing the final selection removes the action');
        last = await pick(fixture.pieces[lastIndex], lastSegment, multi ? 3 : 2);
        await action.waitFor({ state: 'visible' });
        assert.equal(await action.isEnabled(), true, 'valid selection can be sewn immediately on the canvas');
        const box = await action.boundingBox();
        const right = box.x + box.width, bottom = box.y + box.height;
        assert.ok(bounds.every(piece => right <= piece.left || box.x >= piece.right || bottom <= piece.top || box.y >= piece.bottom), 'action avoids every pattern');
        const distance = Math.hypot(Math.max(box.x - last.x, last.x - right, 0), Math.max(box.y - last.y, last.y - bottom, 0));
        assert.ok(distance < 100, `action is close to the picked edge (${Math.round(distance)} px)`);
        const obstructed = await action.evaluate(button => {
          const box = button.getBoundingClientRect();
          return [...button.closest('.pattern-table').querySelectorAll('.tool-strip, .table-tools, .table-hint')].some(control => {
            const other = control.getBoundingClientRect(); return box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top;
          });
        });
        assert.equal(obstructed, false, 'action avoids existing canvas controls');
        await page.locator('.pattern-table').screenshot({ path: path.join(report, `${multi ? 'multi' : 'pair'}-${viewport.width}.png`) });
        await action.click();
        await action.waitFor({ state: 'hidden' });
        await page.waitForFunction(() => document.querySelectorAll('.seam-card').length === 2);
        await page.waitForFunction(expected => JSON.parse(localStorage.getItem('dresser.autosave.v2')).seamLinks.length === expected, multi ? 3 : 2);
        assert.deepEqual(errors, [], 'no uncaught page errors');
        console.log(`ok: ${multi ? 'one-to-several' : 'two-edge'} at ${viewport.width}px, action ${Math.round(distance)}px from last edge; connection saved`);
      } finally { await context.close(); }
    }
  }
} finally { await browser?.close(); await new Promise(resolve => server.close(resolve)); }
