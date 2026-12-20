// Cloth and body cross-sections through a point, in the plane normal to a given direction. Prints the cloth polyline
// (in-plane coordinates u = horizontal-ish, v = other) and draws cloth + skin + padded body into a PNG.
// Usage: node section.mjs <variant.mjs> <drape.f32> <quality> <out.png> '[px,py,pz]' '[dx,dy,dz]' [halfMm]
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url'; import { createRequire } from 'node:module';
import { INK, sheetHtml, shoot } from './sheet-style.mjs';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const require = createRequire(path.join(root, 'package.json'));
const { chromium } = require('playwright-core');
const url = (p) => pathToFileURL(path.join(root, p)).href;
await import(url('tests/nedo-fixtures.mjs'));
const built = (file) => import(url(`.test-build/src/${file}.js`));
const mannequin = await built('mannequin/mannequin');
const { createProject, validatePiece } = await built('project/project');
const { prepareCloth } = await built('physics/drapeRunner');
const { skinnedCount } = await built('engine/motionBody');
const [variantFile, drapeFile, quality, outFile, Pj, Dj, halfArg = '60'] = process.argv.slice(2);
const v = await import(pathToFileURL(path.resolve(variantFile)).href);
const project = createProject();
project.pieces = v.pieces.map((piece, i) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, i));
project.seamLinks = v.seamLinks.map((s) => ({ ...s, reverse: s.reverse === true }));
const assets = mannequin.parseMannequinAssets(JSON.parse(fs.readFileSync(path.join(root, 'assets/models/makehuman-female.json'), 'utf8')));
const geometry = mannequin.createMannequinGeometry(assets, project.body, project.pose);
const cloth = prepareCloth({ pieces: project.pieces, seamLinks: project.seamLinks, fabric: project.fabric, settings: { ...project.simulation, quality }, heightCm: 170, collider: mannequin.buildBodyCollider(geometry), geometry });
const scene = cloth.scene;
const P = new Float32Array(fs.readFileSync(drapeFile).buffer.slice(0));
const skinned = skinnedCount(Float32Array.from(scene.body.positions));
const bodyPos = geometry.getAttribute('position').array, bodyIdx = geometry.index.array;
const padPos = scene.body.positions, padIdx = scene.body.triangles;
const Q = JSON.parse(Pj).map((x) => x / 1000), D0 = JSON.parse(Dj); const dl = Math.hypot(...D0); const D = D0.map((x) => x / dl);
// in-plane axes: e1 = horizontal component perpendicular to D, e2 = D x e1
let e1 = [D[2], 0, -D[0]]; const l1 = Math.hypot(...e1); let e2;
if (l1 < 1e-6) { e1 = [1, 0, 0]; e2 = [0, 0, 1]; } else { e1 = e1.map((x) => x / l1); e2 = [D[1] * e1[2] - D[2] * e1[1], D[2] * e1[0] - D[0] * e1[2], D[0] * e1[1] - D[1] * e1[0]]; }
const half = +halfArg / 1000;
function slice(pos, tri, limitVerts = Infinity) {
  const segs = [];
  const sd = (i) => (pos[3 * i] - Q[0]) * D[0] + (pos[3 * i + 1] - Q[1]) * D[1] + (pos[3 * i + 2] - Q[2]) * D[2];
  for (let t = 0; t < tri.length; t += 3) {
    const ids = [tri[t], tri[t + 1], tri[t + 2]]; if (ids.some((i) => i >= limitVerts)) continue;
    const s = ids.map(sd); const pts = [];
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) if ((s[a] < 0) !== (s[b] < 0)) { const k = s[a] / (s[a] - s[b]); const p = [0, 1, 2].map((c) => pos[3 * ids[a] + c] + (pos[3 * ids[b] + c] - pos[3 * ids[a] + c]) * k); const r = p.map((x, c) => x - Q[c]); pts.push([r[0] * e1[0] + r[1] * e1[1] + r[2] * e1[2], r[0] * e2[0] + r[1] * e2[1] + r[2] * e2[2]]); }
    if (pts.length === 2 && pts.every(([u, w]) => Math.abs(u) < half * 1.2 && Math.abs(w) < half * 1.2)) segs.push(pts);
  }
  return segs;
}
const clothSegs = slice(P, scene.triangles), skinSegs = slice(bodyPos, bodyIdx, skinned), padSegs = slice(padPos, padIdx);
console.log('e1', e1.map((x) => x.toFixed(2)).join(','), 'e2', e2.map((x) => x.toFixed(2)).join(','), 'cloth segs', clothSegs.length);
const S = 600 / (2 * half);
// On the sheet with its grid (ink blue at 6%, every 50 mm at 15%): cloth in ink blue, skin in muted ink, the padded body
// dashed, the point in highlighter yellow, and the key under the plot (sheet-style.mjs).
const svgSegs = (segs, col, w, dash) => segs.map(([[a, b], [c, d]]) => `<line x1="${300 + a * S}" y1="${300 - b * S}" x2="${300 + c * S}" y2="${300 - d * S}" stroke="${col}" stroke-width="${w}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`).join('');
const grid = Array.from({ length: Math.floor(half * 1000 / 10) * 2 + 1 }, (_, i) => (i - Math.floor(half * 100)) * 10).map((mm) => { const at = 300 + mm / 1000 * S, o = mm % 50 ? 0.06 : 0.15; return `<line x1="${at}" y1="0" x2="${at}" y2="600" stroke="${INK.blue}" stroke-opacity="${o}"/><line y1="${at}" x1="0" y2="${at}" x2="600" stroke="${INK.blue}" stroke-opacity="${o}"/>`; }).join('');
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" style="display:block"><rect width="600" height="600" fill="${INK.sheet}"/><g shape-rendering="crispEdges">${grid}</g>${svgSegs(padSegs, INK.body, 1.5, '5 3')}${svgSegs(skinSegs, INK.muted, 2)}${svgSegs(clothSegs, INK.blue, 3)}<circle cx="300" cy="300" r="5.5" fill="${INK.mark}" stroke="${INK.text}" stroke-width="1.25"/></svg>`;
const keyItems = [...(process.env.LABEL ? [{ label: process.env.LABEL, strong: true }] : []), { label: 'Cloth', color: INK.blue, kind: 'line', width: 3 }, { label: 'Skin', color: INK.muted, kind: 'line', width: 2 }, { label: 'Padded body', color: INK.body, kind: 'dash', width: 1.5 }, { label: 'Point', color: INK.mark, kind: 'dot' }, { label: 'Grid 10 mm' }];
const b = await chromium.launch({ channel: 'chrome', headless: true });
try { await shoot(b, sheetHtml({ bare: true, body: svg, keyItems }), outFile); } finally { await b.close(); }
console.log('written', outFile);
