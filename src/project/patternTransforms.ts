// NEW: physical pattern reflections retain logical edge indices and independent editable settings.
import type { PatternPiece, Point2D } from '../types/garment';
import { getPatternOutlines } from './seamAllowance';

export type MirrorAxis = 'horizontal' | 'vertical';
export const MIRRORED_COPY_GAP_MM = 40;

interface Bounds { minX: number; maxX: number; minY: number; maxY: number }

function boundsOf(points: Point2D[]): Bounds {
  if (points.length < 3 || points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) {
    throw new Error('A mirrored pattern needs at least three finite outline points.');
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
  }
  if (maxX <= minX || maxY <= minY) throw new Error('A mirrored pattern must have a nonzero width and height.');
  return { minX, maxX, minY, maxY };
}

/**
 * NEW: horizontal mirrors left/right; vertical mirrors top/bottom in pattern coordinates.
 * Point order is deliberately retained. An edge keeps its index and endpoint correspondence,
 * so sewing links and per-edge allowances continue to address the same physical edge.
 */
export function mirrorPatternPiece(piece: PatternPiece, axis: MirrorAxis): PatternPiece {
  if (axis !== 'horizontal' && axis !== 'vertical') throw new Error('Choose a horizontal or vertical reflection.');
  const bounds = boundsOf(piece.points);
  const result = structuredClone(piece);
  const reflect = (point: Point2D): Point2D => ({
    x: axis === 'horizontal' ? bounds.minX + (bounds.maxX - point.x) : point.x,
    y: axis === 'vertical' ? bounds.minY + (bounds.maxY - point.y) : point.y,
  });
  result.points = piece.points.map(reflect);
  // NEW (holes): holes reflect with the outline about the same box, keeping their point order.
  if (piece.holes) result.holes = piece.holes.map((hole) => hole.map(reflect));
  // NEW: placement and table location stay unchanged; the caller can arrange the reflected shape separately.
  return result;
}

/**
 * NEW: duplicate a reflected pattern beside the source, accounting for actual cutting boundaries.
 * Sewing links belong to the project and are intentionally not copied by this piece-only helper.
 */
export function createMirroredCopy(piece: PatternPiece, axis: MirrorAxis, id: string): PatternPiece {
  const newId = id.trim();
  if (!newId || newId === piece.id) throw new Error('A mirrored copy needs a new piece identifier.');
  const result = mirrorPatternPiece(piece, axis);
  const sourceOutline = getPatternOutlines(piece), mirroredOutline = getPatternOutlines(result);
  if (sourceOutline.error || mirroredOutline.error) {
    throw new Error(sourceOutline.error ?? mirroredOutline.error ?? 'The seam allowance could not be mirrored.');
  }
  const sourceBounds = boundsOf(sourceOutline.cut), mirroredBounds = boundsOf(mirroredOutline.cut);
  const offset = piece.layoutOffsetMm ?? { x: piece.side === 'back' ? 1000 : 0, y: 0 };
  if (!Number.isFinite(offset.x) || !Number.isFinite(offset.y)) throw new Error('The pattern has an invalid table position.');
  result.id = newId;
  // NEW: fresh IDs have no built-in wrap heuristic; declare the manual arrangement used by the solver.
  result.arrangement = 'flat';
  result.name = `${piece.name.slice(0, 100)} (mirrored)`;
  result.layoutOffsetMm = {
    x: offset.x + sourceBounds.maxX + MIRRORED_COPY_GAP_MM - mirroredBounds.minX,
    y: offset.y,
  };
  return result;
}
