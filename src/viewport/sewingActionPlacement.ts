import type { Point2D } from '../types/garment';
import { pointInPolygon, segmentsMeet } from '../project/pieceLoops';

export interface SheetRect { left: number; top: number; right: number; bottom: number }
const GAP = 7;
const MARGIN = 6;

function polygonBounds(points: Point2D[]): SheetRect {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const point of points) {
    box.left = Math.min(box.left, point.x); box.right = Math.max(box.right, point.x);
    box.top = Math.min(box.top, point.y); box.bottom = Math.max(box.bottom, point.y);
  }
  return box;
}
function intersects(a: SheetRect, b: SheetRect): boolean {
  return a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top;
}
function pad(box: SheetRect, gap: number): SheetRect {
  return { left: box.left - gap, top: box.top - gap, right: box.right + gap, bottom: box.bottom + gap };
}
function polygonMeetsRect(points: Point2D[], box: SheetRect): boolean {
  const corners = [{ x: box.left, y: box.top }, { x: box.right, y: box.top },
    { x: box.right, y: box.bottom }, { x: box.left, y: box.bottom }];
  if (corners.some(point => pointInPolygon(point, points))) return true;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    if (a.x >= box.left && a.x <= box.right && a.y >= box.top && a.y <= box.bottom) return true;
    if (corners.some((corner, j) => segmentsMeet(a, b, corner, corners[(j + 1) % corners.length]))) return true;
  }
  return false;
}

/** A button in free sheet space, as close to the picked edge as its size and the other patterns allow. */
export function placeSewingAction(anchor: Point2D, button: { width: number; height: number },
  sheet: { width: number; height: number }, outlines: Point2D[][], controls: SheetRect[]): Point2D | null {
  const maxX = sheet.width - button.width - MARGIN, maxY = sheet.height - button.height - MARGIN;
  if (maxX < MARGIN || maxY < MARGIN || anchor.x < 0 || anchor.y < 0 || anchor.x > sheet.width || anchor.y > sheet.height) return null;
  const polygons = outlines.filter(points => points.length >= 3).map(points => ({ points, bounds: polygonBounds(points) }));
  const obstacles = [...polygons.map(polygon => polygon.bounds), ...controls];
  // Include exact edges of obstacles and a small grid so even curved outlines have useful nearby candidates.
  const axis = (at: number, extent: number, max: number, start: 'left' | 'top', end: 'right' | 'bottom') => {
    const values = [MARGIN, max, at - extent / 2, at - extent - GAP - 1, at + GAP + 1];
    for (const obstacle of obstacles) values.push(obstacle[start] - extent - GAP - 1, obstacle[end] + GAP + 1);
    for (let position = MARGIN; position < max; position += 12) values.push(position);
    // Use the distance to the near side of the button first, then its centre for a natural alignment.
    const distance = (position: number) => Math.max(position - at, at - position - extent, 0) ** 2
      + 0.06 * (position + extent / 2 - at) ** 2;
    return [...new Set(values.map(value => Math.round(Math.min(max, Math.max(MARGIN, value)))))].map(value => ({ value, score: distance(value) }))
      .sort((a, b) => a.score - b.score);
  };
  const xs = axis(anchor.x, button.width, maxX, 'left', 'right'), ys = axis(anchor.y, button.height, maxY, 'top', 'bottom');
  let best: Point2D | null = null, bestScore = Infinity;
  for (const x of xs) {
    if (x.score + ys[0].score >= bestScore) break;
    for (const y of ys) {
      const score = x.score + y.score;
      if (score >= bestScore) break;
      const box = pad({ left: x.value, top: y.value, right: x.value + button.width, bottom: y.value + button.height }, GAP);
      if (controls.some(control => intersects(box, control))) continue;
      if (polygons.some(polygon => intersects(box, polygon.bounds) && polygonMeetsRect(polygon.points, box))) continue;
      best = { x: x.value, y: y.value }; bestScore = score;
    }
  }
  return best;
}
