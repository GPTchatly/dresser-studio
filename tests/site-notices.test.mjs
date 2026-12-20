// ONLINE: the licences page, the licence texts it publishes and the privacy note
// (scripts/site-notices.mjs). scripts/check-build.mjs checks the same files in every production build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { COMPONENTS, LICENCES_DIR, LICENCES_PAGE, PRIVACY_PAGE, WEIGHTS_SOURCE, buildSnapshotUrl, licenceText, licencesPage, noticeFiles, privacyPage } from '../scripts/site-notices.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const links = (html) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);

test('every licence text is published as its source has it; Vite\'s only up to its bundled-dependency list', () => {
  const files = new Map(noticeFiles(root, null));
  for (const component of COMPONENTS) for (const [as, from, until] of component.texts) {
    const published = files.get(`${LICENCES_DIR}/${as}`), source = fs.readFileSync(path.join(root, from));
    assert.ok(published, `${as} is published`);
    if (!until) { assert.ok(published.equals(source), `${as} equals ${from}`); continue; }
    const text = published.toString('utf8');
    assert.ok(source.toString('utf8').startsWith(text), `${as} is the start of ${from}`);
    assert.match(text, /MIT License/);
    assert.ok(!text.includes(until), `${as} stops before "${until}"`);
  }
  assert.throws(() => licenceText(root, 'node_modules/vite/LICENSE.md', '# No such heading'), /no longer holds/);
});

test('the licences page names each component at its installed version and links only to published texts', () => {
  const html = licencesPage(root), published = new Set(noticeFiles(root, null).map(([name]) => `/${name}`));
  for (const component of COMPONENTS) {
    assert.ok(html.includes(component.name.replace(/'/g, '&#39;')), component.name);
    if (component.version) assert.ok(html.includes(JSON.parse(fs.readFileSync(path.join(root, component.version), 'utf8')).version), `${component.name} version`);
  }
  for (const href of links(html)) if (href.startsWith('/') && href !== '/') assert.ok(published.has(href), `${href} is published`);
  assert.ok(links(html).includes(WEIGHTS_SOURCE), 'the weights\' terms name their source');
  assert.match(html, /non-commercial \/ research-only/);
  // every runtime dependency is on the page (the build check holds the same rule)
  const named = new Set(COMPONENTS.map((component) => component.version));
  for (const dependency of Object.keys(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).dependencies)) assert.ok(named.has(`node_modules/${dependency}/package.json`), dependency);
});

test('Dresser Studio publishes its own licence and required copyright notice', () => {
  const files = new Map(noticeFiles(root, null)), html = licencesPage(root);
  assert.ok(files.get(`${LICENCES_DIR}/dresser-studio.txt`).equals(fs.readFileSync(path.join(root, 'LICENSE'))));
  assert.ok(files.get(`${LICENCES_DIR}/dresser-studio-notice.txt`).equals(fs.readFileSync(path.join(root, 'NOTICE'))));
  assert.match(html, /PolyForm Noncommercial License 1\.0\.0/);
  assert.match(html, /Required Notice: Copyright 2026-2027 GPTchatly/);
  assert.ok(links(html).includes(`/${LICENCES_DIR}/dresser-studio.txt`) && links(html).includes(`/${LICENCES_DIR}/dresser-studio-notice.txt`));
});

test('the privacy note names the one request outside the site exactly, and nothing when there is none', () => {
  assert.match(privacyPage(null), /makes no request outside this site/);
  assert.doesNotMatch(privacyPage(null), /GitHub/);
  const address = 'https://example.github.io/dresser-usage/usage.json';
  const html = privacyPage(address);
  assert.ok(html.includes(`<code>${address}</code>`) && html.includes('example.github.io'));
  assert.match(html, /It is the only request the app makes outside this site, and it sends nothing about you or your work\./);
  assert.doesNotMatch(html, /makes no request outside this site/);
  // when it is read, and who serves it: GitHub only for a GitHub Pages address
  assert.match(html, /When the app starts without a saved copy, and when it needs the figures \(the usage panel, or before a large download\)/);
  assert.ok(html.includes('example.github.io (GitHub Pages)') && html.includes('GitHub sees your network address'));
  const elsewhere = privacyPage('https://usage.example.org/usage.json');
  assert.doesNotMatch(elsewhere, /GitHub/);
  assert.ok(elsewhere.includes('from usage.example.org: <code>') && elsewhere.includes('its host sees your network address'));
  // an address is text on the page, never markup
  const hostile = privacyPage('https://example.github.io/u.json?a="><script>alert(1)</script>');
  assert.doesNotMatch(hostile, /<script>/);
  assert.match(hostile, /&quot;&gt;&lt;script&gt;/);
});

test('both pages need nothing the Content Security Policy forbids: no script, no style element, no outside resource', () => {
  for (const html of [licencesPage(root), privacyPage('https://example.github.io/u.json')]) {
    assert.doesNotMatch(html, /<script|<style|<link|<img|<iframe|<form|javascript:/i);
    assert.ok(links(html).includes('/'), 'a way back to the app');
  }
  assert.ok(links(licencesPage(root)).includes(`/${PRIVACY_PAGE}`) && links(privacyPage(null)).includes(`/${LICENCES_PAGE}`));
});

test('a build reads the snapshot address from siteConfig.ts, or the limits check\'s test address', () => {
  const source = fs.readFileSync(path.join(root, 'src/boot/siteConfig.ts'), 'utf8');
  const expected = /^export const SNAPSHOT_URL: string \| null = (null|'[^'\n]*');$/m.exec(source)[1];
  assert.equal(buildSnapshotUrl(root, {}), expected === 'null' ? null : expected.slice(1, -1));
  assert.equal(buildSnapshotUrl(root, { DRESSER_CHECK_SNAPSHOT_URL: 'http://127.0.0.1:4177/usage.json' }), 'http://127.0.0.1:4177/usage.json');
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'dresser-notices-'));
  try {
    fs.mkdirSync(path.join(copy, 'src/boot'), { recursive: true });
    fs.writeFileSync(path.join(copy, 'src/boot/siteConfig.ts'), source.replace(/^export const SNAPSHOT_URL: .*$/m, "export const SNAPSHOT_URL: string | null = 'https://example.github.io/u.json';"));
    assert.equal(buildSnapshotUrl(copy, {}), 'https://example.github.io/u.json');
    fs.writeFileSync(path.join(copy, 'src/boot/siteConfig.ts'), source.replace(/^export const SNAPSHOT_URL: .*$/m, 'export const SNAPSHOT_URL: string | null = ADDRESS;'));
    assert.throws(() => buildSnapshotUrl(copy, {}), /no longer sets SNAPSHOT_URL/);
  } finally { fs.rmSync(copy, { recursive: true, force: true }); }
});
