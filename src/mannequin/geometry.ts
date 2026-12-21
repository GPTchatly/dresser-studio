import * as THREE from 'three';
import type { BodyMeasurements, BodySettings } from '../types/mannequin';
import { sanitizeBodySettings } from '../types/mannequin';
import type { PoseType } from '../types/garment';
import { assetsForBody, type MannequinAssets } from './assets';
import { sampleBodySections, TAU, type RadialSection } from './sections';

const BASE_CROTCH = 0.7711537;
const BASE_SHOULDER_WIDTH = 0.3718682;
const RING_HEIGHTS = { hipsCm: 0.84, waistCm: 1.08, underbustCm: 1.17, bustCm: 1.23 } as const;
type RingName = keyof typeof RING_HEIGHTS;
const RING_NAMES = Object.keys(RING_HEIGHTS) as RingName[];

export interface BodyMeasurementGuide {
  id: RingName;
  label: string;
  color: string;
  points: THREE.Vector3[];
  circumferenceCm: number;
}

export interface MannequinMetadata {
  landmarks: Record<string, THREE.Vector3>;
  armWeights: Float32Array;
  limbWeights: ReadonlyMap<string, Float32Array>;
  measurements: BodyMeasurements;
  rings: Map<RingName, RadialSection>;
  model: 'female' | 'male';
  height: number;
  crotch: number;
  pose: PoseType;
  /** NEW (trousers): how far each leg was turned out at the hip for trousers (radians); 0 when not opened. */
  legsOpened: number;
}

/** NEW (trousers): options that depend on the garment, not the body settings. */
export interface MannequinGeometryOptions {
  /** The garment has trouser legs: open the legs at the hip if the inner thighs leave the cloth too little room. */
  openLegs?: boolean;
}

// The source meshes are bilaterally symmetric. Average paired vertices
// after extended fitting to prevent small numerical left/right differences from
// growing into asymmetric joint locations or contact surfaces.
const mirroredVertices = new WeakMap<MannequinAssets, Int32Array>();
function keepBodySymmetric(positions: Float32Array, assets: MannequinAssets): void {
  let pairs = mirroredVertices.get(assets);
  if (!pairs) {
    const source = assets.positions, index = new Map<string, number>();
    const key = (i: number, sign = 1) => [Math.round(source[3 * i] * sign * 1e5), Math.round(source[3 * i + 1] * 1e5), Math.round(source[3 * i + 2] * 1e5)].join(',');
    for (let i = 0; i < source.length / 3; i++) index.set(key(i), i);
    pairs = Int32Array.from({ length: source.length / 3 }, (_, i) => index.get(key(i, -1)) ?? -1);
    mirroredVertices.set(assets, pairs);
  }
  for (let i = 0; i < pairs.length; i++) {
    const j = pairs[i];
    if (j < 0 || j < i || pairs[j] !== i) continue;
    const x = (positions[3 * i] - positions[3 * j]) / 2;
    const y = (positions[3 * i + 1] + positions[3 * j + 1]) / 2;
    const z = (positions[3 * i + 2] + positions[3 * j + 2]) / 2;
    positions.set([x, y, z], 3 * i);
    positions.set([-x, y, z], 3 * j);
  }
}

// NEW: private metadata avoids leaking large solver arrays into GLB extras.
const metadata = new WeakMap<THREE.BufferGeometry, MannequinMetadata>();
const clamp = (number: number, min: number, max: number) => Math.max(min, Math.min(max, number));
const smooth = (fraction: number) => { const t = clamp(fraction, 0, 1); return t * t * (3 - 2 * t); };

function addTarget(positions: Float32Array, assets: MannequinAssets, name: string, value: number): void {
  if (Math.abs(value) < 1e-5) return;
  const morph = assets.morphs.get(name);
  if (!morph) return;
  for (let i = 0; i < morph.indices.length; i++) {
    const vertex = morph.indices[i] * 3;
    positions[vertex] += morph.deltas[i * 3] * value;
    positions[vertex + 1] += morph.deltas[i * 3 + 1] * value;
    positions[vertex + 2] += morph.deltas[i * 3 + 2] * value;
  }
}

function signedTarget(positions: Float32Array, assets: MannequinAssets, negative: string, positive: string, value: number): void {
  addTarget(positions, assets, value < 0 ? negative : positive, Math.abs(clamp(value, -1, 1)));
}

function profileAt(y: number, points: readonly [number, number][]): number {
  if (y <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    if (y <= points[i][0]) {
      const [ay, av] = points[i - 1], [by, bv] = points[i];
      return av + (bv - av) * smooth((y - ay) / (by - ay));
    }
  }
  return points[points.length - 1][1];
}

function scaleTorso(positions: Float32Array, armWeights: Float32Array, profile: readonly [number, number][]): void {
  for (let i = 0; i < armWeights.length; i++) {
    const factor = 1 + (profileAt(positions[i * 3 + 1], profile) - 1) * (1 - armWeights[i]);
    positions[i * 3] *= factor;
    positions[i * 3 + 2] *= factor;
  }
}

function transformLength(y: number, height: number, inseam: number, crotch: number): number {
  if (y <= crotch) return y * inseam / crotch;
  return inseam + (y - crotch) * (height - inseam) / (1.68 - crotch);
}

function limbCircumference(
  positions: Float32Array, indices: Uint16Array, weights: Float32Array,
  start: THREE.Vector3, end: THREE.Vector3,
): number {
  const direction = end.clone().sub(start).normalize();
  const tangent = new THREE.Vector3(0, 0, 1).cross(direction).normalize();
  const bitangent = direction.clone().cross(tangent).normalize();
  const center = start.clone().lerp(end, 0.48);
  const local = new Float32Array(positions.length);
  const exclusions = new Float32Array(weights.length);
  for (let i = 0; i < weights.length; i++) {
    const dx = positions[i * 3] - center.x, dy = positions[i * 3 + 1] - center.y, dz = positions[i * 3 + 2] - center.z;
    local[i * 3] = dx * tangent.x + dy * tangent.y + dz * tangent.z;
    local[i * 3 + 1] = dx * direction.x + dy * direction.y + dz * direction.z;
    local[i * 3 + 2] = dx * bitangent.x + dy * bitangent.y + dz * bitangent.z;
    exclusions[i] = 1 - weights[i];
  }
  return sampleBodySections(local, indices, [0], exclusions, 80)[0].circumference;
}

function resizeLimb(
  positions: Float32Array, indices: Uint16Array, weights: Float32Array,
  start: THREE.Vector3, end: THREE.Vector3, targetMetres: number, extended = false, measuredOverride?: number,
): void {
  const measured = measuredOverride ?? limbCircumference(positions, indices, weights, start, end);
  if (measured < 0.05) return;
  const scale = clamp(targetMetres / measured, extended ? 0.30 : 0.55, extended ? 3.8 : 1.9);
  const axis = end.clone().sub(start).normalize();
  for (let i = 0; i < weights.length; i++) {
    const weight = weights[i];
    if (weight < 0.0001) continue;
    const x = positions[i * 3] - start.x, y = positions[i * 3 + 1] - start.y, z = positions[i * 3 + 2] - start.z;
    const along = x * axis.x + y * axis.y + z * axis.z;
    const strength = (scale - 1) * weight;
    positions[i * 3] += (x - along * axis.x) * strength;
    positions[i * 3 + 1] += (y - along * axis.y) * strength;
    positions[i * 3 + 2] += (z - along * axis.z) * strength;
  }
}

/** Apply both sides from the same symmetric surface, keeping the joint at
 * the narrow end of each tape unchanged. This matters at very large girths. */
function refitPairedLimb(
  positions: Float32Array, assets: MannequinAssets, landmarks: Record<string, THREE.Vector3>,
  limb: 'upperArm' | 'thigh', startJoint: 'shoulder' | 'hip', endJoint: 'elbow' | 'knee',
  targetMetres: number, hipRingY: number,
): void {
  const sides = (['L', 'R'] as const).map(side => {
    const start = landmarks[startJoint + '.' + side], end = landmarks[endJoint + '.' + side];
    const weights = assets.weights.get(limb + '.' + side);
    if (!weights) return null;
    const axis = end.clone().sub(start), lengthSquared = axis.lengthSq();
    const tapeY = start.y + (end.y - start.y) * 0.48;
    const taperEnd = hipRingY - 0.025;
    const taperLength = Math.max(0.03, taperEnd - tapeY - 0.03);
    const tapered = weights.map((weight, i) => {
      const along = ((positions[i * 3] - start.x) * axis.x + (positions[i * 3 + 1] - start.y) * axis.y + (positions[i * 3 + 2] - start.z) * axis.z) / lengthSquared;
      const endWeight = smooth((0.93 - along) / 0.24);
      const hipWeight = limb === 'thigh' ? smooth((taperEnd - positions[i * 3 + 1]) / taperLength) : 1;
      return weight * endWeight * hipWeight;
    });
    return { start, end, weights, tapered };
  });
  const [left, right] = sides;
  if (!left || !right) return;
  for (let pass = 0; pass < 3; pass++) {
    const measured = sides.reduce((sum, side) => sum + limbCircumference(positions, assets.indices, side!.weights, side!.start, side!.end), 0) / 2;
    const leftPositions = positions.slice(), rightPositions = positions.slice();
    resizeLimb(leftPositions, assets.indices, left.tapered, left.start, left.end, targetMetres, true, measured);
    resizeLimb(rightPositions, assets.indices, right.tapered, right.start, right.end, targetMetres, true, measured);
    for (let i = 0; i < positions.length; i++) positions[i] = leftPositions[i] + rightPositions[i] - positions[i];
  }
}

// NEW (size check): a hanging arm keeps its pose angle only while it clears the torso. A wide torso swallowed the upper
// arm below the armpit (Relaxed pose: 1.2 cm at size 40, 6.4 cm at 54; A-pose: 1.3 cm at 54), trapping cloth between
// the two. Each arm opens at the shoulder in 0.01 rad steps until it is 2 mm clear, up to horizontal for broad bodies.
// The armpit fold
// itself (within 13 cm of the shoulder joint) is where arm and torso meet by design and is not checked. An arm
// already clear is left exactly as it was.
const ARM_CLEARANCE = 0.002, ARMPIT_FOLD = 0.13, ARM_OPENING_LIMIT = 0.35, A_POSE_ANGLE = 0.70;
function clearArms(
  positions: Float32Array, indices: ArrayLike<number>, armWeights: Float32Array,
  sides: Record<'L' | 'R', Float32Array>, landmarks: Record<string, THREE.Vector3>, poseAngle: number, extended: boolean,
): void {
  const limit = Math.max(ARM_OPENING_LIMIT, (extended ? Math.PI / 2 : A_POSE_ANGLE) - poseAngle);
  for (const side of ['L', 'R'] as const) {
    const weights = sides[side], shoulder = landmarks[`shoulder.${side}`], sign = side === 'L' ? 1 : -1;
    const arm: number[] = [];
    let lowest = Infinity;
    for (let i = 0; i < weights.length; i++) {
      if (weights[i] < 0.9 || positions[i * 3 + 1] >= shoulder.y) continue;
      if (Math.hypot(positions[i * 3] - shoulder.x, positions[i * 3 + 1] - shoulder.y, positions[i * 3 + 2] - shoulder.z) < ARMPIT_FOLD) continue;
      arm.push(i); lowest = Math.min(lowest, positions[i * 3 + 1]);
    }
    if (!arm.length) continue;
    const heights: number[] = [];
    for (let y = Math.max(0, lowest - 0.01); y < shoulder.y; y += 0.01) heights.push(y);
    // The torso (and legs) without the arms; it does not move when an arm turns.
    const sections = sampleBodySections(positions, indices, heights, armWeights);
    const samples = sections[0]?.radii.length ?? 0;
    const depthAt = (angle: number): number => {
      const cos = Math.cos(sign * angle), sin = Math.sin(sign * angle);
      let deepest = -Infinity;
      for (const i of arm) {
        const w = weights[i], dx = positions[i * 3] - shoulder.x, dy = positions[i * 3 + 1] - shoulder.y;
        const x = positions[i * 3] + (shoulder.x + dx * cos - dy * sin - positions[i * 3]) * w;
        const y = positions[i * 3 + 1] + (shoulder.y + dx * sin + dy * cos - positions[i * 3 + 1]) * w;
        const z = positions[i * 3 + 2];
        const section = sections[Math.round((y - heights[0]) / 0.01)];
        if (!section || section.circumference <= 0) continue;
        const k = Math.round(((Math.atan2(z, x) + TAU) % TAU) / TAU * samples) % samples;
        deepest = Math.max(deepest, section.radii[k] - Math.hypot(x, z));
      }
      return deepest;
    };
    if (depthAt(0) <= 0.001) continue;
    let angle = 0.01;
    while (angle < limit && depthAt(angle) > -ARM_CLEARANCE) angle += 0.01;
    if (extended) angle = Math.min(angle, limit);
    const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), sign * angle);
    rotateWeighted(positions, weights, shoulder, rotation);
    for (const joint of ['elbow', 'wrist']) landmarks[`${joint}.${side}`].sub(shoulder).applyQuaternion(rotation).add(shoulder);
  }
}

/**
 * NEW (trousers): the height (metres) of the body's crotch: scanning down from `startY` in 1 mm steps, the last height
 * at which a horizontal slice of the body (arms left out) is one closed loop. Below it the slice is two loops, one round
 * each leg, even where large thighs overlap each other (a slice through them still crosses the body's middle).
 */
export function meshCrotchY(positions: ArrayLike<number>, triangles: ArrayLike<number>, armWeights: ArrayLike<number>, startY: number): number {
  const loops = (y: number): number => {
    const parent = new Map<number, number>();
    const find = (key: number): number => { let root = key; while (parent.get(root) !== root) root = parent.get(root)!; parent.set(key, root); return root; };
    const add = (key: number) => { if (!parent.has(key)) parent.set(key, key); };
    for (let t = 0; t < triangles.length; t += 3) {
      const a = triangles[t], b = triangles[t + 1], c = triangles[t + 2];
      if (armWeights[a] > 0.5 || armWeights[b] > 0.5 || armWeights[c] > 0.5) continue;
      const ya = positions[a * 3 + 1] - y, yb = positions[b * 3 + 1] - y, yc = positions[c * 3 + 1] - y;
      if ((ya > 0 && yb > 0 && yc > 0) || (ya <= 0 && yb <= 0 && yc <= 0)) continue;
      // The two edges the slice crosses, as keys of their vertex pairs; a shared edge joins two triangles' pieces.
      const crossed: number[] = [];
      for (const [u, v, yu, yv] of [[a, b, ya, yb], [b, c, yb, yc], [c, a, yc, ya]]) if ((yu > 0) !== (yv > 0)) crossed.push(Math.min(u, v) * 1048576 + Math.max(u, v));
      if (crossed.length !== 2) continue;
      add(crossed[0]); add(crossed[1]);
      const ra = find(crossed[0]), rb = find(crossed[1]); if (ra !== rb) parent.set(ra, rb);
    }
    const sizes = new Map<number, number>();
    for (const key of parent.keys()) { const root = find(key); sizes.set(root, (sizes.get(root) ?? 0) + 1); }
    // Tiny loops (a fold of the mesh) are not legs.
    return [...sizes.values()].filter((size) => size >= 12).length;
  };
  let y = startY;
  while (y > 0.3 && loops(y) < 2) y -= 0.001;
  return y + 0.001;
}

// NEW (trousers, D2): two layers of trouser cloth need room between the thighs. With trousers, a body whose inner thighs
// (from 15 to 100 mm under the crotch; the groin fold above that is where the legs meet by design) are closer than
// LEG_ROOM turns both legs out at the hip, about the forward axis, in 0.005 rad steps, at most 6° each, until they are
// that far apart; the collision relief (src/physics/bodyProxy.ts) adds the rest. Each foot turns back by the same angle
// about its ankle, so the sole stays flat, and the body is lowered onto the floor again. A body that already has the room
// is left exactly as it was. Returns the angle (radians) and how far the body was lowered (metres).
// LEG_ROOM is 4 mm (the plan proposed 8): the relief moves each inner thigh r - 0.5 mm, so 4 mm leaves the 2r + 1.5 mm
// that two layers of cloth need between the thighs, and 1.5 mm to spare.
export const LEG_ROOM = 0.004;
const LEG_STEP = 0.005, LEG_OPENING_LIMIT = 6 * Math.PI / 180, GROIN_FOLD = 0.015, THIGH_CHECK = 0.1;
function clearLegs(
  positions: Float32Array, indices: ArrayLike<number>, armWeights: Float32Array,
  legs: Record<'L' | 'R', Float32Array>, feet: Record<'L' | 'R', Float32Array>, landmarks: Record<string, THREE.Vector3>,
): { angle: number; drop: number } {
  const hipL = landmarks['hip.L'], hipR = landmarks['hip.R'];
  if (!hipL || !hipR) return { angle: 0, drop: 0 };
  const crotch = meshCrotchY(positions, indices, armWeights, Math.min(hipL.y, hipR.y));
  const top = crotch - GROIN_FOLD, bottom = crotch - THIGH_CHECK;
  // The thigh triangles of the band (a little wider, as turning moves them).
  const band: number[] = [], involved = new Set<number>();
  for (let t = 0; t < indices.length; t += 3) {
    const ids = [indices[t], indices[t + 1], indices[t + 2]];
    if (ids.some((id) => armWeights[id] > 0.5)) continue;
    const ys = ids.map((id) => positions[id * 3 + 1]);
    if (Math.max(...ys) < bottom - 0.02 || Math.min(...ys) > top + 0.02) continue;
    band.push(...ids); for (const id of ids) involved.add(id);
  }
  const ids = [...involved], moved = new Map<number, [number, number, number]>();
  const turn = (angle: number) => {
    for (const id of ids) {
      let x = positions[id * 3], y = positions[id * 3 + 1];
      for (const [side, hip, sign] of [['L', hipL, 1], ['R', hipR, -1]] as const) {
        const w = legs[side][id]; if (w < 0.0001) continue;
        const cos = Math.cos(sign * angle), sin = Math.sin(sign * angle), dx = x - hip.x, dy = y - hip.y;
        x += (hip.x + dx * cos - dy * sin - x) * w; y += (hip.y + dx * sin + dy * cos - y) * w;
      }
      moved.set(id, [x, y, positions[id * 3 + 2]]);
    }
  };
  const gapAt = (angle: number): number => {
    turn(angle);
    let gap = Infinity;
    for (let h = top; h >= bottom - 1e-9; h -= 0.005) {
      let left = Infinity, right = -Infinity;
      for (let t = 0; t < band.length; t += 3) {
        const tri = [band[t], band[t + 1], band[t + 2]];
        for (let k = 0; k < 3; k++) {
          const u = tri[k], v = tri[(k + 1) % 3], pu = moved.get(u)!, pv = moved.get(v)!;
          if ((pu[1] > h) === (pv[1] > h)) continue;
          const f = (h - pu[1]) / (pv[1] - pu[1]), x = pu[0] + f * (pv[0] - pu[0]);
          const side = (legs.L[u] - legs.R[u]) + f * ((legs.L[v] - legs.R[v]) - (legs.L[u] - legs.R[u]));
          if (side > 0.1) left = Math.min(left, x); else if (side < -0.1) right = Math.max(right, x);
        }
      }
      if (Number.isFinite(left) && Number.isFinite(right)) gap = Math.min(gap, left - right);
    }
    return gap;
  };
  if (gapAt(0) >= LEG_ROOM) return { angle: 0, drop: 0 };
  let angle = LEG_STEP;
  while (angle < LEG_OPENING_LIMIT - 1e-9 && gapAt(angle) < LEG_ROOM) angle += LEG_STEP;
  angle = Math.min(angle, LEG_OPENING_LIMIT);
  let lowest = Infinity; for (let i = 1; i < positions.length; i += 3) lowest = Math.min(lowest, positions[i]);
  for (const [side, sign] of [['L', 1], ['R', -1]] as const) {
    const hip = landmarks[`hip.${side}`], rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), sign * angle);
    rotateWeighted(positions, legs[side], hip, rotation);
    for (const joint of ['knee', 'ankle']) landmarks[`${joint}.${side}`]?.sub(hip).applyQuaternion(rotation).add(hip);
    // The foot turns back about its (moved) ankle, so its sole stays flat.
    const ankle = landmarks[`ankle.${side}`];
    if (ankle) rotateWeighted(positions, feet[side], ankle, rotation.clone().invert());
  }
  let after = Infinity; for (let i = 1; i < positions.length; i += 3) after = Math.min(after, positions[i]);
  const drop = after - lowest;
  for (let i = 1; i < positions.length; i += 3) positions[i] -= drop;
  for (const point of Object.values(landmarks)) point.y -= drop;
  return { angle, drop };
}

function rotateWeighted(
  positions: Float32Array, weights: Float32Array, pivot: THREE.Vector3, rotation: THREE.Quaternion,
): void {
  const point = new THREE.Vector3();
  for (let i = 0; i < weights.length; i++) {
    const weight = weights[i];
    if (weight < 0.0001) continue;
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    point.set(x, y, z).sub(pivot).applyQuaternion(rotation).add(pivot);
    positions[i * 3] = x + (point.x - x) * weight;
    positions[i * 3 + 1] = y + (point.y - y) * weight;
    positions[i * 3 + 2] = z + (point.z - z) * weight;
  }
}

function fitBust(
  positions: Float32Array, assets: MannequinAssets, settings: BodySettings, armWeights: Float32Array,
  cupAmount: number, expectedBustY: number, underbustY: number, extended: boolean,
): number {
  const count = positions.length / 3, { measurements, breasts } = settings;
  // NEW: all authored breast form targets are applied after ribcage fitting so
  // their local shape is preserved. Refine size only along the weighted breast
  // surface, rather than squeezing the whole torso at a horizontal plane.
  signedTarget(positions, assets, 'mincup-averagefirmness', 'maxcup-averagefirmness', cupAmount);
  signedTarget(positions, assets, 'breast-volume-vert-down', 'breast-volume-vert-up', breasts.fullness);
  signedTarget(positions, assets, 'breast-point-decr', 'breast-point-incr', breasts.projection);
  signedTarget(positions, assets, 'breast-trans-down', 'breast-trans-up', breasts.lift);
  signedTarget(positions, assets, 'breast-dist-decr', 'breast-dist-incr', breasts.spacing);
  signedTarget(positions, assets, 'averagecup-minfirmness', 'averagecup-maxfirmness', (breasts.firmness - 0.5) * 2);
  const breastLeft = assets.weights.get('breast.L') ?? new Float32Array(count);
  const breastRight = assets.weights.get('breast.R') ?? new Float32Array(count);
  const beforeBustFit = positions.slice();
  const bustScan = Array.from({ length: 19 }, (_, i) => Math.max(1.12, expectedBustY - 0.045) + i * 0.005);
  let minimum = -0.85, maximum = 3.5, achievedBustY = expectedBustY, applied = 0;
  for (let iteration = 0; iteration < 12; iteration++) {
    const strength = (minimum + maximum) / 2;
    applied = strength;
    for (let i = 0; i < count; i++) {
      const breastWeight = Math.min(1, breastLeft[i] + breastRight[i]);
      positions[i * 3 + 2] = beforeBustFit[i * 3 + 2] + breastWeight * Math.max(0, beforeBustFit[i * 3 + 2] - 0.055) * strength;
    }
    const candidates = sampleBodySections(positions, assets.indices, bustScan, armWeights);
    let fullest = candidates[0];
    for (const section of candidates) if (section.circumference > fullest.circumference) fullest = section;
    achievedBustY = fullest.y;
    if (fullest.circumference * 100 < measurements.bustCm) minimum = strength; else maximum = strength;
  }
  // UPDATED (chest fit): the breast surface is never pushed back. A negative strength sank the breasts into the chest
  // whenever the bust is under about 14 cm over the underbust (size 34: 2.6 cm behind the breastbone). Such a ribcage
  // is wider than the bust even with the breasts at their smallest authored shape, so the breasts keep that shape and
  // the chest is narrowed around the bust line, as the ribcage fit does: breasts and ribcage together, the underbust
  // unchanged. A body that needs no push back is left exactly as before.
  if (applied < 0) positions.set(beforeBustFit);
  for (let pass = 0; (extended || applied < 0) && pass < (extended ? 5 : 4); pass++) {
    const candidates = sampleBodySections(positions, assets.indices, bustScan, armWeights);
    let fullest = candidates[0];
    for (const section of candidates) if (section.circumference > fullest.circumference) fullest = section;
    achievedBustY = fullest.y;
    const scale = measurements.bustCm / (fullest.circumference * 100);
    if (fullest.y <= underbustY || (extended ? Math.abs(scale - 1) < (applied < 0 ? 0.0005 : 0.005) : scale > 0.9995)) break;
    const profile: [number, number][] = [[0, 1], [underbustY, 1], [fullest.y, scale], [1.34, 1], [1.68, 1]];
    scaleTorso(positions, armWeights, profile);
  }
  return achievedBustY;
}

// The male rest mesh has widely spread legs. When the feet come under the
// pelvis the upper inner thighs overlap. Taper the inside of each thigh
// below the crotch, stopping above the thigh tape. Skin and NeDO share it.
function fitInnerThighs(positions: Float32Array, inseam: number, left: Float32Array, right: Float32Array, clearance: number): void {
  for (let i = 0; i < left.length; i++) {
    const below = (inseam - positions[3 * i + 1]) / inseam;
    if (below <= 0 || below >= 0.25) continue;
    const inside = smooth((0.055 - Math.abs(positions[3 * i])) / 0.04);
    const taper = smooth(below / 0.025) * smooth((0.25 - below) / 0.12);
    positions[3 * i] += clearance * clamp(2 * (left[i] - right[i]), -1, 1) * inside * taper;
  }
}

export function createMannequinGeometry(
  bundle: MannequinAssets, candidate: BodySettings, pose: PoseType = 'A-pose', options: MannequinGeometryOptions = {},
): THREE.BufferGeometry {
  const settings = sanitizeBodySettings(candidate);
  const male = settings.model === 'male';
  const assets = assetsForBody(bundle, settings.model);
  const baseCrotch = male ? 0.814 : BASE_CROTCH;
  const measurements = settings.measurements;
  const breasts = settings.breasts;
  // Preserve the established fits for the original measurement range.
  const extended = measurements.heightCm < 145 || measurements.heightCm > 195
    || measurements.bustCm < 70 || measurements.bustCm > 140
    || measurements.underbustCm < 60 || measurements.underbustCm > 120
    || measurements.waistCm < 55 || measurements.waistCm > 135
    || measurements.hipsCm < 75 || measurements.hipsCm > 150
    || measurements.shoulderWidthCm < 30 || measurements.shoulderWidthCm > 48
    || measurements.inseamCm < 62 || measurements.inseamCm > 94
    || measurements.upperArmCm < 20 || measurements.upperArmCm > 48
    || measurements.thighCm < 38 || measurements.thighCm > 85;
  const positions = assets.positions.slice();
  const count = positions.length / 3;
  const leftArm = assets.weights.get('arm.L') ?? new Float32Array(count);
  const rightArm = assets.weights.get('arm.R') ?? new Float32Array(count);
  const armWeights = new Float32Array(count);
  for (let i = 0; i < count; i++) armWeights[i] = Math.min(1, leftArm[i] + rightArm[i]);

  // NEW: artist-authored local morphs preserve the original connected topology.
  // Breast size is a bust/underbust difference, never a misleading universal cup letter.
  const difference = measurements.bustCm - measurements.underbustCm;
  const cup = difference >= 15 ? (difference - 15) / 22 : (difference - 15) / 15;
  const cupAmount = extended ? clamp(cup, -1, 1.7) : cup;
  if (!male) {
    signedTarget(positions, assets, 'measure-underbust-circ-decr', 'measure-underbust-circ-incr', (measurements.underbustCm - 74) / 35);
    signedTarget(positions, assets, 'measure-waist-circ-decr', 'measure-waist-circ-incr', (measurements.waistCm - 69) / 45);
    signedTarget(positions, assets, 'measure-hips-circ-decr', 'measure-hips-circ-incr', (measurements.hipsCm - 103) / 45);
  }

  const landmarks: Record<string, THREE.Vector3> = {};
  for (const [name, point] of Object.entries(assets.landmarks)) landmarks[name] = point.clone();

  // NEW: change shoulder breadth while moving each weighted arm with its shoulder.
  const shoulderScale = measurements.shoulderWidthCm / 100 / (male ? 0.4135 : BASE_SHOULDER_WIDTH);
  const shoulderShift = assets.landmarks['shoulder.L'].x * (shoulderScale - 1);
  const shoulderProfile: [number, number][] = [[0, 1], [1.12, 1], [male ? 1.345 : 1.334, shoulderScale], [1.43, 1], [1.68, 1]];
  for (let i = 0; i < count; i++) {
    const arm = armWeights[i];
    positions[i * 3] *= 1 + (profileAt(positions[i * 3 + 1], shoulderProfile) - 1) * (1 - arm);
    positions[i * 3] += (leftArm[i] - rightArm[i]) * shoulderShift;
  }
  for (const side of ['L', 'R']) {
    for (const joint of ['shoulder', 'elbow', 'wrist']) landmarks[`${joint}.${side}`].x += (side === 'L' ? 1 : -1) * shoulderShift;
    const upperArm = assets.weights.get(`upperArm.${side}`);
    const thigh = assets.weights.get(`thigh.${side}`);
    if (!extended && upperArm) resizeLimb(positions, assets.indices, upperArm, landmarks[`shoulder.${side}`], landmarks[`elbow.${side}`], measurements.upperArmCm / 100, extended);
    if (!extended && thigh) resizeLimb(positions, assets.indices, thigh, landmarks[`hip.${side}`], landmarks[`knee.${side}`], measurements.thighCm / 100, extended);
  }

  // NEW: calibrate the actual mesh sections, preserving bust shape and the user's
  // requested circumferences. A few correction passes account for blended vertices.
  // The ribcage is fitted before breast targets. Scaling a lowered breast by a
  // fixed underbust plane would pinch it into folds, particularly for large busts.
  const expectedBustY = 1.23 - Math.max(0, cupAmount) * 0.035 + breasts.lift * 0.025;
  const underbustY = Math.max(1.105, Math.min(1.17, expectedBustY - 0.065 - Math.max(0, cupAmount) * 0.03));
  // The male target has its own waist, lower rib and pectoral levels. Fit the
  // whole chest to the tape measurements without applying any cup morphs.
  const heights = male ? [0.86, 1.055, 1.17, 1.265] : [RING_HEIGHTS.hipsCm, RING_HEIGHTS.waistCm, underbustY, RING_HEIGHTS.bustCm];
  const ribcageTargets = male ? measurements : { ...measurements, bustCm: measurements.underbustCm + 14 };
  for (let iteration = 0; iteration < 3; iteration++) {
    const sections = sampleBodySections(positions, assets.indices, heights, armWeights);
    const scales = sections.map((section, index) => section.circumference > 0.1
      ? clamp(ribcageTargets[RING_NAMES[index]] / 100 / section.circumference, extended ? 0.35 : 0.6, extended ? 2.6 : 1.5) : 1);
    const profile: [number, number][] = [
      [0, 1], [0.60, 1], [0.74, scales[0]], [heights[0], scales[0]],
      [heights[1], scales[1]], [heights[2], scales[2]], [heights[3], scales[3]],
      [1.34, 1], [1.68, 1],
    ];
    scaleTorso(positions, armWeights, profile);
    // Hip joints follow their surrounding torso; arm landmarks stay at the unchanged shoulders.
    for (const side of ['L', 'R']) {
      const hip = landmarks[`hip.${side}`];
      const factor = profileAt(hip.y, profile);
      hip.x *= factor;
      hip.z *= factor;
    }
  }

  if (!male) heights[3] = fitBust(positions, assets, settings, armWeights, cupAmount, expectedBustY, underbustY, extended);

  const height = measurements.heightCm / 100;
  const inseam = measurements.inseamCm / 100;
  for (let i = 0; i < count; i++) positions[i * 3 + 1] = transformLength(positions[i * 3 + 1], height, inseam, baseCrotch);
  for (const point of Object.values(landmarks)) point.y = transformLength(point.y, height, inseam, baseCrotch);

  // Wide or very narrow bodies change the limb axes when their torso and height
  // are fitted. Refit the limb tapes on those final axes before posing.
  if (extended || (settings.size && Number(settings.size) < 34)) {
    const hipRingY = transformLength(heights[0], height, inseam, baseCrotch);
    refitPairedLimb(positions, assets, landmarks, 'upperArm', 'shoulder', 'elbow', measurements.upperArmCm / 100, hipRingY);
    refitPairedLimb(positions, assets, landmarks, 'thigh', 'hip', 'knee', measurements.thighCm / 100, hipRingY);
  }

  // NEW: apply source skin weights for continuous A, T and relaxed shoulder poses.
  const poseAngle = pose === 'T-pose' ? Math.PI / 2 : pose === 'Relaxed' ? 0.20 : A_POSE_ANGLE;
  for (const side of ['L', 'R']) {
    const shoulder = landmarks[`shoulder.${side}`], elbow = landmarks[`elbow.${side}`], wrist = landmarks[`wrist.${side}`];
    const sign = side === 'L' ? 1 : -1;
    if (pose === 'T-pose') {
      const forearm = assets.weights.get(`forearm.${side}`);
      const straighten = new THREE.Quaternion().setFromUnitVectors(wrist.clone().sub(elbow).normalize(), elbow.clone().sub(shoulder).normalize());
      if (forearm) rotateWeighted(positions, forearm, elbow, straighten);
      wrist.sub(elbow).applyQuaternion(straighten).add(elbow);
    }
    const currentAngle = Math.atan2(Math.abs(elbow.x - shoulder.x), shoulder.y - elbow.y);
    const desiredAngle = poseAngle;
    const rotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), sign * (desiredAngle - currentAngle));
    rotateWeighted(positions, side === 'L' ? leftArm : rightArm, shoulder, rotation);
    elbow.sub(shoulder).applyQuaternion(rotation).add(shoulder);
    wrist.sub(shoulder).applyQuaternion(rotation).add(shoulder);
  }
  // Rotating the shoulders also moves the pectoral vertices. Refit the tape
  // at chest level, tapering to zero at the lower ribs and shoulders.
  const finalHeights = heights.map((y) => transformLength(y, height, inseam, baseCrotch));
  if (male) {
    const chestY = finalHeights[3];
    for (let pass = 0; pass < 3; pass++) {
      const [chest] = sampleBodySections(positions, assets.indices, [chestY], armWeights);
      if (chest.circumference < 0.1 || Math.abs(chest.circumference * 100 - measurements.bustCm) < 0.3) break;
      const scale = clamp(measurements.bustCm / (100 * chest.circumference), extended ? 0.60 : 0.85, extended ? 1.70 : 1.15);
      const profile: [number, number][] = [[finalHeights[2], 1], [chestY, scale], [landmarks['shoulder.L'].y, 1]];
      scaleTorso(positions, armWeights, profile);
    }
  }
  if (pose !== 'T-pose') clearArms(positions, assets.indices, armWeights, { L: leftArm, R: rightArm }, landmarks, poseAngle, extended);
  // NEW (trousers): only for a garment with trouser legs, and only as far as the thighs need. The body's measurements
  // are those of the body before (girths don't change; the rings move down with it). Without trousers the body is
  // built exactly as before.
  const legL = assets.weights.get('leg.L'), legR = assets.weights.get('leg.R'), footL = assets.weights.get('foot.L'), footR = assets.weights.get('foot.R');
  const thighClearance = Math.max(male ? 0.009 : 0, extended && measurements.thighCm > 72 ? Math.min(0.035, (measurements.thighCm - 72) * 0.0012) : 0);
  if (thighClearance && legL && legR) fitInnerThighs(positions, inseam, legL, legR, thighClearance);
  const unopened = options.openLegs ? positions.slice() : positions;
  const opening = options.openLegs && legL && legR && footL && footR
    ? clearLegs(positions, assets.indices, armWeights, { L: legL, R: legR }, { L: footL, R: footR }, landmarks) : { angle: 0, drop: 0 };
  const legsOpened = opening.angle;

  if (extended) keepBodySymmetric(positions, assets);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(assets.indices.slice(), 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  geometry.name = male ? 'MakeHuman_CC0_Adult_Male' : 'MakeHuman_CC0_Adult_Female';
  geometry.userData = { model: settings.model ?? 'female', source: 'MakeHuman Community', license: 'CC0-1.0', sourceCommit: assets.sourceCommit, units: 'metres' };
  const measuredSections = sampleBodySections(opening.angle ? unopened : positions, assets.indices, finalHeights, armWeights);
  const rings = new Map<RingName, RadialSection>();
  const actual = { ...measurements };
  measuredSections.forEach((section, index) => {
    rings.set(RING_NAMES[index], opening.drop ? { ...section, y: section.y - opening.drop } : section);
    actual[RING_NAMES[index]] = section.circumference * 100;
  });
  metadata.set(geometry, { model: settings.model ?? 'female', landmarks, armWeights, limbWeights: assets.weights, measurements: actual, rings, height, crotch: inseam, pose, legsOpened });
  return geometry;
}

export function getMannequinMetadata(geometry: THREE.BufferGeometry): MannequinMetadata {
  const result = metadata.get(geometry);
  if (!result) throw new Error('Create the mannequin geometry before requesting its body measurements or collider.');
  return result;
}

/** Wider bodies need space between the limbs during locomotion as well as in the fitting pose. */
export function mannequinMotionClearance(geometry: THREE.BufferGeometry): { footWidth: number; armAngle: number } | undefined {
  const info = metadata.get(geometry);
  if (!info) return undefined;
  const { measurements: m, landmarks, pose } = info;
  const thickThigh = Math.max(0, m.thighCm - 72);
  const footWidth = thickThigh > 0 ? Math.min(0.24, 0.062 + thickThigh * 0.008) : 0;
  const broadTorso = Math.max(0, (m.bustCm - 140) / 80, (m.underbustCm - 120) / 90, (m.waistCm - 135) / 85, (m.hipsCm - 150) / 90, (m.upperArmCm - 48) / 32);
  if (broadTorso <= 0) return { footWidth, armAngle: 0 };
  const upper = landmarks['elbow.L'].clone().sub(landmarks['shoulder.L']);
  const posedAngle = Math.atan2(Math.abs(upper.x), -upper.y);
  const estimate = Math.min(1.48, 0.36 + broadTorso * 1.15);
  return { footWidth, armAngle: Math.max(estimate, pose !== 'T-pose' && posedAngle > A_POSE_ANGLE + 0.01 ? posedAngle : 0) };
}

export function measureMannequin(geometry: THREE.BufferGeometry): BodyMeasurements {
  return { ...getMannequinMetadata(geometry).measurements };
}

export function getBodyMeasurementGuides(geometry: THREE.BufferGeometry): BodyMeasurementGuide[] {
  const info = getMannequinMetadata(geometry);
  const descriptors: Record<RingName, { label: string; color: string }> = {
    bustCm: { label: info.model === 'male' ? 'Chest' : 'Bust', color: '#f0b480' }, underbustCm: { label: info.model === 'male' ? 'Lower chest' : 'Underbust', color: '#9b8bea' },
    waistCm: { label: 'Waist', color: '#77d5bc' }, hipsCm: { label: 'Hips', color: '#81b8eb' },
  };
  return RING_NAMES.map((id) => {
    const section = info.rings.get(id)!;
    const points: THREE.Vector3[] = [];
    for (let i = 0; i <= section.radii.length; i++) {
      const theta = (i % section.radii.length) / section.radii.length * TAU;
      const radius = section.radii[i % section.radii.length] + 0.0025;
      points.push(new THREE.Vector3(Math.cos(theta) * radius, section.y, Math.sin(theta) * radius));
    }
    return { id, ...descriptors[id], points, circumferenceCm: section.circumference * 100 };
  });
}
