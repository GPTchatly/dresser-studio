// ONLINE: the cloth engine of the built site, in the installed Chrome (a new,
// temporary profile) on this computer's graphics card, served with the headers of vercel.json on 127.0.0.1.
//  1. Drapes fixtures (tests/nedo-fixtures.mjs, balanced mesh; default: tee and sewn) through the production sim
//     worker (dist/assets/sim-worker-*.js) until the frame says settled, or for at most 30 s of simulated time.
//     Every frame must be finite. Writes each drape's frames and a front and side render to .build-report/engine-check/.
//  1b. NEW (i18n, M2/M3, AC-7): drapes the Sample dress in the editor (a context of its own), records a walk, and measures
//     the playback timeline at 1440×900 and 1280×720 (split view, a panel open), in English and then in German, Finnish
//     and Russian switched in place; the walk is then cancelled through Back to drape. UPDATED (i18n, M2/M3, AC-7, R8):
//     then the settled drape's dock and stretch legend, and Fit patterns with the draped pattern's card, are measured the
//     same way, no language further out than English.
//  2. Drapes the Sample dress in the editor, then ends Chrome's GPU process (DevTools Protocol Browser.crashGpuProcess):
//     the editor must say the graphics device was lost, and the pattern and its autosave must be unchanged.
//  3. Opens the site in a Chrome without a usable graphics adapter (--disable-gpu): Drape must explain why it cannot,
//     the editor must work, and the solver and its weights must not be downloaded.
// Usage: npm run build && npm run build:tests && node scripts/check-engine.mjs [tee] [sewn] [dress] [automatic] [--no-playback] [--no-loss] [--no-plain]
// A fixture list of "none" runs parts 2 and 3 only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { createServer } from './serve-dist.mjs';
import { readCatalog } from './read-catalog.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const out = path.join(root, '.build-report/engine-check');
fs.mkdirSync(out, { recursive: true });
const args = process.argv.slice(2);
const kinds = args.filter((arg) => !arg.startsWith('--'));
const fixtures = kinds.includes('none') ? [] : kinds.length ? kinds : ['tee', 'sewn'];
const MAX_SIMULATED_SECONDS = 30, WALL_LIMIT_MS = 600_000;
const report = { started: new Date().toISOString(), drapes: [], loss: null, pageErrors: [], offSiteRequests: [], checks: [] };
let failed = 0;
const check = (name, ok, detail = '') => { report.checks.push({ name, ok, detail }); if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`); };

const worker = fs.readdirSync(path.join(root, 'dist/assets')).find((name) => /^sim-worker-.*\.js$/.test(name));
if (!worker) { console.error('check-engine: dist has no sim worker; run npm run build first.'); process.exit(1); }
const { makeNedoFixture } = await import('../tests/nedo-fixtures.mjs');

const served = [];
const server = createServer({ log: (request, status) => served.push({ url: request.url, status }) });
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ channel: 'chrome', headless: true,
  args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });

/** Runs in the page: one fixture through the sim worker, then a front and a side render of the result. */
async function drapeInPage({ workerUrl, scene, maxSeconds, wallLimitMs }) {
  const sim = new Worker(workerUrl, { type: 'module', name: 'dresser-sim-check' });
  let next = 1;
  const waiting = new Map();
  sim.onmessage = (event) => {
    const reply = event.data, entry = waiting.get(reply.id);
    if (!entry) return;
    waiting.delete(reply.id);
    if (reply.ok) entry.resolve(reply.value); else entry.reject(Object.assign(new Error(reply.message), { status: reply.status, code: reply.code }));
  };
  sim.onerror = (event) => { for (const entry of waiting.values()) entry.reject(new Error(`the worker failed: ${event.message}`)); waiting.clear(); };
  const call = (method, extra = {}) => new Promise((resolve, reject) => { const id = next++; waiting.set(id, { resolve, reject }); sim.postMessage({ id, method, ...extra }); });
  const finite = (values) => { for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i])) return false; return true; };
  const started = performance.now();
  const result = { trace: [], nonFinite: false };
  try {
    result.health = await call('health');
    const opened = await call('open', { payload: scene });
    result.openMs = Math.round(performance.now() - started);
    result.vertexCount = opened.vertexCount;
    let frame = opened.frame;
    const request = { steps: 8, pins: scene.pins, pinTargets: scene.pinTargets, grab: null, fabric: scene.fabric, windStrength: 0 };
    const stepStarted = performance.now();
    let lastTrace = -1;
    while (!frame.settled && frame.time < maxSeconds && performance.now() - started < wallLimitMs) {
      frame = await call('step', { sessionId: opened.sessionId, payload: request });
      if (!finite(frame.positions)) { result.nonFinite = true; break; }
      if (frame.time - lastTrace >= 0.25 || frame.settled) {
        lastTrace = frame.time;
        const { positions, ...numbers } = frame;
        result.trace.push(numbers);
      }
    }
    result.stepWallMs = Math.round(performance.now() - stepStarted);
    const { positions, ...last } = frame;
    result.final = last;
    result.finalFinite = finite(positions);
    result.positions = Array.from(positions);
    await call('close', { sessionId: opened.sessionId });

    // Renders: orthographic, painter's order, two-sided Lambert shading; the body grey, the cloth coloured.
    const views = { front: (p) => [p[0], p[1], p[2]], side: (p) => [-p[2], p[1], p[0]] };
    const meshes = [{ positions: scene.body.positions, triangles: scene.body.triangles, color: [176, 172, 168] },
      { positions, triangles: scene.triangles, color: [196, 92, 58] }];
    result.renders = {};
    for (const [name, project] of Object.entries(views)) {
      const canvas = document.createElement('canvas'); canvas.width = 480; canvas.height = 720;
      const context = canvas.getContext('2d');
      context.fillStyle = '#f4f1ea'; context.fillRect(0, 0, canvas.width, canvas.height);
      const all = [];
      // Framed on the cloth, with room around it (the body collider includes a wide floor).
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (let v = 0; v < positions.length; v += 3) {
        const [x, y] = project([positions[v], positions[v + 1], positions[v + 2]]);
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
      const pad = 0.35 * Math.max(maxX - minX, maxY - minY);
      minX -= pad; maxX += pad; minY -= pad; maxY += pad;
      for (const mesh of meshes) {
        for (let t = 0; t < mesh.triangles.length; t += 3) {
          const corners = [0, 1, 2].map((k) => { const v = mesh.triangles[t + k]; return project([mesh.positions[3 * v], mesh.positions[3 * v + 1], mesh.positions[3 * v + 2]]); });
          const u = corners[1].map((value, axis) => value - corners[0][axis]), w = corners[2].map((value, axis) => value - corners[0][axis]);
          const normal = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
          const length = Math.hypot(...normal) || 1;
          const shade = 0.35 + 0.65 * Math.abs((normal[0] * 0.3 + normal[1] * 0.5 + normal[2] * 0.81) / length);
          all.push({ corners, depth: (corners[0][2] + corners[1][2] + corners[2][2]) / 3, color: mesh.color.map((c) => Math.round(c * shade)) });
        }
      }
      const scale = Math.min((canvas.width - 40) / (maxX - minX), (canvas.height - 40) / (maxY - minY));
      all.sort((a, b) => a.depth - b.depth);
      for (const triangle of all) {
        context.beginPath();
        triangle.corners.forEach(([x, y], index) => { const px = 20 + (x - minX) * scale, py = canvas.height - 20 - (y - minY) * scale; if (index) context.lineTo(px, py); else context.moveTo(px, py); });
        context.closePath();
        context.fillStyle = context.strokeStyle = `rgb(${triangle.color.join(',')})`;
        context.fill(); context.stroke();
      }
      result.renders[name] = canvas.toDataURL('image/png');
    }
  } catch (error) {
    result.error = { message: error.message, status: error.status, code: error.code };
  } finally {
    sim.terminate();
  }
  result.wallMs = Math.round(performance.now() - started);
  return result;
}

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.route('**/*', (route) => { const url = route.request().url(); if (url.startsWith(origin) || url.startsWith('blob:') || url.startsWith('data:')) return route.continue(); report.offSiteRequests.push(url); return route.abort(); });
  const page = await context.newPage();
  page.on('pageerror', (error) => report.pageErrors.push(error.message));
  await page.goto(`${origin}/`);

  // 1. Fixtures through the production worker.
  for (const kind of fixtures) {
    const { prepared, geometry } = await makeNedoFixture(kind, 'balanced');
    geometry.dispose();
    const scene = prepared.scene;
    console.log(`${kind}: ${scene.positions.length / 3} vertices, ${scene.triangles.length / 3} triangles, ${scene.stitchRatios.length} stitches; draping…`);
    const result = await page.evaluate(drapeInPage, { workerUrl: `/assets/${worker}`, scene, maxSeconds: MAX_SIMULATED_SECONDS, wallLimitMs: WALL_LIMIT_MS });
    for (const [view, url] of Object.entries(result.renders ?? {})) fs.writeFileSync(path.join(out, `${kind}-${view}.png`), Buffer.from(url.split(',')[1], 'base64'));
    delete result.renders;
    if (result.positions) fs.writeFileSync(path.join(out, `${kind}.positions.json`), JSON.stringify({ positions: result.positions, triangles: scene.triangles, stitches: scene.stitches, stitchRatios: scene.stitchRatios, pieces: scene.pieces }));
    delete result.positions;
    const record = { kind, vertices: scene.positions.length / 3, stitches: scene.stitchRatios.length, ...result };
    report.drapes.push(record);
    fs.writeFileSync(path.join(out, `${kind}.json`), `${JSON.stringify(record, null, 2)}\n`);
    const last = result.final ?? {};
    const brief = result.error ? `${result.error.code}: ${result.error.message}`
      : `${last.time?.toFixed(2)} s simulated in ${(result.stepWallMs / 1000).toFixed(1)} s (open ${(result.openMs / 1000).toFixed(1)} s); max ${last.maxVelocity?.toFixed(4)} m/s, rms ${last.rmsVelocity?.toFixed(4)} m/s; seams max ${last.maxSeamGapMm?.toFixed(2)} mm; ${last.assemblyPhase}${last.assemblyTimedOut ? ' (assembly timed out)' : ''}`;
    check(`${kind}: the engine is ready on this GPU`, result.health?.ready === true, result.health?.device ?? result.health?.reason ?? '');
    check(`${kind}: no non-finite state`, !result.error && !result.nonFinite && result.finalFinite === true, brief);
    check(`${kind}: drapes to settled`, last.settled === true, brief);
  }

  // 1b. NEW (i18n, M2/M3, AC-7): the walk playback's timeline fits the fitting view. It runs in a context of its own, so
  // the page, the storage and the page errors of the checks below are what they were without it. The drape settles,
  // Walk starts the recording, and the timeline is measured as soon as playback shows (the walk may still be recording):
  // every control's box must lie inside .fitting-view and its text inside its own box. At 1440×900 German, Finnish and
  // Russian must fit; at 1280×720, where English already runs past the view's right edge, none may run further than
  // English. Each language is switched in place with the language list: the 3D canvas stays the same element and the
  // playback stays shown, in that language. A self-test puts an overlong label into the last button. Back to drape then
  // cancels the walk.
  if (!args.includes('--no-playback')) {
    const words = { en: await readCatalog('en'), de: await readCatalog('de'), fi: await readCatalog('fi'), ru: await readCatalog('ru') };
    const room = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await room.route('**/*', (route) => { const url = route.request().url(); if (url.startsWith(origin) || url.startsWith('blob:') || url.startsWith('data:')) return route.continue(); report.offSiteRequests.push(url); return route.abort(); });
    const walkPage = await room.newPage(), errors = [];
    walkPage.on('pageerror', (error) => errors.push(error.message));
    report.playback = { sizes: [], errors };
    try {
      await walkPage.goto(`${origin}/`);
      const guide = walkPage.locator('.workspace-rail button[data-step="help"]');
      if ((await guide.getAttribute('aria-pressed')) !== 'true') await guide.click();
      await walkPage.getByRole('button', { name: 'Open Sample dress example' }).click();
      const keepAvatar = walkPage.getByRole('button', { name: 'Keep the current avatar' });
      if (await keepAvatar.waitFor({ timeout: 2500 }).then(() => true, () => false)) await keepAvatar.click();
      await walkPage.waitForFunction(() => { const button = document.querySelector('[title="Space to simulate or pause NeDO"]'); return button && !button.disabled; }, null, { timeout: 120000 });
      await walkPage.waitForTimeout(1500);
      await walkPage.getByTitle('Space to simulate or pause NeDO').click();
      const walk = walkPage.locator(`.room-dock button[aria-label="${words.en['viewport.walkLabel']}"]`);
      const settled = await walkPage.locator('[data-testid="simulation-status"]', { hasText: words.en['viewport.settled'] }).waitFor({ timeout: 300000 }).then(() => true, () => false)
        && await walkPage.waitForFunction((selector) => document.querySelector(selector)?.disabled === false, `.room-dock button[aria-label="${words.en['viewport.walkLabel']}"]`, { timeout: 60000 }).then(() => true, () => false);
      check('playback: the Sample dress drapes to settled in the editor and Walk can start', settled);
      if (settled) {
        await walk.click();
        const timeline = walkPage.locator('.fitting-view .motion-timeline');
        const shown = await timeline.waitFor({ timeout: 300000 }).then(() => true, () => false);
        check('playback: Walk shows the playback timeline', shown);
        if (shown) {
          const canvas = '.three-canvas-container canvas';
          // Every control's box against the fitting view, and its text against its own box; `probe` is put into the last
          // button's text for the self-test, and taken out again in the same task.
          const measure = (probe = null) => walkPage.evaluate((probe) => {
            const view = document.querySelector('.fitting-view'), line = view?.querySelector('.motion-timeline');
            if (!line) return null;
            const last = [...line.querySelectorAll('button')].pop(), text = last && [...last.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.data.trim());
            const original = text?.data;
            if (probe !== null && text) text.data = probe;
            const box = view.getBoundingClientRect(), problems = [];
            let past = -Infinity;
            for (const control of line.querySelectorAll('button, input, .motion-time')) {
              const edge = control.getBoundingClientRect(), name = control.textContent.trim() || control.getAttribute('aria-label') || control.tagName.toLowerCase();
              past = Math.max(past, edge.right - box.right);
              if (edge.left < box.left - 1 || edge.right > box.right + 1) problems.push({ kind: 'view', text: `${name.slice(0, 60)}: outside the ${Math.round(box.width)} px fitting view` });
              if (control.tagName !== 'INPUT' && control.scrollWidth > control.clientWidth + 1) problems.push({ kind: 'text', text: `${name.slice(0, 60)}: ${control.scrollWidth} px of text in ${control.clientWidth} px` });
            }
            const labels = [...line.querySelectorAll('button')].map((button) => button.textContent.trim()).filter(Boolean);
            if (probe !== null && text) text.data = original;
            return { view: Math.round(box.width), past: Math.round(past), labels, problems };
          }, probe);
          const inLanguage = (code) => walkPage.waitForFunction(({ labels }) => {
            const shown = [...document.querySelectorAll('.fitting-view .motion-timeline button')].map((button) => button.textContent.trim()).filter(Boolean);
            return labels.every((label) => shown.includes(label));
          }, { labels: ['viewport.loop', 'viewport.follow', 'viewport.backToDrape'].map((key) => words[code][key]) }, { timeout: 15000 }).then(() => true, () => false);
          const switchTo = async (code) => {
            await walkPage.evaluate((canvas) => { const element = document.querySelector(canvas); if (element) element.__sameCanvas = true; window.__sameDocument = true; }, canvas);
            await walkPage.locator('.language-select').selectOption(code);
            const labelled = await inLanguage(code);
            const kept = await walkPage.evaluate((canvas) => ({ canvas: document.querySelector(canvas)?.__sameCanvas === true, page: window.__sameDocument === true, lang: document.documentElement.lang }), canvas);
            return { labelled, ...kept, ok: labelled && kept.canvas && kept.page && kept.lang === code };
          };
          let selfTest = null;
          for (const [width, height] of [[1440, 900], [1280, 720]]) {
            await walkPage.setViewportSize({ width, height });
            const split = walkPage.locator('.view-switch button').nth(1);
            if ((await split.getAttribute('aria-pressed')) !== 'true') await split.click();
            if ((await guide.getAttribute('aria-pressed')) !== 'true') await guide.click();
            await walkPage.waitForTimeout(500);
            const english = await measure();
            const size = { size: `${width}×${height}`, en: english, languages: {} };
            for (const code of ['de', 'fi', 'ru']) {
              const switched = await switchTo(code);
              await walkPage.waitForTimeout(300);
              size.languages[code] = { switched, ...(await measure()) };
            }
            const back = await switchTo('en');
            size.back = back;
            if (selfTest === null) {
              const probe = await measure('An overlong label put in to test the timeline check. '.repeat(4));
              selfTest = probe !== null && probe.problems.some((problem) => problem.kind === 'view');
            }
            report.playback.sizes.push(size);
            const rows = Object.entries(size.languages);
            const fits = width === 1440
              ? rows.every(([, row]) => row.problems?.length === 0)
              : english !== null && rows.every(([, row]) => row.past !== undefined && row.past <= english.past + 1 && !row.problems.some((problem) => problem.kind === 'text'));
            check(width === 1440 ? 'playback: the German, Finnish and Russian timelines fit the fitting view at 1440×900'
              : 'playback: at 1280×720 no German, Finnish or Russian timeline runs past the fitting view further than English',
            fits, `view ${english?.view} px; past the right edge: en ${english?.past}, ${rows.map(([code, row]) => `${code} ${row.past}${row.problems?.length ? ` (${row.problems.map((problem) => problem.text).join('; ')})` : ''}`).join(', ')}`);
            check(`playback: each language switched in place at ${width}×${height}, the same 3D canvas and the playback still shown`,
              [...rows.map(([, row]) => row.switched), back].every((row) => row.ok), [...rows.map(([code, row]) => `${code} ${JSON.stringify(row.switched)}`), `en ${JSON.stringify(back)}`].join(', '));
          }
          check('playback: the timeline check flags an overlong label put into its last button', selfTest === true);
          await walkPage.setViewportSize({ width: 1440, height: 900 });
          await timeline.locator('.button.secondary').click();
          check('playback: Back to drape cancels the walk and the simulation controls return',
            await walk.waitFor({ timeout: 120000 }).then(() => true, () => false) && await timeline.count() === 0);
        }
        // NEW (i18n, M2/M3, AC-7, R8): the surfaces only a drape shows, which check:site cannot reach: the dock with the
        // settled drape's readout and the stretch legend with its reading, and Fit patterns with the draped pattern's card
        // and its fit readout (the stretch legend beside it). Measured at 1440×900 and 1280×720 (split view, a panel open),
        // in English and then in German, Finnish and Russian switched in place: each shown text, as a Range, must lie
        // inside its own surface's box and inside every ancestor that clips it (a card: inside its own box, as where it
        // meets the view's edge does not depend on the language), and no language may run out further than English. A
        // self-test puts an overlong caption into the draped card. Fit patterns is left through its Back button, and the
        // dock must return.
        if (await walk.isVisible()) {
          const canvas = '.three-canvas-container canvas', ROOTS = ['.room-dock', '.stretch-legend', '.lineup-bar', '.compare-card', '.compare-drape'];
          const surfaces = (probe = null) => walkPage.evaluate(({ roots, probe }) => {
            const any = roots.join(', '), found = [], range = document.createRange(), boxOnly = new Set(['.compare-card']);
            const name = (element) => `${element.tagName.toLowerCase()}${[...element.classList].slice(0, 3).map((item) => `.${item}`).join('')}`;
            let probed = null;
            if (probe) { probed = document.createElement('button'); probed.type = 'button'; probed.style.whiteSpace = 'nowrap'; probed.className = 'fit-self-test'; probed.textContent = probe.text; document.querySelector(probe.into)?.append(probed); }
            for (const selector of roots) for (const root of document.querySelectorAll(selector)) {
              const outer = root.getBoundingClientRect();
              if (outer.width <= 1 || outer.height <= 1 || !root.checkVisibility({ visibilityProperty: true })) continue;
              const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
              for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                const holder = node.parentElement, text = node.data.replace(/\s+/g, ' ').trim();
                if (!text || !holder || holder.closest(any) !== root || holder.closest('svg, select, option, textarea')) continue;
                const own = holder.getBoundingClientRect();
                if (own.width <= 1 || own.height <= 1 || !holder.checkVisibility({ visibilityProperty: true })) continue;
                let cut = null;
                for (let element = holder; element && root.contains(element); element = element.parentElement) {
                  const style = getComputedStyle(element);
                  if ((style.textOverflow === 'ellipsis' && style.overflowX !== 'visible') || (style.webkitLineClamp && style.webkitLineClamp !== 'none')) { cut = element; break; }
                }
                let box;
                if (cut) box = cut.getBoundingClientRect(); else { range.selectNodeContents(node); box = range.getBoundingClientRect(); }
                if (box.width <= 0.5 || box.height <= 0.5) continue;
                let worst = { over: Math.max(outer.left - box.left, box.right - outer.right, outer.top - box.top, box.bottom - outer.bottom), where: name(root) };
                for (let clip = (cut ?? holder).parentElement; clip && clip !== document.documentElement && !boxOnly.has(selector); clip = clip.parentElement) {
                  const style = getComputedStyle(clip);
                  if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
                  const edge = clip.getBoundingClientRect(), left = edge.left + clip.clientLeft, top = edge.top + clip.clientTop;
                  const over = Math.max(style.overflowX === 'visible' ? 0 : Math.max(left - box.left, box.right - left - clip.clientWidth),
                    /hidden|clip/.test(style.overflowY) ? Math.max(top - box.top, box.bottom - top - clip.clientHeight) : 0);
                  if (over > worst.over) worst = { over, where: name(clip) };
                }
                if (worst.over > 1) found.push({ selector: `${selector} ${name(cut ?? holder)}`, text: text.slice(0, 100), over: Math.round(worst.over), problem: `${Math.round(worst.over)} px outside ${worst.where}` });
              }
            }
            if (probed) probed.remove();
            return found;
          }, { roots: ROOTS, probe });
          // A language switched in place: the page's language, the same 3D canvas, and `label` shown in that language.
          const switchTo = async (code, label) => {
            await walkPage.evaluate((canvas) => { const element = document.querySelector(canvas); if (element) element.__sameCanvas = true; window.__sameDocument = true; }, canvas);
            await walkPage.locator('.language-select').selectOption(code);
            const labelled = await walkPage.waitForFunction(({ code, label }) => document.documentElement.lang === code && document.querySelector('.fitting-view')?.textContent.includes(label), { code, label }, { timeout: 15000 }).then(() => true, () => false);
            const kept = await walkPage.evaluate((canvas) => ({ canvas: document.querySelector(canvas)?.__sameCanvas === true, page: window.__sameDocument === true }), canvas);
            await walkPage.waitForTimeout(300);
            return labelled && kept.canvas && kept.page;
          };
          const drapeRows = [], switches = [];
          let cardShown = false, cardTest = null, backOk = true;
          for (const [width, height] of [[1440, 900], [1280, 720]]) {
            await walkPage.setViewportSize({ width, height });
            const split = walkPage.locator('.view-switch button').nth(1);
            if ((await split.getAttribute('aria-pressed')) !== 'true') await split.click();
            if ((await guide.getAttribute('aria-pressed')) !== 'true') await guide.click();
            const stretch = walkPage.locator(`.fitting-view .room-dock button[aria-label="${words.en['fit.stretch']}"]`);
            if ((await stretch.getAttribute('aria-pressed')) !== 'true') await stretch.click();
            await walkPage.waitForTimeout(500);
            const measureAll = async (step, label) => {
              const row = { size: `${width}×${height}`, step, en: await surfaces(), languages: {} };
              for (const code of ['de', 'fi', 'ru']) { switches.push(await switchTo(code, words[code][label])); row.languages[code] = await surfaces(); }
              switches.push(await switchTo('en', words.en[label]));
              drapeRows.push(row);
            };
            await measureAll('the settled drape', 'viewport.stretchButton');
            const side = walkPage.locator('.workspace-header .tab-side-by-side'), bar = walkPage.locator('.fitting-view .lineup-bar');
            if (await side.count() && (await side.click(), await bar.waitFor({ timeout: 10000 }).then(() => true, () => false))) {
              const card = walkPage.locator('.fitting-view .compare-card:not(.missing)');
              const shownCard = await card.first().waitFor({ timeout: 60000 }).then(() => true, () => false);
              if (width === 1440) cardShown = shownCard;
              await walkPage.waitForTimeout(500);
              await measureAll('Fit patterns', 'fit.back');
              if (cardTest === null && shownCard) cardTest = (await surfaces({ into: '.compare-card:not(.missing)', text: 'An overlong caption put in to test the card check. '.repeat(3) })).some((item) => item.selector.endsWith('button.fit-self-test'));
              await bar.getByRole('button', { name: words.en['fit.back'], exact: true }).click();
              backOk = backOk && await bar.waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false) && await walk.waitFor({ timeout: 10000 }).then(() => true, () => false);
            } else backOk = false;
            if ((await stretch.getAttribute('aria-pressed')) === 'true') await stretch.click();
          }
          await walkPage.setViewportSize({ width: 1440, height: 900 });
          report.drapeSurfaces = drapeRows;
          // As check:site judges its surfaces: where English fits a surface any miss fails, and where it runs out of one, a
          // language may run out no further than English's furthest miss in that surface.
          const surface = (item) => item.selector.split(' ')[0];
          const worse = drapeRows.flatMap((row) => Object.entries(row.languages).flatMap(([code, items]) => items.filter((item) => {
            const theirs = Math.max(-Infinity, ...row.en.filter((other) => surface(other) === surface(item)).map((other) => other.over));
            return !(item.over <= theirs + 1);
          }).map((item) => `${code} ${row.size} ${row.step}: ${item.selector} "${item.text}" (${item.problem})`)));
          check('drape surfaces: Fit patterns shows the draped pattern\'s card with its fit readout', cardShown);
          check('drape surfaces: German, Finnish and Russian fit the settled dock, the stretch legend and the Fit patterns cards at 1440×900 and 1280×720, no further out than English',
            worse.length === 0, worse.length ? worse.slice(0, 12).join(' | ') : `English runs out: ${drapeRows.map((row) => `${row.size} ${row.step} ${row.en.length}`).join(', ')}`);
          check('drape surfaces: each language switched in place, the same 3D canvas', switches.length > 0 && switches.every(Boolean), `${switches.filter(Boolean).length} of ${switches.length}`);
          check('drape surfaces: the check flags an overlong caption put into the draped card', cardTest === true);
          check('drape surfaces: Fit patterns is left through its Back button and the dock returns', backOk);
        }
      }
      check('playback: the page did not fail', errors.length === 0, errors.slice(0, 3).join(' | '));
    } finally {
      await room.close();
    }
  }

  // 2. A lost graphics device during a drape in the editor.
  if (!args.includes('--no-loss')) {
    const panel = async (label) => { const button = page.locator('.workspace-rail button', { hasText: label }); if ((await button.getAttribute('aria-pressed')) !== 'true') await button.click(); };
    await page.reload();
    await panel('Guide');
    await page.getByRole('button', { name: 'Open Sample dress example' }).click();
    const keep = page.getByRole('button', { name: 'Keep the current avatar' });
    if (await keep.waitFor({ timeout: 2500 }).then(() => true, () => false)) await keep.click();
    const simulate = page.getByTitle('Space to simulate or pause NeDO');
    await page.waitForFunction(() => { const button = document.querySelector('[title="Space to simulate or pause NeDO"]'); return button && !button.disabled; }, null, { timeout: 120000 });
    await page.waitForTimeout(1500);
    const saved = () => page.evaluate(() => localStorage.getItem('dresser.autosave.v2'));
    const pieces = (text) => JSON.stringify(JSON.parse(text ?? 'null')?.pieces ?? null);
    const before = await saved();
    await simulate.click();
    const running = await page.waitForFunction(() => /Pause/.test(document.querySelector('[title="Space to simulate or pause NeDO"]')?.textContent ?? ''), null, { timeout: 30000 }).then(() => true, () => false);
    await page.waitForTimeout(8000);
    const shotBefore = path.join(out, 'loss-before.png');
    await page.screenshot({ path: shotBefore });
    const cdp = await browser.newBrowserCDPSession();
    const crashed = await cdp.send('Browser.crashGpuProcess').then(() => true, (error) => { report.lossError = error.message; return false; });
    const status = page.locator('.nedo-engine-status.unavailable');
    const told = await status.waitFor({ timeout: 60000 }).then(() => true, () => false);
    const text = told ? (await status.innerText()).replace(/\s+/g, ' ') : '';
    await page.waitForTimeout(1500);
    await page.screenshot({ path: path.join(out, 'loss-after.png') });
    const after = await saved();
    report.loss = { running, crashed, told, text, autosaveSame: before === after, piecesSame: pieces(before) === pieces(after) };
    check('loss: a drape was running when the GPU process ended', running && crashed, report.lossError ?? '');
    check('loss: the editor says the graphics device was lost', told && /lost its WebGPU device/.test(text), text.slice(0, 220));
    check('loss: the pattern is unchanged', pieces(before) === pieces(after) && pieces(before) !== 'null');
    check('loss: the autosave is unchanged', before === after, before === after ? '' : 'the autosave changed after the loss');
    check('loss: the page did not fail', report.pageErrors.length === 0, report.pageErrors.slice(0, 3).join(' | '));

    // 2b. The same loss between steps: the drape is paused, so no step is in flight to report it. The page's own WebGL
    // context goes with the GPU process; the editor then asks the engine, which finds the drape's device lost too.
    await page.reload();
    await panel('Guide');
    await page.getByRole('button', { name: 'Open Sample dress example' }).click();
    if (await keep.waitFor({ timeout: 2500 }).then(() => true, () => false)) await keep.click();
    await page.waitForFunction(() => { const button = document.querySelector('[title="Space to simulate or pause NeDO"]'); return button && !button.disabled; }, null, { timeout: 120000 });
    await page.waitForTimeout(1500);
    await simulate.click();
    await page.waitForFunction(() => /Pause/.test(document.querySelector('[title="Space to simulate or pause NeDO"]')?.textContent ?? ''), null, { timeout: 30000 });
    await page.waitForTimeout(5000);
    await simulate.click();
    const paused = await page.waitForFunction(() => /Resume|Simulate/.test(document.querySelector('[title="Space to simulate or pause NeDO"]')?.textContent ?? ''), null, { timeout: 30000 }).then(() => true, () => false);
    await page.waitForTimeout(2000);
    const crashedPaused = await cdp.send('Browser.crashGpuProcess').then(() => true, () => false);
    const toldPaused = await status.waitFor({ timeout: 60000 }).then(() => true, () => false);
    const textPaused = toldPaused ? (await status.innerText()).replace(/\s+/g, ' ') : '';
    await page.screenshot({ path: path.join(out, 'loss-paused.png') });
    report.lossPaused = { paused, crashed: crashedPaused, told: toldPaused, text: textPaused };
    check('loss while paused: the editor says the graphics device was lost', paused && crashedPaused && toldPaused && /lost its WebGPU device/.test(textPaused), textPaused.slice(0, 220));
    check('loss while paused: the page did not fail', report.pageErrors.length === 0, report.pageErrors.slice(0, 3).join(' | '));
  }
  check('no request left this computer', report.offSiteRequests.length === 0, report.offSiteRequests.slice(0, 3).join(', '));

  // 3. A browser with no usable graphics adapter (Chrome started with --disable-gpu: WebGPU is offered, no adapter).
  if (!args.includes('--no-plain')) {
    const plain = await chromium.launch({ channel: 'chrome', headless: true, args: ['--disable-gpu'] });
    try {
      const plainPage = await (await plain.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
      const errors = [];
      plainPage.on('pageerror', (error) => errors.push(error.message));
      served.length = 0;
      await plainPage.goto(`${origin}/`);
      const status = plainPage.locator('.nedo-engine-status.unavailable');
      const told = await status.waitFor({ timeout: 60000 }).then(() => true, () => false);
      const text = told ? (await status.innerText()).replace(/\s+/g, ' ') : '';
      check('no WebGPU: Drape explains why it cannot', told && /Draping needs WebGPU, which this browser does not offer here/.test(text), text.slice(0, 200));
      const disabled = await plainPage.getByTitle('Space to simulate or pause NeDO').isDisabled();
      check('no WebGPU: Simulate is unavailable', disabled);
      await plainPage.locator('.workspace-rail button', { hasText: 'Guide' }).click();
      await plainPage.getByRole('button', { name: 'Open Sample dress example' }).click();
      const keep = plainPage.getByRole('button', { name: 'Keep the current avatar' });
      if (await keep.waitFor({ timeout: 2500 }).then(() => true, () => false)) await keep.click();
      const opened = await plainPage.locator('.workspace-toast').filter({ hasText: 'Opened the Sample dress' }).first().waitFor({ timeout: 30000 }).then(() => true, () => false);
      check('no WebGPU: the editor works (an example opens)', opened);
      await plainPage.screenshot({ path: path.join(out, 'no-webgpu.png') });
      const solver = served.filter((entry) => /\/assets\/(sim-library|sim-shaders)-|\.nedw$/.test(entry.url)).map((entry) => entry.url);
      check('no WebGPU: the solver and its weights are not downloaded', solver.length === 0, solver.join(', '));
      check('no WebGPU: the page did not fail', errors.length === 0, errors.slice(0, 3).join(' | '));
    } finally {
      await plain.close();
    }
  }
} finally {
  await browser.close();
  server.close();
  fs.writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
}
console.log(`check-engine: ${report.checks.length - failed}/${report.checks.length} checks passed; report and renders in .build-report/engine-check/.`);
process.exit(failed ? 1 : 0);
