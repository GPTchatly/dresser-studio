// Emit the template-0 TypeScript block from a variant module, in the style of src/data/templates.ts
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const v = await import(pathToFileURL(path.resolve(process.argv[2])).href);
const num = (x) => String(Math.round(x * 10) / 10);
const pt = (q) => `{ x: ${num(q.x)}, y: ${num(q.y)} }`;
const arr = (a) => `[${a.map(num).join(', ')}]`;
const ptsBlock = (pts, indent, per) => { const lines = []; for (let i = 0; i < pts.length; i += per) lines.push(indent + pts.slice(i, i + per).map(pt).join(', ') + ','); return lines.join('\n'); };
const piece = (p) => {
  const head = `        id: '${p.id}', name: '${p.name}', side: '${p.side}', seamAllowanceMm: ${p.seamAllowanceMm}, color: '${p.color}'${p.symmetry ? ', symmetry: true' : ''},`;
  const pl = p.placement3D;
  const place = `        placement3D: { positionMm: ${arr(pl.positionMm)}, rotationDeg: ${arr(pl.rotationDeg)}, curvature: { axis: '${pl.curvature.axis}', amount: ${pl.curvature.amount} } },`;
  const pts = p.points.length <= 4 ? `        points: [${p.points.map(pt).join(', ')}],` : `        points: [\n${ptsBlock(p.points, '          ', 4)}\n        ],`;
  return `      {\n${head}\n${pts}\n${place}\n      },`;
};
const link = (l) => {
  const parts = [`id: '${l.id}'`, `fromPieceId: '${l.fromPieceId}'`, `toPieceId: '${l.toPieceId}'`, `fromEdge: ${l.fromEdge}`, `toEdge: ${l.toEdge}`];
  if (l.fromEdges) parts.push(`fromEdges: [${l.fromEdges.join(', ')}]`);
  if (l.toEdges) parts.push(`toEdges: [${l.toEdges.join(', ')}]`);
  if (l.kind) parts.push(`kind: '${l.kind}'`);
  if (l.reverse) parts.push('reverse: true');
  parts.push(`color: '${l.color}'`);
  return `      { ${parts.join(', ')} },`;
};
const groups = [
  ['strap-', '      // NEW: straps attach along their short edges, leaving the neckline open.'],
  ['front-dart-', '      // ONLINE (default pattern): side bust darts, each a V notch sewn to itself.'],
  ['bodice-', '      // ONLINE (default pattern): each side seam is one chain in contour order; the front chain skips the dart legs.'],
  ['skirt-dart-', '      // ONLINE (default pattern): back waist darts shape the skirt over the seat.'],
  ['skirt-', null],
  ['back-', null],
];
const out = [];
const used = new Set();
for (const [prefix, comment] of groups) {
  const ls = v.seamLinks.filter((l) => l.id.startsWith(prefix) && !used.has(l.id));
  if (!ls.length) continue;
  if (comment) out.push(comment);
  for (const l of ls) { used.add(l.id); out.push(link(l)); }
}
if (used.size !== v.seamLinks.length) throw new Error('unemitted links');
const block = `  {
    id: 'long-dress-1', templateNumber: '1',
    name: 'LONG SUMMER SILK DRESS', category: 'Dresses', audience: 'women', fabric: FABRIC_PRESETS[0],
    // ONLINE (default pattern): drafted on the default mannequin's measured body. The old cut had no shaping, so it
    // bulged at the side seams, and its straps were shorter than the shoulder path, so they slid off when walking.
    // Front: side bust darts made by pivoting the underarm 36 degrees about the bust point. The dart also takes the
    // armhole gape: with less pivot the armhole edge below the strap was too long and buckled into a sharp fold beside
    // the strap. Once the dart is sewn the armhole runs in one line from the strap down the side of the bust, so neither
    // a fold nor a wing of cloth stands in front of the armpit. The straps are cut 300 mm, shorter than the 330 mm
    // shoulder path, because this silk stretches about 17% under the dress's weight: at 300 mm the darts point at the
    // bust (at 330 mm the front hung 3 cm low and bulged above the bust). The back straps sit nearer the centre back than
    // the front ones, so they stay on the shoulders. Side seams follow the body's plumb line (front/back split from the
    // measured half girths) and are walked notch to notch; the back skirt has trued waist darts, a swayback dip and room
    // over the seat.
    pieces: [
${v.pieces.map(piece).join('\n')}
    ],
    seamLinks: [
${out.join('\n')}
    ],
  },`;
process.stdout.write(block + '\n');
