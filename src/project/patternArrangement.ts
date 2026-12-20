// NEW: Explicit arrangement of a verified reflected pair keeps the flat cutting
// outlines and sewing edge indices intact while separating their 3D placements.
import type { PatternPiece, Point2D } from '../types/garment';
import { getPatternOutlines } from './seamAllowance';

export interface MirroredPairArrangementOptions {
  centerEdges?: number[];
  midlineXmm?: number;
  /** NEW: distance between the reference edges along world X; defaults to zero. */
  gapMm?: number;
}

export interface MirroredPairArrangement {
  source: PatternPiece;
  mirrored: PatternPiece;
  centerEdges: number[];
  centerLineX: number;
}

function extent(points: Point2D[]) {
  return {
    minX: Math.min(...points.map((point) => point.x)),
    maxX: Math.max(...points.map((point) => point.x)),
  };
}

// NEW: Identification compares geometry rather than names, which users can edit.
export function isHorizontalMirroredPair(source: PatternPiece, mirrored: PatternPiece): boolean {
  if (source.id === mirrored.id || source.side !== mirrored.side || source.points.length < 3 || source.points.length !== mirrored.points.length) return false;
  const { minX, maxX } = extent(source.points);
  return source.points.every((point, index) => {
    const reflected = mirrored.points[index];
    return Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(reflected.x) && Number.isFinite(reflected.y)
      && Math.abs(reflected.x - (minX + maxX - point.x)) < 0.01 && Math.abs(reflected.y - point.y) < 0.01;
  });
}

export function findMirroredPartner(piece: PatternPiece, pieces: PatternPiece[]): PatternPiece | undefined {
  return pieces.find((candidate) => isHorizontalMirroredPair(piece, candidate));
}

/**
 * NEW: Arrange a mirrored half-pattern pair around the body's x=0 midline, using
 * the source's plane, rotation and vertical height. The longest almost vertical
 * straight edge is the default alignment reference; callers may supply a known
 * collinear edge chain instead. This is an explicit arrangement action: copies
 * retain their existing placement until it is invoked. An optional gap separates
 * the two reference edges along world X while retaining their height and depth.
 * With a tilted panel, that world-X separation can offset the two parallel planes.
 */
export function arrangeMirroredPair(
  source: PatternPiece,
  mirrored: PatternPiece,
  options: MirroredPairArrangementOptions = {},
): MirroredPairArrangement {
  if (!isHorizontalMirroredPair(source, mirrored)) throw new Error('Choose a matching left/right mirrored pair on the same side of the body.');
  const sourceOutline = getPatternOutlines(source), mirroredOutline = getPatternOutlines(mirrored);
  if (sourceOutline.error || mirroredOutline.error) throw new Error(sourceOutline.error ?? mirroredOutline.error ?? 'The sewing outline is invalid.');
  const edges = sourceOutline.stitchEdges;
  let centerEdges: number[];
  if (options.centerEdges !== undefined) {
    if (!options.centerEdges.length || new Set(options.centerEdges).size !== options.centerEdges.length
      || options.centerEdges.some((index) => !Number.isInteger(index) || index < 0 || index >= edges.length)) {
      throw new Error('Select one valid straight edge or a collinear edge chain for the pair midline.');
    }
    centerEdges = [...options.centerEdges];
  } else {
    let longest = -1, longestLength = 0;
    for (let index = 0; index < edges.length; index++) {
      const { a, b } = edges[index], dx = b.x - a.x, dy = b.y - a.y;
      const length = Math.hypot(dx, dy);
      if (Math.abs(dy) > 20 && Math.abs(dx) <= Math.abs(dy) * 0.08 && length > longestLength) {
        longest = index; longestLength = length;
      }
    }
    if (longest < 0) throw new Error('No long vertical reference edge was found. Arrange this pair with the 3D placement controls.');
    centerEdges = [longest];
  }
  const reference = edges[centerEdges[0]], referenceDx = reference.b.x - reference.a.x, referenceDy = reference.b.y - reference.a.y;
  const referenceLength = Math.hypot(referenceDx, referenceDy);
  if (referenceLength < 1 || Math.abs(referenceDy) < 1 || Math.abs(referenceDx) > Math.abs(referenceDy) * 0.08) {
    throw new Error('The pair midline must follow a nearly vertical straight edge.');
  }
  const lineDistance = (point: Point2D) => Math.abs(referenceDx * (point.y - reference.a.y) - referenceDy * (point.x - reference.a.x)) / referenceLength;
  if (centerEdges.some((index) => [edges[index].a, edges[index].b].some((point) => lineDistance(point) > 0.1))) {
    throw new Error('The selected reference edges must lie on one straight line.');
  }
  const midlineX = options.midlineXmm ?? 0;
  if (!Number.isFinite(midlineX) || Math.abs(midlineX) > 9000) throw new Error('The pair midline must be a finite position within 9,000 mm of the body.');
  const gap = options.gapMm ?? 0;
  if (!Number.isFinite(gap) || gap < 0 || gap > 2000) throw new Error('Choose a pair gap from 0 to 2,000 mm.');
  if (source.placement3D.positionMm.some((value) => !Number.isFinite(value)) || source.placement3D.rotationDeg.some((value) => !Number.isFinite(value))) {
    throw new Error('The source has an invalid 3D placement.');
  }
  const weightedCenter = (outlineEdges: typeof edges) => {
    let weightedX = 0, totalLength = 0;
    for (const index of centerEdges) {
      const edge = outlineEdges[index], length = Math.hypot(edge.b.x - edge.a.x, edge.b.y - edge.a.y);
      weightedX += (edge.a.x + edge.b.x) * 0.5 * length; totalLength += length;
    }
    return weightedX / totalLength;
  };
  const sourceCenterX = weightedCenter(edges), mirroredCenterX = weightedCenter(mirroredOutline.stitchEdges);
  const sourceBounds = extent(sourceOutline.stitch), mirroredBounds = extent(mirroredOutline.stitch);
  const sourceLocalX = sourceCenterX - (sourceBounds.minX + sourceBounds.maxX) * 0.5;
  const mirroredLocalX = mirroredCenterX - (mirroredBounds.minX + mirroredBounds.maxX) * 0.5;
  const [, ry, rz] = source.placement3D.rotationDeg.map((degrees) => degrees * Math.PI / 180);
  // NEW: This is the same local-x basis used by the solver's X/Y/Z Euler mapping.
  const axis = [Math.cos(ry) * Math.cos(rz), Math.cos(ry) * Math.sin(rz), -Math.sin(ry)];
  if (gap > 0 && Math.abs(axis[0]) < 0.01) throw new Error('Rotate the pair toward the front or back before adding a gap along body left/right.');
  if (gap > 0 && Math.abs(sourceLocalX) < 0.01) throw new Error('Choose an outside straight reference edge before adding a pair gap.');
  // NEW: the source extends away from its reference edge. Infer outward world X
  // from that direction, including the 180-degree back rotation and either hand.
  const sourceOutward = -Math.sign(sourceLocalX * axis[0]);
  // NEW: Keep the source reference's existing height/depth as the shared anchor.
  // Repeating the action therefore does not drift a rotated pair.
  const anchorY = source.placement3D.positionMm[1] + axis[1] * sourceLocalX;
  const anchorZ = source.placement3D.positionMm[2] + axis[2] * sourceLocalX;
  const arrange = (piece: PatternPiece, localX: number, outward: number): PatternPiece => {
    const result = structuredClone(piece);
    result.arrangement = 'flat';
    result.placement3D = {
      positionMm: [midlineX - axis[0] * localX + outward * gap / 2, anchorY - axis[1] * localX, anchorZ - axis[2] * localX],
      rotationDeg: [...source.placement3D.rotationDeg],
      // NEW: Flat alignment is intentional; a prior bend would shift the selected
      // reference off the shared midline and can be reapplied after arranging.
      curvature: { ...source.placement3D.curvature, amount: 0 },
    };
    if (result.placement3D.positionMm.some((value) => Math.abs(value) > 10000)) throw new Error('The arranged pair exceeds the 3D placement limits.');
    return result;
  };
  return { source: arrange(source, sourceLocalX, sourceOutward), mirrored: arrange(mirrored, mirroredLocalX, -sourceOutward), centerEdges, centerLineX: sourceCenterX };
}
