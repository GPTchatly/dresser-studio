// NEW (sleeves): notches (passmarks) on the stitch line, and the geometry of seams that sew only part
// of a chain or carry match points. A notch is stored as (source edge, t), so it stays on the same
// physical edge whatever the seam-allowance mode; the stitch-line position comes from getPatternOutlines.
import type { PatternNotch, PatternPiece, Point2D, SeamLink } from '../types/garment';
import { getPatternOutlines } from './seamAllowance';
import { pieceEdgeCount, pieceLoops, edgeEnds, loopOf } from './pieceLoops';

export const MAX_NOTCHES_PER_PIECE = 200;
/** Ticks closer than this along the stitch line form one double or triple notch. */
export const NOTCH_MERGE_MM = 4;

export interface EdgePosition { edge: number; t: number; distance: number; point: Point2D }

/** The nearest position on any loop edge of `edges` (pairs a, b) to a point. */
export function nearestEdgePosition(edges: Array<{ a: Point2D; b: Point2D } | null | undefined>, point: Point2D): EdgePosition | null {
  let best: EdgePosition | null = null;
  edges.forEach((edge, index) => {
    if (!edge) return;
    const dx = edge.b.x - edge.a.x, dy = edge.b.y - edge.a.y, squared = dx * dx + dy * dy;
    if (squared < 1e-12) return;
    const t = Math.max(0, Math.min(1, ((point.x - edge.a.x) * dx + (point.y - edge.a.y) * dy) / squared));
    const at = { x: edge.a.x + t * dx, y: edge.a.y + t * dy };
    const distance = Math.hypot(point.x - at.x, point.y - at.y);
    if (!best || distance < best.distance - 1e-9) best = { edge: index, t, distance, point: at };
  });
  return best;
}

/** Edges of the editable (drawn) outline and holes, numbered as sewing edges are. */
export function drawnEdges(piece: Pick<PatternPiece, 'points' | 'holes'>): Array<{ a: Point2D; b: Point2D } | null> {
  const loops = pieceLoops(piece);
  return Array.from({ length: pieceEdgeCount(piece) }, (_, edge) => edgeEnds(loops, edge));
}

/** A notch's position and outward normal on the stitch line (or the drawn line when `drawn`). */
export function notchGeometry(piece: PatternPiece, notch: PatternNotch, drawn = false): { point: Point2D; normal: Point2D } | null {
  const edge = drawn ? drawnEdges(piece)[notch.edge] : getPatternOutlines(piece).stitchEdges[notch.edge];
  if (!edge) return null;
  const dx = edge.b.x - edge.a.x, dy = edge.b.y - edge.a.y, length = Math.hypot(dx, dy);
  if (length < 1e-9) return null;
  // A loop runs either way round; the outward side is the one away from the material.
  const loop = loopOf(pieceLoops(piece), notch.edge);
  const points = loop?.points ?? piece.points;
  const area = points.reduce((sum, point, index) => { const next = points[(index + 1) % points.length]; return sum + point.x * next.y - next.x * point.y; }, 0);
  const sign = (area > 0 ? 1 : -1) * (loop && loop.hole >= 0 ? -1 : 1);
  return { point: { x: edge.a.x + dx * notch.t, y: edge.a.y + dy * notch.t }, normal: { x: sign * dy / length, y: -sign * dx / length } };
}

/** Valid notches only, sorted by edge and t, merged when closer than NOTCH_MERGE_MM. */
export function normalizeNotches(piece: PatternPiece, notches: PatternNotch[] | undefined = piece.notches): PatternNotch[] {
  if (!notches?.length) return [];
  const count = pieceEdgeCount(piece), edges = getPatternOutlines(piece).stitchEdges;
  const valid = notches.filter((notch) => Number.isInteger(notch.edge) && notch.edge >= 0 && notch.edge < count && Number.isFinite(notch.t))
    .map((notch) => ({ edge: notch.edge, t: Math.max(0, Math.min(1, notch.t)), count: (notch.count === 2 || notch.count === 3 ? notch.count : 1) as 1 | 2 | 3 }))
    .sort((a, b) => a.edge - b.edge || a.t - b.t);
  const position = (notch: PatternNotch) => { const edge = edges[notch.edge]; return edge ? { x: edge.a.x + (edge.b.x - edge.a.x) * notch.t, y: edge.a.y + (edge.b.y - edge.a.y) * notch.t } : { x: 0, y: 0 }; };
  const merged: PatternNotch[] = [];
  for (const notch of valid) {
    const previous = merged[merged.length - 1];
    if (previous) {
      const a = position(previous), b = position(notch);
      if (Math.hypot(a.x - b.x, a.y - b.y) < NOTCH_MERGE_MM) {
        previous.count = Math.min(3, previous.count + notch.count) as 1 | 2 | 3;
        continue;
      }
    }
    merged.push({ ...notch });
  }
  return merged.slice(0, MAX_NOTCHES_PER_PIECE);
}

/** Toggle a notch at a stitch-line position: a click near an existing notch removes it. */
export function toggleNotchAt(piece: PatternPiece, position: { edge: number; t: number }, count: 1 | 2 | 3 = 1): PatternNotch[] {
  const current = normalizeNotches(piece), edges = getPatternOutlines(piece).stitchEdges;
  const at = (edge: number, t: number) => { const e = edges[edge]; return e ? { x: e.a.x + (e.b.x - e.a.x) * t, y: e.a.y + (e.b.y - e.a.y) * t } : null; };
  const clicked = at(position.edge, position.t);
  if (!clicked) return current;
  const near = current.findIndex((notch) => { const p = at(notch.edge, notch.t); return !!p && Math.hypot(p.x - clicked.x, p.y - clicked.y) < 6; });
  if (near >= 0) return current.filter((_, index) => index !== near);
  if (current.length >= MAX_NOTCHES_PER_PIECE) throw new Error(`A piece can carry at most ${MAX_NOTCHES_PER_PIECE} notches.`);
  return normalizeNotches(piece, [...current, { edge: position.edge, t: position.t, count }]);
}

interface ChainSegment { edge: number; a: Point2D; b: Point2D; length: number; start: number }
export interface ChainGeometry { segments: ChainSegment[]; length: number }

/** The stitch-line chain of a seam side: segments with cumulative start, as the mesher measures it. */
export function chainGeometry(piece: PatternPiece, edges: number[]): ChainGeometry {
  const stitch = getPatternOutlines(piece).stitchEdges;
  let length = 0;
  const segments: ChainSegment[] = [];
  for (const edge of edges) {
    const segment = stitch[edge];
    if (!segment) continue;
    const segmentLength = Math.hypot(segment.b.x - segment.a.x, segment.b.y - segment.a.y);
    segments.push({ edge, a: segment.a, b: segment.b, length: segmentLength, start: length });
    length += segmentLength;
  }
  return { segments, length };
}

/** A point at a fraction of a chain's stitch length. */
export function chainPoint(chain: ChainGeometry, fraction: number): Point2D {
  const distance = Math.max(0, Math.min(1, fraction)) * chain.length;
  for (const segment of chain.segments) {
    if (segment.length <= 1e-9 || distance > segment.start + segment.length + 1e-9) continue;
    const t = Math.max(0, Math.min(1, (distance - segment.start) / segment.length));
    return { x: segment.a.x + t * (segment.b.x - segment.a.x), y: segment.a.y + t * (segment.b.y - segment.a.y) };
  }
  const last = chain.segments[chain.segments.length - 1];
  return last ? { ...last.b } : { x: 0, y: 0 };
}

/** The notches lying on a chain, as fractions of its stitch length in chain order. */
export function chainNotches(piece: PatternPiece, edges: number[]): Array<{ fraction: number; count: 1 | 2 | 3 }> {
  const chain = chainGeometry(piece, edges);
  if (chain.length <= 1e-9) return [];
  const out: Array<{ fraction: number; count: 1 | 2 | 3 }> = [];
  for (const notch of normalizeNotches(piece)) {
    const segment = chain.segments.find((item) => item.edge === notch.edge);
    if (!segment) continue;
    out.push({ fraction: (segment.start + notch.t * segment.length) / chain.length, count: notch.count });
  }
  return out.sort((a, b) => a.fraction - b.fraction);
}

/** NEW (sleeves): the sewn part of a chain; [0, 1] for every seam saved before sleeves. */
export function seamSpan(seam: SeamLink, side: 'from' | 'to'): [number, number] {
  const span = side === 'from' ? seam.fromSpan : seam.toSpan;
  if (!span || !(span[1] - span[0] > 1e-9)) return [0, 1];
  return [Math.max(0, Math.min(1, span[0])), Math.max(0, Math.min(1, span[1]))];
}

/**
 * NEW (sleeves): the monotone map from the from-side's span parameter u (0–1) to the to-side's, in
 * the from-side's direction (`reverse` already applied). Knots are the match points; between them
 * the map is linear, so ease spreads evenly between notches. No matches: the identity, as before.
 */
export interface SeamParameterMap { knots: Array<[number, number]>; forward: (u: number) => number; inverse: (v: number) => number; identity: boolean }
export function seamParameterMap(seam: Pick<SeamLink, 'matches' | 'fromSpan' | 'toSpan' | 'reverse'>): SeamParameterMap {
  const [f0, f1] = seamSpan(seam as SeamLink, 'from'), [g0, g1] = seamSpan(seam as SeamLink, 'to');
  const inner: Array<[number, number]> = [];
  for (const match of seam.matches ?? []) {
    if (!Array.isArray(match) || match.length !== 2 || !match.every(Number.isFinite)) continue;
    const u = (match[0] - f0) / (f1 - f0), local = (match[1] - g0) / (g1 - g0), v = seam.reverse ? 1 - local : local;
    if (u > 1e-6 && u < 1 - 1e-6 && v > 1e-6 && v < 1 - 1e-6) inner.push([u, v]);
  }
  inner.sort((a, b) => a[0] - b[0]);
  const knots: Array<[number, number]> = [[0, 0]];
  for (const knot of inner) {
    const previous = knots[knots.length - 1];
    // A match that would fold the seam back on itself is ignored.
    if (knot[0] > previous[0] + 1e-6 && knot[1] > previous[1] + 1e-6) knots.push(knot);
  }
  knots.push([1, 1]);
  const along = (x: number, from: 0 | 1) => {
    const value = Math.max(0, Math.min(1, x)), to = from === 0 ? 1 : 0;
    for (let index = 1; index < knots.length; index++) {
      const a = knots[index - 1], b = knots[index];
      if (value <= b[from] + 1e-12 || index === knots.length - 1) {
        const span = b[from] - a[from];
        return span <= 1e-12 ? a[to] : a[to] + (b[to] - a[to]) * (value - a[from]) / span;
      }
    }
    return value;
  };
  return { knots, forward: (u) => along(u, 0), inverse: (v) => along(v, 1), identity: knots.length === 2 };
}

/** A from-side span parameter u to a to-chain fraction, through the matches, span and reverse. */
export function toChainFraction(seam: SeamLink, map: SeamParameterMap, u: number): number {
  const [g0, g1] = seamSpan(seam, 'to'), v = map.forward(u), local = seam.reverse ? 1 - v : v;
  return g0 + (g1 - g0) * local;
}
