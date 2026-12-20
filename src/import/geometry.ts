// NEW: Bounded geometry utilities shared by SVG, PDF, tracing, and native pattern imports.
import type { Point2D, PatternPiece } from '../types/garment';
import type { ContourNesting, ImportContour } from './types';
import { MAX_POINTS_PER_CONTOUR } from './types';
import { holeGeometryError, pointInPolygon, segmentsMeet } from '../project/pieceLoops';
import { nearestEdgePosition } from '../project/notches';

export function bounds(points: Point2D[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x); minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
  }
  if (!points.length) return { minX: 0, minY: 0, maxX: 1, maxY: 1, width: 1, height: 1 };
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

export function signedArea(points: Point2D[]) {
  let area = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area / 2;
}

export function simplifyOutline(input: Point2D[], tolerance = 0.25): Point2D[] {
  const points = input.filter((p, i) => Number.isFinite(p.x) && Number.isFinite(p.y)
    && (i === 0 || Math.hypot(p.x - input[i - 1].x, p.y - input[i - 1].y) > 0.02));
  if (points.length > 1 && Math.hypot(points[0].x - points.at(-1)!.x, points[0].y - points.at(-1)!.y) < 0.1) points.pop();
  if (points.length <= 4) return points;
  // Iterative Ramer-Douglas-Peucker avoids recursive overflow on long imported paths.
  const closed = [...points, points[0]];
  const keep = new Uint8Array(closed.length); keep[0] = 1; keep[closed.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, closed.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop()!;
    const a = closed[first], b = closed[last];
    const dx = b.x - a.x, dy = b.y - a.y, dd = dx * dx + dy * dy;
    let maxDist = tolerance * tolerance, best = -1;
    for (let i = first + 1; i < last; i++) {
      const p = closed[i];
      const t = dd ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / dd)) : 0;
      const dist = (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2;
      if (dist > maxDist) { best = i; maxDist = dist; }
    }
    if (best >= 0) { keep[best] = 1; stack.push([first, best], [best, last]); }
  }
  return closed.filter((_, i) => keep[i]).slice(0, -1);
}

export function cleanOutline(input: Point2D[]): Point2D[] {
  if (input.length > 100_000) throw new Error('An outline contains too many points. Simplify the source before importing.');
  if (input.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) throw new Error('The outline contains invalid coordinates.');
  let out = simplifyOutline(input);
  let tolerance = 0.25;
  while (out.length > MAX_POINTS_PER_CONTOUR && tolerance < 4) {
    tolerance *= 1.6; out = simplifyOutline(input, tolerance);
  }
  if (out.length > MAX_POINTS_PER_CONTOUR) throw new Error(`An outline exceeds ${MAX_POINTS_PER_CONTOUR} vertices. Simplify the source.`);
  const b = bounds(out);
  if (b.width > 20_000 || b.height > 20_000) throw new Error('The outline is larger than 20 metres. Check the source units.');
  return out;
}

export function isSimplePolygon(points: Point2D[]) {
  const orient = (a: Point2D, b: Point2D, c: Point2D) => (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i+1)%points.length];
    for (let j = i + 2; j < points.length; j++) {
      if ((j+1)%points.length === i) continue;
      const c = points[j], d = points[(j+1)%points.length];
      if (orient(a,b,c)*orient(a,b,d) < -1e-8 && orient(c,d,a)*orient(c,d,b) < -1e-8) return false;
    }
  }
  return true;
}

export function cubicPoints(a: Point2D, b: Point2D, c: Point2D, d: Point2D, count = 24) {
  const out: Point2D[] = [];
  for (let i = 1; i <= count; i++) {
    const t = i/count, u = 1-t;
    out.push({ x:u**3*a.x+3*u*u*t*b.x+3*u*t*t*c.x+t**3*d.x,
      y:u**3*a.y+3*u*u*t*b.y+3*u*t*t*c.y+t**3*d.y });
  }
  return out;
}

/**
 * NEW (holes): find, for every outline, the outlines it lies wholly inside, and decide what it is.
 * Works on geometry alone, so it serves SVG, PDF and traced outlines alike:
 * - an outline inside a piece is a hole of that piece (a cut-out, or a fisheye dart);
 * - an outline inside a hole is again a piece (even-odd, like a fill);
 * - an outline that runs close along its container's whole edge and covers most of its area is a
 *   parallel line, typically the stitch line inside a cut line; it stays a piece of its own and
 *   shares its container's level, so holes inside either line belong to both;
 * - page borders (`frame`) never contain anything.
 * Outlines that touch or cross are never nested.
 */
/** ONLINE (opened-file bound 3): point and segment comparisons nesting may make for one file. */
export const NESTING_MAX_CHECKS = 100_000_000;
export const NESTING_SKIPPED_NOTE = `Holes were not matched to their pieces: this file has too many outlines inside one another to compare (more than ${NESTING_MAX_CHECKS.toLocaleString('en')} comparisons). Every outline is listed as a separate piece.`;
/** The nesting of a file's outlines; `skipped` when the work budget ran out, and then nothing is nested. */
export type ContourNestingMap = Map<string, ContourNesting> & { skipped?: boolean };

export function nestContours(contours: ImportContour[], budget = NESTING_MAX_CHECKS): ContourNestingMap {
  const items = contours.filter((contour) => !contour.frame && contour.points.length >= 3).map((contour) => ({
    contour, box: bounds(contour.points), area: Math.abs(signedArea(contour.points)), level: 0, parallelOf: null as string | null,
  })).sort((a, b) => b.area - a.area);
  // ONLINE (bound 3): each comparison is paid for before it is made; once the budget is spent, nesting stops.
  let work = 0, over = false;
  const spend = (cost: number) => { if (over || work + cost > budget) { over = true; return false; } work += cost; return true; };
  const inside = (inner: typeof items[number], outer: typeof items[number]) => {
    if (inner.area >= outer.area || inner.box.minX < outer.box.minX || inner.box.maxX > outer.box.maxX || inner.box.minY < outer.box.minY || inner.box.maxY > outer.box.maxY) return false;
    if (!spend(2 * inner.contour.points.length * outer.contour.points.length)) return false;
    if (!inner.contour.points.every((point) => pointInPolygon(point, outer.contour.points))) return false;
    const a = inner.contour.points, b = outer.contour.points;
    for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) if (segmentsMeet(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return false;
    return true;
  };
  const gap = (point: Point2D, polygon: Point2D[]) => {
    let best = Infinity;
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length], dx = b.x - a.x, dy = b.y - a.y, length = dx * dx + dy * dy;
      const t = length ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length)) : 0;
      best = Math.min(best, Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy));
    }
    return best;
  };
  // A seam or hem allowance is at most a few centimetres; 90 % of the inner line must stay that close.
  const parallel = (inner: typeof items[number], outer: typeof items[number]) => {
    if (inner.area < outer.area * 0.5) return false;
    if (!spend(inner.contour.points.length * outer.contour.points.length)) return false;
    const gaps = inner.contour.points.map((point) => gap(point, outer.contour.points)).sort((a, b) => a - b);
    return gaps[Math.floor((gaps.length - 1) * 0.9)] <= 60;
  };
  const result = new Map<string, ContourNesting>();
  for (let at = 0; at < items.length && !over; at++) {
    const item = items[at];
    let parent: typeof items[number] | undefined;
    for (let other = 0; other < at; other++) if (inside(item, items[other]) && (!parent || items[other].area < parent.area)) parent = items[other];
    if (!parent) continue;
    if (parallel(item, parent)) {
      item.level = parent.level; item.parallelOf = parent.contour.id;
      result.set(item.contour.id, { kind: 'parallel', parentIds: [parent.contour.id] });
      continue;
    }
    item.level = parent.level + 1;
    if (item.level % 2 === 0) continue;
    // Owners: the container and the lines parallel to it, innermost first.
    const owners: string[] = [];
    for (let owner: typeof items[number] | undefined = parent; owner; owner = items.find((candidate) => candidate.contour.id === owner!.parallelOf)) owners.push(owner.contour.id);
    for (const candidate of items) if (candidate.parallelOf && owners.includes(candidate.parallelOf) && !owners.includes(candidate.contour.id) && inside(item, candidate)) owners.unshift(candidate.contour.id);
    result.set(item.contour.id, { kind: 'hole', parentIds: owners });
  }
  if (over) { const skipped: ContourNestingMap = new Map(); skipped.skipped = true; return skipped; }
  return result;
}

export function contourToPiece(contour: ImportContour, index: number, scale: number,
  side: 'front' | 'back', pinTop: boolean, holeContours: ImportContour[] = []): PatternPiece {
  if (!(scale > 0 && scale <= 100)) throw new Error('Scale must be greater than zero and at most 100.');
  const b = bounds(contour.points);
  const scaledWidth = b.width*scale, scaledHeight = b.height*scale;
  if (scaledWidth < 2 || scaledHeight < 2 || scaledWidth > 4000 || scaledHeight > 4000) {
    throw new Error(`${contour.name}: dimensions must be between 2 mm and 4,000 mm. Check scale.`);
  }
  const points = cleanOutline(contour.points.map(p => ({x: (p.x-(b.minX+b.maxX)/2)*scale, y:1450-(p.y-b.minY)*scale})));
  if (points.length < 3 || Math.abs(signedArea(points)) < 1) throw new Error(`${contour.name}: no usable closed area.`);
  if (!isSimplePolygon(points)) throw new Error(`${contour.name}: the outline crosses itself. Correct it or trace its outer boundary.`);
  // NEW (holes): holes share the piece's frame: the same centre, scale and vertical flip.
  const holes = holeContours.map((hole) => cleanOutline(hole.points.map(p => ({x: (p.x-(b.minX+b.maxX)/2)*scale, y:1450-(p.y-b.minY)*scale}))));
  const holeError = holeGeometryError(points, holes);
  if (holeError) throw new Error(`${contour.name}: ${holeError} Import the inner outline as a separate piece instead.`);
  // NEW (sleeves): notches move with the outline and are stored on its nearest edge.
  const outlineEdges = points.map((a, at) => ({ a, b: points[(at + 1) % points.length] }));
  const notches = (contour.notches ?? []).flatMap((notch) => {
    const position = nearestEdgePosition(outlineEdges, { x: (notch.x-(b.minX+b.maxX)/2)*scale, y: 1450-(notch.y-b.minY)*scale });
    return position && position.distance <= 2 ? [{ edge: position.edge, t: position.t, count: notch.count }] : [];
  });
  return {
    id: `import-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${index}`}`,
    name: contour.name.slice(0, 100), side, color:'#f1e8dc', seamAllowanceMm: (contour.seamAllowanceMm ?? 10) * scale,
    points, ...(holes.length ? { holes } : {}), ...(notches.length ? { notches } : {}), arrangement:'flat', pinTop,
    layoutOffsetMm: {x:index*450, y:0},
    placement3D: {positionMm:[0,1450-scaledHeight/2,side==='front'?260:-260],
      rotationDeg:[0,side==='front'?0:180,0],curvature:{axis:'x',amount:0}},
  };
}
