// NEW (trousers): placement round the legs. A trouser leg is a tube of two pieces, a front and a back, closed by the
// inseam and the outseam; above the crotch line each piece wraps half the torso and meets the other leg's piece at the
// centre front or centre back. Flat panels cannot start there (an inseam would have to pass through a thigh), so each
// leg's two pieces start wrapped round their leg as a sleeve starts round its arm:
// - the body is cut into horizontal slices; below the crotch each leg's slice is a loop, above it the slice is half the
//   torso, closed along the body's middle (a "D"); both are taken as convex outlines plus a clearance, never crossing the
//   body's middle;
// - the pattern's widest row is its crotch line; rows are measured along the grain from there and placed at height
//   crotchY + w, so the front and back of one leg meet row for row;
// - each row's outline is enlarged away from the body's middle until the front and back widths go exactly round it, so
//   the inseam and outseam start closed; the centre front and back start at the body's middle.
import type * as THREE from 'three';
import type { LegAnchor, LegFrame, PatternPiece, Point2D, SeamLink } from '../types/garment';
import { getMannequinMetadata } from '../mannequin/geometry';
import { getPatternOutlines } from './seamAllowance';
import { limbPatternFrame } from './limbArrangement';
import { isHorizontalMirroredPair } from './patternArrangement';
import { seamEdgeIndices } from './sewingTopology';
import { chainGeometry, chainPoint, seamSpan } from './notches';
import { bodyCrotchY, legWeightsOf, relieveThighs } from '../physics/bodyProxy';

/** Outward clearance of the wrap from the body's convex outline (mm). NeDO's contact radius is 5–8 mm. */
export const LEG_CLEARANCE_MM = 6;
/** The wrap never comes nearer the body's middle than this (mm): the two legs' cloth starts 2 mm apart there. */
export const LEG_MIDDLE_MM = 1;
/** The crotch line starts this far under the body's crotch (mm), lower where the thighs leave too little room. */
export const CROTCH_DROP_MM = 15;
const CROTCH_DROP_LIMIT_MM = 70;
/** Inner thighs (with the collision relief) at least this far from the body's middle below the crotch line (mm). */
const INNER_ROOM_MM = LEG_MIDDLE_MM + 1;
/** No row starts lower than this above the floor (mm). */
export const FLOOR_CLEARANCE_MM = 8;
/**
 * The inner edge's reference may change by at most this much per millimetre of height. The crotch curve's flat tip
 * would otherwise be sheared onto the leg (its rows ending far apart across a few millimetres of height); there the
 * crotch seam starts a little open instead, and closes while the garment is held.
 */
const INNER_SLOPE = 0.5;
const ANGLES = 32, SLICE_STEP_MM = 10;
/**
 * The front and back start this far apart (mm) where they meet (inseam, outseam), and each centre front or back this
 * much further from the body's middle: edge to edge, the two pieces' meshes would cross a little between rows, and NeDO
 * refuses cloth that starts overlapping. The seams close it at once.
 */
export const LEG_START_GAP_MM = 4;
/** A row: [w, y, k, kind, cx, cz, xStart, zFront, zBack, 32 radii]. */
export const LEG_ROW_LENGTH = 9 + ANGLES;
/** Over this height under the crotch the legs' start strip widens into the crotch's (mm). */
const CROTCH_BAND_MM = 60;
/** Rows near the crotch are this far apart (mm); elsewhere ROW_STEP_MM. */
const ROW_STEP_NEAR_MM = 8, ROW_STEP_MM = 20, NEAR_CROTCH_MM = 90, MAX_ROWS = 300;

type Vec2 = [number, number];
/** One horizontal slice of one side: its convex outline with clearance, as radii about a centre (mirrored mm). */
export interface LegSlice {
  y: number;
  /** 0: a loop round the leg (below the crotch); 1: half the torso, closed along the body's middle. */
  kind: 0 | 1;
  cx: number; cz: number; radii: number[];
  /**
   * Where the front and back start (x, and z front and back): the outline's straight side on the body's middle, or
   * for a leg clear of the middle its point straight towards it (zA = zB). Under the crotch it widens into the crotch's.
   */
  xS: number; zA: number; zB: number;
  /** Nearest approach of the body (collision relief included) to the middle on this side, mm (loops only; Infinity above). */
  innerX: number;
}
export interface LegsGeometry { outseamGapMm: number; crotchYmm: number; left: LegSlice[]; right: LegSlice[]; pose: string }

const cache = new WeakMap<THREE.BufferGeometry, LegsGeometry>();

function convexHull(points: Vec2[]): Vec2[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (sorted.length < 3) return sorted;
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Vec2[] = [], upper: Vec2[] = [];
  for (const p of sorted) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  for (let i = sorted.length - 1; i >= 0; i--) { const p = sorted[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  lower.pop(); upper.pop();
  return lower.concat(upper); // counter-clockwise in (x, z)
}
/** A convex polygon (counter-clockwise) clipped to x ≥ limit. */
function clipX(polygon: Vec2[], limit: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length], inA = a[0] >= limit, inB = b[0] >= limit;
    if (inA) out.push(a);
    if (inA !== inB) { const f = (limit - a[0]) / (b[0] - a[0]); out.push([limit, a[1] + f * (b[1] - a[1])]); }
  }
  return out;
}
/** Radius of a convex polygon about an inside point, along angle theta. */
function rayRadius(polygon: Vec2[], cx: number, cz: number, theta: number): number {
  const dx = Math.cos(theta), dz = Math.sin(theta);
  let best = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i], b = polygon[(i + 1) % polygon.length];
    const ex = b[0] - a[0], ez = b[1] - a[1], denominator = dx * ez - dz * ex;
    if (Math.abs(denominator) < 1e-12) continue;
    const t = ((a[0] - cx) * ez - (a[1] - cz) * ex) / denominator, u = ((a[0] - cx) * dz - (a[1] - cz) * dx) / denominator;
    if (t > 0 && u >= -1e-9 && u <= 1 + 1e-9) best = Math.max(best, t);
  }
  return best;
}
const round = (value: number) => Math.round(value * 10) / 10;

/**
 * The legs and lower torso of the current mannequin, in millimetres, as the cloth wraps them: slices every 10 mm of the
 * collision copy NeDO receives (with the thigh relief at its smallest, precise, setting).
 */
export function measureLegs(geometry: THREE.BufferGeometry): LegsGeometry | undefined {
  const existing = cache.get(geometry); if (existing) return existing;
  let metadata;
  try { metadata = getMannequinMetadata(geometry); } catch { return undefined; }
  const attribute = geometry.getAttribute('position'), index = geometry.getIndex();
  if (!attribute || !index) return undefined;
  const crotchY = bodyCrotchY(geometry);
  const relieved = Float32Array.from(attribute.array as ArrayLike<number>);
  const legWeights = legWeightsOf(geometry);
  relieveThighs(relieved, crotchY, metadata.armWeights, 'precise', legWeights);
  const positions = relieved, triangles = index.array, arms = metadata.armWeights;
  const waist = metadata.rings.get('waistCm')?.y ?? crotchY + 0.3;
  const top = Math.min((metadata.landmarks.neck?.y ?? waist + 0.4) - 0.05, waist + 0.25) * 1000;
  // Triangles once, with their height range, arms left out.
  const usable: number[] = [];
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t], b = triangles[t + 1], c = triangles[t + 2];
    if (arms[a] > 0.5 || arms[b] > 0.5 || arms[c] > 0.5) continue;
    usable.push(a, b, c);
  }
  const left: LegSlice[] = [], right: LegSlice[] = [];
  const crotchMm = crotchY * 1000;
  for (let y = 4; y <= top; y += SLICE_STEP_MM) {
    const h = y / 1000, sides: [Vec2[], Vec2[]] = [[], []];
    for (let t = 0; t < usable.length; t += 3) {
      const ids = [usable[t], usable[t + 1], usable[t + 2]];
      const ys = ids.map((id) => positions[id * 3 + 1]);
      if ((ys[0] > h && ys[1] > h && ys[2] > h) || (ys[0] < h && ys[1] < h && ys[2] < h)) continue;
      const points: Vec2[] = [], leftness: number[] = [];
      for (let k = 0; k < 3; k++) {
        const u = ids[k], v = ids[(k + 1) % 3], yu = positions[u * 3 + 1] - h, yv = positions[v * 3 + 1] - h;
        if ((yu > 0) !== (yv > 0)) {
          const f = yu / (yu - yv);
          points.push([(positions[u * 3] + f * (positions[v * 3] - positions[u * 3])) * 1000, (positions[u * 3 + 2] + f * (positions[v * 3 + 2] - positions[u * 3 + 2])) * 1000]);
          if (legWeights) leftness.push((legWeights.L[u] - legWeights.R[u]) + f * ((legWeights.L[v] - legWeights.R[v]) - (legWeights.L[u] - legWeights.R[u])));
        }
      }
      if (points.length !== 2) continue;
      // Under the crotch a point belongs to the leg its skin weights say (thighs of the widest sizes overlap the middle);
      // above it, to its side of the middle.
      const legs = y <= crotchMm && leftness.length === 2;
      points.forEach(([x, z], k) => {
        const left = legs ? leftness[k] > 0 : x > 0, right = legs ? leftness[k] < 0 : x < 0;
        if (left) sides[0].push([x, z]); if (right) sides[1].push([-x, z]);
      });
      // Above the crotch the slice crosses the middle: each half is closed there.
      if ((points[0][0] > 0) !== (points[1][0] > 0)) {
        const f = points[0][0] / (points[0][0] - points[1][0]), z = points[0][1] + f * (points[1][1] - points[0][1]);
        sides[0].push([0, z]); sides[1].push([0, z]);
      }
    }
    const kind: 0 | 1 = y > crotchMm ? 1 : 0;
    for (const [side, list] of [[0, left], [1, right]] as const) {
      const raw = sides[side];
      if (raw.length < 3) continue;
      const innerX = kind === 0 ? Math.min(...raw.map((p) => p[0])) : Infinity;
      const hull = convexHull(raw), grown: Vec2[] = [];
      for (const [x, z] of hull) for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2; grown.push([x + LEG_CLEARANCE_MM * Math.cos(a), z + LEG_CLEARANCE_MM * Math.sin(a)]); }
      const outline = clipX(convexHull(grown), LEG_MIDDLE_MM);
      if (outline.length < 3) continue;
      let cx = 0, cz = 0; for (const [x, z] of outline) { cx += x; cz += z; } cx /= outline.length; cz /= outline.length;
      const radii = Array.from({ length: ANGLES }, (_, j) => round(rayRadius(outline, cx, cz, j / ANGLES * Math.PI * 2)));
      // The radii cut the corners where the outline meets the body's middle; the corners themselves are kept.
      const middle = outline.filter((p) => p[0] <= LEG_MIDDLE_MM + 1e-6).map((p) => p[1]);
      const strip = middle.length >= 2 ? { xS: LEG_MIDDLE_MM, zA: Math.max(...middle), zB: Math.min(...middle) }
        : { xS: cx - rayRadius(outline, cx, cz, Math.PI), zA: cz, zB: cz };
      list.push({ y, kind, cx: round(cx), cz: round(cz), radii, xS: round(strip.xS), zA: round(strip.zA), zB: round(strip.zB), innerX, outline } as LegSlice & { outline: Vec2[] });
    }
  }
  if (left.length < 10 || right.length < 10) return undefined;
  // Just above the crotch the body touches its middle along the whole crotch, far longer than the thighs do just under
  // it. Over CROTCH_BAND_MM under the crotch each leg's start strip widens into the crotch's, and its outline with it,
  // so the rows change smoothly from leg to torso. (60 mm: over 40 mm the back's outer edge swung forward up to 64 mm
  // between two mesh rows and its straight edges cut into the outer thigh.)
  for (const list of [left, right]) {
    const top = list.find((slice) => slice.kind === 1);
    if (!top) continue;
    for (const slice of list as Array<LegSlice & { outline?: Vec2[] }>) {
      if (slice.kind !== 0 || slice.y < crotchMm - CROTCH_BAND_MM || !slice.outline) continue;
      // Eased in and out: a kink in how fast the strip widens would bend the inseam's edge and fold its thin edge triangles.
      const linear = Math.min(1, (slice.y - (crotchMm - CROTCH_BAND_MM)) / CROTCH_BAND_MM), t = linear * linear * (3 - 2 * linear);
      const mix = (p: number, q: number) => p + (q - p) * t;
      const xS = mix(slice.xS, top.xS), zA = mix(slice.zA, top.zA), zB = mix(slice.zB, top.zB);
      const outline = clipX(convexHull([...slice.outline, [xS, zA], [xS, zB]]), LEG_MIDDLE_MM);
      slice.radii = Array.from({ length: ANGLES }, (_, j) => round(rayRadius(outline, slice.cx, slice.cz, j / ANGLES * Math.PI * 2)));
      slice.xS = round(xS); slice.zA = round(zA); slice.zB = round(zB);
    }
  }
  for (const list of [left, right]) for (const slice of list as Array<LegSlice & { outline?: Vec2[] }>) delete slice.outline;
  // Along the sharper changes in the male calf and thigh, straight triangles
  // between adjacent rows can cut across the opposite panel. Add clearance
  // at the outseam only. NeDO closes this gap without changing the pattern.
  const outseamGapMm = metadata.model === 'male' ? 8 : LEG_START_GAP_MM;
  const result: LegsGeometry = { outseamGapMm, crotchYmm: crotchMm, left, right, pose: metadata.pose };
  cache.set(geometry, result);
  return result;
}

/** The slice at height y: radii and centre interpolated between the two nearest slices of the same kind. */
function sliceAt(slices: LegSlice[], y: number): LegSlice {
  let low = 0, high = slices.length - 1;
  if (y <= slices[0].y) return slices[0];
  if (y >= slices[high].y) return slices[high];
  while (high - low > 1) { const middle = (low + high) >> 1; if (slices[middle].y <= y) low = middle; else high = middle; }
  const a = slices[low], b = slices[high], f = (y - a.y) / Math.max(1e-9, b.y - a.y);
  if (a.kind !== b.kind) return f < 0.5 ? a : b;
  const mix = (p: number, q: number) => p + (q - p) * f;
  return { y, kind: a.kind, cx: mix(a.cx, b.cx), cz: mix(a.cz, b.cz), xS: mix(a.xS, b.xS), zA: mix(a.zA, b.zA), zB: mix(a.zB, b.zB), radii: a.radii.map((r, j) => mix(r, b.radii[j])), innerX: Math.min(a.innerX, b.innerX) };
}

// ---------------------------------------------------------------------------------------------------------------------
// A row's path: the outline from where the front starts, round the outside, to where the back starts.
// ---------------------------------------------------------------------------------------------------------------------
interface RowPath { points: Vec2[]; cumulative: number[]; length: number; pivot: Vec2 }
function rowPath(cx: number, cz: number, xS: number, zA: number, zB: number, radii: ArrayLike<number>): RowPath {
  const polygon: Vec2[] = Array.from({ length: ANGLES }, (_, j) => { const a = j / ANGLES * Math.PI * 2; return [cx + radii[j] * Math.cos(a), cz + radii[j] * Math.sin(a)]; });
  polygon.push([xS, zA], [xS, zB]);
  const outline = clipX(convexHull(polygon), LEG_MIDDLE_MM), n = outline.length;
  // The front starts at the strip's front end and goes clockwise (forward, then outward) round to its back end, where
  // the back starts; the strip itself, along the body's middle, is left out. A strip of one point: the whole way round.
  const nearest = (x: number, z: number) => outline.reduce((best, p, i) => Math.hypot(p[0] - x, p[1] - z) < Math.hypot(outline[best][0] - x, outline[best][1] - z) ? i : best, 0);
  const front = nearest(xS, zA), back = zA > zB ? nearest(xS, zB) : front;
  const points: Vec2[] = [outline[front]];
  for (let i = (front - 1 + n) % n; ; i = (i - 1 + n) % n) { points.push(outline[i]); if (i === back) break; }
  const pivot: Vec2 = [(outline[front][0] + outline[back][0]) / 2, (outline[front][1] + outline[back][1]) / 2];
  const cumulative = [0];
  for (let i = 1; i < points.length; i++) cumulative.push(cumulative[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  return { points, cumulative, length: cumulative[cumulative.length - 1], pivot };
}
/** The point at distance d along a path enlarged k times about its pivot. */
function pathPoint(path: RowPath, k: number, d: number): Vec2 {
  const target = Math.max(0, d / k), { points, cumulative } = path;
  let i = 1; while (i < points.length - 1 && cumulative[i] < target) i++;
  const span = cumulative[i] - cumulative[i - 1], f = span > 1e-9 ? Math.min(1, Math.max(0, (target - cumulative[i - 1]) / span)) : 0;
  const x = points[i - 1][0] + (points[i][0] - points[i - 1][0]) * f, z = points[i - 1][1] + (points[i][1] - points[i - 1][1]) * f;
  // Beyond the end (only when the cloth is wider than an unenlarged path allows, which k prevents) the path continues straight.
  const beyond = Math.max(0, target - path.length);
  const last = points[points.length - 1], before = points[points.length - 2] ?? last, run = Math.hypot(last[0] - before[0], last[1] - before[1]) || 1;
  const ex = beyond ? x + (last[0] - before[0]) / run * beyond : x, ez = beyond ? z + (last[1] - before[1]) / run * beyond : z;
  return [path.pivot[0] + (ex - path.pivot[0]) * k, path.pivot[1] + (ez - path.pivot[1]) * k];
}

// ---------------------------------------------------------------------------------------------------------------------
// The pattern side.
// ---------------------------------------------------------------------------------------------------------------------
/** A leg piece in its own frame: rows every 1 mm along the grain from the crotch line, in inner coordinates (a = innerSign · across). */
export interface LegPatternShape {
  crotchAlong: number; grain: Point2D; across: Point2D; minW: number; maxW: number;
  /** Per millimetre from minW: the inner and outer ends of the row, and the inner edge's reference (slope-limited). */
  inner: Float64Array; outer: Float64Array; reference: Float64Array;
}
const shapeCache = new WeakMap<Point2D[], Map<string, LegPatternShape>>();
export function legPatternShape(points: Point2D[], grainDeg: number, innerSign: 1 | -1): LegPatternShape {
  const key = `${grainDeg}:${innerSign}`, byKey = shapeCache.get(points) ?? new Map<string, LegPatternShape>();
  shapeCache.set(points, byKey);
  const cached = byKey.get(key); if (cached) return cached;
  const frame = limbPatternFrame(points, grainDeg);
  const local = points.map((p) => ({ a: innerSign * (p.x * frame.across.x + p.y * frame.across.y), w: p.x * frame.grain.x + p.y * frame.grain.y - frame.bicepAlong }));
  const ws = local.map((p) => p.w), minW = Math.floor(Math.min(...ws)), maxW = Math.ceil(Math.max(...ws));
  const count = maxW - minW + 1, inner = new Float64Array(count), outer = new Float64Array(count), valid = new Uint8Array(count);
  for (let k = 0; k < count; k++) {
    const w = Math.min(Math.max(minW + k, minW + 0.25), maxW - 0.25);
    let high = -Infinity, low = Infinity;
    for (let i = 0; i < local.length; i++) {
      const a = local[i], b = local[(i + 1) % local.length];
      if ((a.w > w) !== (b.w > w)) { const crossing = a.a + (b.a - a.a) * (w - a.w) / (b.w - a.w); high = Math.max(high, crossing); low = Math.min(low, crossing); }
    }
    if (high > low) { inner[k] = high; outer[k] = low; valid[k] = 1; }
  }
  for (let k = 0; k < count; k++) if (!valid[k]) { let j = k; while (j < count && !valid[j]) j++; const from = j < count ? j : k - 1; inner[k] = inner[Math.max(0, from)]; outer[k] = outer[Math.max(0, from)]; }
  const reference = Float64Array.from(inner);
  for (let k = 1; k < count; k++) reference[k] = Math.max(reference[k], reference[k - 1] - INNER_SLOPE);
  for (let k = count - 2; k >= 0; k--) reference[k] = Math.max(reference[k], reference[k + 1] - INNER_SLOPE);
  const shape = { crotchAlong: frame.bicepAlong, grain: frame.grain, across: frame.across, minW, maxW, inner, outer, reference };
  byKey.set(key, shape);
  return shape;
}
const sampleAt = (shape: LegPatternShape, values: Float64Array, w: number) => {
  const at = Math.max(0, Math.min(values.length - 1, w - shape.minW)), k = Math.min(values.length - 2, Math.floor(at)), f = at - k;
  return values.length < 2 ? values[0] : values[k] + (values[k + 1] - values[k]) * f;
};
/** How far round the row the piece reaches from where its inner edge is referenced (mm). */
const reachAt = (shape: LegPatternShape, w: number) => sampleAt(shape, shape.reference, w) - sampleAt(shape, shape.outer, w);

/**
 * Which side of a leg piece is the inner (crotch) side, +1 for the pattern's +across side. A seam to a piece of the
 * same side (front to front, back to back) is a crotch seam and marks it; otherwise the end of the crotch line that
 * reaches further past the hip row (halfway up the rise: a back's raised centre makes its waist row short) does.
 * `legFlip` takes the other side.
 */
export function legInnerSign(piece: PatternPiece, seams: SeamLink[] = [], pieces: PatternPiece[] = []): 1 | -1 {
  const outline = getPatternOutlines(piece), frame = limbPatternFrame(outline.stitch, piece.grainDeg ?? 0);
  const acrossOf = (p: Point2D) => p.x * frame.across.x + p.y * frame.across.y - frame.centerAcross;
  let score = 0;
  for (const seam of seams) for (const side of ['from', 'to'] as const) {
    if (seam.kind === 'dart' || (side === 'from' ? seam.fromPieceId : seam.toPieceId) !== piece.id) continue;
    const partner = pieces.find((item) => item.id === (side === 'from' ? seam.toPieceId : seam.fromPieceId));
    if (!partner || partner.id === piece.id || partner.side !== piece.side) continue;
    const span = seamSpan(seam, side), chain = chainGeometry(piece, seamEdgeIndices(seam, side));
    if (chain.length <= 0) continue;
    score += Math.sign(acrossOf(chainPoint(chain, (span[0] + span[1]) / 2))) * chain.length;
  }
  let sign: 1 | -1;
  if (score) sign = score > 0 ? 1 : -1;
  else {
    const shape = legPatternShape(outline.stitch, piece.grainDeg ?? 0, 1);
    const top = Math.max(0, shape.maxW / 2);
    const plus = sampleAt(shape, shape.inner, 0) - sampleAt(shape, shape.inner, top);
    const minus = sampleAt(shape, shape.outer, top) - sampleAt(shape, shape.outer, 0);
    sign = plus >= minus ? 1 : -1;
  }
  return piece.legFlip ? (sign === 1 ? -1 : 1) : sign;
}

/**
 * Whether a piece is shaped like a trouser leg: at least 55 cm long, its widest row (the crotch line) 15–45 % of its
 * length below its top, at least 1.2 times as long below that row as above it, and that row's inner end jutting out at
 * least 20 mm past the top row's (the crotch extension). A long bodice can pass this; recogniseTrouserPieces also asks
 * for the inseam and outseam when it is not asked for trousers explicitly.
 */
/**
 * NEW (trousers, D2): a garment with pieces round the legs is fitted on a body whose legs are opened as far as two layers
 * of cloth between the thighs need (createMannequinGeometry's openLegs). Body keys carry it only when set, so every
 * other body keeps its key.
 */
export const garmentOpensLegs = (pieces: readonly PatternPiece[]): boolean => pieces.some((piece) => piece.arrangement === 'leg' && !!piece.legFrame);

export function looksLikeLegPiece(piece: PatternPiece): boolean {
  try {
    const outline = getPatternOutlines(piece); if (outline.error) return false;
    const frame = limbPatternFrame(outline.stitch, piece.grainDeg ?? 0), height = frame.capHeight + frame.length;
    if (height < 550 || frame.capHeight < height * 0.15 || frame.capHeight > height * 0.45 || frame.length < frame.capHeight * 1.2) return false;
    const sign = legInnerSign({ ...piece, legFlip: false });
    const shape = legPatternShape(outline.stitch, piece.grainDeg ?? 0, sign);
    const crotch = sampleAt(shape, shape.inner, 0);
    return crotch - sampleAt(shape, shape.inner, shape.maxW - 5) >= 20;
  } catch { return false; }
}

/** The leg a piece belongs to as drawn and worn face out: a front with its crotch to +x is a right-leg front. */
const naturalSide = (piece: PatternPiece, innerSign: 1 | -1): 1 | -1 => (piece.side === 'front' ? -innerSign : innerSign) as 1 | -1;

export interface LegAssignment { pieceId: string; side: 1 | -1; innerSign: 1 | -1; partnerId?: string }
/**
 * Puts each leg piece on a leg. Pieces sewn front to back (inseam, outseam) share a leg; pieces sewn front to front or
 * back to back (centre front, centre back), and mirrored copies, go on opposite legs. A forced anchor (Align at: Left
 * leg) decides its group's leg; otherwise the way the front pieces are drawn does.
 */
export function assignLegs(legPieces: PatternPiece[], seams: SeamLink[], allPieces: PatternPiece[], forced: ReadonlyMap<string, LegAnchor> = new Map()): LegAssignment[] {
  const ids = legPieces.map((piece) => piece.id), indexOf = new Map(ids.map((id, i) => [id, i]));
  const parent = ids.map((_, i) => i), find = (i: number): number => parent[i] === i ? i : (parent[i] = find(parent[i]));
  const opposite: Array<[number, number]> = [], across: Array<[number, number, boolean]> = [];
  for (const seam of seams) {
    if (seam.kind === 'dart') continue;
    const a = indexOf.get(seam.fromPieceId), b = indexOf.get(seam.toPieceId);
    if (a === undefined || b === undefined || a === b) continue;
    if (legPieces[a].side !== legPieces[b].side) across.push([a, b, !!seam.group]); else opposite.push([a, b]);
  }
  for (let a = 0; a < legPieces.length; a++) for (let b = a + 1; b < legPieces.length; b++) {
    if (legPieces[a].side === legPieces[b].side && (isHorizontalMirroredPair(legPieces[a], legPieces[b]) || isHorizontalMirroredPair(legPieces[b], legPieces[a]))) opposite.push([a, b]);
  }
  // A front-to-back seam joins its pieces' legs unless that would put two pieces that belong on opposite legs on one:
  // a crotch sewn gathered to both the other back and the other leg's front (a multi-edge group) links a back to the
  // other leg's front. Plain seams go first, so an inseam or outseam wins over such a group.
  for (const [a, b] of [...across.filter((link) => !link[2]), ...across.filter((link) => link[2])]) {
    const ra = find(a), rb = find(b);
    if (ra === rb || opposite.some(([x, y]) => (find(x) === ra && find(y) === rb) || (find(x) === rb && find(y) === ra))) continue;
    parent[ra] = rb;
  }
  const inner = legPieces.map((piece) => legInnerSign(piece, seams, allPieces));
  // A front and a back with no seam between them pair up by how they are drawn: a front with a back of its natural leg.
  const groupSize = (i: number) => ids.reduce((count, _, j) => count + (find(j) === find(i) ? 1 : 0), 0);
  for (let i = 0; i < ids.length; i++) {
    if (groupSize(i) !== 1) continue;
    const natural = naturalSide(legPieces[i], inner[i]);
    const j = ids.findIndex((_, other) => other !== i && groupSize(other) === 1 && legPieces[other].side !== legPieces[i].side && naturalSide(legPieces[other], inner[other]) === natural);
    if (j >= 0) parent[find(j)] = find(i);
  }
  const roots = [...new Set(ids.map((_, i) => find(i)))];
  const sideOf = new Map<number, 1 | -1>();
  const groupVote = (root: number) => {
    let vote = 0;
    for (let i = 0; i < ids.length; i++) if (find(i) === root) {
      const anchor = forced.get(ids[i]);
      if (anchor) vote += (anchor === 'left-leg' ? 1 : -1) * 100;
      else vote += naturalSide(legPieces[i], inner[i]) * (legPieces[i].side === 'front' ? 2 : 1);
    }
    return vote;
  };
  for (const start of roots) {
    if (sideOf.has(start)) continue;
    // The component of groups linked by opposite-leg seams is coloured from its strongest vote.
    const component = [start], seen = new Set([start]);
    for (let k = 0; k < component.length; k++) for (const [a, b] of opposite) {
      const ra = find(a), rb = find(b);
      if (ra === component[k] && !seen.has(rb)) { seen.add(rb); component.push(rb); }
      if (rb === component[k] && !seen.has(ra)) { seen.add(ra); component.push(ra); }
    }
    const colour = new Map<number, 1 | -1>([[start, 1]]);
    for (let k = 0; k < component.length; k++) for (const [a, b] of opposite) {
      const ra = find(a), rb = find(b);
      if (ra === component[k] && !colour.has(rb)) colour.set(rb, (-colour.get(ra)!) as 1 | -1);
      if (rb === component[k] && !colour.has(ra)) colour.set(ra, (-colour.get(rb)!) as 1 | -1);
    }
    const vote = component.reduce((sum, root) => sum + groupVote(root) * colour.get(root)!, 0);
    const flip = vote < 0 ? -1 : 1;
    for (const root of component) sideOf.set(root, (colour.get(root)! * flip) as 1 | -1);
  }
  return legPieces.map((piece, i) => {
    const partner = legPieces.findIndex((other, j) => j !== i && find(j) === find(i) && other.side !== piece.side);
    return { pieceId: piece.id, side: sideOf.get(find(i)) ?? naturalSide(piece, inner[i]), innerSign: inner[i], partnerId: partner >= 0 ? ids[partner] : undefined };
  });
}

/** The highest crotch-line height (mm) at or below CROTCH_DROP_MM under the crotch where both thighs leave the cloth room. */
function chooseCrotchLine(legs: LegsGeometry): number {
  const roomAt = (y: number) => [legs.left, legs.right].every((slices) => slices.every((slice) => slice.kind === 1 || slice.y > y || slice.y < y - 150 || slice.innerX >= INNER_ROOM_MM));
  let y = legs.crotchYmm - CROTCH_DROP_MM;
  while (y > legs.crotchYmm - CROTCH_DROP_LIMIT_MM && !roomAt(y)) y -= 2;
  return y;
}

/**
 * Wraps the leg pieces round the current mannequin's legs. `assignments` come from assignLegs; the returned pieces carry
 * arrangement 'leg', their leg's anchor and a LegFrame.
 */
export function arrangeLegPieces(legPieces: PatternPiece[], assignments: LegAssignment[], legs: LegsGeometry): PatternPiece[] {
  if (legs.pose === 'Relaxed') throw new Error('Trousers are fitted in the A-pose or T-pose: in the Relaxed pose the hands hang where the trousers’ hips start. Choose another pose in Avatar.');
  const crotchY = chooseCrotchLine(legs);
  const byId = new Map(legPieces.map((piece) => [piece.id, piece]));
  const shapes = new Map(assignments.map((assignment) => {
    const piece = byId.get(assignment.pieceId)!, outline = getPatternOutlines(piece);
    if (outline.error) throw new Error(outline.error);
    return [assignment.pieceId, legPatternShape(outline.stitch, piece.grainDeg ?? 0, assignment.innerSign)];
  }));
  const results: PatternPiece[] = [];
  const done = new Map<string, number[][]>();
  for (const assignment of assignments) {
    const piece = byId.get(assignment.pieceId)!, own = shapes.get(assignment.pieceId)!;
    const partner = assignment.partnerId ? shapes.get(assignment.partnerId) : undefined;
    const pairKey = [assignment.pieceId, assignment.partnerId ?? ''].sort().join('|');
    let rows = done.get(pairKey);
    if (!rows) {
      const slices = assignment.side === 1 ? legs.left : legs.right;
      const shapesOfPair = partner ? [own, partner] : [own];
      const reach = (w: number) => shapesOfPair.reduce((sum, shape) => sum + reachAt(shape, w), 0) * (partner ? 1 : 2);
      const lowW = Math.min(...shapesOfPair.map((shape) => shape.minW)), highW = Math.max(...shapesOfPair.map((shape) => shape.maxW));
      // Legs longer than the room to the floor: the rows below the crotch line close up evenly, so the hem starts
      // where it closes round the foot, never below FLOOR_CLEARANCE_MM. The cloth then lengthens onto the foot.
      // Scanning up from the floor, the hem starts at the first slice (the ankle, for a narrow hem) it goes round.
      const hemReach = reach(lowW + 3);
      let lowest = FLOOR_CLEARANCE_MM;
      for (const slice of slices) {
        if (slice.y < FLOOR_CLEARANCE_MM) continue;
        if (slice.y > crotchY / 3 || rowPath(slice.cx, slice.cz, slice.xS, slice.zA, slice.zB, slice.radii).length <= hemReach * 0.98) { lowest = Math.max(lowest, slice.y); break; }
      }
      const squeeze = lowW < 0 ? Math.min(1, (crotchY - lowest) / -lowW) : 1;
      const heightOf = (w: number) => crotchY + (w < 0 ? w * squeeze : w);
      const ws: number[] = [];
      for (let w = lowW; ; ) {
        ws.push(w);
        if (w >= highW) break;
        const near = Math.abs(heightOf(w) - legs.crotchYmm) <= NEAR_CROTCH_MM;
        w = Math.min(highW, w + (near ? ROW_STEP_NEAR_MM : ROW_STEP_MM));
      }
      if (lowW < 0 && highW > 0 && !ws.includes(0)) ws.push(0);
      const makeRow = (w: number) => {
        const y = heightOf(w), slice = sliceAt(slices, y), path = rowPath(slice.cx, slice.cz, slice.xS, slice.zA, slice.zB, slice.radii);
        const k = Math.max(1, (reach(w) + LEG_START_GAP_MM + legs.outseamGapMm) / Math.max(1, path.length));
        return [round(w), round(y), Math.round(k * 10000) / 10000, slice.kind, round(slice.cx), round(slice.cz), round(slice.xS), round(slice.zA), round(slice.zB), ...slice.radii.map(round)];
      };
      const built = ws.sort((a, b) => a - b).map(makeRow);
      // Between rows each piece's place round the row is interpolated; where the cloth's width changes sharply (the
      // waist corners, the crotch tips) a row is added, so the interpolated width is never more than 1 mm short.
      for (let i = 0; i + 1 < built.length && built.length < MAX_ROWS; ) {
        const a = built[i], b = built[i + 1], ta = rowTotal(a), tb = rowTotal(b);
        let worst = 0, at = 0;
        for (let w = a[0] + 1; w < b[0] - 0.5; w += 1) {
          const row = makeRow(w), short = rowTotal(row) - (ta + (tb - ta) * (w - a[0]) / (b[0] - a[0]));
          if (short > worst) { worst = short; at = w; }
        }
        if (worst > 1 && b[0] - a[0] > 2) built.splice(i + 1, 0, makeRow(Math.round(at))); else i++;
      }
      rows = built;
      done.set(pairKey, rows);
    }
    const legFrame: LegFrame = { side: assignment.side, innerSign: assignment.innerSign, crotchYmm: round(crotchY), rows };
    results.push({ ...structuredClone(piece), arrangement: 'leg', bodyAlignment: assignment.side === 1 ? 'left-leg' : 'right-leg', legFrame });
  }
  return results;
}

// ---------------------------------------------------------------------------------------------------------------------
// The mapping.
// ---------------------------------------------------------------------------------------------------------------------
const pathCache = new WeakMap<number[], RowPath>();
const pathOf = (row: number[]) => { let path = pathCache.get(row); if (!path) { path = rowPath(row[4], row[5], row[6], row[7], row[8], row.slice(9)); pathCache.set(row, path); } return path; };
/** A row's whole length round the body as the cloth goes round it (mm). */
const rowTotal = (row: number[]) => pathOf(row).length * row[2];
/** The point a fraction of the way round a row, from the front's start (or from the back's, `back`). */
function rowPoint(row: number[], fraction: number, back: boolean): Vec2 {
  const path = pathOf(row), k = row[2], total = path.length * k;
  return pathPoint(path, k, (back ? 1 - fraction : fraction) * total);
}

/** The initial 3D position (metres) of a pattern point on a leg piece. */
export function mapLegPoint(piece: PatternPiece, point: Point2D): [number, number, number] {
  const frame = piece.legFrame!;
  const shape = legPatternShape(piece.points, piece.grainDeg ?? 0, frame.innerSign);
  const w = point.x * shape.grain.x + point.y * shape.grain.y - shape.crotchAlong;
  const a = frame.innerSign * (point.x * shape.across.x + point.y * shape.across.y);
  const s = sampleAt(shape, shape.reference, w) - a;
  const rows = frame.rows, back = piece.side === 'back';
  let low = 0, high = rows.length - 1;
  if (w <= rows[0][0]) high = 0; else if (w >= rows[high][0]) low = high;
  else while (high - low > 1) { const middle = (low + high) >> 1; if (rows[middle][0] <= w) low = middle; else high = middle; }
  const ra = rows[low], rb = rows[high], f = high === low ? 0 : (w - ra[0]) / (rb[0] - ra[0]);
  // Between rows each piece keeps its fraction of the way round, so the gaps where the pieces meet never close up.
  const total = rowTotal(ra) + (high === low ? 0 : (rowTotal(rb) - rowTotal(ra)) * f);
  const fraction = (LEG_START_GAP_MM / 2 + s) / total;
  const pa = rowPoint(ra, fraction, back), pb = high === low ? pa : rowPoint(rb, fraction, back);
  // Beyond the first or last row the cloth continues straight up or down.
  const y = high === low ? ra[1] + (w - ra[0]) : ra[1] + (rb[1] - ra[1]) * f;
  const x = pa[0] + (pb[0] - pa[0]) * f, z = pa[1] + (pb[1] - pa[1]) * f;
  return [frame.side * x * 0.001, y * 0.001, z * 0.001];
}
