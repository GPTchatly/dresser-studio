// ONLINE: serves dist/ locally the way Vercel will: the response headers of vercel.json (every matching rule
// applies, a later rule wins for the same header), Brotli or gzip for compressible types, 404 for anything
// else. For checks on this PC only (127.0.0.1); it is never deployed. Usage: node scripts/serve-dist.mjs [port]
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.wasm': 'application/wasm', '.ttf': 'font/ttf', '.pfb': 'application/octet-stream', '.bcmap': 'application/octet-stream',
  '.bin': 'application/octet-stream', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.xml': 'application/xml; charset=utf-8',
};
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|wasm|manifest\+json|xml)|image\/svg\+xml)/;

/** Vercel's `source` patterns used in vercel.json: a literal path, or a prefix followed by "(.*)". */
export function sourceToRegExp(source) {
  if (!/^\/[\w./-]*(\(\.\*\))?$/.test(source)) throw new Error(`Unsupported header source pattern: ${source}`);
  const literal = source.replace('(.*)', '').replace(/[.+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${literal}${source.endsWith('(.*)') ? '.*' : ''}$`);
}
export function headersFor(config, urlPath) {
  const result = new Map();
  for (const rule of config.headers ?? []) if (sourceToRegExp(rule.source).test(urlPath)) for (const { key, value } of rule.headers) result.set(key, value);
  return result;
}

export function createServer({ dist = path.join(root, 'dist'), config = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')), log } = {}) {
  return http.createServer((request, response) => {
    // A malformed escape (such as /%E0%A4%A) is answered 400 instead of ending the server.
    let urlPath;
    try { urlPath = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname); }
    catch { response.statusCode = 400; response.setHeader('Content-Type', 'text/plain; charset=utf-8'); response.end('Bad request'); log?.(request, 400, 11); return; }
    const asked = path.resolve(dist, `.${urlPath === '/' ? '/index.html' : urlPath}`);
    const inside = asked.startsWith(`${path.resolve(dist)}${path.sep}`);
    // NEW (i18n): a folder inside dist (/es/ or /es) is answered with its index.html, as Vercel's static serving does; a
    // folder without one stays 404.
    const file = inside && fs.existsSync(asked) && fs.statSync(asked).isDirectory() ? path.join(asked, 'index.html') : asked;
    for (const [key, value] of headersFor(config, urlPath)) response.setHeader(key, value);
    if (request.method !== 'GET' && request.method !== 'HEAD') { response.statusCode = 405; response.end(); return; }
    if (!inside || !fs.existsSync(file) || !fs.statSync(file).isFile()) { response.statusCode = 404; response.setHeader('Content-Type', 'text/plain; charset=utf-8'); response.end('Not found'); log?.(request, 404, 9); return; }
    const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
    let body = fs.readFileSync(file);
    response.setHeader('Content-Type', type);
    const accepts = String(request.headers['accept-encoding'] ?? '');
    if (COMPRESSIBLE.test(type) && /\bbr\b/.test(accepts)) { body = zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }); response.setHeader('Content-Encoding', 'br'); }
    else if (COMPRESSIBLE.test(type) && /\bgzip\b/.test(accepts)) { body = zlib.gzipSync(body); response.setHeader('Content-Encoding', 'gzip'); }
    response.setHeader('Content-Length', body.length);
    response.statusCode = 200;
    log?.(request, 200, body.length);
    response.end(request.method === 'HEAD' ? undefined : body);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.argv[2] ?? 4177);
  createServer().listen(port, '127.0.0.1', () => console.log(`dist served at http://127.0.0.1:${port}/ with the headers of vercel.json`));
}
