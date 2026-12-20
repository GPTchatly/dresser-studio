import * as THREE from 'three';
// NEW: finished cloth geometry follows the stitching outline; cutting margins stay in the 2D pattern.
import { getPatternOutlines } from '../project/seamAllowance';
import { triangulateBoundaryCloth, synchronizeSewingLoops, gatherStationMm } from './boundaryMesh';
import { seamEdgeIndices } from '../project/sewingTopology';
import { seamParameterMap, seamSpan } from '../project/notches';
import { mapLimbPoint, LIMB_CONTACT_MM } from '../project/limbArrangement';
import { mapLegPoint } from '../project/legArrangement';
import type { BodyCollider, BodyContact } from './bodyCollider';
import type {
  FabricPreset,
  PatternPiece,
  PoseType,
  SeamLink,
} from '../types/garment';

const MM_TO_M = 0.001;

export interface DistanceConstraint {
  a: number;
  b: number;
  /** NEW: retain the project link for seam-closure diagnostics. */
  seamId?: string;
}

export interface ClothPieceMeta {
  pieceId: string;
  pieceName: string;
  side: 'front' | 'back';
  startVertex: number;
  vertexCount: number;
  indices: number[];
  localUvs: Float32Array;
  /** NEW: float32 stress-free metres, validated with the cloth triangulation. */
  materialPositions: Float32Array;
  /** NEW (sleeves): wrapped round an arm; the initial arrangement leaves it where it is. */
  limb?: boolean;
  /** NEW (trousers): wrapped round a leg (arrangement 'leg'). */
  leg?: boolean;
  widthMm: number;
  heightMm: number;
  areaMm2: number;
  perimeterMm: number;
}

// NEW: Deterministic settings are independent of display refresh rate.
export type SimulationQuality = 'preview' | 'balanced' | 'precise';
export interface ClothSimulationOptions {
  bodyCollider?: BodyCollider | null;
  windStrength?: number;
  quality?: SimulationQuality;
  /** Initial arrangement follows stature; 2D cut dimensions remain unchanged. */
  bodyHeightCm?: number;
}

export interface ClothSimulationState {
  vertexCount: number;
  positions: Float32Array;
  pinned: Uint8Array;
  /** NEW: release imported upper supports while joining shoulders, with gravity held only during assembly. */
  assemblyHold: Uint8Array;
  /** NEW: upper supports constrain height during assembly while allowing seam endpoints to approach. */
  assemblyAnchors: Uint8Array;
  structuralConstraints: DistanceConstraint[];
  stitchPairs: DistanceConstraint[];
  pieceMetas: ClothPieceMeta[];
  simTime: number;
  sewingFraction: number;
  grabVertex: number;
  grabTarget: THREE.Vector3 | null;
  settled: boolean;
  maxVelocity: number;
  quality: SimulationQuality;
  windStrength: number;
  pinPositions: Float32Array;
  materialSignature: string;
}


/** Computes polygon area & perimeter in mm units. */
export function computePolygonMetrics(points: { x: number; y: number }[]): {
  areaMm2: number;
  perimeterMm: number;
  widthMm: number;
  heightMm: number;
} {
  if (points.length < 3) {
    return { areaMm2: 0, perimeterMm: 0, widthMm: 0, heightMm: 0 };
  }
  let area = 0;
  let perim = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    area += a.x * b.y - b.x * a.y;
    perim += Math.hypot(b.x - a.x, b.y - a.y);
    if (a.x < minX) minX = a.x;
    if (a.x > maxX) maxX = a.x;
    if (a.y < minY) minY = a.y;
    if (a.y > maxY) maxY = a.y;
  }

  return {
    areaMm2: Math.abs(area) * 0.5,
    perimeterMm: perim,
    widthMm: maxX - minX,
    heightMm: maxY - minY,
  };
}

/** NEW: All panels use one conforming material mesher. Snapping a regular
 * grid onto a concave outline produces duplicate particles and overlapping
 * boundary slivers, which are invalid for NeDO's material/contact model. */
function triangulatePatternForCloth(piece: PatternPiece, gridStepMm: number) {
  const poly = piece.points;
  if (poly.length < 3 || poly.length > 20000 || poly.some((p) => !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
    throw new Error(`Pattern “${piece.name}” needs a finite, closed outline with at least three points.`);
  }
  const metrics = computePolygonMetrics(poly);
  if (metrics.widthMm < 0.1 || metrics.heightMm < 0.1 || metrics.areaMm2 < 0.1) {
    throw new Error(`Pattern “${piece.name}” has no usable area.`);
  }
  // NEW (holes): holes stay open in the cloth; their edges are boundary stations like the outline's.
  return triangulateBoundaryCloth(poly, gridStepMm, piece.holes ?? []);
}

/**
 * Evaluates the mannequin's torso horizontal cross-section half-widths (rX, rZ) at height y (meters).
 * Matches torsoPts + scale(1, 1, 0.68) in Viewport3D.tsx.
 */
function getTorsoRadiiAtY(y: number): { rx: number; rz: number } {
  const pts: [number, number][] = [
    [0.85, 0.16],
    [0.98, 0.145],
    [1.12, 0.115],
    [1.28, 0.155],
    [1.42, 0.17],
    [1.47, 0.05],
  ];
  if (y <= pts[0][0]) {
    // Below hips, pelvis tapers slightly before legs take over
    return { rx: 0.16, rz: 0.16 * 0.68 };
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const [y0, r0] = pts[i];
    const [y1, r1] = pts[i + 1];
    if (y >= y0 && y <= y1) {
      const t = (y - y0) / (y1 - y0);
      const r = r0 + (r1 - r0) * t;
      return { rx: r, rz: r * 0.68 };
    }
  }
  return { rx: 0.05, rz: 0.05 * 0.68 };
}

type OutlinePoints = ReadonlyArray<{ x: number; y: number }>;

/** Half width (mm) of a stitching outline at one height: its widest edge crossing there. */
function rowHalfWidthMm(points: OutlinePoints, y: number): number {
  let halfWidthMm = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    if (y < Math.min(a.y, b.y) - 0.001 || y > Math.max(a.y, b.y) + 0.001) continue;
    // NEW: a gently sloped hem spans the full width like a level one. Using its
    // crossing point shrank every row it crosses and wrapped the hem corner onto
    // the side of the oval, folding hem triangles over the panel above them.
    if (Math.abs(b.y - a.y) <= 0.2 * Math.abs(b.x - a.x)) halfWidthMm = Math.max(halfWidthMm, Math.abs(a.x), Math.abs(b.x));
    else {
      const x = a.x + (b.x - a.x) * (y - a.y) / (b.y - a.y);
      halfWidthMm = Math.max(halfWidthMm, Math.abs(x));
    }
  }
  return halfWidthMm;
}

// NEW (default dress redraft): a row of the oval wrap is never narrower than a wider row nearby, less this many
// millimetres per millimetre of height between them. A side dart, a steep armhole or a stepped hem otherwise changes
// the width between neighbouring triangle rows abruptly (just above a dart tip a row ends at the dart leg, just below
// it at the side seam), and the wrap folds the cloth between them. Outlines whose width changes no faster than this,
// such as the first default dress, wrap exactly as before.
const WRAP_WIDTH_SLOPE = 1;
const wrapWidths = new WeakMap<OutlinePoints, { coords: number[]; heights: number[]; widths: number[] }>();

function wrapHalfWidthMm(points: OutlinePoints, y: number): number {
  const own = rowHalfWidthMm(points, y);
  const coords = points.flatMap((point) => [point.x, point.y]);
  let table = wrapWidths.get(points);
  if (!table || table.coords.length !== coords.length || table.coords.some((value, index) => value !== coords[index])) {
    // Rows every millimetre and at every outline point; two passes give each the widest neighbour less the slope.
    let minY = Infinity, maxY = -Infinity;
    for (const point of points) { minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y); }
    const rows = new Set(points.map((point) => point.y));
    if (Number.isFinite(minY)) for (let row = Math.ceil(minY); row <= maxY; row++) rows.add(row);
    const heights = [...rows].sort((a, b) => a - b), widths = heights.map((row) => rowHalfWidthMm(points, row));
    for (let i = 1; i < heights.length; i++) widths[i] = Math.max(widths[i], widths[i - 1] - WRAP_WIDTH_SLOPE * (heights[i] - heights[i - 1]));
    for (let i = heights.length - 2; i >= 0; i--) widths[i] = Math.max(widths[i], widths[i + 1] - WRAP_WIDTH_SLOPE * (heights[i + 1] - heights[i]));
    table = { coords, heights, widths };
    wrapWidths.set(points, table);
  }
  const { heights, widths } = table;
  if (!heights.length) return own;
  let lo = 0, hi = heights.length - 1;
  if (y <= heights[lo]) return Math.max(own, widths[lo] - WRAP_WIDTH_SLOPE * (heights[lo] - y));
  if (y >= heights[hi]) return Math.max(own, widths[hi] - WRAP_WIDTH_SLOPE * (y - heights[hi]));
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (heights[mid] <= y) lo = mid; else hi = mid; }
  return Math.max(own, widths[lo] - WRAP_WIDTH_SLOPE * (y - heights[lo]), widths[hi] - WRAP_WIDTH_SLOPE * (heights[hi] - y));
}

/**
 * Maps a 2D pattern vertex (mm) onto its initial 3D curved position around the mannequin (meters).
 */
export function mapPatternPointToInitial3D(
  piece: PatternPiece,
  pt2D: { x: number; y: number },
  limbBoostMm = 0
): [number, number, number] {
  // NEW (sleeves): a limb piece wraps round its arm (src/project/limbArrangement.ts).
  if (piece.arrangement === 'limb' && piece.limbFrame) return mapLimbPoint(piece, pt2D, limbBoostMm);
  // NEW (trousers): a leg piece wraps round its leg and half the torso (src/project/legArrangement.ts); its rows are
  // built from the mesh itself with clearance, so it needs no widening.
  if (piece.arrangement === 'leg' && piece.legFrame) return mapLegPoint(piece, pt2D);
  const xM = pt2D.x * MM_TO_M;
  const yM = pt2D.y * MM_TO_M;

  // NEW: Imported panels use their actual placement, never a template-name heuristic.
  const builtIn = ['dress-front', 'left-strap', 'right-strap', 'back-bodice', 'left-back-skirt', 'right-back-skirt', 'ts-front', 'ts-back'].includes(piece.id);
  if (piece.arrangement === 'flat' || !builtIn) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const point of piece.points) {
      minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x);
      minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y);
    }
    let x = (pt2D.x - (minX + maxX) * 0.5) * MM_TO_M;
    let y = (pt2D.y - (minY + maxY) * 0.5) * MM_TO_M;
    let z = 0;
    const curvature = piece.placement3D.curvature;
    const amount = Math.max(-1.5, Math.min(1.5, curvature.amount));
    // Curvature bends in local coordinates; it does not scale pattern rest lengths.
    if (Math.abs(amount) > 1e-5) {
      const horizontal = curvature.axis !== 'y';
      const coord = horizontal ? x : y;
      const span = Math.max(0.001, (horizontal ? maxX - minX : maxY - minY) * MM_TO_M);
      const radius = span / (2 * Math.abs(amount));
      const angle = coord / radius;
      if (horizontal) x = Math.sin(angle) * radius; else y = Math.sin(angle) * radius;
      z = Math.sign(amount) * (Math.cos(angle) - 1) * radius;
    }
    const [rx, ry, rz] = piece.placement3D.rotationDeg.map((v) => v * Math.PI / 180);
    const y1 = y * Math.cos(rx) - z * Math.sin(rx);
    const z1 = y * Math.sin(rx) + z * Math.cos(rx);
    const x2 = x * Math.cos(ry) + z1 * Math.sin(ry);
    const z2 = -x * Math.sin(ry) + z1 * Math.cos(ry);
    const x3 = x2 * Math.cos(rz) - y1 * Math.sin(rz);
    const y3 = x2 * Math.sin(rz) + y1 * Math.cos(rz);
    const p = piece.placement3D.positionMm;
    return [x3 + p[0] * MM_TO_M, y3 + p[1] * MM_TO_M, z2 + p[2] * MM_TO_M];
  }

  // NEW: Strap draft coordinates describe length; the placement is an actual
  // shoulder arc aligned to the bundled 170 cm mannequin rather than a fixed old height.
  if (piece.id.includes('strap')) {
    const minY = Math.min(...piece.points.map((p) => p.y));
    const maxY = Math.max(...piece.points.map((p) => p.y));
    const t = Math.max(0, Math.min(1, (pt2D.y - minY) / Math.max(1, maxY - minY)));
    const angle = (t - 0.5) * Math.PI;
    const wx = xM;
    const wy = piece.placement3D.positionMm[1] * MM_TO_M - 0.06 + Math.cos(angle) * 0.075;
    const wz = -Math.sin(angle) * 0.10;
    return [wx, wy, wz];
  }

  // NEW: tees and the back bodice use one smooth cylinder across their width.
  // Recomputing radius and angle from each armhole/neckline cross-section
  // changes the mapping abruptly between triangle rows and folds otherwise
  // valid material triangles into each other. A fixed horizontal map retains
  // its front/back wrap and original height without modifying the rest metric.
  if (piece.id === 'ts-front' || piece.id === 'ts-back' || piece.id === 'back-bodice') {
    const halfWidth = Math.max(0.06, ...piece.points.map((point) => Math.abs(point.x) * MM_TO_M));
    const theta = xM / halfWidth * 1.4;
    const rx = Math.max(0.175, halfWidth * 0.73), rz = rx * 0.77;
    return [Math.sin(theta) * rx, yM, (piece.side === 'front' ? 1 : -1) * Math.cos(theta) * rz];
  }

  // NEW: Wrap each actual stitching width into an oval. This accommodates the resized
  // bundled cuts without collapsing their outer vertices onto a hard angle clamp.
  const halfWidth = Math.max(0.06, wrapHalfWidthMm(piece.points, pt2D.y) * MM_TO_M);
  const topBlend = Math.max(0, Math.min(1, (yM - 1.25) / 0.12));
  const halfAngle = Math.PI / 2 - topBlend * 0.57;
  const theta = Math.max(-1, Math.min(1, xM / halfWidth)) * halfAngle;
  const rx = Math.max(0.135, halfWidth * 0.73, 0.175 * topBlend);
  const rz = rx * 0.77;
  return [Math.sin(theta) * rx, yM, (piece.side === 'front' ? 1 : -1) * Math.cos(theta) * rz];
}

/**
 * Builds the cloth mesh, its stitches and its initial placement from pattern pieces and seam links.
 */
export function createClothSimulationState(
  pieces: PatternPiece[],
  seamLinks: SeamLink[],
  fabric: FabricPreset,
  gridStepMm = 28,
  options: ClothSimulationOptions = {}
): ClothSimulationState {
  // NEW: adding an external seam allowance must not enlarge the garment's fit.
  // Existing cut outlines consume their allowance inward. We simulate the finished
  // stitching surface, not the folded seam flaps, while keeping source edge indices.
  // NEW: a panel may sew to itself, but that requires two explicitly different
  // source edges. An edge sewn to itself is not a physical sewing connection.
  for (const seam of seamLinks) {
    const from = seamEdgeIndices(seam, 'from'), to = seamEdgeIndices(seam, 'to');
    if (seam.fromPieceId === seam.toPieceId && (!from.length || !to.length || from.some((edge) => to.includes(edge)))) {
      throw new Error('Sewing within one piece requires two different explicitly selected edges.');
    }
  }
  const outlines = pieces.map((piece) => {
    const outline = getPatternOutlines(piece);
    if (outline.error) throw new Error(`Pattern “${piece.name}”: ${outline.error}`);
    return outline;
  });
  // NEW: Templates and imported panels share exact constrained boundaries;
  // every explicitly sewn edge is sampled on both sides before triangulation.
  const exactBoundaryPieces = new Set(pieces.map((piece) => piece.id));
  const pieceIndices = new Map(pieces.map((piece, index) => [piece.id, index]));
  const exactConnections = seamLinks.flatMap((link) => {
    const fromPiece = pieceIndices.get(link.fromPieceId), toPiece = pieceIndices.get(link.toPieceId);
    const fromEdges = seamEdgeIndices(link, 'from'), toEdges = seamEdgeIndices(link, 'to');
    // NEW (sleeves): part-edge spans, notch match points and the fine station interval of gathers.
    const spans = { ...(link.fromSpan ? { fromSpan: seamSpan(link, 'from') } : {}), ...(link.toSpan ? { toSpan: seamSpan(link, 'to') } : {}) };
    const map = link.matches?.length ? { map: seamParameterMap(link) } : {};
    const fine = link.detail === 'fine' ? { stationMm: gatherStationMm(gridStepMm) } : {};
    return fromPiece !== undefined && toPiece !== undefined && fromEdges.length && toEdges.length && exactBoundaryPieces.has(link.fromPieceId) && exactBoundaryPieces.has(link.toPieceId)
      ? [{ fromPiece, toPiece, fromEdges, toEdges, reverse: !!link.reverse, ...spans, ...map, ...fine }] : [];
  });
  const sewingPolygons = synchronizeSewingLoops(outlines, exactConnections, gridStepMm);
  const simulationPieces = pieces.map((piece, index) => ({ ...piece, points: sewingPolygons[index][0], holes: sewingPolygons[index].slice(1) }));
  const allPositions: number[] = [];
  const pieceMetas: ClothPieceMeta[] = [];
  const structuralConstraints: DistanceConstraint[] = [];
  const stitchPairs: DistanceConstraint[] = [];
  const pinnedList: number[] = [];
  const assemblyHoldList: number[] = [];
  const assemblyAnchorList: number[] = [];

  const pieceVerts2D: { globalIdx: number; x: number; y: number; isBoundary: boolean }[][] =
    [];

  for (let pIdx = 0; pIdx < simulationPieces.length; pIdx++) {
    const piece = simulationPieces[pIdx];
    const startVertex = allPositions.length / 3;
    const { pts2D, triangles, boundaryVertexIndices, materialPositions } = triangulatePatternForCloth(piece, gridStepMm);
    if (startVertex + pts2D.length > 60000) {
      throw new Error('These pieces exceed the 60,000-vertex preview budget. Import fewer pieces or simplify the outlines.');
    }
    const boundarySet = new Set(boundaryVertexIndices);
    const metrics = computePolygonMetrics(piece.points);
    // NEW (holes): the material area excludes the holes.
    for (const hole of piece.holes ?? []) metrics.areaMm2 = Math.max(0, metrics.areaMm2 - computePolygonMetrics(hole).areaMm2);

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const pt of pts2D) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }

    // NEW: a requested upper support is temporary when a shoulder is sewn.
    // Keeping those pins fixed at the flat import positions makes closure impossible.
    // Hold gravity during the existing sewing ramp, allowing constraints to assemble
    // the panels at shoulder height, then release them to the normal body drape.
    const legacyWrapped = ['dress-front', 'left-strap', 'right-strap', 'back-bodice', 'left-back-skirt', 'right-back-skirt', 'ts-front', 'ts-back'].includes(piece.id) && piece.arrangement !== 'flat';
    // NEW: Sewn template shoulders also use temporary height support, never
    // hard pins at two separated preparation surfaces. Deliberate user pins
    // and an unsewn pinTop remain fixed as requested.
    const supportedAssembly = piece.pinTop === true && seamLinks.some((link) => {
      const side = link.fromPieceId === piece.id ? 'from' : link.toPieceId === piece.id ? 'to' : null;
      if (!side) return false;
      return seamEdgeIndices(link, side).some((edge) => {
        const segment = outlines[pIdx].stitchEdges[edge];
        return segment && Math.max(segment.a.y, segment.b.y) >= maxY - Math.max(gridStepMm, (maxY - minY) * 0.12);
      });
    });
    const localUvs = new Float32Array(pts2D.length * 2);
    const vList: { globalIdx: number; x: number; y: number; isBoundary: boolean }[] = [];
    // NEW (sleeves): widen a limb wrap in 2 mm steps until no vertex is within the contact radius
    // plus clearance of the body. Arc lengths stay as cut, so this adds no strain.
    let limbBoostMm = 0;
    if (piece.arrangement === 'limb' && piece.limbFrame && options.bodyCollider) {
      const contact: BodyContact = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
      for (; limbBoostMm <= 80; limbBoostMm += 2) {
        if (!pts2D.some((point) => { const p = mapPatternPointToInitial3D(piece, point, limbBoostMm); return options.bodyCollider!.project(p[0], p[1], p[2], LIMB_CONTACT_MM * MM_TO_M, contact); })) break;
      }
    }

    for (let i = 0; i < pts2D.length; i++) {
      const pt = pts2D[i];
      let [wx, wy, wz] = mapPatternPointToInitial3D(piece, pt, limbBoostMm);
      const builtIn = ['dress-front', 'left-strap', 'right-strap', 'back-bodice', 'left-back-skirt', 'right-back-skirt', 'ts-front', 'ts-back'].includes(piece.id) && piece.arrangement !== 'flat';
      const bodyScale = Number.isFinite(options.bodyHeightCm) ? Math.max(1, options.bodyHeightCm ?? 170) / 170 : 1;
      if (builtIn) wy *= bodyScale;
      const requestedTopAnchor = piece.pinTop === true && !supportedAssembly && pt.y >= maxY - Math.max(1, gridStepMm * 0.55) && (!(builtIn && (piece.id === 'ts-front' || piece.id === 'ts-back')) || Math.abs(pt.x) >= 75);
      if (requestedTopAnchor && (piece.id === 'ts-front' || piece.id === 'ts-back') && builtIn) {
        // NEW: The demo tee explicitly holds its upper edge during arranging.
        // Front/back supports share the actual shoulder surface rather than hanging in air.
        wx = pt.x * MM_TO_M;
        wz = 0;
        const contact: BodyContact = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
        for (let probe = 0; probe < 80; probe++) {
          const inside = options.bodyCollider
            ? options.bodyCollider.project(wx, wy, wz, 0.006, contact)
            : projectLegacyBody(wx, wy, wz, 0.006, 'A-pose', contact);
          if (!inside) break;
          wy += 0.005;
        }
      }
      const globalIdx = allPositions.length / 3;
      allPositions.push(wx, wy, wz);

      const uvScale = 1 / 420;
      localUvs[i * 2] = pt.x * uvScale;
      localUvs[i * 2 + 1] = pt.y * uvScale;

      vList.push({
        globalIdx,
        x: pt.x,
        y: pt.y,
        isBoundary: boundarySet.has(i),
      });

      // Let straps and dress drape naturally onto shoulders; only lightly tack t-shirt collar if needed
      const isShoulderAnchor = legacyWrapped && !supportedAssembly &&
        ((piece.id === 'ts-front' && pt.y > 1475) || (piece.id === 'ts-back' && pt.y > 1475));
      // NEW: Imported pieces remain unpinned unless the user requests upper-edge support.
      pinnedList.push(isShoulderAnchor || requestedTopAnchor ? 1 : 0);
      assemblyHoldList.push(supportedAssembly ? 1 : 0);
      assemblyAnchorList.push(supportedAssembly && pt.y >= maxY - Math.max(1, gridStepMm * 0.55) ? 1 : 0);
    }

    pieceVerts2D.push(vList);

    // Offset triangle indices to global buffer
    const globalTris = triangles.map((idx) => idx + startVertex);

    // Build the unique structural edges
    const seenEdges = new Set<string>();

    for (let i = 0; i < globalTris.length; i += 3) {
      const i0 = globalTris[i];
      const i1 = globalTris[i + 1];
      const i2 = globalTris[i + 2];
      const pairs: [number, number][] = [
        [i0, i1],
        [i1, i2],
        [i2, i0],
      ];
      for (const [a, b] of pairs) {
        const key = a < b ? `${a}_${b}` : `${b}_${a}`;
        if (!seenEdges.has(key)) {
          seenEdges.add(key);
          structuralConstraints.push({
            a,
            b,
          });
        }
      }
    }

    pieceMetas.push({
      pieceId: piece.id,
      pieceName: piece.name,
      side: piece.side,
      startVertex,
      vertexCount: pts2D.length,
      indices: triangles, // local indices relative to startVertex
      localUvs,
      materialPositions,
      widthMm: metrics.widthMm,
      heightMm: metrics.heightMm,
      areaMm2: metrics.areaMm2,
      perimeterMm: metrics.perimeterMm,
      ...(piece.arrangement === 'limb' && piece.limbFrame ? { limb: true } : {}),
      ...(piece.arrangement === 'leg' && piece.legFrame ? { leg: true } : {}),
    });
  }

  // Build automatic & explicit sewing seam constraints between pattern pieces
  const pieceIndexById = new Map(pieces.map((p, idx) => [p.id, idx]));

  // NEW: Global pair de-duplication keeps repeated imported links harmless.
  const seamPairKeys = new Set<string>();
  const addSeamPair = (a: number, b: number, seamId?: string) => {
    if (a === b) return;
    const key = a < b ? `${a}_${b}` : `${b}_${a}`;
    if (seamPairKeys.has(key)) return;
    seamPairKeys.add(key);
    stitchPairs.push({ a, b, seamId });
  };

  const addClosestBoundaryPairs = (
    fromIdx: number,
    toIdx: number,
    filterFrom: (v: { x: number; y: number }) => boolean,
    filterTo: (v: { x: number; y: number }) => boolean,
    maxDistMm: number,
    metric: 'y' | 'x' = 'y'
  ) => {
    const vertsA = pieceVerts2D[fromIdx].filter((v) => v.isBoundary && filterFrom(v));
    const vertsB = pieceVerts2D[toIdx].filter((v) => v.isBoundary && filterTo(v));
    if (vertsA.length === 0 || vertsB.length === 0) return;

    // NEW: An ordered one-to-one pairing prevents seam vertices being pulled to
    // several incompatible partners. Junctions can still join distinct seams.
    const coordinate = (v: { x: number; y: number }) => metric === 'y' ? v.y : v.x;
    vertsA.sort((a, b) => coordinate(a) - coordinate(b) || a.x - b.x);
    vertsB.sort((a, b) => coordinate(a) - coordinate(b) || a.x - b.x);
    const usedB = new Set<number>();
    for (const va of vertsA) {
      let best: typeof vertsB[number] | undefined;
      let bestScore = Infinity;
      for (const vb of vertsB) {
        if (usedB.has(vb.globalIdx)) continue;
        const distance = Math.abs(coordinate(va) - coordinate(vb));
        const score = distance + (metric === 'y' ? Math.abs(va.x - vb.x) : Math.abs(va.y - vb.y)) * 0.001;
        if (distance <= maxDistMm && score < bestScore) { best = vb; bestScore = score; }
      }
      if (!best) continue;
      usedB.add(best.globalIdx);
      addSeamPair(va.globalIdx, best.globalIdx);
    }
  };

  // Generic seam pair stitching across seamLinks
  for (const link of seamLinks) {
    const idxA = pieceIndexById.get(link.fromPieceId);
    const idxB = pieceIndexById.get(link.toPieceId);
    if (idxA === undefined || idxB === undefined) continue;

    const pieceA = pieces[idxA];
    const pieceB = pieces[idxB];

    // NEW: complete logical seam chains use cumulative material length. The
    // gap across a closed dart is excluded, so both resulting side/shoulder runs
    // sew as one boundary rather than silently dropping the second run.
    const fromEdges = seamEdgeIndices(link, 'from'), toEdges = seamEdgeIndices(link, 'to');
    if (fromEdges.length && toEdges.length) {
      const edgeVertices = (pieceIndex: number, indices: number[]) => {
        const edges = outlines[pieceIndex].stitchEdges;
        let total = 0;
        const segments = indices.flatMap((index) => {
          const edge = edges[index];
          if (!edge) return [];
          const dx = edge.b.x - edge.a.x, dy = edge.b.y - edge.a.y, length = Math.hypot(dx, dy), start = total;
          total += length;
          return length > 0.000001 ? [{ ...edge, dx, dy, length, start }] : [];
        });
        if (!segments.length || total < 0.000001) return [];
        const piece = pieces[pieceIndex];
        const legacyWrapped = ['dress-front', 'left-strap', 'right-strap', 'back-bodice', 'left-back-skirt', 'right-back-skirt', 'ts-front', 'ts-back'].includes(piece.id) && piece.arrangement !== 'flat';
        const tolerance = legacyWrapped && !exactBoundaryPieces.has(piece.id) ? Math.max(1, gridStepMm * 0.6) : 0.0001;
        const candidates = pieceVerts2D[pieceIndex].filter((v) => v.isBoundary).flatMap((vertex) => {
          let distance = Infinity, at = 0;
          for (const segment of segments) {
            const along = Math.max(0, Math.min(1, ((vertex.x - segment.a.x) * segment.dx + (vertex.y - segment.a.y) * segment.dy) / (segment.length * segment.length)));
            const candidateDistance = Math.hypot(vertex.x - segment.a.x - along * segment.dx, vertex.y - segment.a.y - along * segment.dy);
            if (candidateDistance < distance) { distance = candidateDistance; at = segment.start + along * segment.length; }
          }
          return distance <= tolerance ? [{ ...vertex, t: at / total, distance }] : [];
        }).sort((a, b) => a.t - b.t || a.distance - b.distance || a.globalIdx - b.globalIdx);
        const representatives: typeof candidates = [];
        for (const candidate of candidates) {
          const previous = representatives[representatives.length - 1];
          // NEW: closed dart mouths occupy one logical boundary position. Sewing
          // both mouths to different partners would reopen the already sewn dart.
          // Its own dart seam joins the second physical mouth to this representative.
          if (previous && Math.abs(candidate.t - previous.t) * total < 0.0001) {
            if (candidate.distance < previous.distance) representatives[representatives.length - 1] = candidate;
          } else representatives.push(candidate);
        }
        return representatives;
      };
      let va = edgeVertices(idxA, fromEdges), vb = edgeVertices(idxB, toEdges);
      // NEW (sleeves): keep only the sewn span of each chain, in its own span parameter; the to-side is
      // then mapped through the match points onto the from-side's parameter, like the mesher's stations.
      const partial = !!link.fromSpan || !!link.toSpan || !!link.matches?.length;
      if (partial) {
        const within = (list: typeof va, span: [number, number]) => list.flatMap((vertex) => {
          const local = (vertex.t - span[0]) / Math.max(1e-12, span[1] - span[0]);
          return local >= -1e-6 && local <= 1 + 1e-6 ? [{ ...vertex, t: Math.max(0, Math.min(1, local)) }] : [];
        });
        va = within(va, seamSpan(link, 'from')); vb = within(vb, seamSpan(link, 'to'));
      }
      if (idxA === idxB) {
        // NEW: an existing dart apex is one material vertex, not a stitch to itself.
        const segmentsA = fromEdges.map((edge) => outlines[idxA].stitchEdges[edge]).filter((edge) => !!edge);
        const segmentsB = toEdges.map((edge) => outlines[idxB].stitchEdges[edge]).filter((edge) => !!edge);
        const pointsB = segmentsB.flatMap((edge) => [edge.a, edge.b]);
        const sharedCorners = segmentsA.flatMap((edge) => [edge.a, edge.b]).filter((point) => pointsB.some((other) => Math.hypot(point.x - other.x, point.y - other.y) < 0.0001));
        const atSharedCorner = (vertex: { x: number; y: number }) => sharedCorners.some((point) => Math.hypot(vertex.x - point.x, vertex.y - point.y) < 0.1);
        va = va.filter((vertex) => !atSharedCorner(vertex));
        vb = vb.filter((vertex) => !atSharedCorner(vertex));
        const verticesA = new Map(va.map((vertex) => [vertex.globalIdx, vertex]));
        const verticesB = new Map(vb.map((vertex) => [vertex.globalIdx, vertex]));
        va = va.filter((vertex) => { const other = verticesB.get(vertex.globalIdx); return !other || vertex.distance < other.distance - 0.0001; });
        vb = vb.filter((vertex) => { const other = verticesA.get(vertex.globalIdx); return !other || vertex.distance < other.distance - 0.0001; });
      }
      if (link.reverse) vb = vb.reverse().map((vertex) => ({ ...vertex, t: 1 - vertex.t }));
      if (link.matches?.length) { const map = seamParameterMap(link); vb = vb.map((vertex) => ({ ...vertex, t: map.inverse(vertex.t) })); }
      // NEW: match monotonically by cumulative arc length, preserving both end
      // points and one partner per vertex even when curve sampling differs.
      const shorter = va.length <= vb.length ? va : vb, longer = va.length <= vb.length ? vb : va;
      let next = 0;
      for (let k = 0; k < shorter.length; k++) {
        const end = longer.length - (shorter.length - k);
        let best = next, score = Infinity;
        for (let index = next; index <= end; index++) {
          const candidate = Math.abs(longer[index].t - shorter[k].t);
          if (candidate < score) { score = candidate; best = index; }
        }
        if (k === 0 && shorter.length > 1) best = 0;
        if (k === shorter.length - 1 && shorter.length > 1) best = longer.length - 1;
        const a = va.length <= vb.length ? shorter[k] : longer[best], b = va.length <= vb.length ? longer[best] : shorter[k];
        addSeamPair(a.globalIdx, b.globalIdx, link.id);
        next = best + 1;
      }
      continue;
    }

    // Unspecified imported seams are not guessed from an arbitrary filename.
    const templateIds = ['dress-front', 'left-strap', 'right-strap', 'back-bodice', 'left-back-skirt', 'right-back-skirt', 'ts-front', 'ts-back'];
    if (!templateIds.includes(pieceA.id) || !templateIds.includes(pieceB.id)) continue;

    // Special handling for straps attaching front & back bodices
    if (pieceA.id === 'left-strap') {
      const dfIdx = pieceIndexById.get('dress-front');
      if (dfIdx !== undefined) {
        addClosestBoundaryPairs(
          idxA,
          dfIdx,
          (v) => v.y < 1490,
          (v) => v.y > 1415 && v.x < -90 && v.x > -165,
          35,
          'x'
        );
      }
      addClosestBoundaryPairs(
        idxA,
        idxB,
        (v) => v.y > 1645,
        (v) => v.y > 1415 && v.x < -90 && v.x > -165,
        35,
        'x'
      );
      continue;
    }
    if (pieceA.id === 'right-strap') {
      const dfIdx = pieceIndexById.get('dress-front');
      if (dfIdx !== undefined) {
        addClosestBoundaryPairs(
          idxA,
          dfIdx,
          (v) => v.y < 1490,
          (v) => v.y > 1415 && v.x > 90 && v.x < 165,
          35,
          'x'
        );
      }
      addClosestBoundaryPairs(
        idxA,
        idxB,
        (v) => v.y > 1645,
        (v) => v.y > 1415 && v.x > 90 && v.x < 165,
        35,
        'x'
      );
      continue;
    }

    // Side seams: match outer edges vertically ABOVE the hem (y >= 295) up to underarm/shoulder
    if (pieceB.id.includes('left') || (!pieceB.id.includes('right') && pieceB.side === 'back')) {
      addClosestBoundaryPairs(
        idxA,
        idxB,
        (v) => v.x < -120 && v.y >= 295 && v.y <= 1355,
        (v) => v.x < -120 && v.y >= 295 && v.y <= 1355,
        48
      );
    }
    if (pieceB.id.includes('right') || (!pieceB.id.includes('left') && pieceB.side === 'back')) {
      addClosestBoundaryPairs(
        idxA,
        idxB,
        (v) => v.x > 120 && v.y >= 295 && v.y <= 1355,
        (v) => v.x > 120 && v.y >= 295 && v.y <= 1355,
        48
      );
    }
  }

  // Also stitch back center skirt seam (above hem) & waist seam between back bodice & back skirts if present
  const backBodiceIdx = pieceIndexById.get('back-bodice');
  const leftSkirtIdx = pieceIndexById.get('left-back-skirt');
  const rightSkirtIdx = pieceIndexById.get('right-back-skirt');
  // NEW: Legacy supplement stitches require their actual original links. Merely
  // retaining template piece names must never recreate a seam the user deleted.
  const legacyConnects = (a: string, b: string) => seamLinks.some((link) =>
    link.fromEdge === undefined && link.toEdge === undefined &&
    ((link.fromPieceId === a && link.toPieceId === b) || (link.fromPieceId === b && link.toPieceId === a))
  );
  const legacyLeftSkirt = legacyConnects('dress-front', 'left-back-skirt');
  const legacyRightSkirt = legacyConnects('dress-front', 'right-back-skirt');
  const legacyBodice = legacyConnects('dress-front', 'back-bodice');
  if (legacyLeftSkirt && legacyRightSkirt && leftSkirtIdx !== undefined && rightSkirtIdx !== undefined) {
    // Center back seam between x ≈ -10 and x ≈ +10, keeping bottom hem free
    addClosestBoundaryPairs(
      leftSkirtIdx,
      rightSkirtIdx,
      (v) => v.x > -30 && v.y >= 295,
      (v) => v.x < 30 && v.y >= 295,
      48
    );
  }
  if (legacyBodice && legacyLeftSkirt && backBodiceIdx !== undefined && leftSkirtIdx !== undefined) {
    addClosestBoundaryPairs(
      backBodiceIdx,
      leftSkirtIdx,
      (v) => v.y < 1165 && v.x <= 5,
      (v) => v.y > 1085,
      48,
      'x'
    );
  }
  if (legacyBodice && legacyRightSkirt && backBodiceIdx !== undefined && rightSkirtIdx !== undefined) {
    addClosestBoundaryPairs(
      backBodiceIdx,
      rightSkirtIdx,
      (v) => v.y < 1165 && v.x >= -5,
      (v) => v.y > 1085,
      48,
      'x'
    );
  }

  // Fallback for t-shirt shoulder seams
  const tsFrontIdx = pieceIndexById.get('ts-front');
  const tsBackIdx = pieceIndexById.get('ts-back');
  if (legacyConnects('ts-front', 'ts-back') && tsFrontIdx !== undefined && tsBackIdx !== undefined) {
    for (const side of [-1, 1]) {
      addClosestBoundaryPairs(
        tsFrontIdx, tsBackIdx,
        (v) => v.y > 1445 && v.x * side > 70,
        (v) => v.y > 1445 && v.x * side > 70,
        35, 'x'
      );
    }
  }

  const vertexCount = allPositions.length / 3;
  const positions = new Float32Array(allPositions);
  const pinned = new Uint8Array(pinnedList);

  return {
    vertexCount,
    positions,
    pinned,
    assemblyHold: new Uint8Array(assemblyHoldList),
    assemblyAnchors: new Uint8Array(assemblyAnchorList),
    structuralConstraints,
    stitchPairs,
    pieceMetas,
    simTime: 0,
    sewingFraction: 0,
    grabVertex: -1,
    grabTarget: null,
    settled: false,
    maxVelocity: 0,
    quality: options.quality ?? 'balanced',
    windStrength: Math.max(0, Math.min(2, options.windStrength ?? 0)),
    pinPositions: new Float32Array(allPositions),
    materialSignature: `${fabric.weightGsm}:${fabric.drapeStiffness}`,
  };
}

/**
 * Starts interactive 3D cloth grabbing at the nearest vertex to hitPoint.
 */
export function beginClothGrab(
  state: ClothSimulationState,
  hitPoint: THREE.Vector3
): void {
  wakeClothSimulation(state);
  const pos = state.positions;
  let bestIdx = -1;
  let bestDistSq = Infinity;
  for (let i = 0; i < state.vertexCount; i++) {
    if (state.pinned[i]) continue;
    const dx = pos[i * 3] - hitPoint.x;
    const dy = pos[i * 3 + 1] - hitPoint.y;
    const dz = pos[i * 3 + 2] - hitPoint.z;
    const dSq = dx * dx + dy * dy + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }
  if (bestIdx < 0) return;

  state.grabVertex = bestIdx;
  state.grabTarget = hitPoint.clone();
}

export function endClothGrab(state: ClothSimulationState): void {
  wakeClothSimulation(state);
  state.grabVertex = -1;
  state.grabTarget = null;
}

/** NEW: Wake on edits, body changes, wind changes, pins, and direct manipulation. */
export function wakeClothSimulation(state: ClothSimulationState): void {
  state.settled = false;
}

/** NEW: Toggle a fabric pin at the closest rendered vertex, at its current position. */
export function toggleClothPin(
  state: ClothSimulationState,
  hitPoint: THREE.Vector3
): { vertex: number; pinned: boolean } | null {
  let nearest = -1;
  let best = Infinity;
  for (let i = 0; i < state.vertexCount; i++) {
    const j = i * 3;
    const distance = (state.positions[j] - hitPoint.x) ** 2 + (state.positions[j + 1] - hitPoint.y) ** 2 + (state.positions[j + 2] - hitPoint.z) ** 2;
    if (distance < best) { best = distance; nearest = i; }
  }
  if (nearest < 0) return null;
  const pinned = state.pinned[nearest] === 0;
  state.pinned[nearest] = pinned ? 1 : 0;
  const j = nearest * 3;
  state.pinPositions.set(state.positions.subarray(j, j + 3), j);
  wakeClothSimulation(state);
  return { vertex: nearest, pinned };
}

// NEW: Capsule projection used only by the legacy fallback collider.
function projectCapsule(
  x: number, y: number, z: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  radius: number, out: BodyContact
): boolean {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const lengthSq = abx * abx + aby * aby + abz * abz;
  const t = Math.max(0, Math.min(1, ((x - ax) * abx + (y - ay) * aby + (z - az) * abz) / Math.max(1e-12, lengthSq)));
  const cx = ax + t * abx, cy = ay + t * aby, cz = az + t * abz;
  let nx = x - cx, ny = y - cy, nz = z - cz;
  const distanceSq = nx * nx + ny * ny + nz * nz;
  if (distanceSq >= radius * radius) return false;
  const distance = Math.sqrt(distanceSq);
  if (distance < 1e-9) { nx = 0; ny = 0; nz = 1; }
  else { nx /= distance; ny /= distance; nz /= distance; }
  out.x = cx + nx * radius; out.y = cy + ny * radius; out.z = cz + nz * radius;
  out.nx = nx; out.ny = ny; out.nz = nz;
  return true;
}

// NEW: Kept for projects without a supplied mannequin; the app injects the real body's collider.
function projectLegacyBody(x: number, y: number, z: number, margin: number, pose: PoseType, out: BodyContact): boolean {
  out.x = x; out.y = y; out.z = z;
  let hit = false;
  let shoulder = false;
  if (y >= 1.4 && y <= 1.48) {
    const radius = Math.hypot(x, z / 0.68);
    if (radius >= 0.045 && radius <= 0.172) {
      const t = Math.max(0, Math.min(1, (radius - 0.05) / 0.12));
      const surfaceY = 1.47 - t * 0.05 + margin;
      if (y < surfaceY && (y >= 1.42 || radius <= 0.158)) {
        out.y = surfaceY; out.nx = 0; out.ny = 1; out.nz = 0;
        hit = true; shoulder = true;
      }
    }
  }
  if (!shoulder && y >= 0.84 && y <= 1.47) {
    const { rx, rz } = getTorsoRadiiAtY(y);
    const ax = rx + margin, az = rz + margin;
    const e = (x / ax) ** 2 + (z / az) ** 2;
    if (e < 1) {
      if (e < 1e-12) { out.z = az; out.nx = 0; out.ny = 0; out.nz = 1; }
      else {
        const scale = 1 / Math.sqrt(e);
        out.x = x * scale; out.z = z * scale;
        const nx = out.x / (ax * ax), nz = out.z / (az * az), length = Math.hypot(nx, nz);
        out.nx = nx / length; out.ny = 0; out.nz = nz / length;
      }
      hit = true;
    }
  }
  if (y < 0.89) {
    for (const side of [-1, 1]) {
      hit = projectCapsule(out.x, out.y, out.z, side * 0.095, 0.09, 0, side * 0.095, 0.84, 0, 0.064 + margin, out) || hit;
    }
  }
  if (y > 0.9 && y < 1.5) {
    const angle = pose === 'T-pose' ? 1.42 : pose === 'A-pose' ? 0.85 : 0.25;
    for (const side of [-1, 1]) {
      hit = projectCapsule(out.x, out.y, out.z, side * 0.175, 1.41, 0, side * (0.175 + Math.sin(angle) * 0.48), 1.41 - Math.cos(angle) * 0.48, 0, 0.038 + margin, out) || hit;
    }
  }
  if (y >= 1.45) {
    hit = projectCapsule(out.x, out.y, out.z, 0, 1.45, 0, 0, 1.65, 0, 0.055 + margin, out) || hit;
  }
  return hit;
}
