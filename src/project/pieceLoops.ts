// NEW (holes): a piece is one outline plus optional inner holes (cut-outs, fisheye darts).
// Every closed boundary is a "loop". Vertices and edges are numbered through all loops: the
// outline first (0 … n−1, as before), then each hole in order. Edge i joins vertex i to the next
// vertex of the same loop, so seams, darts and per-edge allowances address hole edges exactly
// like outline edges, and projects without holes keep every index they had.
import type { PatternPiece, Point2D } from '../types/garment';

export interface PieceLoop {
  /** First global vertex/edge index of this loop. */
  start: number;
  count: number;
  points: Point2D[];
  /** −1 for the outline, otherwise the hole number (0-based). */
  hole: number;
}

export const MAX_HOLES_PER_PIECE = 64;
export const MAX_HOLE_POINTS = 2000;
/**
 * ONLINE (opened-file bound 4): a stranger's project file can hold 64 holes of 2,000 points in
 * every piece, and checking them compares every hole with the outline and with every other hole. These
 * budgets refuse such a file before the comparisons start, on the main thread or anywhere else.
 */
export const MAX_HOLE_POINTS_PER_PIECE = 10_000;
/**
 * Segment and point comparisons one piece's hole check may make (counted before it starts). An 800-point outline
 * with 10,000 hole points costs 26 million; 10 million took 0.18 s to open on the reference PC (2026-12-15).
 */
export const MAX_HOLE_CHECKS_PER_PIECE = 32_000_000;
/** And all the pieces of one project together (about 1.2 s to open on the reference PC). */
export const MAX_HOLE_CHECKS_PER_PROJECT = 64_000_000;
/**
 * ONLINE (Stage 6 review, F2): an outline's own crossings, its seam allowance and its holes were checked by comparing
 * every segment with every other one. These checks now compare only segments whose extents overlap (a sweep along x
 * or y) and test points only against the edges level with them, so an ordinary outline costs a few comparisons per
 * segment. Every comparison is still counted, from the first check to the last, and a piece or a project whose checks
 * go past these budgets is refused, so a shape made to defeat the sweep cannot hold the page. A comparison takes about
 * 40 ns; ordinary pieces make a few hundred to 75,000 (measured figures are in limits/hobby.json).
 */
export const MAX_OUTLINE_CHECKS_PER_PIECE = 8_000_000;
export const MAX_OUTLINE_CHECKS_PER_PROJECT = 32_000_000;
export const OUTLINE_CHECKS_MESSAGE = `Checking its outline, seam allowance and holes would take more than the ${MAX_OUTLINE_CHECKS_PER_PIECE.toLocaleString('en')} comparisons allowed for one piece. Simplify the outline or its holes.`;
/** Comparisons made so far and the most allowed; `spend` throws CheckBudgetError past the limit. */
export interface CheckWork { done: number; limit: number }
export class CheckBudgetError extends Error {}
function spend(work: CheckWork | undefined, amount: number): void {
  if (!work) return;
  work.done += amount;
  if (work.done > work.limit) throw new CheckBudgetError(OUTLINE_CHECKS_MESSAGE);
}

export function loopsOf(outline: Point2D[], holes: Point2D[][] = []): PieceLoop[] {
  const loops: PieceLoop[] = [{ start: 0, count: outline.length, points: outline, hole: -1 }];
  let start = outline.length;
  holes.forEach((points, hole) => { loops.push({ start, count: points.length, points, hole }); start += points.length; });
  return loops;
}
export function pieceLoops(piece: Pick<PatternPiece, 'points' | 'holes'>): PieceLoop[] {
  return loopsOf(piece.points, piece.holes ?? []);
}
export function pieceEdgeCount(piece: Pick<PatternPiece, 'points' | 'holes'>): number {
  return piece.points.length + (piece.holes ?? []).reduce((sum, hole) => sum + hole.length, 0);
}
export function pieceVertices(piece: Pick<PatternPiece, 'points' | 'holes'>): Point2D[] {
  return [...piece.points, ...(piece.holes ?? []).flat()];
}
/** The loop holding a global edge or vertex index, or undefined when out of range. */
export function loopOf(loops: PieceLoop[], index: number): PieceLoop | undefined {
  if (!Number.isInteger(index) || index < 0) return undefined;
  return loops.find((loop) => index >= loop.start && index < loop.start + loop.count);
}
export function nextInLoop(loop: PieceLoop, index: number): number {
  return loop.start + (index - loop.start + 1) % loop.count;
}
export function previousInLoop(loop: PieceLoop, index: number): number {
  return loop.start + (index - loop.start + loop.count - 1) % loop.count;
}
/** The two end points of a global edge index. */
export function edgeEnds(loops: PieceLoop[], edge: number): { a: Point2D; b: Point2D } | null {
  const loop = loopOf(loops, edge);
  if (!loop) return null;
  const local = edge - loop.start;
  return { a: loop.points[local], b: loop.points[(local + 1) % loop.count] };
}
/** Replace one vertex (global index) and return the piece's new outline and holes. */
export function withVertex(piece: Pick<PatternPiece, 'points' | 'holes'>, index: number, point: Point2D): { points: Point2D[]; holes?: Point2D[][] } {
  const loop = loopOf(pieceLoops(piece), index);
  if (!loop) return { points: piece.points, ...(piece.holes ? { holes: piece.holes } : {}) };
  if (loop.hole < 0) return { points: piece.points.map((current, at) => at === index ? point : current), ...(piece.holes ? { holes: piece.holes } : {}) };
  return { points: piece.points, holes: (piece.holes ?? []).map((hole, number) => number !== loop.hole ? hole : hole.map((current, at) => at === index - loop.start ? point : current)) };
}
/** Short edge label: outline edges keep "E3"; hole edges read "H1·E2". */
export function edgeName(piece: Pick<PatternPiece, 'points' | 'holes'>, edge: number): string {
  const loop = loopOf(pieceLoops(piece), edge);
  if (!loop || loop.hole < 0) return `E${edge + 1}`;
  return `H${loop.hole + 1}·E${edge - loop.start + 1}`;
}

export function polygonArea(points: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) { const a = points[i], b = points[(i + 1) % points.length]; sum += a.x * b.y - b.x * a.y; }
  return sum / 2;
}
/** Even-odd test; a point on the boundary may go either way. */
export function pointInPolygon(point: Point2D, polygon: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/** Inside the material: inside the outline and outside every hole. */
export function pointInPiece(point: Point2D, outline: Point2D[], holes: Point2D[][] = []): boolean {
  return pointInPolygon(point, outline) && !holes.some((hole) => pointInPolygon(point, hole));
}
function cross(a: Point2D, b: Point2D, c: Point2D): number { return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); }
/** True when segments a–b and c–d cross or touch (shared points and overlaps count). */
export function segmentsMeet(a: Point2D, b: Point2D, c: Point2D, d: Point2D, epsilon = 1e-9): boolean {
  if (Math.max(a.x, b.x) + epsilon < Math.min(c.x, d.x) || Math.max(c.x, d.x) + epsilon < Math.min(a.x, b.x)
    || Math.max(a.y, b.y) + epsilon < Math.min(c.y, d.y) || Math.max(c.y, d.y) + epsilon < Math.min(a.y, b.y)) return false;
  const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
  const tolerance = epsilon * Math.max(1, Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(d.x - c.x, d.y - c.y));
  const sign = (value: number) => value > tolerance ? 1 : value < -tolerance ? -1 : 0;
  const s1 = sign(d1), s2 = sign(d2), s3 = sign(d3), s4 = sign(d4);
  if (s1 * s2 < 0 && s3 * s4 < 0) return true;
  const within = (p: Point2D, q: Point2D, r: Point2D) => r.x >= Math.min(p.x, q.x) - epsilon && r.x <= Math.max(p.x, q.x) + epsilon
    && r.y >= Math.min(p.y, q.y) - epsilon && r.y <= Math.max(p.y, q.y) + epsilon;
  return (s1 === 0 && within(a, b, c)) || (s2 === 0 && within(a, b, d)) || (s3 === 0 && within(c, d, a)) || (s4 === 0 && within(c, d, b));
}
/**
 * ONLINE (F2): calls `meet(i, j)` for the segments i of the closed loop `first` and j of `second` (or i < j, both of
 * `first`, when `second` is null) whose extents along the sweep axis, grown by `margin`, overlap, until one returns
 * true. A pair left out has boxes further apart than `margin`, so no check with that tolerance can find it meeting.
 * The axis is the one along which the segments overlap less (their summed extents over the loops' extent).
 */
export function sweepSegmentPairs(first: Point2D[], second: Point2D[] | null, margin: number, meet: (i: number, j: number) => boolean, work?: CheckWork): boolean {
  const n = first.length, m = second ? second.length : 0, total = n + m;
  const end = (k: number, step: 0 | 1) => k < n ? first[(k + step) % n] : second![(k - n + step) % m];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, spanX = 0, spanY = 0;
  for (let k = 0; k < total; k++) {
    const a = end(k, 0), b = end(k, 1);
    spanX += Math.abs(b.x - a.x); spanY += Math.abs(b.y - a.y);
    minX = Math.min(minX, a.x); maxX = Math.max(maxX, a.x); minY = Math.min(minY, a.y); maxY = Math.max(maxY, a.y);
  }
  const densityX = maxX > minX ? spanX / (maxX - minX) : Infinity, densityY = maxY > minY ? spanY / (maxY - minY) : Infinity;
  const alongX = densityX <= densityY;
  const lo = new Float64Array(total), hi = new Float64Array(total);
  for (let k = 0; k < total; k++) {
    const a = end(k, 0), b = end(k, 1), u = alongX ? a.x : a.y, v = alongX ? b.x : b.y;
    lo[k] = Math.min(u, v) - margin; hi[k] = Math.max(u, v) + margin;
    if (!(lo[k] <= hi[k])) { lo[k] = -Infinity; hi[k] = Infinity; } // not a number: compared with everything
  }
  const order = Array.from({ length: total }, (_, k) => k).sort((p, q) => lo[p] - lo[q]);
  const activeFirst: number[] = [], activeSecond: number[] = [];
  for (const k of order) {
    const fromFirst = k < n, partners = second && fromFirst ? activeSecond : activeFirst;
    let kept = 0;
    for (let at = 0; at < partners.length; at++) if (hi[partners[at]] >= lo[k]) partners[kept++] = partners[at];
    partners.length = kept;
    spend(work, kept + 1);
    for (let at = 0; at < kept; at++) {
      const other = partners[at];
      if (second ? (fromFirst ? meet(k, other - n) : meet(other, k - n)) : meet(Math.min(k, other), Math.max(k, other))) return true;
    }
    (second && !fromFirst ? activeSecond : activeFirst).push(k);
  }
  return false;
}
/**
 * ONLINE (F2): calls `visit(q, e)` for each point q of `points` and each edge e (vertex e to vertex e + 1) of the closed
 * loop `polygon` whose y extent, grown by `margin`, holds the point's y. An edge left out can neither cross the point's
 * horizontal ray nor pass within `margin` of the point.
 */
export function sweepPointsAgainstEdges(points: Point2D[], polygon: Point2D[], margin: number, visit: (q: number, e: number) => void, work?: CheckWork): void {
  const m = polygon.length, lo = new Float64Array(m), hi = new Float64Array(m);
  for (let e = 0; e < m; e++) {
    const a = polygon[e].y, b = polygon[(e + 1) % m].y;
    lo[e] = Math.min(a, b) - margin; hi[e] = Math.max(a, b) + margin;
    if (!(lo[e] <= hi[e])) { lo[e] = -Infinity; hi[e] = Infinity; }
  }
  const edges = Array.from({ length: m }, (_, e) => e).sort((p, q) => lo[p] - lo[q]);
  const queries = Array.from({ length: points.length }, (_, q) => q).filter((q) => !Number.isNaN(points[q].y)).sort((p, q) => points[p].y - points[q].y);
  const active: number[] = [];
  let next = 0;
  for (const q of queries) {
    const y = points[q].y;
    while (next < m && lo[edges[next]] <= y) active.push(edges[next++]);
    let kept = 0;
    for (let at = 0; at < active.length; at++) if (hi[active[at]] >= y) active[kept++] = active[at];
    active.length = kept;
    spend(work, kept + 1);
    for (let at = 0; at < kept; at++) visit(q, active[at]);
  }
}
function loopsMeet(first: Point2D[], second: Point2D[], work?: CheckWork): boolean {
  return sweepSegmentPairs(first, second, 1e-9, (i, j) => segmentsMeet(first[i], first[(i + 1) % first.length], second[j], second[(j + 1) % second.length]), work);
}
function selfCrossing(points: Point2D[], work?: CheckWork): boolean {
  return sweepSegmentPairs(points, null, 1e-9, (i, j) => j !== i + 1 && !(i === 0 && j === points.length - 1)
    && segmentsMeet(points[i], points[(i + 1) % points.length], points[j], points[(j + 1) % points.length]), work);
}
/** ONLINE (F2): pointInPolygon for every point, each point tested only against the edges level with it. */
function allInside(points: Point2D[], polygon: Point2D[], work?: CheckWork): boolean {
  const inside = new Uint8Array(points.length), m = polygon.length;
  sweepPointsAgainstEdges(points, polygon, 0, (q, e) => {
    // The same test as pointInPolygon, for its edge i = e + 1, j = e.
    const point = points[q], a = polygon[(e + 1) % m], b = polygon[e];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside[q] ^= 1;
  }, work);
  return inside.every((value) => value === 1);
}

interface Box { minX: number; minY: number; maxX: number; maxY: number }
function boxOf(points: Point2D[]): Box {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) { if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x; if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y; }
  return { minX, minY, maxX, maxY };
}
/** Boxes that do not overlap (with a small margin for touching) hold loops that cannot meet or contain each other. */
function boxesMeet(a: Box, b: Box, margin = 1e-6): boolean {
  return a.minX <= b.maxX + margin && b.minX <= a.maxX + margin && a.minY <= b.maxY + margin && b.minY <= a.maxY + margin;
}
/**
 * ONLINE (bound 4): the comparisons holeGeometryError will make, counted from the loop sizes and boxes alone:
 * each hole against itself (crossing), against the outline (inside, touching), and against every other hole
 * whose box meets its own.
 */
export function holeCheckCost(outline: Point2D[], holes: Point2D[][]): number {
  const boxes = holes.map(boxOf);
  let cost = 0;
  for (let i = 0; i < holes.length; i++) {
    const n = holes[i].length;
    cost += n * Math.max(0, n - 3) / 2 + 2 * n * outline.length;
    for (let j = 0; j < i; j++) if (boxesMeet(boxes[i], boxes[j])) cost += n * holes[j].length + n + holes[j].length;
  }
  return cost;
}
/** The budget messages of bound 4, or null when the holes may be checked. */
export function holeBudgetError(outline: Point2D[], holes: Point2D[][]): string | null {
  const points = holes.reduce((sum, hole) => sum + hole.length, 0);
  if (points > MAX_HOLE_POINTS_PER_PIECE) return `Its holes have ${points.toLocaleString('en')} points in all; a piece's holes may have at most ${MAX_HOLE_POINTS_PER_PIECE.toLocaleString('en')}. Simplify the holes or use fewer.`;
  const cost = holeCheckCost(outline, holes);
  if (cost > MAX_HOLE_CHECKS_PER_PIECE) return `Checking its holes would take ${Math.round(cost).toLocaleString('en')} comparisons; the limit is ${MAX_HOLE_CHECKS_PER_PIECE.toLocaleString('en')} for one piece. Simplify the holes or the outline.`;
  return null;
}

/**
 * NEW (holes): a hole must be a simple loop with area, lie wholly inside the outline, and neither
 * touch the outline nor another hole. Returns an explanation, or null when the geometry is valid.
 * ONLINE (bound 4): the work budget is checked first, and holes whose boxes do not meet are not compared.
 * ONLINE (F2): the comparisons are swept (see sweepSegmentPairs) and paid from `work` when it is given.
 */
export function holeGeometryError(outline: Point2D[], holes: Point2D[][], work?: CheckWork): string | null {
  if (holes.length > MAX_HOLES_PER_PIECE) return `A piece can have at most ${MAX_HOLES_PER_PIECE} holes.`;
  const budget = holeBudgetError(outline, holes);
  if (budget) return budget;
  const boxes = holes.map(boxOf);
  for (let number = 0; number < holes.length; number++) {
    const hole = holes[number];
    if (hole.length < 3 || hole.length > MAX_HOLE_POINTS || hole.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return `Hole ${number + 1} needs 3–${MAX_HOLE_POINTS} finite points.`;
    if (Math.abs(polygonArea(hole)) < 1) return `Hole ${number + 1} has no usable area.`;
    if (selfCrossing(hole, work)) return `Hole ${number + 1} crosses itself.`;
    if (!allInside(hole, outline, work) || loopsMeet(hole, outline, work)) return `Hole ${number + 1} must lie inside the outline without touching it.`;
    for (let other = 0; other < number; other++) {
      if (!boxesMeet(boxes[number], boxes[other])) continue;
      if (loopsMeet(hole, holes[other], work) || pointInPolygon(hole[0], holes[other]) || pointInPolygon(holes[other][0], hole)) return `Holes ${other + 1} and ${number + 1} overlap or touch.`;
    }
  }
  return null;
}
