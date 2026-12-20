import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const built = (f) => import(pathToFileURL(path.join(root, `.test-build/src/${f}.js`)).href);
const { createProject, validatePiece } = await built('project/project');
const { createClothSimulationState } = await built('physics/clothMesh');
const v = await import(pathToFileURL(path.resolve(process.argv[2])).href);
const pieces = v.pieces.map((p, i) => validatePiece({ ...p, seamAllowanceMode: 'outside' }, i));
for (const [q, grid] of [['preview', 36], ['balanced', 26], ['precise', 18]]) {
  const st = createClothSimulationState(pieces, v.seamLinks, createProject().fabric, grid, { quality: q });
  const found = new Map();
  for (const m of st.pieceMetas) {
    const T = m.indices, M = m.materialPositions;
    for (let t = 0; t < T.length; t += 3) for (let k = 0; k < 3; k++) {
      const a = T[t + k], b = T[t + (k + 1) % 3], d = Math.hypot(M[3 * a] - M[3 * b], M[3 * a + 1] - M[3 * b + 1]) * 1000;
      if (d < Math.min(8, grid / 3)) found.set(`${m.pieceId} ${Math.min(a, b)}-${Math.max(a, b)}`, `${d.toFixed(2)} mm at (${(M[3 * a] * 1000).toFixed(1)},${(M[3 * a + 1] * 1000).toFixed(1)})-(${(M[3 * b] * 1000).toFixed(1)},${(M[3 * b + 1] * 1000).toFixed(1)})`);
    }
  }
  console.log(q, found.size, 'short edges'); for (const [k, s] of [...found].slice(0, 12)) console.log('  ', k, s);
}
