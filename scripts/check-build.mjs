// ONLINE: the build check. Runs after every production build and fails it when
//  - any published file is larger than the file cap, as stored;
//  - the first visit, the first PDF import, the fitting room (the cloth solver, Stage 2), the examples or the closed
//    page (Stage 5) needs more requests or bytes than limits/hobby.json allows;
//  - the service worker (Stage 5) is missing or does not list exactly this release's files by group;
//  - the bundle contains the local engine's address (/api/nedo) or the name of a secret;
//  - the engine identity's source hash (src/engine/engineSource.ts) is not that of the engine source built, or the
//    published weights are not the ones it records (Stage 6);
//  - anything would be published as a server function;
//  - the licences page, its licence texts or the privacy note (Stage 6) are missing, stale or incomplete;
//  - (i18n) a language page is missing or its head is not the one scripts/site-pages.mjs gives its language, or
//    robots.txt or sitemap.xml is not that script's (with SITE_ORIGIN blank: a page holds a canonical or language
//    link, or sitemap.xml is published).
// Writes .build-report/budget.json and moves Vite's manifest there, so that it is not published.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { engineSourceHash, recordedEngineSourceHash } from './engine-source-hash.mjs';
import { SIZES_META, downloadSizes, readServiceWorker, readSizes, releaseFiles, releaseId, siteHeaders, workerFileList } from './release-files.mjs';
import { COMPONENTS, LICENCES_PAGE, PRIVACY_PAGE, buildSnapshotUrl, noticeFiles } from './site-notices.mjs';
import { PAGES, SITE_ORIGIN, pageFile, pageHead, robotsTxt, sitemapXml } from './site-pages.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dist = path.join(root, 'dist');
const report = path.join(root, '.build-report');
const limits = JSON.parse(fs.readFileSync(path.join(root, 'limits/hobby.json'), 'utf8'));
const budgets = limits.budgets;
const failures = [];

// Names that must never reach the bundle: the usage reader's secrets (Stage 5) and private key markers.
export const SECRET_NAMES = ['VERCEL_TOKEN', 'VERCEL_API_TOKEN', 'USAGE_DEPLOY_KEY', 'SNAPSHOT_DEPLOY_KEY', 'PRIVATE KEY-----'];
// Stage 5: 127.0.0.1 is where the limits check serves its test snapshot (DRESSER_CHECK_SNAPSHOT_URL, vite.config.ts);
// a build made for that check can never pass this one, so it cannot be deployed.
// Stage 6: no VITE_ variable either; the build reads no .env file (vite.config.ts, envDir: false), and none may reach
// the bundle if that ever changes.
export const BANNED_STRINGS = ['/api/nedo', '127.0.0.1', 'VITE_', ...SECRET_NAMES];
const COMPRESSIBLE = /\.(html|js|mjs|css|json|svg|wasm|txt|map|xml)$/;

function walk(folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(path.join(folder, entry.name)) : [path.join(folder, entry.name)]);
}
const rel = (file) => path.relative(dist, file).split(path.sep).join('/');

if (!fs.existsSync(path.join(dist, 'index.html'))) { console.error('check-build: dist/index.html is missing; run the Vite build first.'); process.exit(1); }
fs.mkdirSync(report, { recursive: true });
const viteFolder = path.join(dist, '.vite');
const manifestFile = path.join(viteFolder, 'manifest.json');
if (fs.existsSync(manifestFile)) { fs.copyFileSync(manifestFile, path.join(report, 'manifest.json')); fs.rmSync(viteFolder, { recursive: true, force: true }); }
const manifest = JSON.parse(fs.readFileSync(path.join(report, 'manifest.json'), 'utf8'));

const files = walk(dist);
const sizes = new Map(files.map((file) => [rel(file), fs.statSync(file).size]));
const sent = new Map();
const bytesSent = (name) => {
  if (!sent.has(name)) {
    const raw = fs.readFileSync(path.join(dist, name));
    sent.set(name, COMPRESSIBLE.test(name) ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }).length : raw.length);
  }
  return sent.get(name);
};

// 1. The file cap, as stored (a client may refuse compression).
for (const [name, size] of sizes) if (size > budgets.maxFileBytes) failures.push(`${name} is ${size} bytes as stored; the cap is ${budgets.maxFileBytes}.`);

// 2. Banned strings in anything a browser can read.
for (const file of files) {
  if (!/\.(html|js|mjs|css|json|svg|txt|map|webmanifest|xml)$/.test(file)) continue;
  const text = fs.readFileSync(file, 'utf8');
  for (const banned of BANNED_STRINGS) if (text.includes(banned)) failures.push(`${rel(file)} contains "${banned}".`);
}

// 3. No server code: nothing under api/ in the project, and no functions in the output.
if (fs.existsSync(path.join(root, 'api'))) failures.push('The project has an api/ folder; the site has no server functions (plan 5.5).');
if (fs.existsSync(path.join(root, '.vercel', 'output', 'functions'))) failures.push('.vercel/output/functions exists; the site has no server functions.');

// 3b. The engine identity (threat T11): the source hash it carries must be that of the engine source being built.
const recordedSource = recordedEngineSourceHash(root), builtSource = engineSourceHash(root);
if (recordedSource !== builtSource) failures.push(`src/engine/engineSource.ts holds ${recordedSource ?? 'no hash'}, but the engine source hashes to ${builtSource}: run node scripts/engine-source-hash.mjs --write, then build again.`);

// 3c. (Stage 6, threat T6) The published weights are the ones the engine identity records.
const recordedWeights = /^export const WEIGHTS_SHA256 = '([0-9a-f]{64})';$/m.exec(fs.readFileSync(path.join(root, 'src/engine/identity.ts'), 'utf8'))?.[1];
const weightFiles = [...sizes.keys()].filter((name) => /^assets\/nedo-.*\.nedw$/.test(name));
if (!recordedWeights) failures.push('src/engine/identity.ts no longer records WEIGHTS_SHA256.');
else if (weightFiles.length !== 1) failures.push(`${weightFiles.length} weight files are published; the engine uses exactly one.`);
else {
  const digest = crypto.createHash('sha256').update(fs.readFileSync(path.join(dist, weightFiles[0]))).digest('hex');
  if (digest !== recordedWeights) failures.push(`${weightFiles[0]} has SHA-256 ${digest}; src/engine/identity.ts records ${recordedWeights}.`);
}

// 4. The parts of the app, one definition shared with the service worker's list (scripts/release-files.mjs).
const release = releaseFiles({ dist, manifest, budgets });
failures.push(...release.failures);
const total = (set) => [...set].reduce((sum, name) => sum + bytesSent(name), 0);

// 4. (Stage 5) The page names the sizes of the downloads that wait in Saver; they must be this release's. (i18n) Every
// page names them exactly once, in the same tag as index.html.
const namedSizes = readSizes(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'));
if (!sizes.has('sw.js') || readServiceWorker(fs.readFileSync(path.join(dist, 'sw.js'), 'utf8'))) {
  if (JSON.stringify(namedSizes) !== JSON.stringify(downloadSizes(release))) failures.push(`index.html names the download sizes ${JSON.stringify(namedSizes)}; the release's are ${JSON.stringify(downloadSizes(release))}.`);
  const sizesTags = (page) => fs.readFileSync(path.join(dist, page), 'utf8').match(new RegExp(`<meta name="${SIZES_META}"[^>]*>`, 'g')) ?? [];
  const rootTags = sizesTags('index.html');
  for (const page of release.pages.keys()) {
    const tags = sizesTags(page);
    if (tags.length !== 1 || tags[0] !== rootTags[0]) failures.push(`${page} must name the download sizes once, in the same tag as index.html; it has ${JSON.stringify(tags)}.`);
  }
}

// 4a. The closed page (Stage 5): what a new visitor downloads while the site is closed to new visitors. (i18n) Each
// language page is a closed page too, with the same budget.
const closedBytes = total(release.closed);
if (closedBytes > budgets.closedPage.maxBytes) failures.push(`The closed page sends ${closedBytes} bytes; the budget is ${budgets.closedPage.maxBytes}.`);
for (const [page, set] of release.pages) if (page !== 'index.html' && total(set) > budgets.closedPage.maxBytes) failures.push(`The closed page ${page} sends ${total(set)} bytes; the budget is ${budgets.closedPage.maxBytes}.`);

// 4b. First visit: index.html, the start-up script, the app it loads, the files the app fetches at start, and the
// service worker's own script.
const first = new Set(release.groups.editor);
if (sizes.has('sw.js')) first.add('sw.js');
const firstBytes = total(first);
if (first.size > budgets.firstVisit.maxRequests) failures.push(`The first visit needs ${first.size} requests; the budget is ${budgets.firstVisit.maxRequests}.`);
if (firstBytes > budgets.firstVisit.maxBytes) failures.push(`The first visit sends ${firstBytes} bytes; the budget is ${budgets.firstVisit.maxBytes}.`);

// 5. First PDF import: pdf.js's chunk, what it imports that the first visit did not load, and the worker parts.
const pdf = release.groups.pdf;
const pdfBytes = total(pdf);
if (pdf.size > budgets.pdfImport.maxExtraRequests) failures.push(`The first PDF import needs ${pdf.size} more requests; the budget is ${budgets.pdfImport.maxExtraRequests}.`);
if (pdfBytes > budgets.pdfImport.maxExtraBytes) failures.push(`The first PDF import sends ${pdfBytes} more bytes; the budget is ${budgets.pdfImport.maxExtraBytes}.`);

// 6. The fitting room (Stage 2): the solver's library, shaders and weights, loaded by the sim worker on the first
// drape. Every sim-* script must be either the worker entry (first visit) or part of the fitting room.
const room = release.groups.fitting;
for (const name of room) if (first.has(name)) failures.push(`${name} belongs to the fitting room but loads on the first visit.`);
for (const name of sizes.keys()) if (/^assets\/sim-.*\.js$/.test(name) && !room.has(name) && !first.has(name)) failures.push(`${name} is a sim worker script counted in no budget.`);
const roomBytes = total(room);
if (room.size > budgets.fittingRoom.maxExtraRequests) failures.push(`The fitting room needs ${room.size} more requests; the budget is ${budgets.fittingRoom.maxExtraRequests}.`);
if (roomBytes > budgets.fittingRoom.maxExtraBytes) failures.push(`The fitting room sends ${roomBytes} more bytes; the budget is ${budgets.fittingRoom.maxExtraBytes}.`);

// 6b. The examples (Stage 5): loaded when one is opened; in Saver they wait behind a button.
const examples = release.groups.examples;
const exampleBytes = total(examples);
if (examples.size > budgets.examples.maxExtraRequests) failures.push(`The examples need ${examples.size} requests; the budget is ${budgets.examples.maxExtraRequests}.`);
if (exampleBytes > budgets.examples.maxExtraBytes) failures.push(`The examples send ${exampleBytes} bytes; the budget is ${budgets.examples.maxExtraBytes}.`);

// 7. The service worker (Stage 5, threat T7): published, and listing exactly this release's files by group, with this
// release's identity and start-up script. The release that removes the worker (DRESSER_UNREGISTER_WORKER=1) is reported.
let worker = 'missing';
if (!sizes.has('sw.js')) failures.push('dist/sw.js is missing: the service worker was not published.');
else {
  const text = fs.readFileSync(path.join(dist, 'sw.js'), 'utf8');
  const published = readServiceWorker(text);
  if (!published && /self\.registration\.unregister\(\)/.test(text)) {
    worker = 'unregistering';
    // Its pages must register nothing: a page that registered the unregistering worker would reload for ever.
    const registering = [...sizes.keys()].filter((name) => name !== 'sw.js' && name.endsWith('.js') && fs.readFileSync(path.join(dist, name), 'utf8').includes('/sw.js'));
    if (registering.length) failures.push(`dist/sw.js removes the worker, but ${registering.join(', ')} still register${registering.length === 1 ? 's' : ''} one: build it with DRESSER_UNREGISTER_WORKER=1.`);
  }
  else if (!published) failures.push('dist/sw.js is not the release worker: its release, start-up script or file list cannot be read.');
  else {
    worker = published.release;
    const expected = { release: releaseId(dist, release.names, siteHeaders(root)), entry: `/${release.entryFile}`, files: workerFileList(release) };
    if (published.release !== expected.release) failures.push(`dist/sw.js names release ${published.release}; the published files make ${expected.release}.`);
    if (published.entry !== expected.entry) failures.push(`dist/sw.js names the start-up script ${published.entry}; index.html loads ${expected.entry}.`);
    if (JSON.stringify(published.files) !== JSON.stringify(expected.files)) failures.push('dist/sw.js does not list exactly the published files by group.');
  }
}

// 8. (Stage 6) The licences page, the licence texts and the privacy note: published, every link of theirs to this site
// resolving, each text byte for byte what the build was given, every runtime dependency named, and the privacy note
// naming the snapshot address the build was made with (scripts/site-notices.mjs).
const notices = noticeFiles(root, buildSnapshotUrl(root));
for (const [name, bytes] of notices) {
  if (!sizes.has(name)) { failures.push(`${name} is not published.`); continue; }
  if (!fs.readFileSync(path.join(dist, name)).equals(bytes)) failures.push(`${name} is not what scripts/site-notices.mjs makes from the installed packages.`);
}
for (const page of [LICENCES_PAGE, PRIVACY_PAGE]) if (sizes.has(page)) {
  for (const [, href] of fs.readFileSync(path.join(dist, page), 'utf8').matchAll(/href="\/([^"]*)"/g)) if (href !== '' && !sizes.has(href)) failures.push(`${page} links to /${href}, which is not published.`);
}
const named = new Set(COMPONENTS.map((component) => component.version));
for (const dependency of Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).dependencies)) {
  if (!named.has(`node_modules/${dependency}/package.json`)) failures.push(`The runtime dependency ${dependency} is not on the licences page (scripts/site-notices.mjs).`);
}

// 9. (i18n) The pages as published, checked against scripts/site-pages.mjs's rows (never by localizing a page again):
// each one's lang, title, description, keywords, canonical link, favicon and loading text as the generator gives its
// language, exactly its 12 language links, and the same scripts, module preloads and styles as index.html. robots.txt
// and sitemap.xml are what the generator writes. With SITE_ORIGIN blank, no page holds a canonical or language link
// and sitemap.xml is not published.
const loads = (html) => html.match(/<script\b[^>]*>|<link rel="(?:modulepreload|stylesheet)"[^>]*>/g) ?? [];
const rootLoads = loads(fs.readFileSync(path.join(dist, 'index.html'), 'utf8'));
const ONE = { lang: /<html\b/g, title: /<title\b/g, description: /<meta name="description"/g, keywords: /<meta name="keywords"/g, favicon: /<link rel="icon"/g };
if (SITE_ORIGIN) ONE.canonical = /<link rel="canonical"/g;
for (const page of PAGES) {
  const name = pageFile(page);
  if (!sizes.has(name)) { failures.push(`${name} (the ${page.code} page) is not published.`); continue; }
  const html = fs.readFileSync(path.join(dist, name), 'utf8'), head = pageHead(page.code);
  for (const [part, pattern] of Object.entries(ONE)) if ((html.match(pattern) ?? []).length !== 1 || !html.includes(head[part])) failures.push(`${name} must hold one ${part}: ${head[part]}`);
  if (!SITE_ORIGIN && /<link rel="canonical"/.test(html)) failures.push(`${name} holds a canonical link, but SITE_ORIGIN is blank.`);
  if (JSON.stringify(html.match(/<link rel="alternate"[^>]*>/g) ?? []) !== JSON.stringify(head.alternates)) failures.push(`${name} does not hold exactly the ${head.alternates.length} language links of scripts/site-pages.mjs.`);
  if (!html.includes(head.loading)) failures.push(`${name} does not show its loading text: ${head.loading}`);
  if (JSON.stringify(loads(html)) !== JSON.stringify(rootLoads)) failures.push(`${name} does not load the same scripts, module preloads and styles as index.html.`);
}
for (const [name, text] of [['robots.txt', robotsTxt()], ...(SITE_ORIGIN ? [['sitemap.xml', sitemapXml()]] : [])]) {
  if (!sizes.has(name)) failures.push(`${name} is not published.`);
  else if (fs.readFileSync(path.join(dist, name), 'utf8') !== text) failures.push(`${name} is not what scripts/site-pages.mjs writes.`);
}
if (!SITE_ORIGIN && sizes.has('sitemap.xml')) failures.push('sitemap.xml is published, but SITE_ORIGIN is blank.');

const largest = [...sizes].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, size]) => ({ name, size }));
const summary = {
  checkedAt: new Date().toISOString(),
  publishedFiles: sizes.size,
  publishedBytes: [...sizes.values()].reduce((a, b) => a + b, 0),
  largest,
  firstVisit: { requests: first.size, bytes: firstBytes, files: [...first].sort() },
  pdfImport: { requests: pdf.size, bytes: pdfBytes, files: [...pdf].sort() },
  fittingRoom: { requests: room.size, bytes: roomBytes, files: [...room].sort() },
  examples: { requests: examples.size, bytes: exampleBytes, files: [...examples].sort() },
  closedPage: { requests: release.closed.size, bytes: closedBytes, files: [...release.closed].sort() },
  serviceWorker: worker,
  failures,
};
fs.writeFileSync(path.join(report, 'budget.json'), `${JSON.stringify(summary, null, 2)}\n`);
console.log(`check-build: ${sizes.size} files; largest ${largest[0].name} ${largest[0].size} B; first visit ${first.size} requests, ${(firstBytes / 1e6).toFixed(2)} MB sent; first PDF import +${pdf.size} requests, +${(pdfBytes / 1e6).toFixed(2)} MB; fitting room +${room.size} requests, +${(roomBytes / 1e6).toFixed(2)} MB; closed page ${release.closed.size} requests, ${(closedBytes / 1e3).toFixed(1)} kB; service worker ${worker}.`);
if (failures.length) { for (const failure of failures) console.error(`check-build: ${failure}`); process.exit(1); }
