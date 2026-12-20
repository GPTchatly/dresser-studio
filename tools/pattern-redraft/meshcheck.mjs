// mesher sanity at all qualities (min edge, NaN) and dart recognition through the app's topology
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
const built = (f) => import(pathToFileURL(path.join(root, `.test-build/src/${f}.js`)).href);
const { createProject, validatePiece } = await built('project/project');
const { createClothSimulationState } = await built('physics/clothMesh');
const { analyzePatternTopology, seamEdgeIndices, sewingEdgeLength } = await built('project/sewingTopology');
const v = await import(pathToFileURL(path.resolve(process.argv[2])).href);
const pieces = v.pieces.map((p, i) => validatePiece({ ...p, seamAllowanceMode: 'outside' }, i));
for (const [q, grid] of [['preview', 36], ['balanced', 26], ['precise', 18]]) {
  const st = createClothSimulationState(pieces, v.seamLinks, createProject().fabric, grid, { quality: q });
  const P = st.positions; let minE = Infinity, minM = Infinity, nan = 0;
  for (const m of st.pieceMetas) {
    const T = m.indices, M = m.materialPositions;
    for (let t = 0; t < T.length; t += 3) {
      const tri = [T[t], T[t + 1], T[t + 2]];
      for (let k = 0; k < 3; k++) {
        const a = tri[k], b = tri[(k + 1) % 3];
        minM = Math.min(minM, Math.hypot(M[3 * a] - M[3 * b], M[3 * a + 1] - M[3 * b + 1]));
        const ga = m.startVertex + a, gb = m.startVertex + b;
        minE = Math.min(minE, Math.hypot(P[3 * ga] - P[3 * gb], P[3 * ga + 1] - P[3 * gb + 1], P[3 * ga + 2] - P[3 * gb + 2]));
      }
    }
  }
  for (const x of P) if (!Number.isFinite(x)) nan++;
  console.log(`${q}: vertices ${st.vertexCount}, min pattern edge ${(minM * 1000).toFixed(2)} mm, min 3D edge ${(minE * 1000).toFixed(2)} mm, NaN ${nan}, seam constraints ${st.stitchPairs.length}`);
}
for (const p of pieces) {
  const t = analyzePatternTopology(p, v.seamLinks);
  if (t.darts.length) console.log(p.id, 'darts', JSON.stringify(t.darts.map((d) => ({ ...d, legs: undefined }))).slice(0, 400));
}
const byId = Object.fromEntries(pieces.map((p) => [p.id, p]));
for (const s of v.seamLinks) {
  const a = sewingEdgeLength(byId[s.fromPieceId], seamEdgeIndices(s, 'from')), b = sewingEdgeLength(byId[s.toPieceId], seamEdgeIndices(s, 'to'));
  console.log(`  ${s.id.padEnd(14)} ${a.toFixed(1)} / ${b.toFixed(1)} mm`);
}
