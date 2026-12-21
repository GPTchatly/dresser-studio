// NEW (i18n, plan M1): the language pages' heads, robots.txt and sitemap.xml (scripts/site-pages.mjs), and the locale
// table the app reads (src/i18n/locales.ts). scripts/check-build.mjs checks the published pages against the same rows.
// The expected values below are written out, not taken from the generator. The generator is tested in both modes: with
// an address (ORIGIN, passed in) and without one (''), whatever SITE_ORIGIN the project has set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { PAGES, SITE_ORIGIN, localizePage, pageFile, pageHead, robotsTxt, sitemapXml } from '../scripts/site-pages.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const sax = createRequire(path.join(root, 'tests/import/vendor/package.json'))('sax');
const { LOCALES, SITE_ORIGIN: APP_ORIGIN } = await import('../.test-build/src/i18n/locales.js');

const ORIGIN = 'https://example.com';
const TABLE = [['en', '/', 'en'], ['es', '/es/', 'es'], ['pt', '/pt/', 'pt'], ['de', '/de/', 'de'], ['it', '/it/', 'it'], ['pl', '/pl/', 'pl'],
  ['ru', '/ru/', 'ru'], ['ko', '/ko/', 'ko'], ['ja', '/ja/', 'ja'], ['zh', '/zh/', 'zh-Hans'], ['fi', '/fi/', 'fi']];
const ALTERNATES = [...TABLE.map(([, at, lang]) => [lang, `${ORIGIN}${at}`]), ['x-default', `${ORIGIN}/`]];
const SITEMAP_NS = 'http://www.sitemaps.org/schemas/sitemap/0.9', XHTML_NS = 'http://www.w3.org/1999/xhtml';

/** index.html as Vite builds it: the start-up script moved into the head, with a module preload and a stylesheet. */
const SOURCE = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const BUILT = SOURCE.replace('    <script type="module" src="/src/boot/boot.ts"></script>\n', '').replace('  </head>', '    <script type="module" crossorigin src="/assets/index-AAAA.js"></script>\n'
  + '    <link rel="modulepreload" crossorigin href="/assets/boot-BBBB.js">\n    <link rel="stylesheet" crossorigin href="/assets/app-CCCC.css">\n  </head>');
const decode = (text) => text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[name]);
const all = (html, pattern) => [...html.matchAll(pattern)].map((match) => match.slice(1).map(decode));
function head(html) {
  return {
    lang: all(html, /<html lang="([^"]*)">/g).flat(), title: all(html, /<title>([^<]*)<\/title>/g).flat(),
    description: all(html, /<meta name="description" content="([^"]*)" \/>/g).flat(), keywords: all(html, /<meta name="keywords" content="([^"]*)" \/>/g).flat(),
    canonical: all(html, /<link rel="canonical" href="([^"]*)" \/>/g).flat(), alternates: all(html, /<link rel="alternate" hreflang="([^"]*)" href="([^"]*)" \/>/g),
  };
}
const loads = (html) => html.match(/<script\b[^>]*>|<link rel="(?:modulepreload|stylesheet)"[^>]*>/g);
function parseSitemap(xml) {
  const parser = sax.parser(true, { xmlns: true }), urls = [], open = [];
  let top = null;
  parser.onerror = (error) => { throw error; };
  parser.onopentag = (node) => {
    top ??= node;
    if (node.local === 'url' && node.uri === SITEMAP_NS) urls.push({ loc: '', links: [] });
    if (node.local === 'link' && node.uri === XHTML_NS) urls.at(-1).links.push(['rel', 'hreflang', 'href'].map((name) => node.attributes[name].value));
    open.push(node);
  };
  parser.ontext = (text) => { if (open.at(-1)?.local === 'loc') urls.at(-1).loc += text; };
  parser.onclosetag = () => { open.pop(); };
  parser.write(xml).close();
  return { top, urls };
}

test('the pages are the 11 languages, at their paths, and the site\'s address is blank or https://<host>', () => {
  assert.ok(BUILT.includes('/assets/index-AAAA.js') && !BUILT.includes('/src/boot/boot.ts'), 'the stand-in for the built page');
  assert.deepEqual(PAGES.map(({ code, path: at, htmlLang }) => [code, at, htmlLang]), TABLE);
  assert.match(SITE_ORIGIN, /^(?:|https:\/\/[^/]+)$/);
  assert.deepEqual(PAGES.map(pageFile), ['index.html', ...TABLE.slice(1).map(([code]) => `${code}/index.html`)]);
});

test('every page has its language, title, description, keywords, loading text and canonical link, and the same 12 language links', () => {
  for (const page of PAGES) {
    const html = localizePage(BUILT, page.code, ORIGIN), found = head(html);
    assert.deepEqual(found.lang, [page.htmlLang], page.code);
    assert.deepEqual(found.title, [page.title], page.code);
    assert.deepEqual(found.description, [page.description], page.code);
    assert.deepEqual(found.keywords, [page.keywords.join(', ')], page.code);
    assert.ok(page.keywords.length >= 6 && page.keywords.length <= 10 && page.keywords.every((word) => word.trim() === word && word !== ''), `${page.code}: 6 to 10 keywords`);
    assert.ok(html.includes(`>${page.loading}</p>`), `${page.code}: the loading text`);
    assert.deepEqual(found.canonical, [`${ORIGIN}${page.path}`], page.code);
    assert.deepEqual(found.alternates, ALTERNATES, `${page.code}: the 11 languages and x-default, as full addresses`);
    assert.equal(html.split('<link rel="icon" type="image/svg+xml" href="/favicon.svg" />').length, 2, `${page.code}: the favicon by its absolute path`);
    assert.deepEqual(loads(html), loads(BUILT), `${page.code}: the scripts, preloads and styles as built`);
    if (page.code !== 'en') for (const part of ['title', 'description', 'loading']) assert.notEqual(page[part], PAGES[0][part], `${page.code}: ${part} is translated`);
  }
  // Google: each language version lists itself and every other one.
  const heads = PAGES.map((page) => head(localizePage(BUILT, page.code, ORIGIN)));
  for (const a of heads) for (const b of heads) assert.ok(b.alternates.some(([lang, href]) => lang === a.lang[0] && href === a.canonical[0]), `${b.canonical[0]} lists ${a.canonical[0]}`);
});

test('the root page keeps its English head and text byte for byte, and only gains the keywords and the links', () => {
  const en = localizePage(BUILT, 'en', ORIGIN);
  assert.equal(en.replace(/\n {4}<meta name="keywords" [^\n]*/, '').replace(/ {4}<link rel="(?:canonical|alternate)" [^\n]*\n/g, ''), BUILT);
  assert.ok(en.includes('<title>Dresser · Tailoring Studio</title>'));
  assert.ok(en.includes('<meta name="description" content="A tailoring workspace that runs in your browser, with adjustable female and male mannequins, editable pattern imports and stable cloth draping." />'));
  assert.ok(en.includes('>Loading Dresser… If this page stays like this, reload it in a few seconds.</p>'));
});

test('localizePage takes only the page as built: not its own output, not a page missing an anchor, not an unknown language', () => {
  for (const origin of [ORIGIN, '']) {
    assert.throws(() => localizePage(localizePage(BUILT, 'es', origin), 'de', origin), /not one it has localized/);
    assert.throws(() => localizePage(localizePage(BUILT, 'en', origin), 'en', origin), /not one it has localized/);
  }
  for (const broken of [BUILT.replace('<html lang="en">', '<html>'), BUILT.replace('<title>', '<title>x</title><title>'), BUILT.replace(/<meta name="description"[^>]*>/, ''),
    BUILT.replace(/<link rel="icon"[^>]*>/, ''), BUILT.replace('Loading Dresser…', 'Loading…'), BUILT.replace('</head>', '')]) {
    assert.throws(() => localizePage(broken, 'es'), /must hold exactly one/);
  }
  assert.throws(() => localizePage(BUILT, 'xx'), /No page for the language "xx"/);
});

test('a quote, & or < in a value stays text in the pages and in the sitemap', () => {
  const row = PAGES.find((page) => page.code === 'es'), saved = { ...row, keywords: [...row.keywords] };
  const hostile = 'a "quoted" <b>bold</b> & it\'s', escaped = 'a &quot;quoted&quot; &lt;b&gt;bold&lt;/b&gt; &amp; it&#39;s';
  try {
    Object.assign(row, { title: hostile, description: hostile, keywords: [hostile], loading: hostile, path: '/es/?a=1&b="2"<x>/' });
    const html = localizePage(BUILT, 'es', ORIGIN), xml = sitemapXml(ORIGIN), address = 'https://example.com/es/?a=1&amp;b=&quot;2&quot;&lt;x&gt;/';
    for (const written of [`<title>${escaped}</title>`, `<meta name="description" content="${escaped}" />`, `<meta name="keywords" content="${escaped}" />`, `>${escaped}</p>`,
      `<link rel="canonical" href="${address}" />`, `<link rel="alternate" hreflang="es" href="${address}" />`]) assert.ok(html.includes(written), written);
    assert.doesNotMatch(html, /<b>|<x>/);
    assert.ok(xml.includes(`<loc>${address}</loc>`) && xml.includes(`<xhtml:link rel="alternate" hreflang="es" href="${address}" />`));
    assert.doesNotMatch(xml, /<x>|&b=|"2"/);
    assert.equal(parseSitemap(xml).urls[1].loc, 'https://example.com/es/?a=1&b="2"<x>/', 'the sitemap stays well-formed and reads back the value');
  } finally { Object.assign(row, saved); }
});

test('robots.txt lets every crawler read everything and names the sitemap by its full address', () => {
  assert.equal(robotsTxt(ORIGIN), `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap.xml\n`);
});

test('sitemap.xml parses, in the sitemaps.org namespace, with one <url> per page and its 12 language links', () => {
  const xml = sitemapXml(ORIGIN), { top, urls } = parseSitemap(xml);
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'));
  assert.deepEqual([top.local, top.uri, top.ns.xhtml], ['urlset', SITEMAP_NS, XHTML_NS]);
  assert.deepEqual(urls.map((url) => url.loc), TABLE.map(([, at]) => `${ORIGIN}${at}`));
  for (const url of urls) assert.deepEqual(url.links, ALTERNATES.map(([lang, href]) => ['alternate', lang, href]), url.loc);
  assert.throws(() => parseSitemap(xml.replace('</urlset>', '')), /Unclosed root tag/, 'the parser refuses a sitemap that is not well-formed');
});

test('without an address: the same heads with no canonical or language link, robots.txt without a sitemap, and no sitemap.xml', () => {
  for (const page of PAGES) {
    const html = localizePage(BUILT, page.code, ''), found = head(html), withAddress = head(localizePage(BUILT, page.code, ORIGIN));
    for (const part of ['lang', 'title', 'description', 'keywords']) assert.deepEqual(found[part], withAddress[part], `${page.code}: ${part}`);
    assert.deepEqual([found.canonical, found.alternates], [[], []], `${page.code}: no canonical or language link`);
    assert.ok(html.includes(`>${page.loading}</p>`), `${page.code}: the loading text`);
    assert.deepEqual(loads(html), loads(BUILT), `${page.code}: the scripts, preloads and styles as built`);
    assert.deepEqual([pageHead(page.code, '').canonical, pageHead(page.code, '').alternates], [null, []], page.code);
  }
  assert.equal(localizePage(BUILT, 'en', '').replace(/\n {4}<meta name="keywords" [^\n]*/, ''), BUILT, 'the root page only gains its keywords');
  assert.equal(robotsTxt(''), 'User-agent: *\nAllow: /\n');
  assert.throws(() => sitemapXml(''), /needs the site's address/);
  assert.equal(robotsTxt(), robotsTxt(SITE_ORIGIN), 'the project\'s SITE_ORIGIN is the default');
});

test('an address that is not https://<host>[:<port>] alone is refused', () => {
  for (const bad of ['https://example.com?x=1', 'https://example.com#x', `https://${'user'}@example.com`, 'https://example.com/path', 'https://example.com/',
    'https://example.com:port', 'https://example.com:', 'https://example.com:99999', 'https://', 'https://:8443', 'https://exa_mple.com', 'https://-example.com',
    'https://example..com', 'http://example.com', 'example.com', ' https://example.com', 'https://example.com ', 'https://999.999.999.999',
    'https://example.123', 'https://Example.com', 'https://example.com:443', 'https://example.com:0',
    'https://example.com:65536', 'https://example.com:08443']) {
    assert.throws(() => pageHead('en', bad), /must be '' or https:\/\/<host>/, bad);
    assert.throws(() => localizePage(BUILT, 'es', bad), /must be '' or https:\/\/<host>/, bad);
    assert.throws(() => robotsTxt(bad), /must be '' or https:\/\/<host>/, bad);
    assert.throws(() => sitemapXml(bad), /must be '' or https:\/\/<host>/, bad);
  }
  for (const good of ['https://example.com', 'https://example.com:8443']) assert.equal(robotsTxt(good), `User-agent: *\nAllow: /\n\nSitemap: ${good}/sitemap.xml\n`, good);
  assert.doesNotThrow(() => sitemapXml('https://example.com:8443'));
});

test('src/i18n/locales.ts, which the app reads, has the same languages, paths and address as the pages, with their native names', () => {
  assert.deepEqual(LOCALES.map(({ code, path: at, htmlLang }) => [code, at, htmlLang]), PAGES.map(({ code, path: at, htmlLang }) => [code, at, htmlLang]));
  assert.equal(APP_ORIGIN, SITE_ORIGIN);
  assert.deepEqual(LOCALES.map((locale) => locale.nativeName), ['English', 'Español', 'Português', 'Deutsch', 'Italiano', 'Polski', 'Русский', '한국어', '日本語', '简体中文', 'Suomi']);
});
