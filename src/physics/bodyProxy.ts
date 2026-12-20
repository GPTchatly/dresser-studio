// NEW: collision-only rounding of the mannequin's breast form for NeDO.
// NeDO's body contact is one-sided: cloth vertices are pushed off body triangles,
// but a sharp body apex can still pass between cloth vertices. A cloth triangle
// spans one grid step, so the collision surface is made a little fuller and
// rounder than the visible body at that scale. The visible mannequin and every
// measurement remain unchanged; only the body copy sent to NeDO is adjusted.
import type * as THREE from 'three';
import { getMannequinMetadata, meshCrotchY } from '../mannequin/geometry';
import type { SimulationQuality } from './clothMesh';

// Same spacing Viewport3D uses to mesh the cloth at each quality.
const CLOTH_GRID_STEP_M: Record<SimulationQuality, number> = { preview: 0.036, balanced: 0.026, precise: 0.018 };
const DOME_RADIUS_M = 0.2;      // curvature of the cap that replaces the apex
const DOME_BLEND_M = 0.03;      // distance over which the cap blends back to the body
const DOME_MARGIN_M = 0.0015;
const MAX_LIFT_M = 0.015;
const INFLATE_FRACTION = 0.18;  // breast surface moves out by this fraction of the cloth grid step
const FORWARD_FACING = 0.5;     // only surfaces facing forward (normal z) are capped
const ARM_WEIGHT_LIMIT = 0.05;
const MAX_DEPTH_BELOW_TIP_M = 0.06;

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));
const smooth = (value: number) => { const t = clamp01(value); return t * t * (3 - 2 * t); };

function areaWeightedNormals(positions: number[], triangles: number[], vertexCount: number): Float64Array {
  const normals = new Float64Array(vertexCount * 3);
  for (let index = 0; index < triangles.length; index += 3) {
    const a = triangles[index] * 3, b = triangles[index + 1] * 3, c = triangles[index + 2] * 3;
    const abx = positions[b] - positions[a], aby = positions[b + 1] - positions[a + 1], abz = positions[b + 2] - positions[a + 2];
    const acx = positions[c] - positions[a], acy = positions[c + 1] - positions[a + 1], acz = positions[c + 2] - positions[a + 2];
    const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    for (const vertex of [a, b, c]) { normals[vertex] += nx; normals[vertex + 1] += ny; normals[vertex + 2] += nz; }
  }
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const length = Math.max(1e-12, Math.hypot(normals[vertex * 3], normals[vertex * 3 + 1], normals[vertex * 3 + 2]));
    normals[vertex * 3] /= length; normals[vertex * 3 + 1] /= length; normals[vertex * 3 + 2] /= length;
  }
  return normals;
}

// NEW (trousers): NeDO's body contact radius by quality (backend/nedo_engine.py). Two layers of cloth between the
// thighs need 2 radii plus the cloth's own 1.5 mm contact; the thighs of most sizes are closer than that just below the crotch.
export const BODY_CONTACT_RADIUS_M: Record<SimulationQuality, number> = { preview: 0.008, balanced: 0.0065, precise: 0.005 };
/** Inner-thigh vertices closer than this to the body's middle are moved by the full relief (2 radii, 1.5 mm cloth contact, 1 mm margin, halved). */
const reliefFull = (radius: number) => (2 * radius + 0.0025) / 2;
const RELIEF_FADE_M = 0.03;      // the relief fades out over this distance from the middle
const RELIEF_RAMP_M = 0.006;     // and over this height below the crotch
const RELIEF_UNDER_RADIUS_M = 0.0005;
const ARM_RELIEF_LIMIT = 0.5;

const crotchCache = new WeakMap<THREE.BufferGeometry, number>();
/** NEW (trousers): the body's crotch height (metres), once per mannequin geometry. */
export function bodyCrotchY(body: THREE.BufferGeometry): number {
  const cached = crotchCache.get(body); if (cached !== undefined) return cached;
  const metadata = getMannequinMetadata(body), positions = body.getAttribute('position').array, index = body.getIndex()!.array;
  const hip = Math.min(metadata.landmarks['hip.L']?.y ?? metadata.crotch + 0.1, metadata.landmarks['hip.R']?.y ?? metadata.crotch + 0.1);
  const y = meshCrotchY(positions, index, metadata.armWeights, Math.max(hip, metadata.crotch + 0.06));
  crotchCache.set(body, y); return y;
}

/**
 * NEW (trousers): collision-only room between the thighs. Below the crotch, inner-thigh vertices near the body's middle
 * move away from it (towards their own leg) by the contact radius less 0.5 mm, fading out over 3 cm from the middle and
 * over 6 mm below the crotch. Cloth resting there then lies on the visible skin instead of being held a contact radius
 * off it, so two layers fit where the thighs are close. Only the copy NeDO collides with changes.
 */
export function relieveThighs(positions: number[] | Float32Array, crotchY: number, armWeights: ArrayLike<number>, quality: SimulationQuality, legs?: LegWeights): void {
  const radius = BODY_CONTACT_RADIUS_M[quality] ?? BODY_CONTACT_RADIUS_M.balanced;
  const amount = radius - RELIEF_UNDER_RADIUS_M, full = reliefFull(radius);
  for (let vertex = 0; vertex < positions.length / 3; vertex++) {
    const index = vertex * 3, y = positions[index + 1];
    if (y >= crotchY || armWeights[vertex] > ARM_RELIEF_LIMIT) continue;
    // Each vertex moves towards its own leg's side: by its skin weights, so a thigh that overlaps the other (the widest
    // sizes) still moves the right way; by its side of the middle without weights.
    const x = positions[index], side = legs ? (legs.L[vertex] >= legs.R[vertex] ? 1 : -1) : (x >= 0 ? 1 : -1), distance = side * x;
    if (distance >= full + RELIEF_FADE_M) continue;
    const shift = amount * (1 - smooth((distance - full) / RELIEF_FADE_M)) * smooth((crotchY - y) / RELIEF_RAMP_M);
    positions[index] = x + side * shift;
  }
}
/** NEW (trousers): each whole leg's skin weights (the asset's leg.L and leg.R maps). */
export interface LegWeights { L: ArrayLike<number>; R: ArrayLike<number> }
/** The body's leg weights, when its asset has them. */
export function legWeightsOf(body: THREE.BufferGeometry): LegWeights | undefined {
  const weights = getMannequinMetadata(body).limbWeights, L = weights.get('leg.L'), R = weights.get('leg.R');
  return L && R ? { L, R } : undefined;
}
/** NEW (trousers walk): the lowest thigh vertices NeDO's per-step relief may move (metres; the shins never meet). */
export const LEG_RELIEF_LOW_M = 0.25;
/**
 * NEW (trousers walk): each leg's thigh vertices for begin_motion's `legRelief`, from LEG_RELIEF_LOW_M up to 6 mm under
 * the crotch (where the static relief's ramp starts). In every step of a motion NeDO moves those that come within two
 * contact radii and 1.5 mm of the other thigh apart, on the collision copy only. Undefined without leg weights.
 */
export function legReliefVertices(body: THREE.BufferGeometry): { left: number[]; right: number[] } | undefined {
  const legs = legWeightsOf(body); if (!legs) return undefined;
  const top = bodyCrotchY(body) - RELIEF_RAMP_M, positions = body.getAttribute('position').array;
  const left: number[] = [], right: number[] = [];
  for (let vertex = 0; vertex < positions.length / 3; vertex++) {
    const y = positions[vertex * 3 + 1];
    if (y > top || y < LEG_RELIEF_LOW_M) continue;
    if (legs.L[vertex] > 0.5) left.push(vertex); else if (legs.R[vertex] > 0.5) right.push(vertex);
  }
  return left.length && right.length ? { left, right } : undefined;
}

/**
 * Adjusts body collision positions in place. Bodies without mannequin skin weights are left unchanged.
 * UPDATED (trousers): `legs` (a garment with trouser legs) adds the thigh relief; without it the copy is exactly as before.
 */
export function applyBodyCollisionProxy(body: THREE.BufferGeometry, positions: number[], triangles: number[], quality: SimulationQuality, options: { legs?: boolean } = {}): void {
  let weights: ReadonlyMap<string, Float32Array>;
  try { weights = getMannequinMetadata(body).limbWeights; } catch { return; }
  const vertexCount = positions.length / 3;
  const grid = CLOTH_GRID_STEP_M[quality] ?? CLOTH_GRID_STEP_M.balanced;
  const original = positions.slice();
  const normals = areaWeightedNormals(original, triangles, vertexCount);
  const arms = new Float64Array(vertexCount);
  for (const name of ['arm.L', 'arm.R', 'upperArm.L', 'upperArm.R']) {
    const weight = weights.get(name);
    if (weight && weight.length === vertexCount) for (let vertex = 0; vertex < vertexCount; vertex++) arms[vertex] += weight[vertex];
  }
  const capInner = 1.2 * grid, capOuter = capInner + DOME_BLEND_M;
  const capHeight = grid * grid / (2 * DOME_RADIUS_M) + DOME_MARGIN_M;
  for (const side of ['L', 'R']) {
    const breast = weights.get(`breast.${side}`);
    if (!breast || breast.length !== vertexCount) continue;
    let tip = -1;
    for (let vertex = 0; vertex < vertexCount; vertex++) {
      if (breast[vertex] > 0.5 && (tip < 0 || original[vertex * 3 + 2] > original[tip * 3 + 2])) tip = vertex;
    }
    if (tip < 0) continue;
    const tipX = original[tip * 3], tipY = original[tip * 3 + 1], tipZ = original[tip * 3 + 2];
    for (let vertex = 0; vertex < vertexCount; vertex++) {
      const index = vertex * 3;
      const height = original[index + 2] - tipZ;
      const radius = Math.hypot(original[index] - tipX, original[index + 1] - tipY);
      const facing = normals[index + 2];
      // The apex region is raised to a broad cap through the tip, so no cloth triangle can straddle a point.
      if (radius < capOuter && height > -MAX_DEPTH_BELOW_TIP_M && arms[vertex] < ARM_WEIGHT_LIMIT && facing > FORWARD_FACING) {
        const cap = capHeight - radius * radius / (2 * DOME_RADIUS_M);
        const blend = smooth((capOuter - radius) / (capOuter - capInner));
        positions[index + 2] += Math.min(Math.max(0, cap - height), MAX_LIFT_M) * blend * clamp01((facing - FORWARD_FACING) / 0.3);
      }
      // The whole breast form is slightly fuller, covering the side walls the forward cap does not reach.
      const inflate = INFLATE_FRACTION * grid * clamp01(breast[vertex] / 0.5);
      if (inflate > 0) {
        positions[index] += normals[index] * inflate;
        positions[index + 1] += normals[index + 1] * inflate;
        positions[index + 2] += normals[index + 2] * inflate;
      }
    }
  }
  if (options.legs && vertexCount === body.getAttribute('position').count) relieveThighs(positions, bodyCrotchY(body), getMannequinMetadata(body).armWeights, quality, legWeightsOf(body));
}
