// NEW: Rebuild the included sample demonstration from the unedited sample SVG
// through the same importer, mirroring and arrangement functions as the app.
import { writeFile } from 'node:fs/promises';
import { createSamplePieces, sampleSourceModule } from './sample-fixture.mjs';

const { arrangeMirroredPair } = await sampleSourceModule('../src/project/patternArrangement.ts');
const { createProject, parseProject } = await sampleSourceModule('../src/project/project.ts');
const { analyzePatternTopology } = await sampleSourceModule('../src/project/sewingTopology.ts');
const [front, back, copy] = createSamplePieces();
const pair = arrangeMirroredPair(back, copy);
const pieces = [front, pair.source, pair.mirrored];
const seams = pieces.flatMap((piece) => analyzePatternTopology(piece, []).darts.map((dart, index) => ({
  id: `${piece.id}-dart-${index + 1}`, fromPieceId: piece.id, toPieceId: piece.id,
  fromEdge: dart.legA[0], toEdge: dart.legB[0], fromEdges: dart.legA, toEdges: dart.legB,
  kind: 'dart', reverse: true, color: '#cf8c4e',
})));
const edge = (piece, segment) => {
  const result = analyzePatternTopology(piece, seams).edges.find((candidate) => candidate.edgeIndices.includes(segment));
  if (!result) throw new Error(`Missing Sample sewing edge at ${piece.id}:${segment}`);
  return result.edgeIndices;
};
const connect = (id, from, fromSegment, to, toSegment, reverse, color) => {
  const fromEdges = edge(from, fromSegment), toEdges = edge(to, toSegment);
  seams.push({ id, fromPieceId: from.id, toPieceId: to.id, fromEdge: fromEdges[0], toEdge: toEdges[0], fromEdges, toEdges, kind: 'seam', reverse, color });
};
// NEW: Back panels have a 180° Y rotation, so the unmirrored half occupies the
// body's right side after arranging. End directions follow material traversal.
connect('sample-right-shoulder', front, 28, pair.source, 48, true, '#5678ba');
connect('sample-left-shoulder', front, 0, pair.mirrored, 48, false, '#5678ba');
connect('sample-right-side', front, 50, pair.source, 13, true, '#4b8b72');
connect('sample-left-side', front, 69, pair.mirrored, 13, false, '#4b8b72');
connect('sample-center-back', pair.source, 10, pair.mirrored, 10, false, '#8e75a5');
const project = createProject();
Object.assign(project, { name: 'Sample dress — darts and joined seams', templateId: 'custom', pieces, seamLinks: seams });
project.fabric.baseColor = '#a7bdb5';
project.simulation.windStrength = 0;
const validated = parseProject(JSON.stringify(project));
await writeFile(new URL('../examples/sample-dress.dresser.json', import.meta.url), `${JSON.stringify(validated, null, 2)}\n`);
console.log(`Created examples/sample-dress.dresser.json with ${pieces.length} unchanged-size pieces and ${seams.length} seams (${seams.filter((seam) => seam.kind === 'dart').length} darts).`);
