// ONLINE: the vendored nedo-web-sim is the upstream commit, byte for byte, except
// the files that a patch recorded in vendor/nedo-web-sim/PATCHES.md touches; the engine identity that keys remembered
// drapes (src/engine/identity.ts) names exactly that commit, those patches and the weights that are published.
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { engineSourceFiles, engineSourceHash } from '../scripts/engine-source-hash.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const vendor = path.join(root, 'vendor/nedo-web-sim');
const identity = await import('../.test-build/src/engine/identity.js');
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const walk = (folder) => fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => entry.isDirectory() ? walk(path.join(folder, entry.name)) : [path.join(folder, entry.name)]);
const upstream = new Map(fs.readFileSync(path.join(vendor, 'UPSTREAM.sha256'), 'utf8').trim().split('\n').map((line) => { const [hash, file] = line.split(/ {2}/); return [file, hash]; }));
const record = fs.readFileSync(path.join(vendor, 'PATCHES.md'), 'utf8');
// Under "## Patches", each patch is a "### P<n> …" heading with a "Files:" line of `paths`.
const patchSection = record.split(/^## Patches$/m)[1] ?? '';
const patches = [...patchSection.matchAll(/^### (P\d+)\b/gm)].map((match) => match[1]);
const patchedFiles = new Set([...patchSection.matchAll(/^Files: (.+)$/gm)].flatMap((match) => [...match[1].matchAll(/`([^`]+)`/g)].map((file) => file[1])));

test('every vendored file is the upstream commit\'s, unless a recorded patch touches it', () => {
  const files = walk(vendor).map((file) => path.relative(vendor, file).split(path.sep).join('/')).filter((file) => file !== 'UPSTREAM.sha256' && file !== 'PATCHES.md');
  assert.equal(upstream.size, 110);
  assert.deepEqual(files.filter((file) => !upstream.has(file) && !patchedFiles.has(file)), [], 'a file added to the upstream list must be named by a patch in PATCHES.md');
  assert.deepEqual([...upstream.keys()].filter((file) => !files.includes(file)), [], 'no upstream file is missing');
  const changed = files.filter((file) => sha256(path.join(vendor, file)) !== upstream.get(file));
  assert.deepEqual(changed.filter((file) => !patchedFiles.has(file)), [], 'a changed file must be named by a patch in PATCHES.md');
  assert.deepEqual([...patchedFiles].filter((file) => !changed.includes(file)), [], 'a file a patch names must differ from upstream');
});

test('the engine identity names the vendored commit, its patches and its published weights', () => {
  assert.match(record, new RegExp(`commit \`${identity.LIBRARY_COMMIT}\``));
  assert.equal(JSON.parse(fs.readFileSync(path.join(vendor, 'package.json'), 'utf8')).version, '0.6.1');
  assert.equal(identity.LIBRARY, 'nedo-web-sim 0.6.1');
  assert.deepEqual([...identity.PATCHES], patches, 'the identity lists the patches PATCHES.md records, in order');
  if (!patches.length) assert.match(patchSection, /^None\./m);
  const manifest = JSON.parse(fs.readFileSync(path.join(vendor, 'assets/weights/nedo-2026-12-05.manifest.json'), 'utf8'));
  const weights = manifest.artifacts[identity.PRECISION];
  assert.equal(weights.file, identity.WEIGHTS_FILE);
  assert.equal(weights.sha256, identity.WEIGHTS_SHA256);
  assert.equal(sha256(path.join(vendor, 'assets/weights', identity.WEIGHTS_FILE)), identity.WEIGHTS_SHA256, 'the published weights are the ones the identity names');
  assert.equal(manifest.upstream.sourceSha256, '2be06733c735120e89ad008b1a79e216290a3026db9b83d5cb6389e06b3c498f', 'converted from the checkpoint the local engine uses');
  const libraryWorld = fs.readFileSync(path.join(root, 'src/engine/libraryWorld.ts'), 'utf8');
  assert.ok(libraryWorld.includes(`assets/weights/${identity.WEIGHTS_FILE}'`), 'the worker fetches the same weights file');
  assert.equal(identity.ENGINE_IDENTITY, [`nedo-web-sim@${identity.LIBRARY_COMMIT}`, `source:sha256:${identity.ENGINE_SOURCE_SHA256}`,
    `patches:${patches.join(',') || 'none'}`, `weights:sha256:${identity.WEIGHTS_SHA256}`, `precision:${identity.PRECISION}`].join(';'));
});

test('the identity holds the hash of the engine source as it is: the vendored source with its patches and src/engine', () => {
  const files = engineSourceFiles(root);
  assert.ok(files.includes('vendor/nedo-web-sim/src/core/World.ts') && files.includes('src/engine/drape.ts') && files.includes('src/engine/session.ts'));
  assert.ok(!files.includes('src/engine/engineSource.ts'), 'the hash file itself is not hashed');
  assert.equal(identity.ENGINE_SOURCE_SHA256, engineSourceHash(root), 'src/engine/engineSource.ts is out of date: run node scripts/engine-source-hash.mjs --write');
  // Any change to a hashed file, a patch included, gives another hash; line endings do not.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'engine-source-'));
  try {
    for (const file of files) { fs.mkdirSync(path.dirname(path.join(scratch, file)), { recursive: true }); fs.copyFileSync(path.join(root, file), path.join(scratch, file)); }
    assert.equal(engineSourceHash(scratch), identity.ENGINE_SOURCE_SHA256);
    const drapeFile = path.join(scratch, 'src/engine/drape.ts');
    fs.writeFileSync(drapeFile, fs.readFileSync(drapeFile, 'utf8').replace(/\n/g, '\r\n'));
    assert.equal(engineSourceHash(scratch), identity.ENGINE_SOURCE_SHA256, 'CRLF line endings give the same hash');
    const kernel = path.join(scratch, 'vendor/nedo-web-sim/src/core/World.ts');
    fs.appendFileSync(kernel, '\n// a patch\n');
    assert.notEqual(engineSourceHash(scratch), identity.ENGINE_SOURCE_SHA256, 'a changed vendored file changes the identity');
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});
