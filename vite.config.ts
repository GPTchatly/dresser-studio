import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { siteHeaders, writeServiceWorker } from './scripts/release-files.mjs';
import { buildSnapshotUrl, noticeFiles } from './scripts/site-notices.mjs';
import { PAGES, SITE_ORIGIN, localizePage, pageFile, robotsTxt, sitemapXml } from './scripts/site-pages.mjs';

const root = path.dirname(fileURLToPath(import.meta.url));

// ONLINE: no published file may be larger than 600 KB as stored. Files above it are
// published as gzip parts of at most 512 KiB that the app joins and unpacks (src/assets/registry.ts).
const PART_BYTES = 512 * 1024;
const PACKS = {
  model: 'assets/models/makehuman-female.json',
  pdfWorker: 'node_modules/pdfjs-dist/build/pdf.worker.min.mjs',
} as const;
const PDFJS_VERSION = (JSON.parse(fs.readFileSync(path.join(root, 'node_modules/pdfjs-dist/package.json'), 'utf8')) as { version: string }).version;
// pdf.js reads these by name, so they cannot be content-hashed; the folder carries the version instead.
const PDFJS_DIR = `pdfjs-${PDFJS_VERSION}`;
// Only image decoders and colour conversion are needed by the document importer.
const PDFJS_ASSETS: Record<string, RegExp> = {
  cmaps: /\.bcmap$/, standard_fonts: /\.(pfb|ttf)$/,
  wasm: /^(?:(?:jbig2|openjpeg)\.wasm|(?:jbig2|openjpeg)_nowasm_fallback\.js|qcms_bg\.wasm)$/,
};

interface PackedFile { fileName: string; source: Buffer }
function packAll(): { urls: Record<keyof typeof PACKS, string[]>; files: PackedFile[] } {
  const urls = {} as Record<keyof typeof PACKS, string[]>, files: PackedFile[] = [];
  for (const [key, file] of Object.entries(PACKS) as [keyof typeof PACKS, string][]) {
    const gz = zlib.gzipSync(fs.readFileSync(path.join(root, file)), { level: 9 });
    const hash = crypto.createHash('sha256').update(gz).digest('hex').slice(0, 10);
    const stem = path.basename(file).replace(/(\.min)?\.(json|mjs)$/, '');
    urls[key] = [];
    for (let at = 0, part = 0; at < gz.length; at += PART_BYTES, part++) {
      const fileName = `assets/${stem}-${hash}.part${part}.bin`;
      files.push({ fileName, source: gz.subarray(at, at + PART_BYTES) });
      urls[key].push(`/${fileName}`);
    }
  }
  return { urls, files };
}
function pdfjsFiles(): { fileName: string; from: string }[] {
  return Object.entries(PDFJS_ASSETS).flatMap(([folder, pattern]) => fs.readdirSync(path.join(root, 'node_modules/pdfjs-dist', folder))
    .filter((name) => pattern.test(name))
    .map((name) => ({ fileName: `${PDFJS_DIR}/${folder}/${name}`, from: path.join(root, 'node_modules/pdfjs-dist', folder, name) })));
}

function dresserAssets(): Plugin {
  const id = 'virtual:dresser-packed', resolved = `\0${id}`;
  let packed: ReturnType<typeof packAll> | null = null;
  let building = false;
  return {
    name: 'dresser-online-assets',
    configResolved(config) { building = config.command === 'build'; },
    resolveId(source) { return source === id ? resolved : null; },
    load(loadId) {
      if (loadId !== resolved) return null;
      packed ??= packAll();
      if (building) for (const file of packed.files) this.emitFile({ type: 'asset', fileName: file.fileName, source: file.source });
      const dev = (url: string) => building ? url : `/@dresser-packed${url}`;
      return `export const PACKED = ${JSON.stringify({ model: packed.urls.model.map(dev), pdfWorker: packed.urls.pdfWorker.map(dev) })};\n`
        + `export const PDFJS_ASSET_BASE = ${JSON.stringify(`/${PDFJS_DIR}/`)};\n`;
    },
    generateBundle() {
      for (const file of pdfjsFiles()) this.emitFile({ type: 'asset', fileName: file.fileName, source: fs.readFileSync(file.from) });
    },
    configureServer(server) {
      // Development only: serves exactly the listed files, nothing else under these prefixes.
      server.middlewares.use((request, response, next) => {
        const url = (request.url ?? '').split('?')[0];
        packed ??= packAll();
        const part = url.startsWith('/@dresser-packed/') ? packed.files.find((file) => `/@dresser-packed/${file.fileName}` === url) : undefined;
        const pdf = url.startsWith(`/${PDFJS_DIR}/`) ? pdfjsFiles().find((file) => `/${file.fileName}` === url) : undefined;
        if (!part && !pdf) { next(); return; }
        response.setHeader('Content-Type', 'application/octet-stream');
        response.end(part ? part.source : fs.readFileSync(pdf!.from));
      });
    },
  };
}

// ONLINE, Stage 2 (vendor/nedo-web-sim/PATCHES.md, "Build-time substitution"): the library's weights module
// addresses all six upstream weight files, which would publish files that are not vendored (one is 1.8 MB).
// Dresser passes its own verified weights to createWorld, so that module resolves to a stand-in whose loaders refuse.
function explicitWeights(): Plugin {
  const real = path.join(root, 'vendor/nedo-web-sim/src/weights/index.ts'), standIn = path.join(root, 'src/engine/explicitWeights.ts');
  return {
    name: 'dresser-online-explicit-weights',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || !/(^|\/)weights\/index(\.ts)?$/.test(source)) return null;
      const found = await this.resolve(source, importer, { ...options, skipSelf: true });
      return found && path.normalize(found.id) === real ? standIn : null;
    },
  };
}

// ONLINE, Stage 5 (plan 5.2, threat T7): publishes /sw.js, the service worker template (src/sw/serviceWorker.js) with
// the release written in: every published file by group (scripts/release-files.mjs, which the build check reuses).
// DRESSER_UNREGISTER_WORKER=1 publishes the worker that removes itself instead, and pages that register none.
function dresserServiceWorker(): Plugin {
  const unregister = process.env.DRESSER_UNREGISTER_WORKER === '1';
  // The limits check (scripts/check-limits.mjs) builds copies that read a test snapshot on this computer. Only such an
  // address is accepted, and check-build refuses any build that holds 127.0.0.1, so such a copy is never deployed.
  const checkSnapshot = process.env.DRESSER_CHECK_SNAPSHOT_URL;
  if (checkSnapshot !== undefined && !/^http:\/\/127\.0\.0\.1:\d{2,5}\/usage\.json$/.test(checkSnapshot)) throw new Error('DRESSER_CHECK_SNAPSHOT_URL must be http://127.0.0.1:<port>/usage.json.');
  let outDir = path.join(root, 'dist'), written = false;
  return {
    name: 'dresser-online-service-worker',
    apply: 'build',
    // Before the TypeScript transform, so the swaps below see the source as written.
    enforce: 'pre',
    configResolved(config) { outDir = path.resolve(config.root, config.build.outDir); },
    transform(code, id) {
      const file = id.replace(/\\/g, '/');
      const swap = (from: string, to: string) => {
        if (code.split(from).length !== 2) throw new Error(`${file} no longer holds "${from}".`);
        return code.replace(from, () => to);
      };
      if (unregister && file.endsWith('/src/boot/workerMode.ts')) return swap('export const REGISTER_WORKER = true;', 'export const REGISTER_WORKER = false;');
      if (checkSnapshot && file.endsWith('/src/boot/siteConfig.ts')) {
        // whatever address is set (null until the snapshot is published), the check build reads the test one
        const set = /^export const SNAPSHOT_URL: string \| null = (?:null|'[^'\n]*'|"[^"\n]*");$/m.exec(code);
        if (!set) throw new Error(`${file} no longer sets SNAPSHOT_URL to null or one quoted address.`);
        return swap(set[0], `export const SNAPSHOT_URL: string | null = ${JSON.stringify(checkSnapshot)};`);
      }
      return null;
    },
    // closeBundle also runs after a failed build; the worker is written only once the bundle has been.
    writeBundle() { written = true; },
    closeBundle() {
      if (!written) return;
      if (unregister) { fs.copyFileSync(path.join(root, 'src/sw/unregisterWorker.js'), path.join(outDir, 'sw.js')); return; }
      const manifest = JSON.parse(fs.readFileSync(path.join(outDir, '.vite/manifest.json'), 'utf8'));
      const { budgets } = JSON.parse(fs.readFileSync(path.join(root, 'limits/hobby.json'), 'utf8'));
      writeServiceWorker({ dist: outDir, manifest, budgets, template: fs.readFileSync(path.join(root, 'src/sw/serviceWorker.js'), 'utf8'), headers: siteHeaders(root) });
    },
  };
}

// ONLINE, Stage 6: the licences page with the licence texts it links to, and the privacy note, which names the one
// request outside the site: the snapshot address the build's start-up code reads (scripts/site-notices.mjs).
function dresserNotices(): Plugin {
  return {
    name: 'dresser-online-notices',
    apply: 'build',
    generateBundle() {
      for (const [fileName, source] of noticeFiles(root, buildSnapshotUrl(root))) this.emitFile({ type: 'asset', fileName, source });
    },
  };
}

// NEW (i18n, plan M1): the language pages (scripts/site-pages.mjs). The build gives the page Vite made its English head
// and publishes a copy for each other language at /<code>/index.html, with robots.txt, and sitemap.xml when SITE_ORIGIN
// names the site's address. Every copy is
// made from the page as Vite built it. enforce 'post' runs generateBundle after Vite's own page step, so it sees the
// finished index.html; dresserServiceWorker lists the published files later, in closeBundle (check-build fails if its
// list misses a page). In development the root page gets the same English head and /<code>/ is answered with its page.
function dresserPages(): Plugin {
  return {
    name: 'dresser-online-pages',
    enforce: 'post',
    transformIndexHtml: {
      order: 'pre',
      handler(html, context) {
        const page = PAGES.find((row) => `/${pageFile(row)}` === context.path);
        return context.server && page ? localizePage(html, page.code) : html;
      },
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const page = PAGES.find((row) => row.code !== 'en' && row.path === (request.url ?? '').split('?')[0]);
        if (!page) { next(); return; }
        server.transformIndexHtml(`/${pageFile(page)}`, fs.readFileSync(path.join(root, 'index.html'), 'utf8'), request.originalUrl).then((html) => {
          response.setHeader('Content-Type', 'text/html; charset=utf-8');
          response.end(html);
        }, next);
      });
    },
    generateBundle(_options, bundle) {
      const built = bundle['index.html'];
      if (built?.type !== 'asset' || typeof built.source !== 'string') throw new Error('The build has no index.html to give its language head.');
      const html = built.source;
      built.source = localizePage(html, 'en');
      for (const page of PAGES) if (page.code !== 'en') this.emitFile({ type: 'asset', fileName: pageFile(page), source: localizePage(html, page.code) });
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robotsTxt() });
      if (SITE_ORIGIN) this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemapXml() });
    },
  };
}

// ONLINE, Stage 2: the sim worker's files are named sim-*, so the build check can tell its start-up part (the worker
// entry, loaded with the editor for the health check) from the fitting room (the library, loaded on the first drape).
// The library's code and its WGSL shaders are split into parts under the 600 KB file cap.
const SIM_PART_BYTES = 480 * 1024;

export default defineConfig({
  base: '/',
  // ONLINE, Stage 6 (security scan, finding 2): the build reads no .env file. The project folder may hold one that is
  // not this site's; the app needs none (its build settings come from DRESSER_* variables of the process itself).
  envDir: false,
  plugins: [explicitWeights(), dresserAssets(), react(), tailwindcss(), dresserNotices(), dresserPages(), dresserServiceWorker()],
  worker: {
    format: 'es',
    plugins: () => [explicitWeights()],
    rolldownOptions: {
      output: {
        entryFileNames: 'assets/sim-worker-[hash].js',
        chunkFileNames: 'assets/sim-[name]-[hash].js',
        codeSplitting: {
          groups: [
            { name: 'shaders', test: /\.wgsl(\?raw)?$/, priority: 2, maxSize: SIM_PART_BYTES },
            // One part while it fits (about 400 KB in Stage 2): every part is one more request of the fitting room.
            { name: 'library', test: /[\\/](vendor[\\/]nedo-web-sim[\\/]|src[\\/]engine[\\/]explicitWeights\.ts$)/, priority: 1 },
          ],
        },
      },
    },
  },
  build: {
    target: 'es2023',
    manifest: true,
    sourcemap: false,
    chunkSizeWarningLimit: 600,
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      output: {
        // ONLINE: chunks stay under the 600 KB file cap. pdf.js and src/import/pdf.ts stay out of every group,
        // so they keep their own chunk that loads only when a PDF is opened. Stage 5: the start-up code (src/boot/)
        // and the app's entry (src/main.tsx, which the start-up code imports on demand) stay out of the app's chunks
        // too, so the closed page downloads none of the app; Vite's preload helper, which both use, gets a chunk of
        // its own (about 2 KB). The start-up code has a group of its own, above the app's: the app imports its stores
        // (allowance, notices), and a group takes in what its modules import, so without it the start-up code would
        // land in an app chunk. The entry itself (boot.ts) stays out of every group, so it remains index.html's entry.
        // NEW (i18n): the catalogs of src/i18n/messages/ but English stay out of the app's group, so each is a chunk of its
        // own that only its language's page loads (and that page's group saves). English is part of the app. The start-up
        // strings (src/boot/messages.ts) take src/i18n/core.ts and the locale table into the start-up group with them.
        codeSplitting: {
          groups: [
            { name: 'boot', test: /[\\/]src[\\/]boot[\\/](?!boot\.ts$)/, priority: 6 },
            { name: 'preload', test: /vite[\\/]preload-helper/, priority: 5 },
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 4 },
            { name: 'three', test: /node_modules[\\/]three[\\/]/, priority: 3, maxSize: 480 * 1024 },
            { name: 'icons', test: /node_modules[\\/]lucide-react[\\/]/, priority: 2 },
            { name: 'app', test: (id: string) => /[\\/]src[\\/]/.test(id) && !/[\\/]src[\\/](import[\\/]pdf\.ts$|boot[\\/]|main\.tsx$|i18n[\\/]messages[\\/](?!en\.ts$))/.test(id), priority: 1, maxSize: 420 * 1024 },
          ],
        },
      },
    },
  },
  server: { host: '127.0.0.1', port: 4176, strictPort: true },
  preview: { host: '127.0.0.1', port: 4176, strictPort: true },
});
