// ONLINE: builds the offline laptop page with every patch on, for "the Stage 0 pass mark still
// holds on the laptop with every patch on". It is one self-contained HTML file that works from file:// with no network:
// .build-report/laptop/dresser-online-laptop-patched.html. The page drapes the scene through src/engine (see
// scripts/laptop-page/entry.ts). The default scene is the Sample dress as the editor sends it, which check:parity saves.
// With --run it opens the page from disk in Chrome, in a throwaway profile that refuses every non-file request,
// starts it, and prints the report.
// Stage 4: with --walk, the page is .build-report/laptop/dresser-online-laptop-walk.html instead. It carries the Sample
// dress (examples/sample-dress) as the editor prepares it at --quality (default balanced, the editor's default) and the
// editor's walk for it, both made by the editor's own code in the test build (as scripts/check-walk.mjs makes them).
// The page drapes the dress, then records the walk twice and times it. Needs npm run build:tests first.
// Usage: node scripts/build-laptop-page.mjs [--scene path/to/scene.json | --walk [--quality balanced|precise]] [--run]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const pageDir = path.join(root, 'scripts/laptop-page');
const outDir = path.join(root, '.build-report/laptop/build');
const args = process.argv.slice(2);
const walkMode = args.includes('--walk');
const target = path.join(root, `.build-report/laptop/dresser-online-laptop-${walkMode ? 'walk' : 'patched'}.html`);
const option = (name) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : undefined; };
let sceneText, sceneLabel, walkText = 'null';
if (walkMode) {
  if (option('--scene')) throw new Error('--walk makes its own scene; leave out --scene');
  const quality = option('--quality') ?? 'balanced';
  if (!['preview', 'balanced', 'precise'].includes(quality)) throw new Error('--quality must be preview, balanced or precise.');
  const { makeNedoFixture } = await import('../tests/nedo-fixtures.mjs');   // also registers the test build's loader
  const built = (file) => import(`../.test-build/src/${file}.js`);
  const mannequin = await built('mannequin/mannequin'), motion = await built('motion/motion'), { encodeBase64 } = await built('physics/nedoProtocol');
  const rig = mannequin.parseMannequinRig(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female-rig.json'), 'utf8')));
  const { prepared, geometry } = await makeNedoFixture('sewn', quality);
  const fitted = mannequin.fitMannequinRig(rig, geometry), clip = motion.createMotionClip('walk', fitted, { trousers: false }), sampled = motion.sampleMotion(fitted, clip);
  geometry.dispose();
  sceneText = JSON.stringify(prepared.scene);
  walkText = JSON.stringify({ clipStartStep: Math.round(clip.start / motion.MOTION_STEP_SECONDS), request: { boneCount: sampled.boneCount, steps: sampled.steps,
    matrices: encodeBase64(sampled.matrices), skinIndices: encodeBase64(rig.skinIndices), skinWeights: encodeBase64(rig.skinWeights) } });
  sceneLabel = `the Sample dress at ${quality} and its walk (${sampled.steps} steps)`;
} else {
  const scenePath = option('--scene') ? path.resolve(option('--scene')) : path.join(root, '.build-report/parity/dress-classic.scene.json');
  if (!fs.existsSync(scenePath)) throw new Error(`no scene at ${scenePath}: run check:parity on the dress first, or pass --scene`);
  sceneText = fs.readFileSync(scenePath, 'utf8');
  sceneLabel = `scene ${path.relative(root, scenePath)}`;
}

// The library's own weights module would publish every upstream weight file; the site replaces it (vite.config.ts).
const real = path.join(root, 'vendor/nedo-web-sim/src/weights/index.ts'), standIn = path.join(root, 'src/engine/explicitWeights.ts');
const explicitWeights = {
  name: 'dresser-online-explicit-weights', enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!importer || !/(^|\/)weights\/index(\.ts)?$/.test(source)) return null;
    const found = await this.resolve(source, importer, { ...options, skipSelf: true });
    return found && path.normalize(found.id) === real ? standIn : null;
  },
};
await build({
  configFile: false, root: pageDir, logLevel: 'warn', plugins: [explicitWeights],
  // Every asset inline: the solver's weights become a data: URL, which the engine fetches and checks as usual.
  build: { outDir, emptyOutDir: true, modulePreload: false, assetsInlineLimit: 64 * 1024 * 1024, target: 'es2023',
    chunkSizeWarningLimit: 8 * 1024, rolldownOptions: { input: path.join(pageDir, 'page.html'), output: { codeSplitting: false } } },
});
const assets = fs.readdirSync(path.join(outDir, 'assets'));
const scripts = assets.filter((name) => name.endsWith('.js'));
if (scripts.length !== 1 || assets.length !== 1) throw new Error(`expected one script and nothing else, got ${assets.join(', ')}`);
const code = fs.readFileSync(path.join(outDir, 'assets', scripts[0]), 'utf8').replace(/<\/script/gi, '<\\/script');
if (!code.includes('data:application/octet-stream;base64,')) throw new Error('the weights were not inlined');
const scene = sceneText.replace(/<\//g, '<\\/'), walk = walkText.replace(/<\//g, '<\\/');
let html = fs.readFileSync(path.join(outDir, 'page.html'), 'utf8');
html = html.replace(/<script type="module"[^>]*src="[^"]+"><\/script>/, () => `<script type="module">${code}</script>`).replace('__SCENE__', () => scene).replace('__WALK__', () => walk);
if (/(src|href)="[^"#]/.test(html.replace(/<script type="module">[\s\S]*?<\/script>/, ''))) throw new Error('the page still refers to another file');
fs.writeFileSync(target, html);
console.log(`${path.relative(root, target)}: ${(html.length / 1e6).toFixed(2)} MB, ${sceneLabel}`);

if (args.includes('--run')) {
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu', '--enable-features=WebGPU', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
  try {
    const context = await browser.newContext();
    const refused = [];
    await context.route('**/*', (route) => { const url = route.request().url(); if (url.startsWith('file:')) return route.continue(); refused.push(url); return route.abort(); });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(pathToFileURL(target).href);
    await page.click('#start');
    await page.waitForSelector('#result:not([hidden])', { timeout: 900_000 });
    const { trace, ...report } = JSON.parse(await page.inputValue('#result'));
    console.log(await page.textContent('#status'));
    console.log(JSON.stringify(report));
    console.log(`trace points: ${trace?.length ?? 0}; page errors: ${errors.length ? errors.join(' | ') : 'none'}; requests other than the file: ${refused.length ? refused.join(', ') : 'none'}`);
    if (report.error || errors.length || refused.length) process.exitCode = 1;
  } finally { await browser.close(); }
}
