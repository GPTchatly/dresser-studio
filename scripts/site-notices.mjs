// ONLINE: the site's licences page (/licences.html), the licence texts it links to
// (/licences/*.txt, copied byte for byte from the installed packages and the vendored library at build time, so they
// always match what is published), and the privacy note (/privacy.html), which names the one request the app makes
// outside this site. vite.config.ts publishes them; scripts/check-build.mjs and tests/site-notices.test.mjs check them.
// Both pages are plain HTML with no script and no <style> element, so the site's Content Security Policy needs nothing.
import fs from 'node:fs';
import path from 'node:path';

export const LICENCES_PAGE = 'licences.html';
export const PRIVACY_PAGE = 'privacy.html';
export const LICENCES_DIR = 'licences';

/** Everything published to visitors that is not the site's own work. `version` names the package.json to read it from. */
export const COMPONENTS = [
  { name: 'React', version: 'node_modules/react/package.json', licence: 'MIT', source: 'https://github.com/facebook/react',
    texts: [['react.txt', 'node_modules/react/LICENSE']] },
  { name: 'React DOM', version: 'node_modules/react-dom/package.json', licence: 'MIT', source: 'https://github.com/facebook/react',
    texts: [['react-dom.txt', 'node_modules/react-dom/LICENSE']] },
  { name: 'Scheduler (part of React)', version: 'node_modules/scheduler/package.json', licence: 'MIT', source: 'https://github.com/facebook/react',
    texts: [['scheduler.txt', 'node_modules/scheduler/LICENSE']] },
  { name: 'three.js', version: 'node_modules/three/package.json', licence: 'MIT', source: 'https://github.com/mrdoob/three.js',
    texts: [['three.txt', 'node_modules/three/LICENSE']] },
  { name: 'Lucide icons (lucide-react)', version: 'node_modules/lucide-react/package.json', licence: 'ISC; icons derived from Feather under MIT', source: 'https://github.com/lucide-icons/lucide',
    texts: [['lucide.txt', 'node_modules/lucide-react/LICENSE']] },
  { name: 'PDF.js (pdfjs-dist)', version: 'node_modules/pdfjs-dist/package.json', licence: 'Apache License 2.0', source: 'https://github.com/mozilla/pdf.js',
    texts: [['pdfjs.txt', 'node_modules/pdfjs-dist/LICENSE']] },
  { name: 'PDF.js character maps (Adobe)', version: 'node_modules/pdfjs-dist/package.json', licence: 'Adobe\'s redistribution terms', source: 'https://github.com/adobe-type-tools/cmap-resources',
    texts: [['pdfjs-cmaps.txt', 'node_modules/pdfjs-dist/cmaps/LICENSE']] },
  { name: 'PDF.js standard fonts: Foxit (from PDFium)', version: 'node_modules/pdfjs-dist/package.json', licence: 'BSD-style, PDFium Authors', source: 'https://pdfium.googlesource.com/pdfium/',
    texts: [['pdfjs-fonts-foxit.txt', 'node_modules/pdfjs-dist/standard_fonts/LICENSE_FOXIT']] },
  { name: 'PDF.js standard fonts: Liberation Sans', version: 'node_modules/pdfjs-dist/package.json', licence: 'SIL Open Font License 1.1', source: 'https://github.com/liberationfonts/liberation-fonts',
    texts: [['pdfjs-fonts-liberation.txt', 'node_modules/pdfjs-dist/standard_fonts/LICENSE_LIBERATION']] },
  { name: 'PDF.js image decoders: OpenJPEG', version: 'node_modules/pdfjs-dist/package.json', licence: 'BSD 2-Clause (OpenJPEG; PDF.js integration)', source: 'https://github.com/uclouvain/openjpeg',
    texts: [['pdfjs-openjpeg.txt', 'node_modules/pdfjs-dist/wasm/LICENSE_OPENJPEG'], ['pdfjs-openjpeg-integration.txt', 'node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_OPENJPEG']] },
  { name: 'PDF.js colour conversion: qcms', version: 'node_modules/pdfjs-dist/package.json', licence: 'MIT (qcms); BSD 2-Clause (PDF.js integration)', source: 'https://github.com/FirefoxGraphics/qcms',
    texts: [['pdfjs-qcms.txt', 'node_modules/pdfjs-dist/wasm/LICENSE_QCMS'], ['pdfjs-qcms-integration.txt', 'node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_QCMS']] },
  { name: 'PDF.js image decoders: JBIG2 (from PDFium)', version: 'node_modules/pdfjs-dist/package.json', licence: 'PDFium\'s terms; Apache License 2.0 (PDF.js integration)', source: 'https://pdfium.googlesource.com/pdfium/',
    texts: [['pdfjs-jbig2.txt', 'node_modules/pdfjs-dist/wasm/LICENSE_JBIG2'], ['pdfjs-jbig2-integration.txt', 'node_modules/pdfjs-dist/wasm/LICENSE_PDFJS_JBIG2']] },
  { name: 'Tailwind CSS (the generated stylesheet)', version: 'node_modules/tailwindcss/package.json', licence: 'MIT', source: 'https://github.com/tailwindlabs/tailwindcss',
    texts: [['tailwindcss.txt', 'node_modules/tailwindcss/LICENSE']] },
  // Vite's LICENSE.md goes on to list the licences of the build tool's own bundled dependencies, none of which is
  // published; only Vite's code (its module preload helper) is, so only Vite's own section is copied.
  { name: 'Vite (its module preload helper)', version: 'node_modules/vite/package.json', licence: 'MIT', source: 'https://github.com/vitejs/vite',
    texts: [['vite.txt', 'node_modules/vite/LICENSE.md', '# Licenses of bundled dependencies']] },
  { name: 'Rolldown (its module helpers)', version: 'node_modules/rolldown/package.json', licence: 'MIT', source: 'https://github.com/rolldown/rolldown',
    texts: [['rolldown.txt', 'node_modules/rolldown/LICENSE']] },
  { name: 'nedo-web-sim (the cloth simulator, with Dresser\'s patches)', version: 'vendor/nedo-web-sim/package.json', licence: 'Apache License 2.0, with its NOTICE', source: 'https://github.com/scottstts/NeDO-Web-Sim',
    texts: [['nedo-web-sim.txt', 'vendor/nedo-web-sim/LICENSE'], ['nedo-web-sim-notice.txt', 'vendor/nedo-web-sim/NOTICE']] },
  { name: 'MakeHuman mannequin (model, targets, skeleton)', version: null, licence: 'CC0 1.0 Universal', source: 'https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482',
    texts: [['makehuman-cc0.txt', 'assets/models/LICENSE.CC0.txt']] },
];

/** The NeDO weights' terms, as their owner gave them (NeDO issue #3, 2026-12-08). */
export const WEIGHTS_NOTE = 'The cloth simulator uses the pretrained weights of the Neural Deformable Optimizer (NeDO, checkpoint 2026-12-05, by '
  + 'Jingyu Zhou, Chenyang Zhou, Junjie Cao, Miles Macklin and Anka He Chen), converted by nedo-web-sim. nedo-web-sim\'s NOTICE lists '
  + 'them under the Apache License 2.0. NeDO\'s owner said on 8 December 2026 that the checkpoint "should be treated as non-commercial / '
  + 'research-only". This site uses them on those terms: it is free and non-commercial, with no payments, adverts or donations.';
export const WEIGHTS_SOURCE = 'https://github.com/zhojyu/nedo/issues/3';

const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// The app's look (DESIGN.md, "The Pattern Sheet"): its ink-blue top bar in miniature, a link home, then one reading
// column. Style attributes only, since the pages have no <style> element.
const SANS = "'Segoe UI',system-ui,-apple-system,BlinkMacSystemFont,'Helvetica Neue',Arial,sans-serif";
const BLUE = '#12355b';
const BODY = `style="margin:0;background:#fdfdfb;color:#14202e;font:16px/1.55 ${SANS};overflow-wrap:anywhere"`;
const MARK = '<span aria-hidden="true" style="width:28px;height:28px;border-radius:3px;background:#d42b3a;display:grid;place-items:center">'
  + '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-linecap="round" stroke-linejoin="round">'
  + '<path stroke-width="2.2" d="M6 4h6a8 8 0 0 1 0 16H6z"/><path stroke-width="1.5" stroke-dasharray="2.2 2.4" d="M10 8h2a4 4 0 0 1 0 8h-2z"/></svg></span>';
const BAR = `<header style="height:54px;display:flex;align-items:center;padding:0 16px;background:${BLUE}">`
  + `<a href="/" style="display:flex;align-items:center;gap:9px;color:#fff;text-decoration:none;font-size:1.0625rem;font-weight:700">${MARK}Dresser Studio</a></header>`;
const STYLES = {
  h1: 'font-size:1.5rem;font-weight:650;line-height:1.15;letter-spacing:-0.01em;margin:0 0 1rem',
  h2: 'font-size:1.125rem;font-weight:650;line-height:1.25;margin:2rem 0 .5rem',
  p: 'margin:0 0 .85rem',
  ul: 'margin:0 0 1rem;padding-left:1.25rem',
  li: 'margin:0 0 .6rem',
  nav: 'margin:2.5rem 0 0;padding-top:1rem;border-top:1px solid #c9d3de;font-size:.875rem;color:#556474',
};
const styled = (html) => html
  .replace(/<(h1|h2|p|ul|li|nav)>/g, (_, tag) => `<${tag} style="${STYLES[tag]}">`)
  .replace(/<a href=/g, `<a style="color:${BLUE};text-underline-offset:2px" href=`);
const page = (title, body) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="theme-color" content="${BLUE}" />
<title>${escape(title)} · Dresser</title>
</head>
<body ${BODY}>
${BAR}
<main style="max-width:36rem;margin:0 auto;padding:2.5rem 1.25rem 4rem">
${styled(body)}
</main>
</body>
</html>
`;

/** One licence text as published: the file's bytes, or, with `until`, its part before that line. */
export function licenceText(root, from, until) {
  const bytes = fs.readFileSync(path.join(root, from));
  if (!until) return bytes;
  const text = bytes.toString('utf8'), at = text.indexOf(`\n${until}`);
  if (at < 0) throw new Error(`${from} no longer holds the line "${until}".`);
  return Buffer.from(text.slice(0, at + 1), 'utf8');
}

function versionOf(root, file) {
  if (!file) return null;
  const { version } = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
  if (typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`${file} has no exact version.`);
  return version;
}

export function licencesPage(root) {
  const rows = COMPONENTS.map((component) => {
    const version = versionOf(root, component.version);
    const links = component.texts.map(([as]) => `<a href="/${LICENCES_DIR}/${escape(as)}">${escape(as.replace(/\.txt$/, ''))}</a>`).join(', ');
    return `<li><strong>${escape(component.name)}</strong>${version ? ` ${escape(version)}` : ''}: ${escape(component.licence)}. `
      + `Licence text: ${links}. Source: <a href="${escape(component.source)}" rel="noreferrer">${escape(component.source)}</a></li>`;
  }).join('\n');
  const requiredNotices = fs.readFileSync(path.join(root, 'NOTICE'), 'utf8').split(/\r?\n/).filter(line => line.startsWith('Required Notice:'));
  if (!requiredNotices.length) throw new Error('NOTICE lacks the app copyright notice.');
  return page('Licences', `<h1>Licences</h1>
<h2>Dresser Studio</h2>
<p>Dresser Studio's own code is source-available under the PolyForm Noncommercial License 1.0.0. <a href="/${LICENCES_DIR}/dresser-studio.txt">Licence text</a> ? <a href="/${LICENCES_DIR}/dresser-studio-notice.txt">Required notice</a>.</p>
${requiredNotices.map(line => `<p>${escape(line)}</p>`).join('\n')}
<h2>Third-party components</h2>
<p>Dresser runs in your browser. It is built with the open-source components below, which are published with it under their own licences. Each link opens the full licence text as published with the component.</p>
<ul>
${rows}
</ul>
<h2>Cloth simulator weights</h2>
<p>${escape(WEIGHTS_NOTE)} Source: <a href="${WEIGHTS_SOURCE}" rel="noreferrer">${WEIGHTS_SOURCE}</a></p>
<nav><a href="/${PRIVACY_PAGE}">Privacy</a> · <a href="/">Back to Dresser</a></nav>`);
}

/** The privacy note. `snapshotUrl` is src/boot/siteConfig.ts's SNAPSHOT_URL: the one request outside this site. */
export function privacyPage(snapshotUrl) {
  const host = snapshotUrl ? new URL(snapshotUrl).host : null;
  // The snapshot is usually published with GitHub Pages; another host is named by its address only.
  const github = host !== null && /(^|\.)github\.io$/i.test(host);
  const outside = snapshotUrl
    ? `<p>When the app starts without a saved copy, and when it needs the figures (the usage panel, or before a large download), it reads one small file with this site's hosting figures, from ${escape(host)}${github ? ' (GitHub Pages)' : ''}: <code>${escape(snapshotUrl)}</code>. It is the only request the app makes outside this site, and it sends nothing about you or your work. Like any web host, ${github ? 'GitHub' : 'its host'} sees your network address and browser details when your browser fetches it.</p>`
    : '<p>The app makes no request outside this site.</p>';
  return page('Privacy', `<h1>Privacy</h1>
<p>Dresser has no accounts, analytics or adverts, and sets no cookies. (Cloudflare may set a cookie of its own if it ever checks that a browser is not a robot.)</p>
<p>Your patterns, measurements, prints, images and drapes stay on your device: in this browser's storage for this site, and in files you choose to save. The cloth is simulated on your own graphics card. Nothing you make or open is uploaded.</p>
<h2>What other computers see</h2>
<p>Your browser downloads the app from this site, which Vercel hosts behind Cloudflare. Like any web host, they see your network address and browser details with each request.</p>
${outside}
<p>Links you choose to follow, such as the mannequin's source, open other sites.</p>
<h2>The copy saved on your device</h2>
<p>After the first visit the app saves a copy of itself in this browser, so that it starts quickly and works offline. Clearing this site's data in your browser's settings removes that copy and your saved work: save your patterns to files first.</p>
<nav><a href="/${LICENCES_PAGE}">Licences</a> · <a href="/">Back to Dresser</a></nav>`);
}

/** The snapshot address a build reads: src/boot/siteConfig.ts's SNAPSHOT_URL, or the limits check's test address. */
export function buildSnapshotUrl(root, env = process.env) {
  if (env.DRESSER_CHECK_SNAPSHOT_URL !== undefined) return env.DRESSER_CHECK_SNAPSHOT_URL;
  const set = /^export const SNAPSHOT_URL: string \| null = (null|'[^'\n]*'|"[^"\n]*");$/m.exec(fs.readFileSync(path.join(root, 'src/boot/siteConfig.ts'), 'utf8'));
  if (!set) throw new Error('src/boot/siteConfig.ts no longer sets SNAPSHOT_URL to null or one quoted address.');
  return set[1] === 'null' ? null : set[1].slice(1, -1);
}

/** Every file the notices add to the site: [path in dist, bytes]. */
export function noticeFiles(root, snapshotUrl) {
  const ownTexts = [['dresser-studio.txt', 'LICENSE'], ['dresser-studio-notice.txt', 'NOTICE']];
  const files = [[LICENCES_PAGE, Buffer.from(licencesPage(root), 'utf8')], [PRIVACY_PAGE, Buffer.from(privacyPage(snapshotUrl), 'utf8')]];
  const seen = new Set(ownTexts.map(([as]) => as));
  for (const [as, from] of ownTexts) files.push([`${LICENCES_DIR}/${as}`, licenceText(root, from)]);
  for (const component of COMPONENTS) for (const [as, from, until] of component.texts) {
    if (seen.has(as)) throw new Error(`Two licence texts are published as ${as}.`);
    seen.add(as);
    files.push([`${LICENCES_DIR}/${as}`, licenceText(root, from, until)]);
  }
  return files;
}
