// NEW: physical seam/cut offsets with stable source-edge identities and explicit invalid-geometry errors.
// This is a conservative simple-polygon offset: topology changes (splits/merged notches) are rejected.
// Parallel edges are displaced by millimetres, never by scaling about a centre.
import type { PatternPiece, Point2D } from '../types/garment';
import { CheckBudgetError, holeBudgetError, holeGeometryError, MAX_OUTLINE_CHECKS_PER_PIECE, sweepPointsAgainstEdges, sweepSegmentPairs } from './pieceLoops';
import type { CheckWork } from './pieceLoops';

export interface PatternStitchEdge { a: Point2D; b: Point2D }
export interface PatternOutlines {
  cut: Point2D[];
  stitch: Point2D[];
  /** NEW (holes): the holes' cut and stitch loops, in the order of `piece.holes`. */
  cutHoles: Point2D[][];
  stitchHoles: Point2D[][];
  // NEW: logical edge indices always refer to the unmodified editable source polygon.
  // NEW (holes): outline edges first, then every hole's edges (src/project/pieceLoops.ts).
  stitchEdges: PatternStitchEdge[];
  error: string | null;
}
interface CleanPolygon { points: Point2D[]; sourceToClean: number[] }
interface OffsetResult { points: Point2D[]; incoming: Point2D[]; outgoing: Point2D[] }
/**
 * ONLINE (Stage 6 review, F1): what a cached result was made from. A call compares the piece with it value by value;
 * the earlier cache key (JSON of the outline and holes) was rebuilt as a string on every call, even on a hit.
 */
interface CachedOutlines { mode: unknown; widthMm: unknown; overrides: Array<number | null> | undefined; coordinates: Float64Array; holeSizes: number[]; value: PatternOutlines }
const CACHE = new WeakMap<PatternPiece, CachedOutlines>();
const EPS = 1e-7;
const PARALLEL_EPS = 1e-10;
const MITRE_LIMIT = 4;
const MAX_SOURCE_POINTS = 2000;

function copy(point: Point2D): Point2D { return { x: point.x, y: point.y }; }
function distance(a: Point2D, b: Point2D): number { return Math.hypot(a.x - b.x, a.y - b.y); }
function cross(a: Point2D, b: Point2D, c: Point2D): number { return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); }
function area(points: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) { const a = points[i], b = points[(i + 1) % points.length]; sum += a.x * b.y - b.x * a.y; }
  return sum / 2;
}
function onSegment(p: Point2D, a: Point2D, b: Point2D): boolean {
  return Math.abs(cross(a, b, p)) <= EPS * Math.max(1, distance(a, b))
    && p.x >= Math.min(a.x, b.x) - EPS && p.x <= Math.max(a.x, b.x) + EPS
    && p.y >= Math.min(a.y, b.y) - EPS && p.y <= Math.max(a.y, b.y) + EPS;
}
function intersections(a: Point2D, b: Point2D, c: Point2D, d: Point2D, properOnly = false): boolean {
  if (Math.max(a.x, b.x) + EPS < Math.min(c.x, d.x) || Math.max(c.x, d.x) + EPS < Math.min(a.x, b.x)
    || Math.max(a.y, b.y) + EPS < Math.min(c.y, d.y) || Math.max(c.y, d.y) + EPS < Math.min(a.y, b.y)) return false;
  const abC = cross(a, b, c), abD = cross(a, b, d), cdA = cross(c, d, a), cdB = cross(c, d, b);
  const abTol = EPS * Math.max(1, distance(a, b)), cdTol = EPS * Math.max(1, distance(c, d));
  const oppositeAB = (abC > abTol && abD < -abTol) || (abC < -abTol && abD > abTol);
  const oppositeCD = (cdA > cdTol && cdB < -cdTol) || (cdA < -cdTol && cdB > cdTol);
  if (oppositeAB && oppositeCD) return true;
  return !properOnly && (onSegment(c, a, b) || onSegment(d, a, b) || onSegment(a, c, d) || onSegment(b, c, d));
}
function isSimple(points: Point2D[], work?: CheckWork): boolean {
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length], previous = points[(i + points.length - 1) % points.length];
    // Adjacent reverse/overlapping segments are invalid even though they are excluded from pair checks.
    if (Math.abs(cross(previous, a, b)) <= EPS * Math.max(1, distance(previous, a), distance(a, b))) {
      if ((a.x - previous.x) * (b.x - a.x) + (a.y - previous.y) * (b.y - a.y) < -EPS) return false;
    }
  }
  // ONLINE (F2): the same pairs as before (not neighbours), compared only where their extents overlap.
  return !sweepSegmentPairs(points, null, EPS, (i, j) => j !== i + 1 && !(i === 0 && j === points.length - 1)
    && intersections(points[i], points[(i + 1) % points.length], points[j], points[(j + 1) % points.length]), work);
}
function cleanPolygon(source: Point2D[]): CleanPolygon {
  const points: Point2D[] = [], sourceToClean: number[] = [];
  for (const point of source) {
    if (!points.length || distance(point, points[points.length - 1]) > EPS) points.push(copy(point));
    sourceToClean.push(points.length - 1);
  }
  if (points.length > 1 && distance(points[0], points[points.length - 1]) <= EPS) {
    const closing = points.length - 1;
    points.pop();
    for (let i = 0; i < sourceToClean.length; i++) if (sourceToClean[i] === closing) sourceToClean[i] = 0;
  }
  return { points, sourceToClean };
}
function originalEdges(source: Point2D[]): PatternStitchEdge[] {
  return source.map((point, index) => ({ a: copy(point), b: copy(source[(index + 1) % source.length]) }));
}
function fallback(source: Point2D[], holes: Point2D[][], error: string | null): PatternOutlines {
  return { cut: source.map(copy), stitch: source.map(copy), cutHoles: holes.map((hole) => hole.map(copy)), stitchHoles: holes.map((hole) => hole.map(copy)),
    stitchEdges: [source, ...holes].flatMap(originalEdges), error };
}
/**
 * NEW (holes): offset one closed loop by per-edge widths (direction +1 grows it, −1 shrinks it) and
 * map every source edge to its offset segment. Zero widths keep the loop exactly.
 */
function offsetLoop(source: Point2D[], sourceWidths: number[], direction: 1 | -1, fill: number, work?: CheckWork): { points: Point2D[]; edges: PatternStitchEdge[] } {
  if (sourceWidths.every((width) => width <= EPS)) return { points: source.map(copy), edges: originalEdges(source) };
  const { points, sourceToClean } = cleanPolygon(source);
  const widths = new Array<number>(points.length).fill(fill);
  for (let i = 0; i < source.length; i++) {
    const start = sourceToClean[i], end = sourceToClean[(i + 1) % source.length];
    if (start !== end) widths[start] = sourceWidths[i];
  }
  const offset = offsetPolygon(points, widths, direction, work);
  const edges = source.map((_, index) => {
    const start = sourceToClean[index], end = sourceToClean[(index + 1) % source.length];
    const a = offset.outgoing[start];
    return { a: copy(a), b: copy(start === end ? a : offset.incoming[end]) };
  });
  return { points: offset.points, edges };
}
function offsetPolygon(points: Point2D[], widths: number[], direction: 1 | -1, work?: CheckWork): OffsetResult {
  const winding = Math.sign(area(points));
  const edges = points.map((a, i) => {
    const b = points[(i + 1) % points.length], length = distance(a, b);
    const ux = (b.x - a.x) / length, uy = (b.y - a.y) / length;
    return { ux, uy, nx: winding * uy, ny: -winding * ux, delta: widths[i] * direction };
  });
  const incoming: Point2D[] = [], outgoing: Point2D[] = [];
  for (let i = 0; i < points.length; i++) {
    const vertex = points[i], before = edges[(i + points.length - 1) % points.length], after = edges[i];
    const a = { x: vertex.x + before.nx * before.delta, y: vertex.y + before.ny * before.delta };
    const b = { x: vertex.x + after.nx * after.delta, y: vertex.y + after.ny * after.delta };
    const determinant = before.ux * after.uy - before.uy * after.ux;
    if (Math.abs(determinant) < PARALLEL_EPS) {
      if (before.ux * after.ux + before.uy * after.uy < 0) throw new Error('The outline folds back along an edge. Remove overlapping points before adding an allowance.');
      // NEW: unequal allowances on straight neighbouring edges form an explicit short step.
      if (distance(a, b) > EPS) { incoming.push(a); outgoing.push(b); }
      else { const joint = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; incoming.push(joint); outgoing.push(copy(joint)); }
      continue;
    }
    const t = ((b.x - a.x) * after.uy - (b.y - a.y) * after.ux) / determinant;
    const joint = { x: a.x + before.ux * t, y: a.y + before.uy * t };
    const expandingCorner = determinant * winding * direction > 0;
    const limit = Math.max(widths[i], widths[(i + points.length - 1) % points.length]) * MITRE_LIMIT;
    // NEW: bevel only expanding acute corners; inward/concave intersections retain true mitres.
    if (expandingCorner && distance(joint, vertex) > limit + EPS) { incoming.push(a); outgoing.push(b); }
    else { incoming.push(joint); outgoing.push(copy(joint)); }
  }
  for (let i = 0; i < points.length; i++) {
    const start = outgoing[i], end = incoming[(i + 1) % points.length], edge = edges[i];
    if (![start.x, start.y, end.x, end.y].every(Number.isFinite)
      || (end.x - start.x) * edge.ux + (end.y - start.y) * edge.uy <= EPS) {
      throw new Error('This allowance collapses or reverses a short edge. Reduce the width, use a per-edge value, or simplify the outline.');
    }
  }
  const result: Point2D[] = [];
  for (let i = 0; i < points.length; i++) {
    if (!result.length || distance(result[result.length - 1], incoming[i]) > EPS) result.push(copy(incoming[i]));
    if (distance(incoming[i], outgoing[i]) > EPS) result.push(copy(outgoing[i]));
  }
  if (result.length > 1 && distance(result[0], result[result.length - 1]) <= EPS) result.pop();
  if (result.length < 3 || Math.abs(area(result)) < EPS || Math.sign(area(result)) !== winding || !isSimple(result, work)) {
    throw new Error('This allowance crosses itself or collapses a narrow part of the pattern. Reduce the width or use smaller per-edge allowances.');
  }
  // NEW: reject any offset that escapes the cut polygon or cuts through its sewing polygon.
  // ONLINE (F2): the same tests as before (each inner vertex and edge midpoint inside, no inner edge crossing an outer
  // one), swept rather than made against every outer edge. The first inner edge that fails names the error, as before.
  const inner = direction > 0 ? points : result, outer = direction > 0 ? result : points, count = inner.length;
  const probes = inner.flatMap((a, i) => { const b = inner[(i + 1) % count]; return [a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }]; });
  const inside = new Uint8Array(probes.length), onEdge = new Uint8Array(probes.length);
  sweepPointsAgainstEdges(probes, outer, EPS, (q, e) => {
    // contains() for its edge j = e, i = e + 1.
    const p = probes[q], a = outer[e], b = outer[(e + 1) % outer.length];
    if (onSegment(p, a, b)) onEdge[q] = 1;
    else if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside[q] ^= 1;
  }, work);
  let firstOutside = count, firstCrossing = count;
  for (let i = 0; i < count && firstOutside === count; i++) if (!(onEdge[2 * i] || inside[2 * i]) || !(onEdge[2 * i + 1] || inside[2 * i + 1])) firstOutside = i;
  sweepSegmentPairs(inner, outer, EPS, (i, j) => {
    if (i < firstCrossing && intersections(inner[i], inner[(i + 1) % count], outer[j], outer[(j + 1) % outer.length], true)) firstCrossing = i;
    return false;
  }, work);
  if (firstOutside < count && firstOutside <= firstCrossing) {
    throw new Error('The allowance cannot stay inside the cut outline around this narrow corner. Reduce the affected edge widths.');
  }
  if (firstCrossing < count) {
    throw new Error('The allowance crosses another part of the outline. Reduce the width or simplify that part of the pattern.');
  }
  return { points: result, incoming, outgoing };
}

/**
 * NEW: derive real cut/stitch boundaries while retaining editable points and logical seam indices.
 * `outside`: the editable source is the stitch line; add allowance outside it.
 * `inside`: the editable source is a cut line with allowance already included; derive its stitch line.
 * `none`: preserve legacy geometry exactly. Null per-edge values inherit the piece-wide width.
 * Returned arrays are immutable by convention. Results are cached using actual geometry/settings,
 * so even a caller mutating a source array cannot reuse an obsolete offset.
 * ONLINE (F2): the checks are paid from a budget of MAX_OUTLINE_CHECKS_PER_PIECE comparisons; a piece over it gets
 * that as its error. `spent`, when given, is charged with the comparisons made (parseProject sums a project's).
 */
export function getPatternOutlines(piece: PatternPiece, spent?: CheckWork): PatternOutlines {
  const source = piece.points;
  const holes = piece.holes ?? [];
  const mode = piece.seamAllowanceMode ?? 'none';
  const cached = CACHE.get(piece);
  if (cached && sameInputs(cached, piece, mode, source, holes)) return cached.value;
  const work: CheckWork = { done: 0, limit: MAX_OUTLINE_CHECKS_PER_PIECE };
  const calculate = (): PatternOutlines => {
    if (source.length < 3 || source.length > MAX_SOURCE_POINTS || source.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
      return fallback(source, holes, 'A pattern needs 3–2,000 finite outline points before adding seam allowances.');
    }
    if (mode !== 'none' && mode !== 'outside' && mode !== 'inside') return fallback(source, holes, 'Choose a recognized seam-allowance outline mode.');
    if (!Number.isFinite(piece.seamAllowanceMm) || piece.seamAllowanceMm < 0 || piece.seamAllowanceMm > 100) return fallback(source, holes, 'Seam allowance must be between 0 and 100 mm.');
    // NEW (holes): edges are numbered through the outline, then each hole.
    const edgeCount = source.length + holes.reduce((sum, hole) => sum + hole.length, 0);
    const overrides = piece.seamAllowanceOverridesMm;
    if (overrides !== undefined && (!Array.isArray(overrides) || overrides.length !== edgeCount)) return fallback(source, holes, 'Per-edge allowances must match the editable outline edges.');
    // NEW (holes): a hole edge has no allowance unless it is given one per edge. Most inner loops are
    // fisheye darts, which are sewn on the line; a faced cut-out gets its width with the Allowance tool.
    const sourceWidths = Array.from({ length: edgeCount }, (_, i) => overrides?.[i] ?? (i < source.length ? piece.seamAllowanceMm : 0));
    if (sourceWidths.some((width) => !Number.isFinite(width) || width < 0 || width > 100)) return fallback(source, holes, 'Every edge allowance must be between 0 and 100 mm, or inherit the piece value.');
    const cleaned = cleanPolygon(source), { points } = cleaned;
    try {
      if (points.length < 3 || Math.abs(area(points)) < EPS || !isSimple(points, work)) return fallback(source, holes, 'Seam allowances require a simple closed outline without crossing, touching or overlapping edges.');
      const holeError = holeGeometryError(source, holes, work);
      if (holeError) return fallback(source, holes, holeError);
    } catch (failure: unknown) {
      if (failure instanceof CheckBudgetError) return fallback(source, holes, failure.message);
      throw failure;
    }
    if (mode === 'none' || sourceWidths.every((width) => width <= EPS)) return fallback(source, holes, null);
    try {
      // `outside`: the source is the stitch line, cut lines move away from the material (outline grows,
      // holes shrink). `inside`: the source is the cut line, stitch lines move into it.
      const growOutline: 1 | -1 = mode === 'outside' ? 1 : -1;
      const outline = offsetLoop(source, sourceWidths.slice(0, source.length), growOutline, piece.seamAllowanceMm, work);
      let at = source.length;
      const holeOffsets = holes.map((hole) => {
        const widths = sourceWidths.slice(at, at + hole.length); at += hole.length;
        return offsetLoop(hole, widths, growOutline === 1 ? -1 : 1, 0, work);
      });
      if (mode === 'outside') {
        const cutHoles = holeOffsets.map((hole) => hole.points);
        // ONLINE (review of Stage 1): the offset loops have more points than the holes; when they are over the budget
        // of bound 4, that is the message, not a crossing.
        if (holeGeometryError(outline.points, cutHoles, work)) throw new Error(holeBudgetError(outline.points, cutHoles) ?? 'The allowance of a hole crosses another hole or the outline. Reduce the hole widths.');
        return { cut: outline.points, stitch: source.map(copy), cutHoles, stitchHoles: holes.map((hole) => hole.map(copy)),
          stitchEdges: [source, ...holes].flatMap(originalEdges), error: null };
      }
      const stitchHoles = holeOffsets.map((hole) => hole.points);
      if (holeGeometryError(outline.points, stitchHoles, work)) throw new Error(holeBudgetError(outline.points, stitchHoles) ?? 'The stitch line of a hole meets the outline or another hole. Reduce the widths around it.');
      return { cut: source.map(copy), stitch: outline.points, cutHoles: holes.map((hole) => hole.map(copy)), stitchHoles,
        stitchEdges: [...outline.edges, ...holeOffsets.flatMap((hole) => hole.edges)], error: null };
    } catch (failure: unknown) {
      return fallback(source, holes, failure instanceof Error ? failure.message : 'This seam allowance could not be constructed safely.');
    }
  };
  const value = calculate();
  if (spent) spent.done += work.done;
  const overrides = piece.seamAllowanceOverridesMm;
  // A malformed override list is not cached: its result is an error, made again at once.
  if (overrides === undefined || Array.isArray(overrides)) {
    CACHE.set(piece, { mode, widthMm: piece.seamAllowanceMm, overrides: overrides?.map((width) => width ?? null), coordinates: coordinatesOf(source, holes), holeSizes: holes.map((hole) => hole.length), value });
  }
  return value;
}

/** ONLINE (F1): the outline's and then each hole's coordinates, x and y in turn. */
function coordinatesOf(source: Point2D[], holes: Point2D[][]): Float64Array {
  const coordinates = new Float64Array(2 * (source.length + holes.reduce((sum, hole) => sum + hole.length, 0)));
  let at = 0;
  for (const loop of [source, ...holes]) for (const point of loop) { coordinates[at++] = point.x; coordinates[at++] = point.y; }
  return coordinates;
}
/** ONLINE (F1): true when the piece still has the settings and coordinates its cached outlines were made from. */
function sameInputs(cached: CachedOutlines, piece: PatternPiece, mode: unknown, source: Point2D[], holes: Point2D[][]): boolean {
  if (cached.mode !== mode || !Object.is(cached.widthMm, piece.seamAllowanceMm) || holes.length !== cached.holeSizes.length) return false;
  const overrides = piece.seamAllowanceOverridesMm, kept = cached.overrides;
  if (overrides === undefined || kept === undefined) { if (overrides !== kept) return false; }
  else if (!Array.isArray(overrides) || overrides.length !== kept.length || overrides.some((width, i) => !Object.is(width ?? null, kept[i]))) return false;
  const coordinates = cached.coordinates;
  if (coordinates.length !== 2 * (source.length + cached.holeSizes.reduce((sum, size) => sum + size, 0))) return false;
  let at = 0;
  for (let loop = -1; loop < holes.length; loop++) {
    const points = loop < 0 ? source : holes[loop];
    if (loop >= 0 && points.length !== cached.holeSizes[loop]) return false;
    for (const point of points) if (coordinates[at++] !== point.x || coordinates[at++] !== point.y) return false;
  }
  return true;
}
