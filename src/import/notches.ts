// NEW (sleeves): notches (passmarks) from imported drawings. Pattern CAD exports draw a notch as a short
// open tick across the cut or stitch line. A stroke is a notch of an outline when it is 2–12 mm long,
// one end lies within 15 mm of the outline, and it runs within 30° of the outline's normal. Its
// position is where that end meets the outline. Ticks closer than 4 mm along the line form one double
// or triple notch. A V tick (two legs meeting at the line) counts once at its tip.
import type { Point2D } from '../types/garment';
import type { ImportContour, ImportNotch } from './types';

export const NOTCH_MIN_MM = 2;
export const NOTCH_MAX_MM = 12;
export const NOTCH_REACH_MM = 15;
const NOTCH_ANGLE = 30 * Math.PI / 180;
const MERGE_MM = 4;

interface Nearest { distance: number; point: Point2D; along: number; direction: Point2D }
function nearestOnLoop(points: Point2D[], target: Point2D): Nearest | null {
  let best: Nearest | null = null, along = 0;
  for (let index = 0; index < points.length; index++) {
    const a = points[index], b = points[(index + 1) % points.length];
    const dx = b.x - a.x, dy = b.y - a.y, squared = dx * dx + dy * dy, length = Math.sqrt(squared);
    if (squared > 1e-12) {
      const t = Math.max(0, Math.min(1, ((target.x - a.x) * dx + (target.y - a.y) * dy) / squared));
      const point = { x: a.x + t * dx, y: a.y + t * dy }, distance = Math.hypot(target.x - point.x, target.y - point.y);
      if (!best || distance < best.distance) best = { distance, point, along: along + t * length, direction: { x: dx / length, y: dy / length } };
    }
    along += length;
  }
  return best;
}
const polylineLength = (points: Point2D[]) => points.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - points[index].x, point.y - points[index].y), 0);

/**
 * ONLINE (Stage 6 review, F3): every stroke used to be measured against every point of every outline. Now an outline
 * is measured only when the stroke's end lies within its box grown by the reach, and only the runs of 32 segments
 * whose boxes come that close; the nearest point found is the same as before. Past MAX_NOTCH_STROKES strokes the rest
 * are left out, and past MAX_NOTCH_CHECKS comparisons no notches are read; both say so in the import notes.
 */
export const MAX_NOTCH_STROKES = 10_000;
export const MAX_NOTCH_CHECKS = 20_000_000;
const RUN = 32;
const FAR: Nearest = { distance: Infinity, point: { x: 0, y: 0 }, along: 0, direction: { x: 0, y: 0 } };
interface IndexedLoop { points: Point2D[]; starts: Float64Array; boxes: Float64Array; box: Float64Array; usable: boolean; finite: boolean; scale: number }
function indexLoop(points: Point2D[]): IndexedLoop {
  const count = points.length, starts = new Float64Array(count), boxes = new Float64Array(4 * Math.ceil(count / RUN)), box = new Float64Array([Infinity, Infinity, -Infinity, -Infinity]);
  let along = 0, usable = false, finite = true, scale = 0;
  for (let index = 0; index < count; index++) {
    const a = points[index], b = points[(index + 1) % count];
    const dx = b.x - a.x, dy = b.y - a.y, squared = dx * dx + dy * dy;
    starts[index] = along; along += Math.sqrt(squared); // the same sum, in the same order, as nearestOnLoop
    if (squared > 1e-12) usable = true;
    if (!Number.isFinite(a.x) || !Number.isFinite(a.y)) finite = false;
    scale = Math.max(scale, Math.abs(a.x), Math.abs(a.y));
    const at = 4 * Math.floor(index / RUN);
    if (index % RUN === 0) boxes.set([Infinity, Infinity, -Infinity, -Infinity], at);
    boxes[at] = Math.min(boxes[at], a.x, b.x); boxes[at + 1] = Math.min(boxes[at + 1], a.y, b.y);
    boxes[at + 2] = Math.max(boxes[at + 2], a.x, b.x); boxes[at + 3] = Math.max(boxes[at + 3], a.y, b.y);
    box[0] = Math.min(box[0], a.x); box[1] = Math.min(box[1], a.y); box[2] = Math.max(box[2], a.x); box[3] = Math.max(box[3], a.y);
  }
  return { points, starts, boxes, box, usable, finite, scale };
}
const boxDistance = (boxes: Float64Array, at: number, target: Point2D) =>
  Math.hypot(Math.max(boxes[at] - target.x, 0, target.x - boxes[at + 2]), Math.max(boxes[at + 1] - target.y, 0, target.y - boxes[at + 3]));
/**
 * nearestOnLoop's answer when it lies within `reach` of the target; otherwise a point farther than `reach` (FAR when
 * none was measured). Null, as there, when the loop has no segment. `margin` covers rounding in the box distances.
 */
function nearestWithin(loop: IndexedLoop, target: Point2D, reach: number, work: { done: number }): Nearest | null {
  if (!loop.finite || !Number.isFinite(target.x) || !Number.isFinite(target.y)) { work.done += loop.points.length; return nearestOnLoop(loop.points, target); }
  if (!loop.usable) return null;
  const points = loop.points, count = points.length, margin = 1e-6 * (1 + loop.scale + Math.abs(target.x) + Math.abs(target.y));
  let best: Nearest | null = null;
  for (let run = 0; run * RUN < count; run++) {
    work.done++;
    if (boxDistance(loop.boxes, 4 * run, target) > Math.min(reach, best?.distance ?? Infinity) + margin) continue;
    for (let index = run * RUN; index < Math.min(count, (run + 1) * RUN); index++) {
      work.done++;
      const a = points[index], b = points[(index + 1) % count];
      const dx = b.x - a.x, dy = b.y - a.y, squared = dx * dx + dy * dy, length = Math.sqrt(squared);
      if (squared > 1e-12) {
        const t = Math.max(0, Math.min(1, ((target.x - a.x) * dx + (target.y - a.y) * dy) / squared));
        const point = { x: a.x + t * dx, y: a.y + t * dy }, distance = Math.hypot(target.x - point.x, target.y - point.y);
        if (!best || distance < best.distance) best = { distance, point, along: loop.starts[index] + t * length, direction: { x: dx / length, y: dy / length } };
      }
    }
  }
  return best ?? FAR;
}
/** False only when the point is farther than `reach` from the loop's box, so from every point of the loop. */
function mayReach(loop: IndexedLoop, target: Point2D, reach: number): boolean {
  if (!loop.finite) return true;
  const margin = 1e-6 * (1 + loop.scale + Math.abs(target.x) + Math.abs(target.y));
  return !(boxDistance(loop.box, 0, target) > reach + margin);
}

/**
 * Finds the notches among open strokes (millimetres, the contours' frame) and attaches them to the
 * contours they mark. Returns how many strokes became notches; the rest stay omitted as before.
 * ONLINE (F3): `warnings`, when given, receives a note when strokes were left out or no notches were read.
 */
export function attachNotches(contours: ImportContour[], strokes: Point2D[][], warnings?: string[]): number {
  const candidates = contours.filter((contour) => !contour.frame && contour.points.length >= 3);
  const loops = candidates.map((contour) => indexLoop(contour.points)), work = { done: 0 };
  const found = new Map<string, Array<{ point: Point2D; along: number }>>();
  let used = 0;
  if (strokes.length > MAX_NOTCH_STROKES) warnings?.push(`Only the first ${MAX_NOTCH_STROKES.toLocaleString('en')} short open strokes were checked for notches; ${(strokes.length - MAX_NOTCH_STROKES).toLocaleString('en')} more were left out.`);
  const overBudget = () => {
    if (work.done <= MAX_NOTCH_CHECKS) return false;
    warnings?.push(`No notches were read: matching ${Math.min(strokes.length, MAX_NOTCH_STROKES).toLocaleString('en')} short strokes to these outlines would take more than ${MAX_NOTCH_CHECKS.toLocaleString('en')} comparisons. Export fewer sizes or outlines to have them read.`);
    return true;
  };
  for (const stroke of strokes.slice(0, MAX_NOTCH_STROKES)) {
    if (overBudget()) return 0;
    if (stroke.length < 2 || stroke.length > 4) continue;
    const length = polylineLength(stroke);
    // A V tick is two legs; its length is per leg.
    const isV = stroke.length === 3;
    const legLength = isV ? length / 2 : length;
    if (legLength < NOTCH_MIN_MM || legLength > NOTCH_MAX_MM) continue;
    const first = stroke[0], last = stroke[stroke.length - 1];
    let marked = false;
    for (const [position, contour] of candidates.entries()) {
      const loop = loops[position];
      work.done++;
      if (isV) {
        // The tip touches the line and the legs open symmetrically about its normal.
        if (!mayReach(loop, stroke[1], 1)) continue;
        const tip = nearestWithin(loop, stroke[1], 1, work);
        if (!tip || tip.distance > 1) continue;
        const opening = { x: last.x - first.x, y: last.y - first.y }, openingLength = Math.hypot(opening.x, opening.y);
        if (openingLength < 1e-6) continue;
        const along = Math.abs(opening.x * tip.direction.x + opening.y * tip.direction.y) / openingLength;
        if (along < Math.cos(NOTCH_ANGLE)) continue;
        (found.get(contour.id) ?? found.set(contour.id, []).get(contour.id)!).push({ point: tip.point, along: tip.along });
        marked = true;
        continue;
      }
      if (!mayReach(loop, first, NOTCH_REACH_MM) && !mayReach(loop, last, NOTCH_REACH_MM)) continue;
      const a = nearestWithin(loop, first, NOTCH_REACH_MM, work), b = nearestWithin(loop, last, NOTCH_REACH_MM, work);
      if (!a || !b) continue;
      const near = a.distance <= b.distance ? a : b, nearEnd = near === a ? first : last, farEnd = near === a ? last : first;
      if (near.distance > NOTCH_REACH_MM) continue;
      const dx = farEnd.x - nearEnd.x, dy = farEnd.y - nearEnd.y, chord = Math.hypot(dx, dy);
      if (chord < NOTCH_MIN_MM * 0.8) continue;
      // Across the line: the tick's direction is close to the outline's normal.
      const sine = Math.abs(dx * near.direction.x + dy * near.direction.y) / chord;
      if (sine > Math.sin(NOTCH_ANGLE)) continue;
      (found.get(contour.id) ?? found.set(contour.id, []).get(contour.id)!).push({ point: near.point, along: near.along });
      marked = true;
    }
    if (marked) used++;
  }
  if (overBudget()) return 0;
  for (const contour of candidates) {
    const marks = found.get(contour.id);
    if (!marks?.length) continue;
    marks.sort((a, b) => a.along - b.along);
    const notches: ImportNotch[] = [];
    let group: typeof marks = [];
    const flush = () => {
      if (!group.length) return;
      const point = group.reduce((sum, mark) => ({ x: sum.x + mark.point.x / group.length, y: sum.y + mark.point.y / group.length }), { x: 0, y: 0 });
      notches.push({ x: point.x, y: point.y, count: Math.min(3, group.length) as 1 | 2 | 3 });
      group = [];
    };
    for (const mark of marks) {
      if (group.length && mark.along - group[group.length - 1].along >= MERGE_MM) flush();
      group.push(mark);
    }
    flush();
    contour.notches = [...(contour.notches ?? []), ...notches];
  }
  return used;
}
