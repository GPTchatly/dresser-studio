// NEW (trousers, stage 3): fit readings for trousers.
// - Before draping, the pattern against the body: waist, hips, thigh, knee and hem girths with their ease; the rise
//   against the body's waist-to-crotch; the crotch seam against the body's crotch length; the inseam against the crotch
//   height; and the chart size the pattern measures like. Pattern girths are stitch-line widths across the grain, darts
//   closed, both legs; the body's are tape-measure girths (the convex outline) of mesh slices.
// - After draping (Compare sizes): ease at the trousers' waist edge, hips, each thigh and knee (round the leg), the hem;
//   the crotch drop (body crotch to the seam junction); where the waist edge sits against the natural waist; and whether
//   the hem touches the floor.
import type * as THREE from 'three';
import type { PatternPiece, Point2D, SeamLink } from '../types/garment';
import { getMannequinMetadata } from '../mannequin/geometry';
import { bodyCrotchY, legWeightsOf } from '../physics/bodyProxy';
import { SIZE_CHART } from '../data/sizeChart';
import { fromCentimetres, measurementUnit, type MeasurementSystem } from '../data/measurementUnits';
import type { SizeId } from '../data/sizeChart';
import { getPatternOutlines } from './seamAllowance';
import { chainGeometry } from './notches';
import { CROTCH_DROP_MM, legPatternShape } from './legArrangement';
import { trouserLegPieces, trouserLegs } from './trouserSewing';
import type { TrouserLegs, TrouserPieceChains } from './trouserSewing';

/** Hips are taken this far below the side waist (the DOB drafting rule; spodnie 401's 103.7 cm). */
export const PATTERN_HIP_DEPTH_MM = 180;
/** Hip ease assumed when naming the chart size a pattern measures like (cm). */
export const TROUSER_HIP_EASE_CM = 4;
/** A hem point this near the floor (mm) touches it. */
const FLOOR_TOUCH_MM = 5;

export interface TrouserPatternMeasures {
  waistCm: number; hipsCm: number; thighCm: number; kneeCm: number; hemCm: number;
  riseFrontCm: number; riseBackCm: number; crotchFrontCm: number; crotchBackCm: number; inseamCm: number; outseamCm: number;
  /** The chart size nearest by waist and by hips less TROUSER_HIP_EASE_CM. */
  size: SizeId;
}
export interface TrouserBodyMeasures {
  waistCm: number; hipsCm: number; thighCm: number; kneeCm: number; ankleCm: number;
  waistToCrotchCm: number; crotchHeightCm: number;
  /** Along the body's middle (x = 0) under the waist ring, front to back: approximate. */
  crotchLengthCm: number;
}
export interface TrouserFitRow { label: string; pattern: string; body: string; ease: string; title?: string }

const cm = (mm: number) => mm / 10;
const f1 = (value: number) => value.toFixed(1);

/** The pattern's width across the grain at height w above its crotch line (mm). */
function widthAt(piece: TrouserPieceChains, w: number): number {
  const shape = legPatternShape(getPatternOutlines(piece.piece).stitch, piece.piece.grainDeg ?? 0, piece.innerSign);
  const sample = (values: Float64Array) => {
    const at = Math.max(0, Math.min(values.length - 1, w - shape.minW)), k = Math.min(values.length - 2, Math.floor(at)), t = at - k;
    return values.length < 2 ? values[0] : values[k] + (values[k + 1] - values[k]) * t;
  };
  return Math.max(0, sample(shape.inner) - sample(shape.outer));
}
const chainLength = (piece: TrouserPieceChains, kind: keyof TrouserPieceChains['chains']) => chainGeometry(piece.piece, piece.chains[kind].edges).length;

/** The trousers' pattern measures, or null when the garment is not two fronts and two backs of trouser legs. */
export function measureTrouserPattern(pieces: PatternPiece[], seams: SeamLink[]): TrouserPatternMeasures | null {
  if (trouserLegPieces(pieces).length < 4) return null;
  let legs: TrouserLegs;
  try { legs = trouserLegs(pieces, seams); } catch { return null; }
  const all = [legs.frontL, legs.frontR, legs.backL, legs.backR].map((piece) => legs.chains.get(piece.id)!);
  const [fL, fR, bL, bR] = all;
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const perLeg = (measure: (piece: TrouserPieceChains) => number) => mean([measure(fL) + measure(bL), measure(fR) + measure(bR)]);
  // The knee line of trouser drafting: halfway between the crotch line and the hem, 5 cm up.
  const kneeW = (piece: TrouserPieceChains) => piece.hemW / 2 + 50;
  const waistCm = cm(all.reduce((sum, piece) => sum + chainLength(piece, 'waist'), 0));
  const hipsCm = cm(all.reduce((sum, piece) => sum + widthAt(piece, piece.waistOuterW - PATTERN_HIP_DEPTH_MM), 0));
  const size = [...SIZE_CHART].sort((a, b) => score(a) - score(b))[0].id;
  function score(chart: typeof SIZE_CHART[number]) { return Math.abs(chart.measurements.waistCm - waistCm) + Math.abs(chart.measurements.hipsCm - (hipsCm - TROUSER_HIP_EASE_CM)); }
  return {
    waistCm, hipsCm,
    thighCm: cm(perLeg((piece) => widthAt(piece, 0))),
    kneeCm: cm(perLeg((piece) => widthAt(piece, kneeW(piece)))),
    hemCm: cm(perLeg((piece) => chainLength(piece, 'hem'))),
    riseFrontCm: cm(mean([fL.waistOuterW, fR.waistOuterW])), riseBackCm: cm(mean([bL.waistOuterW, bR.waistOuterW])),
    crotchFrontCm: cm(mean([chainLength(fL, 'crotch'), chainLength(fR, 'crotch')])), crotchBackCm: cm(mean([chainLength(bL, 'crotch'), chainLength(bR, 'crotch')])),
    inseamCm: cm(mean(all.map((piece) => chainLength(piece, 'inseam')))), outseamCm: cm(mean(all.map((piece) => chainLength(piece, 'outseam')))),
    size,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Slices and girths.
// ---------------------------------------------------------------------------------------------------------------------
type Vec2 = [number, number];
/** The perimeter of the convex outline of points (x, z): a tape measure's girth. */
export function convexGirth(points: Vec2[]): number {
  if (points.length < 3) return 0;
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: Vec2[] = [], upper: Vec2[] = [];
  for (const p of sorted) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  for (let i = sorted.length - 1; i >= 0; i--) { const p = sorted[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  let length = 0;
  for (let i = 0; i < hull.length; i++) { const a = hull[i], b = hull[(i + 1) % hull.length]; length += Math.hypot(b[0] - a[0], b[1] - a[1]); }
  return length;
}

/** Where triangles cross height y: points (x, z) and, per point, how far it belongs to the left leg (−1 … 1). */
function sliceAt(positions: ArrayLike<number>, triangles: ArrayLike<number>, y: number, skip?: (vertex: number) => boolean, leftness?: (vertex: number) => number): Array<{ p: Vec2; left: number }> {
  const out: Array<{ p: Vec2; left: number }> = [];
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const corners = [triangles[t], triangles[t + 1], triangles[t + 2]];
    if (skip && corners.some(skip)) continue;
    for (let edge = 0; edge < 3; edge++) {
      const a = corners[edge], b = corners[(edge + 1) % 3], ya = positions[a * 3 + 1], yb = positions[b * 3 + 1];
      if ((ya > y) === (yb > y)) continue;
      const s = (y - ya) / (yb - ya);
      out.push({ p: [positions[a * 3] + (positions[b * 3] - positions[a * 3]) * s, positions[a * 3 + 2] + (positions[b * 3 + 2] - positions[a * 3 + 2]) * s],
        left: leftness ? leftness(a) + (leftness(b) - leftness(a)) * s : Math.sign(positions[a * 3] + positions[b * 3]) });
    }
  }
  return out;
}

const bodyCache = new WeakMap<THREE.BufferGeometry, TrouserBodyMeasures>();
/** The body's trouser measures (girths in cm round each leg, both legs averaged). */
export function measureTrouserBody(geometry: THREE.BufferGeometry): TrouserBodyMeasures {
  const cached = bodyCache.get(geometry); if (cached) return cached;
  const metadata = getMannequinMetadata(geometry), positions = geometry.getAttribute('position').array, triangles = geometry.getIndex()!.array;
  const arm = metadata.armWeights, legs = legWeightsOf(geometry);
  const skip = (vertex: number) => arm[vertex] > 0.5;
  const leftness = legs ? (vertex: number) => legs.L[vertex] - legs.R[vertex] : undefined;
  const crotchY = bodyCrotchY(geometry), waist = metadata.rings.get('waistCm')!, hips = metadata.rings.get('hipsCm')!;
  const legGirth = (y: number) => {
    const slice = sliceAt(positions, triangles, y, skip, leftness);
    const left = slice.filter((item) => item.left > 0).map((item) => item.p), right = slice.filter((item) => item.left <= 0).map((item) => item.p);
    return (convexGirth(left) + convexGirth(right)) / 2 * 100;
  };
  const kneeY = ((metadata.landmarks['knee.L']?.y ?? crotchY * 0.6) + (metadata.landmarks['knee.R']?.y ?? crotchY * 0.6)) / 2;
  const ankleY = ((metadata.landmarks['ankle.L']?.y ?? 0.08) + (metadata.landmarks['ankle.R']?.y ?? 0.08)) / 2 + 0.03;
  // The body's middle between the waist ring and the crotch: triangles crossing x = 0, front and back.
  let crotchLength = 0;
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const corners = [triangles[t], triangles[t + 1], triangles[t + 2]];
    if (corners.some(skip)) continue;
    const points: Vec2[] = [];
    for (let edge = 0; edge < 3; edge++) {
      const a = corners[edge], b = corners[(edge + 1) % 3], xa = positions[a * 3], xb = positions[b * 3];
      if ((xa > 0) === (xb > 0)) continue;
      const s = xa / (xa - xb);
      points.push([positions[a * 3 + 1] + (positions[b * 3 + 1] - positions[a * 3 + 1]) * s, positions[a * 3 + 2] + (positions[b * 3 + 2] - positions[a * 3 + 2]) * s]);
    }
    // Below the crotch, x = 0 can only cut thighs that touch.
    if (points.length === 2 && points.every(([y]) => y <= waist.y && y >= crotchY - 0.003)) crotchLength += Math.hypot(points[1][0] - points[0][0], points[1][1] - points[0][1]);
  }
  const measures: TrouserBodyMeasures = {
    waistCm: waist.circumference * 100, hipsCm: hips.circumference * 100,
    thighCm: legGirth(crotchY - CROTCH_DROP_MM / 1000), kneeCm: legGirth(kneeY), ankleCm: legGirth(ankleY),
    waistToCrotchCm: (waist.y - crotchY) * 100, crotchHeightCm: crotchY * 100, crotchLengthCm: crotchLength * 100,
  };
  bodyCache.set(geometry, measures);
  return measures;
}

/** The rows of the pattern-against-body table; the body column is empty until the body is known. */
export function trouserFitRows(pattern: TrouserPatternMeasures, body?: TrouserBodyMeasures | null, system: MeasurementSystem = 'metric'): TrouserFitRow[] {
  const format = (value: number) => fromCentimetres(value, system).toFixed(system === 'imperial' ? 2 : 1);
  const signedValue = (value: number) => (value >= 0 ? '+' : '−') + format(Math.abs(value));
  const row = (label: string, value: number, against: number | undefined, title?: string, patternText?: string): TrouserFitRow =>
    ({ label, pattern: patternText ?? format(value), body: against === undefined ? '—' : format(against), ease: against === undefined ? '' : signedValue(value - against), ...(title ? { title } : {}) });
  const crotch = pattern.crotchFrontCm + pattern.crotchBackCm;
  return [
    row('Waist', pattern.waistCm, body?.waistCm, 'Waist edge, stitch line, darts closed, both legs; body at the natural waist.'),
    row('Hips', pattern.hipsCm, body?.hipsCm, `Width ${format(PATTERN_HIP_DEPTH_MM / 10)} ${measurementUnit(system)} below the side waist, both legs; body at the hips.`),
    row('Thigh', pattern.thighCm, body?.thighCm, 'Front and back at the crotch line; body round one thigh just under the crotch.'),
    row('Knee', pattern.kneeCm, body?.kneeCm, `Front and back at the knee line (halfway from the crotch line to the hem, ${format(5)} ${measurementUnit(system)} up); body round the knee.`),
    row('Hem', pattern.hemCm, body?.ankleCm, 'Hem of one leg; body round the ankle.'),
    row('Rise', Math.max(pattern.riseFrontCm, pattern.riseBackCm), body?.waistToCrotchCm, 'Side seam from the waist to the crotch line, front / back; body from the natural waist to the crotch. Shorter: the waist edge sits below the natural waist.', `${format(pattern.riseFrontCm)} / ${format(pattern.riseBackCm)}`),
    row('Crotch seam', crotch, body?.crotchLengthCm, 'Centre front plus centre back; body along its middle from the natural waist at the front to the back (approximate).'),
    row('Inseam', pattern.inseamCm, body?.crotchHeightCm, 'Inseam; body crotch height above the floor. Longer: the hem reaches the floor.'),
    row('Outseam', pattern.outseamCm, undefined, 'Outseam, waist to hem.'),
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// After draping.
// ---------------------------------------------------------------------------------------------------------------------
export interface TrouserDrapeReading { id: string; label: string; text: string; title: string; imperial: { text: string; title: string } }
export interface DrapeMeta { pieceId: string; startVertex: number; vertexCount: number; indices: ArrayLike<number>; materialPositions: ArrayLike<number> }

/** Cloth vertices of a piece lying on a chain of its stitch line (within 1.5 mm in the pattern). */
function chainVertices(meta: DrapeMeta, piece: TrouserPieceChains, kind: keyof TrouserPieceChains['chains']): number[] {
  const segments = chainGeometry(piece.piece, piece.chains[kind].edges).segments, out: number[] = [];
  for (let v = 0; v < meta.vertexCount; v++) {
    const x = meta.materialPositions[v * 3] * 1000, y = meta.materialPositions[v * 3 + 1] * 1000;
    for (const { a, b } of segments) {
      const dx = b.x - a.x, dy = b.y - a.y, length2 = dx * dx + dy * dy;
      const t = length2 > 0 ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / length2)) : 0;
      if (Math.hypot(x - a.x - dx * t, y - a.y - dy * t) <= 1.5) { out.push(meta.startVertex + v); break; }
    }
  }
  return out;
}
function nearestVertex(meta: DrapeMeta, point: Point2D): number {
  let best = 0, distance = Infinity;
  for (let v = 0; v < meta.vertexCount; v++) {
    const d = Math.hypot(meta.materialPositions[v * 3] * 1000 - point.x, meta.materialPositions[v * 3 + 1] * 1000 - point.y);
    if (d < distance) { distance = d; best = v; }
  }
  return meta.startVertex + best;
}

/**
 * The draped trousers against the body they were draped on (`geometry`), or null when the garment is not trousers.
 * `pieces` and `seams` are those draped; `positions` the cloth's (metres).
 */
export function measureTrouserDrape(pieces: PatternPiece[], seams: SeamLink[], metas: ReadonlyArray<DrapeMeta>, positions: ArrayLike<number>, geometry: THREE.BufferGeometry): TrouserDrapeReading[] | null {
  if (trouserLegPieces(pieces).length < 4) return null;
  let legs: TrouserLegs;
  try { legs = trouserLegs(pieces, seams); } catch { return null; }
  const metaOf = new Map(metas.map((meta) => [meta.pieceId, meta]));
  const order = [legs.frontL, legs.backL, legs.frontR, legs.backR];
  if (order.some((piece) => !metaOf.has(piece.id))) return null;
  const body = measureTrouserBody(geometry), metadata = getMannequinMetadata(geometry);
  const bodyPositions = geometry.getAttribute('position').array, bodyTriangles = geometry.getIndex()!.array, arm = metadata.armWeights;
  const legWeights = legWeightsOf(geometry), leftness = legWeights ? (vertex: number) => legWeights.L[vertex] - legWeights.R[vertex] : undefined;
  const crotchY = bodyCrotchY(geometry);
  const torsoGirth = (y: number) => convexGirth(sliceAt(bodyPositions, bodyTriangles, y, (vertex) => arm[vertex] > 0.5).map((item) => item.p)) * 100;
  const bodyLegGirth = (y: number, side: 1 | -1) => convexGirth(sliceAt(bodyPositions, bodyTriangles, y, (vertex) => arm[vertex] > 0.5, leftness).filter((item) => (item.left > 0) === (side === 1)).map((item) => item.p)) * 100;
  const clothSlice = (ids: string[], y: number) => {
    const points: Vec2[] = [];
    for (const id of ids) { const meta = metaOf.get(id)!; const triangles = Array.from(meta.indices, (index) => index + meta.startVertex); for (const item of sliceAt(positions, triangles, y)) points.push(item.p); }
    return points;
  };
  const vertexPoint = (v: number): Vec2 => [positions[v * 3], positions[v * 3 + 2]];
  const readings: TrouserDrapeReading[] = [];
  const addReading = (id: string, label: string, text: (format: (cm: number) => string, unit: string) => string, title: (format: (cm: number) => string, unit: string) => string) => {
    const inches = (value: number) => fromCentimetres(value, 'imperial').toFixed(2);
    readings.push({ id, label, text: text(f1, 'cm'), title: title(f1, 'cm'), imperial: { text: text(inches, 'in'), title: title(inches, 'in') } });
  };
  const ease = (id: string, label: string, cloth: number, against: number, title: string) => addReading(id, label,
    (format, unit) => cloth > 0 ? (cloth >= against ? '+' : '−') + format(Math.abs(cloth - against)) + ' ' + unit : '—',
    (format, unit) => cloth > 0 ? title + ': trousers ' + format(cloth) + ' ' + unit + ' − body ' + format(against) + ' ' + unit : title + ': the trousers do not go round here');
  // The waist edge: its girth against the body's at its mean height, and that height against the natural waist.
  const waist = order.flatMap((piece) => chainVertices(metaOf.get(piece.id)!, legs.chains.get(piece.id)!, 'waist'));
  if (waist.length >= 3) {
    const y = waist.reduce((sum, v) => sum + positions[v * 3 + 1], 0) / waist.length;
    ease('waist-edge', 'Waist edge', convexGirth(waist.map(vertexPoint)) * 100, torsoGirth(y), 'Round the waist edge against the body at its height');
    const below = (metadata.rings.get('waistCm')!.y - y) * 100;
    addReading('waist-position', 'Waist sits', (format, unit) => Math.abs(below) < 0.5 ? 'at waist' : format(Math.abs(below)) + ' ' + unit + (below > 0 ? ' below' : ' above'), () => 'The waist edge’s mean height against the natural waist (the waist ring).');
  }
  const hips = metadata.rings.get('hipsCm')!;
  ease('hips', 'Hips', convexGirth(clothSlice(order.map((piece) => piece.id), hips.y)) * 100, body.hipsCm, 'At the hips');
  // Each thigh just under the crotch, and each knee, round the leg.
  const sides = [[1, legs.frontL, legs.backL, 'L'], [-1, legs.frontR, legs.backR, 'R']] as const;
  const thighY = crotchY - CROTCH_DROP_MM / 1000 - 0.02;
  for (const [side, front, back, name] of sides) ease(`thigh-${name}`, `Thigh ${name}`, convexGirth(clothSlice([front.id, back.id], thighY)) * 100, bodyLegGirth(thighY, side), `Round the ${side === 1 ? 'left' : 'right'} thigh 35 mm under the crotch`);
  for (const [side, front, back, name] of sides) {
    const knee = metadata.landmarks[`knee.${name}`];
    if (knee) ease(`knee-${name}`, `Knee ${name}`, convexGirth(clothSlice([front.id, back.id], knee.y)) * 100, bodyLegGirth(knee.y, side), `Round the ${side === 1 ? 'left' : 'right'} knee`);
  }
  // The crotch junction: where the four crotch tips meet.
  const junction = order.map((piece) => nearestVertex(metaOf.get(piece.id)!, legs.chains.get(piece.id)!.tip));
  const junctionY = junction.reduce((sum, v) => sum + positions[v * 3 + 1], 0) / junction.length;
  addReading('crotch-drop', 'Crotch drop', (format, unit) => format((crotchY - junctionY) * 100) + ' ' + unit, () => 'From the body’s crotch down to where the four crotch tips meet. A few centimetres is usual; much more: the trousers hang low (too big, or a short rise).');
  // The hem: its girth, and whether it reaches the floor.
  const hem = order.flatMap((piece) => chainVertices(metaOf.get(piece.id)!, legs.chains.get(piece.id)!, 'hem'));
  if (hem.length) {
    const left = hem.filter((v) => positions[v * 3] > 0), right = hem.filter((v) => positions[v * 3] <= 0);
    const hemGirth = (convexGirth(left.map(vertexPoint)) + convexGirth(right.map(vertexPoint))) / 2 * 100;
    const lowest = Math.min(...hem.map((v) => positions[v * 3 + 1])) * 1000;
    const touching = hem.filter((v) => positions[v * 3 + 1] * 1000 <= FLOOR_TOUCH_MM);
    const where = !touching.length ? '' : touching.length > hem.length * 0.6 ? 'all round' : touching.every((v) => positions[v * 3 + 2] < 0) ? 'at the back' : touching.every((v) => positions[v * 3 + 2] >= 0) ? 'at the front' : 'in places';
    addReading('hem', 'Hem', (format, unit) => touching.length ? 'on the floor' : format(lowest / 10) + ' ' + unit + ' up', (format, unit) => 'Hem girth ' + format(hemGirth) + ' ' + unit + ' (ankle ' + format(body.ankleCm) + ' ' + unit + '). ' + (touching.length ? touching.length + ' of ' + hem.length + ' hem points rest on the floor (' + where + ').' : 'Its lowest point is ' + format(lowest / 10) + ' ' + unit + ' above the floor.'));
  }
  return readings;
}
