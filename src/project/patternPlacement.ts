// NEW: explicit, dimension-preserving placement of independent pattern pieces.
// Drafting-table offsets and positions around the mannequin are separate operations.
import type { PatternPiece, Point2D } from '../types/garment';
import type { PlacementDirection, TableCopyDirection } from './placementActions';
import { getPatternOutlines } from './seamAllowance';
import { mapPatternPointToInitial3D } from '../physics/clothMesh';

export type { PlacementDirection, TableCopyDirection } from './placementActions';
export type CopyPlacementMode = PlacementDirection | 'mirror-body' | 'same';
export type PlacementVector = [number, number, number];

export interface PlacementBoundsMm {
  min: PlacementVector;
  max: PlacementVector;
  center: PlacementVector;
  /** Wrapped demo panels use an enclosure; flat and curved manual outlines use exact extrema. */
  conservative: boolean;
}
export interface PlacementBoundsOptions { bodyHeightCm?: number }
export interface RelativePlacementOptions extends PlacementBoundsOptions {
  direction: PlacementDirection;
  gapMm: number;
  /** Align the other two world-space bounding-box centres; defaults to true. */
  alignCenters?: boolean;
}
export interface CopiedPiecePlacementOptions extends PlacementBoundsOptions {
  mode: CopyPlacementMode;
  gapMm: number;
  /** NEW: directional copy placement skips existing panels along the chosen axis. */
  occupiedPieces?: PatternPiece[];
}
export interface TablePlacementOptions { direction: TableCopyDirection; gapMm: number; occupiedPieces?: PatternPiece[] }

const WRAPPED_IDS = new Set(['dress-front', 'left-strap', 'right-strap', 'back-bodice', 'left-back-skirt', 'right-back-skirt', 'ts-front', 'ts-back']);
const DIRECTIONS: Record<PlacementDirection, { axis: 0 | 1 | 2; sign: 1 | -1 }> = {
  'x-positive': { axis: 0, sign: 1 }, 'x-negative': { axis: 0, sign: -1 },
  'y-positive': { axis: 1, sign: 1 }, 'y-negative': { axis: 1, sign: -1 },
  'z-positive': { axis: 2, sign: 1 }, 'z-negative': { axis: 2, sign: -1 },
};
const isWrapped = (piece: PatternPiece) => piece.arrangement !== 'flat' && WRAPPED_IDS.has(piece.id);

function finiteVector(values: PlacementVector, description: string, limit = 10000): void {
  if (!Array.isArray(values) || values.length !== 3 || values.some((value) => !Number.isFinite(value) || Math.abs(value) > limit)) {
    throw new Error(`${description} must contain three finite values within ${limit.toLocaleString('en-US')} mm.`);
  }
}
function gap(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 2000) throw new Error('Choose a gap from 0 to 2,000 mm.');
  return value;
}
function pointBounds(points: Point2D[]) {
  if (points.length < 3 || points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) throw new Error('The pattern needs at least three finite outline points.');
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const point of points) {
    minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
  }
  if (maxX <= minX || maxY <= minY) throw new Error('The pattern must have a nonzero width and height.');
  return { minX, maxX, minY, maxY };
}
function finishBounds(min: PlacementVector, max: PlacementVector, conservative = false): PlacementBoundsMm {
  if (min.some((value) => !Number.isFinite(value)) || max.some((value) => !Number.isFinite(value))) throw new Error('The pattern has an invalid 3D arrangement.');
  return { min, max, center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2], conservative };
}

/**
 * NEW: bound the full initial surface and cutting outline, not only its corners.
 * The solver centres flat panels on the STITCH outline. A two-point bbox surrogate
 * lets its exact mapper retain that centre without rescanning a large polygon for
 * every extremum. For curved edges, analytic derivative roots capture extrema
 * between vertices (including a bowed centre that corner-only bounds miss).
 */
export function getPiecePlacementBoundsMm(piece: PatternPiece, options: PlacementBoundsOptions = {}): PlacementBoundsMm {
  finiteVector(piece.placement3D.positionMm, 'The placement');
  if (piece.placement3D.rotationDeg.some((value) => !Number.isFinite(value)) || !Number.isFinite(piece.placement3D.curvature.amount)) throw new Error('The pattern has an invalid rotation or curvature.');
  const outlines = getPatternOutlines(piece);
  if (outlines.error) throw new Error(outlines.error);
  const stitch = pointBounds(outlines.stitch), cut = pointBounds(outlines.cut);
  const bodyHeight = options.bodyHeightCm ?? 170;
  if (!Number.isFinite(bodyHeight) || bodyHeight < 1 || bodyHeight > 400) throw new Error('The mannequin height must be between 1 and 400 cm.');

  // NEW: built-in demo wrapping is nonlinear and ignores manual XYZ/rotation.
  // Its guaranteed envelope includes raw-x top supports as well as the oval wrap.
  // Keeping this conservative avoids dense triangulation just to create a copy.
  if (isWrapped(piece)) {
    const minX = Math.min(stitch.minX, cut.minX), maxX = Math.max(stitch.maxX, cut.maxX);
    const minY = Math.min(stitch.minY, cut.minY), maxY = Math.max(stitch.maxY, cut.maxY);
    const scale = bodyHeight / 170;
    if (piece.id.includes('strap')) {
      const height = piece.placement3D.positionMm[1];
      return finishBounds([minX, (height - 60) * scale, -100], [maxX, (height + 15) * scale, 100], true);
    }
    const halfWidth = Math.max(Math.abs(minX), Math.abs(maxX)), radius = Math.max(135, halfWidth * 0.73, 175);
    const xExtent = Math.max(radius, halfWidth), depth = radius * 0.77;
    // The demo tee's explicit upper supports can lift by at most 80 × 5 mm
    // while clearing the collider. Include that finite guard without querying
    // or rebuilding the mannequin in a lightweight placement operation.
    const supportLift = piece.pinTop === true && (piece.id === 'ts-front' || piece.id === 'ts-back') ? 400 : 0;
    return finishBounds([-xExtent, minY * scale, piece.side === 'back' ? -depth : 0], [xExtent, maxY * scale + supportLift, piece.side === 'back' ? 0 : depth], true);
  }

  const mappingPiece: PatternPiece = { ...piece, arrangement: 'flat', points: [{ x: stitch.minX, y: stitch.minY }, { x: stitch.maxX, y: stitch.maxY }] };
  const min: PlacementVector = [Infinity, Infinity, Infinity], max: PlacementVector = [-Infinity, -Infinity, -Infinity];
  const include = (point: Point2D) => {
    const mapped = mapPatternPointToInitial3D(mappingPiece, point);
    for (let axis = 0; axis < 3; axis++) { const value = mapped[axis] * 1000; min[axis] = Math.min(min[axis], value); max[axis] = Math.max(max[axis], value); }
  };
  const amount = Math.max(-1.5, Math.min(1.5, piece.placement3D.curvature.amount));
  const curved = Math.abs(amount) > 1e-5, horizontal = piece.placement3D.curvature.axis !== 'y';
  const center = horizontal ? (stitch.minX + stitch.maxX) / 2 : (stitch.minY + stitch.maxY) / 2;
  const radius = Math.max(1, horizontal ? stitch.maxX - stitch.minX : stitch.maxY - stitch.minY) / (2 * Math.abs(amount || 1));
  const [rx, ry, rz] = piece.placement3D.rotationDeg.map((degrees) => degrees * Math.PI / 180);
  const sx = Math.sin(rx), cx = Math.cos(rx), sy = Math.sin(ry), cy = Math.cos(ry), sz = Math.sin(rz), cz = Math.cos(rz);
  const xBasis = [cy * cz, cy * sz, -sy];
  const yBasis = [sx * sy * cz - cx * sz, sx * sy * sz + cx * cz, sx * cy];
  const zBasis = [cx * sy * cz + sx * sz, cx * sy * sz - sx * cz, cx * cy];
  for (const polygon of [outlines.stitch, outlines.cut]) for (let index = 0; index < polygon.length; index++) {
    const a = polygon[index], b = polygon[(index + 1) % polygon.length]; include(a);
    if (!curved) continue;
    const alongA = horizontal ? a.x : a.y, alongB = horizontal ? b.x : b.y;
    const thetaA = (alongA - center) / radius, deltaTheta = (alongB - alongA) / radius;
    if (Math.abs(deltaTheta) < 1e-12) continue;
    const otherDelta = horizontal ? b.y - a.y : b.x - a.x;
    const low = Math.min(thetaA, thetaA + deltaTheta), high = Math.max(thetaA, thetaA + deltaTheta);
    for (let axis = 0; axis < 3; axis++) {
      const coefficientA = radius * deltaTheta * (horizontal ? xBasis[axis] : yBasis[axis]);
      const coefficientB = -radius * deltaTheta * Math.sign(amount) * zBasis[axis];
      const constant = -(horizontal ? yBasis[axis] : xBasis[axis]) * otherDelta;
      const amplitude = Math.hypot(coefficientA, coefficientB);
      if (amplitude < 1e-12 || Math.abs(constant) > amplitude + 1e-10) continue;
      const phase = Math.atan2(coefficientB, coefficientA), root = Math.acos(Math.max(-1, Math.min(1, constant / amplitude)));
      for (const base of [phase + root, phase - root]) {
        const first = Math.ceil((low - base) / (2 * Math.PI)), last = Math.floor((high - base) / (2 * Math.PI));
        // A 4 m source with legal allowances is far below this bound. Reject
        // malformed direct callers rather than spending unbounded time here.
        if (last - first > 10000) throw new Error('The curved outline exceeds the placement calculation limit.');
        for (let turn = first; turn <= last; turn++) {
          const t = (base + turn * 2 * Math.PI - thetaA) / deltaTheta;
          if (t > 0 && t < 1) include({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
        }
      }
    }
  }
  return finishBounds(min, max);
}

// NEW: an explicit manual move unfolds a wrapped demo panel at its current
// envelope centre. Ordinary imported pieces retain their exact curvature/rotation.
function manualPiece(piece: PatternPiece, options: PlacementBoundsOptions): PatternPiece {
  const result = structuredClone(piece);
  if (isWrapped(piece)) {
    const original = getPiecePlacementBoundsMm(piece, options);
    result.arrangement = 'flat';
    const unfolded = getPiecePlacementBoundsMm(result, options);
    result.placement3D.positionMm = result.placement3D.positionMm.map((value, axis) => value + original.center[axis] - unfolded.center[axis]) as PlacementVector;
  }
  result.arrangement = 'flat';
  return result;
}

export function translatePiecePlacement(piece: PatternPiece, deltaMm: PlacementVector, options: PlacementBoundsOptions = {}): PatternPiece {
  finiteVector(deltaMm, 'The movement');
  const result = manualPiece(piece, options);
  result.placement3D.positionMm = result.placement3D.positionMm.map((value, axis) => value + deltaMm[axis]) as PlacementVector;
  finiteVector(result.placement3D.positionMm, 'The resulting placement');
  return result;
}

/** NEW: put the target beyond a reference's complete bounds along a world axis. */
export function placePieceRelative(piece: PatternPiece, reference: PatternPiece, options: RelativePlacementOptions): PatternPiece {
  if (piece.id === reference.id) throw new Error('Choose a different reference piece.');
  const direction = DIRECTIONS[options.direction];
  if (!direction) throw new Error('Choose a valid placement direction.');
  const distance = gap(options.gapMm), result = manualPiece(piece, options);
  const sourceBounds = getPiecePlacementBoundsMm(reference, options), targetBounds = getPiecePlacementBoundsMm(result, options);
  const delta: PlacementVector = [0, 0, 0];
  if (options.alignCenters !== false) for (let axis = 0; axis < 3; axis++) delta[axis] = sourceBounds.center[axis] - targetBounds.center[axis];
  delta[direction.axis] = direction.sign === 1
    ? sourceBounds.max[direction.axis] + distance - targetBounds.min[direction.axis]
    : sourceBounds.min[direction.axis] - distance - targetBounds.max[direction.axis];
  return translatePiecePlacement(result, delta, options);
}

/** NEW: the flat shape is already chosen by Duplicate/Mirror; this sets its pose. */
export function placeCopiedPiece(piece: PatternPiece, reference: PatternPiece, options: CopiedPiecePlacementOptions): PatternPiece {
  gap(options.gapMm);
  if (options.mode !== 'same' && options.mode !== 'mirror-body') {
    let result = placePieceRelative(piece, reference, { ...options, direction: options.mode });
    const direction = DIRECTIONS[options.mode], obstacles = (options.occupiedPieces ?? []).filter((item) => item.id !== result.id)
      .map((item) => getPiecePlacementBoundsMm(item, options));
    // NEW: copy repeatedly from the original without stacking each new instance
    // over the last. Coincident zero-thickness cloth planes count as overlap.
    for (let attempt = 0; attempt <= obstacles.length; attempt++) {
      const current = getPiecePlacementBoundsMm(result, options);
      const blocking = obstacles.filter((obstacle) => {
        for (let axis = 0; axis < 3; axis++) {
          const clearance = axis === direction.axis ? options.gapMm : 0;
          if (current.min[axis] >= obstacle.max[axis] + clearance - 1e-7 || current.max[axis] <= obstacle.min[axis] - clearance + 1e-7) {
            // Same-plane cloth has no thickness: separation on that axis does
            // not exist when both bounds collapse to the same coordinate.
            const coincidentPlane = current.max[axis] - current.min[axis] < 1e-7 && obstacle.max[axis] - obstacle.min[axis] < 1e-7
              && Math.abs(current.center[axis] - obstacle.center[axis]) < 1e-7;
            if (!coincidentPlane) return false;
          }
        }
        return true;
      });
      if (!blocking.length) return result;
      const delta: PlacementVector = [0, 0, 0];
      delta[direction.axis] = direction.sign === 1
        ? Math.max(...blocking.map((item) => item.max[direction.axis])) + options.gapMm - current.min[direction.axis]
        : Math.min(...blocking.map((item) => item.min[direction.axis])) - options.gapMm - current.max[direction.axis];
      // A zero gap between coincident planes still needs a visible destination.
      if (Math.abs(delta[direction.axis]) < 1e-7) delta[direction.axis] = direction.sign * 0.1;
      result = translatePiecePlacement(result, delta, options);
    }
    throw new Error('No free copy position was found within the placement limits.');
  }
  const result = manualPiece(piece, options);
  if (options.mode === 'same') {
    result.placement3D = structuredClone(reference.placement3D);
    if (isWrapped(reference)) {
      const referenceBounds = getPiecePlacementBoundsMm(reference, options), targetBounds = getPiecePlacementBoundsMm(result, options);
      result.placement3D.positionMm = result.placement3D.positionMm.map((value, axis) => value + referenceBounds.center[axis] - targetBounds.center[axis]) as PlacementVector;
    }
  } else {
    // Reflection conjugates the source rotation by the local/world X reflection.
    // With a horizontally mirrored pattern, this is a true world-space reflection,
    // including compound Euler angles and either bend axis. A plain duplicate
    // keeps its handed shape while adopting this reflected placement.
    const source = manualPiece(reference, options);
    result.placement3D = {
      positionMm: [-source.placement3D.positionMm[0], source.placement3D.positionMm[1], source.placement3D.positionMm[2]],
      rotationDeg: [source.placement3D.rotationDeg[0], -source.placement3D.rotationDeg[1], -source.placement3D.rotationDeg[2]],
      curvature: { ...source.placement3D.curvature },
    };
  }
  finiteVector(result.placement3D.positionMm, 'The resulting placement');
  return result;
}

/** NEW: move only the 2D copy layout, using real allowance-inclusive cut bounds. */
export function placePieceOnTable(piece: PatternPiece, reference: PatternPiece, options: TablePlacementOptions): PatternPiece {
  if (piece.id === reference.id) throw new Error('Choose a different reference piece.');
  const distance = gap(options.gapMm), sourceOutline = getPatternOutlines(reference), targetOutline = getPatternOutlines(piece);
  if (sourceOutline.error || targetOutline.error) throw new Error(sourceOutline.error ?? targetOutline.error ?? 'The cutting outline is invalid.');
  const source = pointBounds(sourceOutline.cut), target = pointBounds(targetOutline.cut);
  const offset = reference.layoutOffsetMm ?? { x: reference.side === 'back' ? 1000 : 0, y: 0 };
  if (!Number.isFinite(offset.x) || !Number.isFinite(offset.y)) throw new Error('The reference has an invalid table position.');
  const result = structuredClone(piece), position = { x: offset.x, y: offset.y };
  if (options.direction === 'right') position.x += source.maxX + distance - target.minX;
  else if (options.direction === 'left') position.x += source.minX - distance - target.maxX;
  else if (options.direction === 'above') position.y += source.maxY + distance - target.minY;
  else if (options.direction === 'below') position.y += source.minY - distance - target.maxY;
  else throw new Error('Choose a valid cutting-table direction.');
  // NEW: preserve the requested row/column and advance past any existing cuts.
  const horizontal = options.direction === 'right' || options.direction === 'left';
  const positive = options.direction === 'right' || options.direction === 'above';
  const obstacles = (options.occupiedPieces ?? []).filter((item) => item.id !== piece.id).map((item) => {
    const outline = getPatternOutlines(item); if (outline.error) throw new Error(outline.error);
    const bounds = pointBounds(outline.cut), layout = item.layoutOffsetMm ?? { x: item.side === 'back' ? 1000 : 0, y: 0 };
    if (!Number.isFinite(layout.x) || !Number.isFinite(layout.y)) throw new Error('An existing piece has an invalid table position.');
    return { minX: bounds.minX + layout.x, maxX: bounds.maxX + layout.x, minY: bounds.minY + layout.y, maxY: bounds.maxY + layout.y };
  });
  for (let attempt = 0; attempt <= obstacles.length; attempt++) {
    const blocking = obstacles.filter((item) => horizontal
      ? target.maxY + position.y > item.minY + 1e-7 && target.minY + position.y < item.maxY - 1e-7 && target.maxX + position.x > item.minX - distance + 1e-7 && target.minX + position.x < item.maxX + distance - 1e-7
      : target.maxX + position.x > item.minX + 1e-7 && target.minX + position.x < item.maxX - 1e-7 && target.maxY + position.y > item.minY - distance + 1e-7 && target.minY + position.y < item.maxY + distance - 1e-7);
    if (!blocking.length) break;
    if (horizontal) position.x = positive ? Math.max(...blocking.map((item) => item.maxX)) + distance - target.minX : Math.min(...blocking.map((item) => item.minX)) - distance - target.maxX;
    else position.y = positive ? Math.max(...blocking.map((item) => item.maxY)) + distance - target.minY : Math.min(...blocking.map((item) => item.minY)) - distance - target.maxY;
    if (attempt === obstacles.length) throw new Error('No free table position was found within the layout limits.');
  }
  if (Math.abs(position.x) > 1000000 || Math.abs(position.y) > 1000000) throw new Error('The resulting table position exceeds the project limit.');
  result.layoutOffsetMm = position;
  return result;
}

export function createDuplicateCopy(piece: PatternPiece, id: string): PatternPiece {
  const newId = id.trim();
  if (!newId || newId === piece.id) throw new Error('A copy needs a new piece identifier.');
  const result = structuredClone(piece);
  result.id = newId; result.name = `${piece.name.slice(0, 95)} copy`; result.arrangement = 'flat';
  return result;
}
