// Write the app's starting arrangement (scene positions) of a variant at a quality to a .f32 file, using the test build.
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const url = (p) => pathToFileURL(path.join(root, p)).href;
await import(url('tests/nedo-fixtures.mjs'));
const built = (file) => import(url(`.test-build/src/${file}.js`));
const mannequin = await built('mannequin/mannequin');
const { createProject, validatePiece } = await built('project/project');
const { prepareCloth } = await built('physics/drapeRunner');
const [variantFile, quality, outFile, compareFile] = process.argv.slice(2);
const v = await import(pathToFileURL(path.resolve(variantFile)).href);
const project = createProject();
project.pieces = v.pieces.map((piece, i) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, i));
project.seamLinks = v.seamLinks.map((s) => ({ ...s, reverse: s.reverse === true }));
const assets = mannequin.parseMannequinAssets(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8')));
const geometry = mannequin.createMannequinGeometry(assets, project.body, project.pose);
const t0 = performance.now();
const cloth = prepareCloth({ pieces: project.pieces, seamLinks: project.seamLinks, fabric: project.fabric, settings: { ...project.simulation, quality }, heightCm: 170, collider: mannequin.buildBodyCollider(geometry), geometry });
const ms = performance.now() - t0;
const P = Float32Array.from(cloth.scene.positions);
fs.writeFileSync(outFile, Buffer.from(P.buffer));
let line = `${path.basename(variantFile)} ${quality}: ${P.length / 3} vertices, prepareCloth ${ms.toFixed(0)} ms`;
if (compareFile) { const Q = new Float32Array(fs.readFileSync(compareFile).buffer.slice(0)); let d = 0; for (let i = 0; i < P.length; i += 3) d = Math.max(d, Math.hypot(P[i] - Q[i], P[i + 1] - Q[i + 1], P[i + 2] - Q[i + 2])); line += `, max change vs ${path.basename(compareFile)} ${(d * 1000).toFixed(4)} mm`; }
console.log(line);
