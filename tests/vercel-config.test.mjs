// ONLINE: The site has no server functions; if one is ever added,
// it must be capped at maxDuration 60 in vercel.json and must not set its own duration in code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, sourceToRegExp } from '../scripts/serve-dist.mjs';
import { PAGES } from '../scripts/site-pages.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));
const walk = (dir) => fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]) : [];

/** src/boot/siteConfig.ts's SNAPSHOT_URL: null until the usage snapshot is published, then its one address, which the
 *  page may also reach (tests/site-limits.test.mjs checks the same agreement against the built module). */
const SNAPSHOT_URL = (() => {
  const source = fs.readFileSync(path.join(root, 'src/boot/siteConfig.ts'), 'utf8');
  const set = /^export const SNAPSHOT_URL: string \| null = (null|'[^'\n]*'|"[^"\n]*");$/m.exec(source);
  if (!set) throw new Error('src/boot/siteConfig.ts no longer sets SNAPSHOT_URL to null or one quoted address.');
  return set[1] === 'null' ? null : set[1].slice(1, -1);
})();

export const EXPECTED_CSP = [
  "default-src 'none'", "script-src 'self' 'wasm-unsafe-eval'", "style-src 'self'", "style-src-attr 'unsafe-inline'",
  "img-src 'self' blob: data:", "media-src 'self' blob:", "font-src 'self'", `connect-src 'self' blob: data:${SNAPSHOT_URL ? ` ${SNAPSHOT_URL}` : ''}`,
  "worker-src 'self' blob:", "manifest-src 'self'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'", "object-src 'none'",
].join('; ');
export const EXPECTED_SECURITY_HEADERS = {
  'Content-Security-Policy': EXPECTED_CSP,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Strict-Transport-Security': 'max-age=63072000',
};

test('nothing under api/ means no functions entry in vercel.json', () => {
  const functionFiles = walk(path.join(root, 'api'));
  if (!functionFiles.length) { assert.equal('functions' in config, false, 'With no function, vercel.json must hold no functions entry (a pattern that matches nothing fails the build).'); return; }
  // Kept for a function added later: every file is covered, by maxDuration exactly 60, and sets nothing in code.
  assert.ok(config.functions && typeof config.functions === 'object', 'Functions exist, so vercel.json must cap them.');
  for (const file of functionFiles) {
    const name = path.relative(root, file).split(path.sep).join('/');
    const entries = Object.entries(config.functions).filter(([pattern]) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*\/?/g, '(.*/)?').replace(/\*/g, '[^/]*')}$`).test(name));
    assert.ok(entries.length, `${name} is not covered by a functions entry.`);
    for (const [, entry] of entries) assert.equal(entry.maxDuration, 60, `${name} must have maxDuration 60.`);
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /maxDuration/, `${name} must not set its own maxDuration (it would override vercel.json).`);
  }
});

test('the site has no server-side routes, schedules or middleware', () => {
  for (const key of ['rewrites', 'redirects', 'crons', 'routes', 'functions']) assert.equal(key in config, false, `vercel.json must not hold ${key}.`);
  for (const name of ['middleware.ts', 'middleware.js', 'proxy.ts', 'proxy.js']) assert.equal(fs.existsSync(path.join(root, name)), false, `${name} would run server code on every request.`);
});

test('every response carries the security headers of plan section 6', () => {
  const rule = config.headers.find((r) => r.source === '/(.*)');
  assert.ok(rule, 'A rule for every path is required.');
  const headers = Object.fromEntries(rule.headers.map(({ key, value }) => [key, value]));
  assert.deepEqual(headers, EXPECTED_SECURITY_HEADERS);
  for (const other of config.headers.filter((r) => r !== rule)) for (const { key } of other.headers) assert.ok(!(key in EXPECTED_SECURITY_HEADERS), `${other.source} must not override ${key}.`);
});

test('hashed files are cached for a year, the page is revalidated, and the pdf.js folder follows its version', () => {
  const cache = (source) => config.headers.find((r) => r.source === source)?.headers.find((h) => h.key === 'Cache-Control')?.value;
  assert.equal(cache('/assets/(.*)'), 'public, max-age=31536000, immutable');
  assert.equal(cache('/'), 'no-cache');
  assert.equal(cache('/index.html'), 'no-cache');
  // Stage 5: the service worker's script is checked at every start, so a new release (or the unregistering worker) is
  // found at once. Browsers cap its HTTP caching at a day; updateViaCache 'none' in the page skips that cache too.
  assert.equal(cache('/sw.js'), 'no-cache');
  const pdfjs = JSON.parse(fs.readFileSync(path.join(root, 'node_modules/pdfjs-dist/package.json'), 'utf8')).version;
  assert.equal(cache(`/pdfjs-${pdfjs}/(.*)`), 'public, max-age=31536000, immutable', 'The pdf.js folder name must change with its version, or old files stay cached.');
});

// NEW (i18n, plan M1): every language page is revalidated like the root page, by literal rules (the site still has no
// rewrites, redirects or routes: the test above).
test('each language page is revalidated, at /<code>/ and /<code>/index.html', () => {
  const cache = (source) => config.headers.find((r) => r.source === source)?.headers.find((h) => h.key === 'Cache-Control')?.value;
  const languages = PAGES.filter((page) => page.code !== 'en');
  assert.equal(languages.length, 10);
  for (const { path: at } of languages) for (const source of [at, `${at}index.html`]) assert.equal(cache(source), 'no-cache', source);
});

// Stage 6 (security scan, finding 2): the project folder may hold a .env file that is not this site's.
test('the build reads no .env file, and neither git nor a CLI deployment takes one', () => {
  assert.match(fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8'), /^ {2}envDir: false,$/m);
  for (const file of ['.gitignore', '.vercelignore']) {
    const lines = fs.readFileSync(path.join(root, file), 'utf8').split(/\r?\n/);
    for (const pattern of ['.env', '.env.*', '.vercel']) assert.ok(lines.includes(pattern), `${file} lists ${pattern}`);
  }
});

test('install runs no package scripts, and every header pattern is one the local checks understand', () => {
  assert.match(config.installCommand, /^npm ci --ignore-scripts$/);
  for (const rule of config.headers) assert.doesNotThrow(() => sourceToRegExp(rule.source), rule.source);
});

// Review of Stage 1: the local check server answers a malformed escape with 400 and keeps serving.
test('the local check server answers a malformed path escape with 400 and stays up', async () => {
  const dist = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'dresser-serve-'));
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>t</title>');
  const server = createServer({ dist, config: { headers: [] } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    assert.equal((await fetch(`${origin}/%E0%A4%A`)).status, 400);
    assert.equal((await fetch(`${origin}/`)).status, 200);
  } finally { server.close(); fs.rmSync(dist, { recursive: true, force: true }); }
});

// NEW (i18n, plan M1): as Vercel serves a folder's index.html, the local server answers /es/ and /es with es/index.html,
// with the headers of vercel.json; a folder without one stays 404. The sitemap is XML.
test('the local check server answers a language page\'s folder with its index.html, and the sitemap as XML', async () => {
  const dist = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'dresser-serve-'));
  fs.mkdirSync(path.join(dist, 'es')); fs.mkdirSync(path.join(dist, 'assets'));
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><title>en</title>');
  fs.writeFileSync(path.join(dist, 'es/index.html'), '<!doctype html><title>es</title>');
  fs.writeFileSync(path.join(dist, 'assets/a.js'), 'a');
  fs.writeFileSync(path.join(dist, 'sitemap.xml'), '<urlset/>');
  const server = createServer({ dist, config });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const origin = `http://127.0.0.1:${server.address().port}`;
    for (const at of ['/es/', '/es', '/es/index.html']) {
      const response = await fetch(`${origin}${at}`);
      assert.deepEqual([response.status, response.headers.get('content-type'), await response.text()], [200, 'text/html; charset=utf-8', '<!doctype html><title>es</title>'], at);
      assert.equal(response.headers.get('content-security-policy'), EXPECTED_CSP, at);
    }
    assert.equal((await fetch(`${origin}/es/`)).headers.get('cache-control'), 'no-cache');
    for (const at of ['/assets/', '/assets', '/de/', '/nothing/']) assert.equal((await fetch(`${origin}${at}`)).status, 404, at);
    const sitemap = await fetch(`${origin}/sitemap.xml`);
    assert.deepEqual([sitemap.status, sitemap.headers.get('content-type'), await sitemap.text()], [200, 'application/xml; charset=utf-8', '<urlset/>']);
  } finally { server.close(); fs.rmSync(dist, { recursive: true, force: true }); }
});
