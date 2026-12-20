// NEW: exact outline measurements, drafting-table layout and physical-scale SVG export.
import type { PatternPiece, Point2D, SeamLink } from '../types/garment';
import { computePolygonMetrics } from '../physics/clothMesh';
import { getPatternOutlines } from './seamAllowance';
import { seamEdgeIndices, sewingEdgeLength } from './sewingTopology';
import { pieceEdgeCount } from './pieceLoops';
import { normalizeNotches, seamSpan } from './notches';

export function pieceOffset(piece: PatternPiece): Point2D {
  return piece.layoutOffsetMm ?? { x: piece.side === 'back' ? 1000 : 0, y: 0 };
}
export function edgeLength(piece: PatternPiece, edge: number): number {
  // NEW: sewing lengths are measured on the stitch line, including pre-existing allowances.
  const segment = getPatternOutlines(piece).stitchEdges[edge];
  return segment ? Math.hypot(segment.a.x - segment.b.x, segment.a.y - segment.b.y) : 0;
}
export function seamMismatch(seam: SeamLink, pieces: PatternPiece[]): number | null {
  if (seam.fromEdge === undefined || seam.toEdge === undefined) return null;
  const from = pieces.find((piece) => piece.id === seam.fromPieceId), to = pieces.find((piece) => piece.id === seam.toPieceId);
  if (!from || !to) return null;
  // NEW (sleeves): a seam on part of an edge compares the sewn parts only.
  const part = (side: 'from' | 'to') => { const span = seamSpan(seam, side); return span[1] - span[0]; };
  return Math.abs(sewingEdgeLength(from, seamEdgeIndices(seam, 'from')) * part('from') - sewingEdgeLength(to, seamEdgeIndices(seam, 'to')) * part('to'));
}
export function polygonSelfIntersects(points: Point2D[]): boolean {
  const cross = (a: Point2D, b: Point2D, c: Point2D) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  for (let i = 0; i < points.length; i++) for (let j = i + 2; j < points.length; j++) {
    if (i === 0 && j === points.length - 1) continue;
    const a = points[i], b = points[(i + 1) % points.length], c = points[j], d = points[(j + 1) % points.length];
    if (cross(a, b, c) * cross(a, b, d) < 0 && cross(c, d, a) * cross(c, d, b) < 0) return true;
  }
  return false;
}

// UPDATED: export both geometric boundaries at true millimetre scale, without changing fit.
export function exportPatternSvg(pieces: PatternPiece[]): string {
  let cursor = 20, maxHeight = 0;
  const escape = (value: string) => value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char] ?? char);
  const content = pieces.map((piece) => {
    const outlines = getPatternOutlines(piece);
    if (outlines.error) throw new Error(`${piece.name}: ${outlines.error}`);
    const metrics = computePolygonMetrics(outlines.cut);
    const minX = Math.min(...outlines.cut.map((point) => point.x)), maxY = Math.max(...outlines.cut.map((point) => point.y));
    const x = cursor;
    cursor += metrics.widthMm + 35;
    maxHeight = Math.max(maxHeight, metrics.heightMm + 88);
    const loop = (points: Point2D[]) => points.map((point, index) => `${index ? 'L' : 'M'}${(point.x - minX + x).toFixed(3)},${(maxY - point.y + 35).toFixed(3)}`).join(' ') + ' Z';
    // NEW (holes): each hole is a further subpath of the same line, so importers see it inside its piece.
    const path = (points: Point2D[], holes: Point2D[][] = []) => [points, ...holes].map(loop).join(' ');
    const enabled = piece.seamAllowanceMode === 'outside' || piece.seamAllowanceMode === 'inside';
    const widths = Array.from({ length: pieceEdgeCount(piece) }, (_, edge) => piece.seamAllowanceOverridesMm?.[edge] ?? (edge < piece.points.length ? piece.seamAllowanceMm : 0));
    const varying = widths.some((width) => width !== piece.seamAllowanceMm);
    const description = enabled ? `${piece.seamAllowanceMode === 'inside' ? 'Existing' : 'Added'} allowance: ${piece.seamAllowanceMm} mm${varying ? ' · edge overrides listed in metadata' : ''}` : 'No allowance applied';
    const metadata = escape(JSON.stringify({ seamAllowanceMode: piece.seamAllowanceMode ?? 'none', defaultWidthMm: piece.seamAllowanceMm, edgeWidthsMm: enabled ? widths : widths.map(() => 0) }));
    // NEW (sleeves): notches, 6 mm ticks across the cut line at their stitch-line position (double/triple 3 mm apart).
    const area = outlines.stitch.reduce((sum, point, at) => { const next = outlines.stitch[(at + 1) % outlines.stitch.length]; return sum + point.x * next.y - next.x * point.y; }, 0);
    const ticks = normalizeNotches(piece).flatMap((notch) => {
      const edge = outlines.stitchEdges[notch.edge]; if (!edge) return [];
      const dx = edge.b.x - edge.a.x, dy = edge.b.y - edge.a.y, length = Math.hypot(dx, dy); if (length < 1e-9) return [];
      const sign = (area > 0 ? 1 : -1) * (notch.edge >= piece.points.length ? -1 : 1), nx = sign * dy / length, ny = -sign * dx / length;
      // A 6 mm cut in from the cut line, the length the importer reads back as a notch.
      const outer = enabled ? piece.seamAllowanceMm : 0;
      return Array.from({ length: notch.count }, (_, k) => {
        const shift = (k - (notch.count - 1) / 2) * 3, bx = edge.a.x + dx * notch.t + dx / length * shift, by = edge.a.y + dy * notch.t + dy / length * shift;
        const at = (px: number, py: number) => `${(px - minX + x).toFixed(3)},${(maxY - py + 35).toFixed(3)}`;
        return `M${at(bx + nx * (outer + 1), by + ny * (outer + 1))} L${at(bx + nx * (outer - 5), by + ny * (outer - 5))}`;
      });
    });
    const notchPath = ticks.length ? `<path data-line="notch" d="${ticks.join(' ')}" fill="none" stroke="#172e2b" stroke-width="0.4"/>` : '';
    return `<g id="${escape(piece.id)}"><title>${escape(piece.name)}</title><metadata>${metadata}</metadata><path data-line="cut" d="${path(outlines.cut, outlines.cutHoles)}" fill="none" stroke="#172e2b" stroke-width="0.5"/>${notchPath}${enabled ? `<path data-line="stitch" d="${path(outlines.stitch, outlines.stitchHoles)}" fill="none" stroke="#357b66" stroke-width="0.35" stroke-dasharray="3 2"/>` : ''}<text x="${x}" y="22" font-family="sans-serif" font-size="5">${escape(piece.name)} · ${piece.side}</text><text x="${x}" y="${metrics.heightMm + 48}" font-family="sans-serif" font-size="4">${escape(description)}</text><text x="${x}" y="${metrics.heightMm + 56}" font-family="sans-serif" font-size="4">Solid: cut line · dashed: stitch line</text></g>`;
  }).join('\n');
  const width = Math.max(cursor + 20, 200), height = Math.max(maxHeight + 75, 190);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}">\n<title>Dresser cutting and stitching lines at 1:1</title>\n${content}\n<g transform="translate(20 ${height - 65})"><rect width="50" height="50" fill="none" stroke="#111" stroke-width="0.4"/><text x="58" y="25" font-family="sans-serif" font-size="5">50 × 50 mm scale check — print at 100%</text></g>\n</svg>`;
}
