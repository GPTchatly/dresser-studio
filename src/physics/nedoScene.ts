// NEW: geometry/units adapter. It prepares input; it never advances cloth physics.
import type * as THREE from 'three';
import type { FabricPreset, PatternPiece } from '../types/garment';
import { nedoFabric } from './fabricPhysics';
import type { ClothPieceMeta, ClothSimulationState } from './clothMesh';
import type { NedoControls, NedoFrame, NedoScene } from './nedoProtocol';
import { applyBodyCollisionProxy } from './bodyProxy';

/**
 * NEW (trousers, 12-11): friction's slip speed (m/s) a garment with trouser legs asks NeDO for while it drapes. NeDO
 * smooths static friction over slips below this speed, so a steady pull creeps at up to about half of it: at the
 * engine's 0.01 size 40 trousers slid 8 cm down the hips in 35 s; at 0.0003 they keep where they were put. Dresses send
 * nothing and keep 0.01; recorded motions use 0.01 for every garment.
 */
export const TROUSERS_DRAPE_FRICTION_SLIP = 0.0003;

// NEW (fabric model 2): pieces supply each grainline; classic physics ignores them.
export function nedoControls(state: ClothSimulationState, fabric: FabricPreset, pieces: ReadonlyArray<Pick<PatternPiece, 'id' | 'grainDeg'>> = []): NedoControls {
  const pins: number[] = [], pinTargets: number[] = [];
  for (let vertex = 0; vertex < state.vertexCount; vertex++) if (state.pinned[vertex]) {
    pins.push(vertex); pinTargets.push(...state.pinPositions.subarray(vertex * 3, vertex * 3 + 3));
  }
  return { pins, pinTargets,
    grab: state.grabVertex >= 0 && state.grabTarget ? { vertex: state.grabVertex, target: [state.grabTarget.x, state.grabTarget.y, state.grabTarget.z] } : null,
    fabric: nedoFabric(fabric, pieces.filter((piece) => state.pieceMetas.some((meta) => meta.pieceId === piece.id))), windStrength: state.windStrength };
}

// NEW: an initial arrangement must clear complete triangles, including their interiors.
// A rigid translation changes no material length and preserves the user's X/Y placement.
// Projected triangle clipping finds the largest required separation along that translation.
const INITIAL_CLEARANCE_M = 0.006;
const PROJECTED_EPSILON_M = 1e-8;
const GRID_CELL_M = 0.075;
type ClearanceAxis = 1 | 2;
type Point2 = [number, number];
type ProjectedBox = [number, number, number, number];
interface ProjectedTriangle {
  points: [Point2, Point2, Point2];
  depths: [number, number, number];
  bounds: ProjectedBox;
  determinant: number;
  minDepth: number;
  maxDepth: number;
}
interface PieceBounds { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number }

function projectTriangles(positions: number[], indices: number[], axis: ClearanceAxis): ProjectedTriangle[] {
  const other = axis === 2 ? 1 : 2;
  const result: ProjectedTriangle[] = [];
  for (let index = 0; index < indices.length; index += 3) {
    const a = indices[index] * 3, b = indices[index + 1] * 3, c = indices[index + 2] * 3;
    const points: [Point2, Point2, Point2] = [[positions[a], positions[a + other]], [positions[b], positions[b + other]], [positions[c], positions[c + other]]];
    const depths: [number, number, number] = [positions[a + axis], positions[b + axis], positions[c + axis]];
    result.push({ points, depths,
      bounds: [Math.min(points[0][0], points[1][0], points[2][0]), Math.min(points[0][1], points[1][1], points[2][1]),
        Math.max(points[0][0], points[1][0], points[2][0]), Math.max(points[0][1], points[1][1], points[2][1])],
      determinant: cross2(points[0], points[1], points[2]), minDepth: Math.min(...depths), maxDepth: Math.max(...depths) });
  }
  return result;
}

function cross2(a: Point2, b: Point2, p: Point2): number {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}
function projectedBoxesOverlap(a: ProjectedBox, b: ProjectedBox): boolean {
  return a[0] <= b[2] + PROJECTED_EPSILON_M && b[0] <= a[2] + PROJECTED_EPSILON_M
    && a[1] <= b[3] + PROJECTED_EPSILON_M && b[1] <= a[3] + PROJECTED_EPSILON_M;
}

// NEW: the grid bounds broad-phase cost for the actual 27,000-triangle mannequin.
// Every intersecting projected box appears in the same or neighboring boundary cell.
class ProjectedSurface {
  triangles: ProjectedTriangle[] = [];
  private cells = new Map<string, number[]>();
  private broadTriangles: number[] = [];
  add(triangles: ProjectedTriangle[]): void {
    for (const triangle of triangles) {
      const index = this.triangles.length;
      this.triangles.push(triangle);
      if (!this.cellsFor(triangle.bounds, (key) => {
        const existing = this.cells.get(key);
        if (existing) existing.push(index); else this.cells.set(key, [index]);
      })) this.broadTriangles.push(index);
    }
  }
  query(bounds: ProjectedBox): number[] {
    const found = new Set<number>();
    const consider = (index: number) => { if (projectedBoxesOverlap(bounds, this.triangles[index].bounds)) found.add(index); };
    if (!this.cellsFor(bounds, (key) => {
      for (const index of this.cells.get(key) ?? []) consider(index);
    })) {
      for (let index = 0; index < this.triangles.length; index++) consider(index);
    } else for (const index of this.broadTriangles) consider(index);
    return [...found];
  }
  private cellsFor(bounds: ProjectedBox, visit: (key: string) => void): boolean {
    const minX = Math.floor((bounds[0] - PROJECTED_EPSILON_M) / GRID_CELL_M), maxX = Math.floor((bounds[2] + PROJECTED_EPSILON_M) / GRID_CELL_M);
    const minY = Math.floor((bounds[1] - PROJECTED_EPSILON_M) / GRID_CELL_M), maxY = Math.floor((bounds[3] + PROJECTED_EPSILON_M) / GRID_CELL_M);
    // Extremely large imported triangles use a bounded broad list, never millions of grid cells.
    if ((maxX - minX + 1) * (maxY - minY + 1) > 4096) return false;
    for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) visit(`${x}:${y}`);
    return true;
  }
}

function overlapPolygon(first: ProjectedTriangle, second: ProjectedTriangle): Point2[] {
  let polygon: Point2[] = [...first.points];
  const sign = second.determinant >= 0 ? 1 : -1;
  for (let edge = 0; edge < 3 && polygon.length; edge++) {
    const a = second.points[edge], b = second.points[(edge + 1) % 3];
    const tolerance = PROJECTED_EPSILON_M * Math.max(PROJECTED_EPSILON_M, Math.hypot(b[0] - a[0], b[1] - a[1]));
    const output: Point2[] = [];
    let previous = polygon[polygon.length - 1], previousSide = cross2(a, b, previous) * sign;
    for (const point of polygon) {
      const currentSide = cross2(a, b, point) * sign;
      const previousInside = previousSide >= -tolerance, currentInside = currentSide >= -tolerance;
      if (previousInside !== currentInside) {
        const denominator = previousSide - currentSide;
        if (Math.abs(denominator) > 0) {
          const fraction = Math.max(0, Math.min(1, previousSide / denominator));
          output.push([previous[0] + fraction * (point[0] - previous[0]), previous[1] + fraction * (point[1] - previous[1])]);
        }
      }
      if (currentInside) output.push(point);
      previous = point; previousSide = currentSide;
    }
    polygon = output;
  }
  return polygon;
}

function depthAt(triangle: ProjectedTriangle, point: Point2): number {
  const a = triangle.points[0], b = triangle.points[1], c = triangle.points[2];
  const u = ((point[0] - a[0]) * (c[1] - a[1]) - (point[1] - a[1]) * (c[0] - a[0])) / triangle.determinant;
  const v = ((b[0] - a[0]) * (point[1] - a[1]) - (b[1] - a[1]) * (point[0] - a[0])) / triangle.determinant;
  return triangle.depths[0] + u * (triangle.depths[1] - triangle.depths[0]) + v * (triangle.depths[2] - triangle.depths[0]);
}

function requiredTranslation(triangles: ProjectedTriangle[], obstacles: ProjectedSurface, direction: 1 | -1): number {
  let required = 0;
  for (const triangle of triangles) {
    for (const index of obstacles.query(triangle.bounds)) {
      const obstacle = obstacles.triangles[index];
      const conservative = direction > 0 ? obstacle.maxDepth - triangle.minDepth : triangle.maxDepth - obstacle.minDepth;
      if (conservative + INITIAL_CLEARANCE_M <= required) continue;
      // An edge-on projection represents a real vertical surface, not an empty one.
      // Its projected box and full depth interval conservatively retain that surface.
      if (Math.abs(triangle.determinant) < 1e-12 || Math.abs(obstacle.determinant) < 1e-12) {
        required = Math.max(required, conservative + INITIAL_CLEARANCE_M);
        continue;
      }
      const polygon = overlapPolygon(triangle, obstacle);
      for (const point of polygon) {
        const gap = direction * (depthAt(obstacle, point) - depthAt(triangle, point));
        // Bounded interpolation also protects nearly edge-on projections from numerical excursions.
        required = Math.max(required, Math.min(conservative, gap) + INITIAL_CLEARANCE_M);
      }
    }
  }
  return Math.max(0, required);
}

function pieceBounds(positions: number[], meta: ClothPieceMeta): PieceBounds {
  const bounds: PieceBounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (let local = 0; local < meta.vertexCount; local++) {
    const index = (meta.startVertex + local) * 3;
    bounds.minX = Math.min(bounds.minX, positions[index]); bounds.maxX = Math.max(bounds.maxX, positions[index]);
    bounds.minY = Math.min(bounds.minY, positions[index + 1]); bounds.maxY = Math.max(bounds.maxY, positions[index + 1]);
    bounds.minZ = Math.min(bounds.minZ, positions[index + 2]); bounds.maxZ = Math.max(bounds.maxZ, positions[index + 2]);
  }
  return bounds;
}

function prepareInitialArrangement(positions: number[], metas: ClothPieceMeta[], bodyPositions: number[], bodyTriangles: number[]): string[] {
  let bodyHeight = 0;
  for (let index = 1; index < bodyPositions.length; index += 3) bodyHeight = Math.max(bodyHeight, bodyPositions[index]);
  const panels = metas.map((meta) => {
    const bounds = pieceBounds(positions, meta);
    // NEW: only a narrow panel already bridging the front and back near the shoulders
    // is lifted over the body. A skirt or ordinary upright panel retains its height.
    const shoulderBridge = bounds.minZ < -0.02 && bounds.maxZ > 0.02
      && bounds.minY > bodyHeight * 0.65 && bounds.maxZ - bounds.minZ > bounds.maxY - bounds.minY
      && bounds.maxX - bounds.minX < Math.min(0.10, (bounds.maxZ - bounds.minZ) * 0.6);
    return { meta, shoulderBridge, indices: meta.indices.map((index) => meta.startVertex + index) };
  }).sort((a, b) => Number(a.shoulderBridge) - Number(b.shoulderBridge));
  const depthSurface = new ProjectedSurface();
  depthSurface.add(projectTriangles(bodyPositions, bodyTriangles, 2));
  // Most garments contain only upright panels; build the second index only for a shoulder bridge.
  const heightSurface = panels.some((panel) => panel.shoulderBridge) ? new ProjectedSurface() : null;
  if (heightSurface) heightSurface.add(projectTriangles(bodyPositions, bodyTriangles, 1));
  const moved = new Set<string>();
  for (const { meta, shoulderBridge, indices } of panels) {
    // NEW (sleeves): a limb piece is already wrapped clear of its arm; moving it along Z would
    // carry it off the arm. It is cleared radially when it is mapped (clothMesh.ts).
    if (meta.limb || meta.leg) continue;
    const axis: ClearanceAxis = shoulderBridge ? 1 : 2, direction: 1 | -1 = shoulderBridge || meta.side === 'front' ? 1 : -1;
    const amount = requiredTranslation(projectTriangles(positions, indices, axis), axis === 2 ? depthSurface : heightSurface!, direction);
    if (amount > 1e-7) {
      for (let local = 0; local < meta.vertexCount; local++) positions[(meta.startVertex + local) * 3 + axis] += direction * amount;
      moved.add(meta.pieceId);
    }
    depthSurface.add(projectTriangles(positions, indices, 2));
    if (heightSurface) heightSurface.add(projectTriangles(positions, indices, 1));
  }
  return metas.filter((meta) => moved.has(meta.pieceId)).map((meta) => meta.pieceId);
}

export function buildNedoScene(state: ClothSimulationState, body: THREE.BufferGeometry, fabric: FabricPreset, pieces: ReadonlyArray<Pick<PatternPiece, 'id' | 'grainDeg'>> = []): { scene: NedoScene; separatedPieceIds: string[] } {
  const positions = Array.from(state.positions), rest = new Array<number>(positions.length).fill(0), triangles: number[] = [];
  for (const meta of state.pieceMetas) {
    // NEW: material coordinates come directly from the actual mesh, before 3D arrangement.
    // Older external states can still supply UVs; current production states use metres directly.
    const material = (meta as ClothPieceMeta & { materialPositions?: Float32Array }).materialPositions;
    for (let local = 0; local < meta.vertexCount; local++) {
      const index = (meta.startVertex + local) * 3;
      rest[index] = material ? material[local * 3] : meta.localUvs[local * 2] * 0.42;
      rest[index + 1] = material ? material[local * 3 + 1] : meta.localUvs[local * 2 + 1] * 0.42;
      rest[index + 2] = material ? material[local * 3 + 2] : 0;
    }
    for (const index of meta.indices) triangles.push(meta.startVertex + index);
  }
  const bodyAttribute = body.getAttribute('position'), bodyIndex = body.getIndex();
  if (!bodyAttribute || !bodyIndex) throw new Error('The mannequin mesh is not ready for NeDO.');
  const bodyPositions: number[] = [], bodyTriangles: number[] = [];
  for (let vertex = 0; vertex < bodyAttribute.count; vertex++) bodyPositions.push(bodyAttribute.getX(vertex), bodyAttribute.getY(vertex), bodyAttribute.getZ(vertex));
  for (let index = 0; index < bodyIndex.count; index++) bodyTriangles.push(bodyIndex.getX(index));
  // NEW: NeDO collides with a slightly rounded copy of the mannequin; the arrangement clears that copy.
  // UPDATED (trousers): a garment with trouser legs also gets room between the thighs (collision copy only).
  const legs = state.pieceMetas.some((meta) => meta.leg);
  applyBodyCollisionProxy(body, bodyPositions, bodyTriangles, state.quality, { legs });
  // NEW: only initial world coordinates move. Triangle topology, physical cut dimensions,
  // local pattern coordinates and the editable 2D project remain exactly as supplied.
  const separatedPieceIds = prepareInitialArrangement(positions, state.pieceMetas, bodyPositions, bodyTriangles);
  // The collision floor is an upward-facing two-triangle surface in the same body query.
  const floor = bodyAttribute.count;
  bodyPositions.push(-3, 0, -3, -3, 0, 3, 3, 0, 3, 3, 0, -3);
  bodyTriangles.push(floor, floor + 1, floor + 2, floor, floor + 2, floor + 3);
  const controls = nedoControls(state, fabric, pieces);
  // Pins follow their panel's initial preparation, including shallow layer separation.
  controls.pinTargets = controls.pins.flatMap((vertex) => positions.slice(vertex * 3, vertex * 3 + 3));
  const scene: NedoScene = { protocol: 1, rest, positions, triangles,
    stitches: state.stitchPairs.flatMap(({ a, b }) => [a, b, b]), stitchRatios: state.stitchPairs.map(() => 0),
    pins: controls.pins, pinTargets: controls.pinTargets, fabric: controls.fabric, windStrength: controls.windStrength,
    assemblyAnchors: Array.from(state.assemblyAnchors, (value, vertex) => value ? vertex : -1).filter((vertex) => vertex >= 0),
    assemblyHold: Array.from(state.assemblyHold, (value, vertex) => value ? vertex : -1).filter((vertex) => vertex >= 0),
    body: { positions: bodyPositions, triangles: bodyTriangles }, quality: state.quality,
    pieces: state.pieceMetas.map(({ pieceId, startVertex, vertexCount }) => ({ id: pieceId, startVertex, vertexCount })),
    ...(legs ? { drapeFrictionSlip: TROUSERS_DRAPE_FRICTION_SLIP } : {}) };
  return { scene, separatedPieceIds };
}

export function applyNedoFrame(state: ClothSimulationState, frame: NedoFrame): void {
  state.positions.set(frame.positions);
  state.simTime = frame.time; state.maxVelocity = frame.maxVelocity; state.settled = frame.settled; state.sewingFraction = frame.sewingFraction;
}
