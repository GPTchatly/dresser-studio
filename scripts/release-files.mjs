// ONLINE: which published file belongs to which part of the app. One definition, used
// by the build to write the service worker's list (vite.config.ts) and by the build check to count the budgets and
// to check that list (scripts/check-build.mjs).
//  closed:   the page a visitor gets when the site is closed to new visitors (index.html and the start-up script)
//  editor:   what a first visit loads: the closed page's files, the app (src/main.tsx) and the start-up files
//  fitting:  the fitting room (the cloth solver's library, shaders and weights)
//  pdf:      the first PDF import
//  examples: the bundled example projects
//  ondemand: everything else that is published (pdf.js's character maps, fonts and decoders): saved on first use
//  lang-<code>: (i18n) a language's page (<code>/index.html) and its catalog (src/i18n/messages/<code>.ts), saved when
//            that page asks; every language page loads the same files as index.html, so each has a closed page too
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PAGES, pageFile } from './site-pages.mjs';

export const SAVED_GROUPS = ['editor', 'fitting', 'pdf', 'examples'];
export const APP_MODULE = 'src/main.tsx';
const IGNORED = /^(\.vite\/|sw\.js$)/;

export const glob = (pattern) => new RegExp(`^${pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')}$`);
function walk(folder, base = folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(folder, entry.name);
    return entry.isDirectory() ? walk(full, base) : [path.relative(base, full).split(path.sep).join('/')];
  });
}

/** The published files of a build in `dist`, by group, with Vite's manifest and the budgets of limits/hobby.json. */
export function releaseFiles({ dist, manifest, budgets }) {
  const failures = [];
  const names = walk(dist).filter((name) => !IGNORED.test(name)).sort();
  const sizes = new Map(names.map((name) => [name, fs.statSync(path.join(dist, name)).size]));
  const byFile = new Map(Object.values(manifest).map((chunk) => [chunk.file, chunk]));
  const follow = (set, start) => {
    const queue = [...start];
    while (queue.length) {
      const chunk = byFile.get(queue.shift());
      if (!chunk) continue;
      for (const key of chunk.imports ?? []) { const file = manifest[key]?.file; if (file && !set.has(file)) { set.add(file); queue.push(file); } }
      for (const css of chunk.css ?? []) set.add(css);
    }
  };
  const matching = (patterns, label) => patterns.flatMap((pattern) => {
    const found = names.filter((name) => glob(pattern).test(name));
    if (!found.length) failures.push(`No published file matches the ${label} pattern ${pattern}.`);
    return found;
  });

  // The closed page: index.html and what it loads before the app. (i18n) Each published language page has its own.
  const closedPage = (page) => {
    const set = new Set([page]);
    for (const [, url] of fs.readFileSync(path.join(dist, page), 'utf8').matchAll(/(?:src|href)="\/?([^"]+)"/g)) { const name = url.replace(/^\.\//, ''); if (sizes.has(name)) set.add(name); }
    follow(set, [...set]);
    return set;
  };
  const pages = new Map(PAGES.map(pageFile).filter((page) => page === 'index.html' || sizes.has(page)).map((page) => [page, closedPage(page)]));
  const closed = pages.get('index.html');
  const entry = Object.values(manifest).find((chunk) => chunk.isEntry && chunk.src === 'index.html');
  if (!entry) failures.push('Vite\'s manifest names no entry for index.html.');
  else if (!closed.has(entry.file)) failures.push(`index.html does not load its entry ${entry.file}.`);

  // The editor: the closed page, the app the start-up script imports, and the files the app fetches at start.
  const editor = new Set(closed);
  const app = manifest[APP_MODULE];
  if (!app) failures.push(`The app (${APP_MODULE}) is not a chunk of its own; the closed page would download it.`);
  else {
    if (!entry?.dynamicImports?.includes(APP_MODULE)) failures.push(`The start-up script does not load the app (${APP_MODULE}) on demand.`);
    if (closed.has(app.file)) failures.push(`The closed page loads the app (${app.file}).`);
    editor.add(app.file);
    follow(editor, [app.file]);
  }
  for (const name of matching(budgets.firstVisit.startupFiles, 'start-up file')) editor.add(name);

  // The fitting room, the first PDF import and the examples.
  const fitting = new Set(matching(budgets.fittingRoom.files, 'fitting-room'));
  const pdf = new Set();
  const pdfChunk = manifest[budgets.pdfImport.chunk]?.file;
  if (!pdfChunk) failures.push(`The PDF reader is not a separate chunk (${budgets.pdfImport.chunk}); it must load only when a PDF is opened.`);
  else {
    if (editor.has(pdfChunk)) failures.push('The PDF reader is loaded on the first visit.');
    pdf.add(pdfChunk); follow(pdf, [pdfChunk]);
    for (const name of editor) pdf.delete(name);
  }
  for (const name of matching(budgets.pdfImport.files, 'PDF import')) pdf.add(name);
  const examples = new Set(matching(budgets.examples.files, 'example'));

  // (i18n) Each published language page, with its catalog and what that imports beyond the editor.
  const languages = {};
  for (const page of PAGES) {
    const file = pageFile(page);
    if (page.code === 'en' || !sizes.has(file)) continue;
    const group = new Set([file]);
    const catalog = manifest[`src/i18n/messages/${page.code}.ts`]?.file;
    if (catalog && editor.has(catalog)) failures.push(`The ${page.code} catalog (${catalog}) is loaded on the first visit.`);
    else if (catalog) { group.add(catalog); follow(group, [catalog]); for (const name of editor) group.delete(name); }
    languages[`lang-${page.code}`] = group;
  }

  const groups = { editor, fitting, pdf, examples, ...languages };
  const owner = new Map();
  for (const [group, set] of Object.entries(groups)) for (const name of set) {
    if (owner.has(name) && owner.get(name) !== group) failures.push(`${name} is in two groups: ${owner.get(name)} and ${group}.`);
    else owner.set(name, group);
  }
  const ondemand = new Set(names.filter((name) => !owner.has(name)));
  return { names, sizes, closed, pages, groups: { ...groups, ondemand }, entryFile: entry?.file ?? null, failures };
}

/** A release's identity: a hash of every published file's name and content, and of the headers the site is served with
 *  (`siteHeaders`). A saved page keeps the headers it was saved with, its Content-Security-Policy included, until a new
 *  release replaces it, so a change of headers alone must make a new release too (Stage 6 security scan, finding 3). */
export function releaseId(dist, names, headers = '') {
  const hash = crypto.createHash('sha256');
  hash.update(`headers\0${crypto.createHash('sha256').update(headers).digest('hex')}\n`);
  for (const name of [...names].sort()) hash.update(`${name}\0${crypto.createHash('sha256').update(fs.readFileSync(path.join(dist, name))).digest('hex')}\n`);
  return hash.digest('hex').slice(0, 16);
}

/** The headers part of a release's identity: vercel.json's "headers", as JSON. */
export function siteHeaders(root) {
  return JSON.stringify(JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')).headers ?? []);
}

/** The service worker's list: served path -> [group, stored size], index.html under "/index.html". */
export function workerFileList(result) {
  const list = {};
  for (const [group, set] of Object.entries(result.groups)) for (const name of [...set].sort()) list[`/${name}`] = [group, result.sizes.get(name)];
  return Object.fromEntries(Object.entries(list).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** The page names the size of each download that waits in Saver, so the button can state it before the worker runs. */
export const SIZES_META = 'dresser-download-sizes';
export const ASKED_GROUPS = ['fitting', 'pdf', 'examples'];
export function downloadSizes(result) {
  return Object.fromEntries(ASKED_GROUPS.map((group) => [group, [...result.groups[group]].reduce((sum, name) => sum + result.sizes.get(name), 0)]));
}
export function sizesTag(sizes) { return `<meta name="${SIZES_META}" content="${ASKED_GROUPS.map((group) => `${group}=${sizes[group]}`).join(';')}" />`; }
/** The sizes a page names, or null. */
export function readSizes(html) {
  const content = new RegExp(`<meta name="${SIZES_META}" content="([^"]*)" />`).exec(html)?.[1];
  if (content === undefined) return null;
  return Object.fromEntries(content.split(';').map((pair) => pair.split('=')).map(([group, bytes]) => [group, Number(bytes)]));
}

/** Writes the service worker for a build: the template with the release written in, after the pages' sizes (every page
 *  names the same ones). */
export function writeServiceWorker({ dist, manifest, budgets, template, headers = '' }) {
  const before = releaseFiles({ dist, manifest, budgets });
  if (before.failures.length) throw new Error(`The service worker cannot be written: ${before.failures.join(' ')}`);
  const tag = sizesTag(downloadSizes(before));
  for (const name of before.pages.keys()) {
    const page = path.join(dist, name), html = fs.readFileSync(page, 'utf8');
    if (readSizes(html)) fs.writeFileSync(page, html.replace(new RegExp(`<meta name="${SIZES_META}"[^>]*>`), () => tag));
    else if (html.split('</head>').length === 2) fs.writeFileSync(page, html.replace('</head>', () => `  ${tag}\n  </head>`));
    else throw new Error(`${name} has no single </head> for the download sizes.`);
  }
  const result = releaseFiles({ dist, manifest, budgets });
  const release = releaseId(dist, result.names, headers);
  const text = renderServiceWorker(template, { release, entry: `/${result.entryFile}`, files: workerFileList(result) });
  fs.writeFileSync(path.join(dist, 'sw.js'), text);
  return { release, result };
}

/** The template with the release written in (function replacers: no `$` pattern in the values is interpreted). */
export function renderServiceWorker(template, { release, entry, files }) {
  for (const marker of ['\'__DRESSER_RELEASE__\'', '\'__DRESSER_ENTRY__\'', '__DRESSER_FILES__']) if (template.split(marker).length !== 2) throw new Error(`The service worker template must hold ${marker} once.`);
  return template
    .replace('\'__DRESSER_RELEASE__\'', () => JSON.stringify(release))
    .replace('\'__DRESSER_ENTRY__\'', () => JSON.stringify(entry))
    .replace('__DRESSER_FILES__', () => JSON.stringify(files));
}

/** Reads the release, entry and list back from a published sw.js (for the build check). */
export function readServiceWorker(text) {
  const release = /^const RELEASE = ("[0-9a-f]{16}");$/m.exec(text), entry = /^const ENTRY = ("[^"\n]+");$/m.exec(text), files = /^const FILES = (\{.*\});$/m.exec(text);
  if (!release || !entry || !files) return null;
  return { release: JSON.parse(release[1]), entry: JSON.parse(entry[1]), files: JSON.parse(files[1]) };
}
