// Largest difference (mm) between the app's starting arrangement and the slope-limited one, per piece.
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const url = (p) => pathToFileURL(path.join(root, p)).href;
await import(url('tests/nedo-fixtures.mjs'));
const built = (file) => import(url(`.test-build/src/${file}.js`));
const mannequin = await built('mannequin/mannequin');
const { createProject, validatePiece } = await built('project/project');
const mods = { ...(await built('physics/clothMesh')), ...(await built('physics/nedoScene')), ...(await built('physics/drapeRunner')) };
const { prepareSmooth } = await import('./smoothstart.mjs');
const [variantFile, quality = 'balanced'] = process.argv.slice(2);
const v = await import(pathToFileURL(path.resolve(variantFile)).href);
const project = createProject();
project.pieces = v.pieces.map((piece, i) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, i));
project.seamLinks = v.seamLinks.map((s) => ({ ...s, reverse: s.reverse === true }));
const assets = mannequin.parseMannequinAssets(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8')));
const geometry = mannequin.createMannequinGeometry(assets, project.body, project.pose);
const input = { pieces: project.pieces, seamLinks: project.seamLinks, fabric: project.fabric, settings: { ...project.simulation, quality }, heightCm: 170, collider: mannequin.buildBodyCollider(geometry), geometry };
const a = mods.prepareCloth(input), b = prepareSmooth(mods, input);
for (const m of a.state.pieceMetas) { let d = 0; for (let l = 0; l < m.vertexCount; l++) { const i = 3 * (m.startVertex + l); d = Math.max(d, Math.hypot(a.scene.positions[i] - b.scene.positions[i], a.scene.positions[i + 1] - b.scene.positions[i + 1], a.scene.positions[i + 2] - b.scene.positions[i + 2])); } console.log(m.pieceId.padEnd(18), (d * 1000).toFixed(3), 'mm'); }
