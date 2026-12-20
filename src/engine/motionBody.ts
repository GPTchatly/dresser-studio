// ONLINE: the walking body between two steps, ported from the local engine's motion recording
// (backend/nedo_engine.py): begin_motion's floor, _motion_body, _skinned, _leg_relief, _relieve_legs,
// _leg_relief_amounts, _leg_relief_normals, _gaps_to and _update_air_drag. It is kept free of the GPU so it can be
// tested on its own; the sim worker's session (session.ts) hands each step's body to the library's mesh collider
// (patch P8). The Python works in float32 tensors; this works in float64 and stores float32, which differs by
// rounding only.
import { AIR_DENSITY, AIR_DRAG_COEFFICIENT, BODY_CONTACT_RADIUS, CLOTH_CONTACT_RADIUS } from './drape';
import type { Quality } from './materials';
import { SceneValidationError } from './validation';
import type { ValidMotion } from './validation';

/** The cloth is recorded every MOTION_RECORD_STEPS fixed steps: 30 frames per simulated second. */
export const MOTION_RECORD_STEPS = 10;
/**
 * One request records at most this many steps. The local engine records 150; the browser records fewer, so the
 * page can show the walk while it is still being recorded, and a cancel is answered within a fraction of a second.
 */
export const MOTION_STEPS_PER_REQUEST = 30;
/** The floor grows to cover the whole path, this far (m) beyond it, so a long walk cannot leave it. */
export const MOTION_FLOOR_MARGIN = 3.0;
/** The first pose must be the pose the garment was draped on (m); a jump there would hit the cloth. */
export const MOTION_START_TOLERANCE = 0.001;
/** Leg relief (trousers): see LEG_RELIEF_* in backend/nedo_engine.py. */
export const LEG_RELIEF_PASSES = 3;
export const LEG_RELIEF_MARGIN = 0.003;
export const LEG_RELIEF_MAX = 0.03;
export const LEG_RELIEF_RAMP_STEPS = 60;
export const LEG_RELIEF_EVERY = 10;
export const LEG_RELIEF_CANDIDATES = 8;
/**
 * ONLINE (review of Stage 4), the browser's own bound: each relief pass compares every thigh vertex with every
 * triangle of the other leg (about 5.5 ns a pair here), every 10 steps. A relief with more pairs than this is
 * refused, so a crafted request cannot hold the worker for minutes; the mannequin's has under a million.
 */
export const MAX_LEG_RELIEF_PAIRS = 20_000_000;
/**
 * ONLINE (Stage 4, your choice of 2026-12-15): while the body moves (its pose changes within a recorded batch), the
 * solver runs WALK_ITERATIONS iterations a step instead of its quality's count; while it holds still, it runs the
 * full count, which keeps a resting drape free of shimmer. In the CUDA walk tests of 2026-12-08 on the cleaned
 * dress mesh, 10 iterations matched 20 on every figure; 5 broke down. In the browser too, the dress's walk at 10 stays
 * as close to the full count's as two walks at the full count are to each other (scripts/check-walk.mjs, part B).
 */
export const WALK_ITERATIONS = 10;
/**
 * ONLINE (Stage 4): a walk with leg relief (a garment round the legs) runs this many while the body moves, never more
 * than the quality's count. At 10, the size 40 trousers' walk strayed from the full count's further than two full-count
 * walks stray from each other in three comparisons of four (the loose legs trail behind); at these counts it stayed
 * within that every time (scripts/check-walk.mjs, part C).
 */
export const WALK_ITERATIONS_LEGS: Record<Quality, number> = { preview: 15, balanced: 15, precise: 20 };
/**
 * ONLINE (Stage 4): the hidden lead-in ends when the cloth has come to rest. A stretch of at least LEAD_IN_MIN_STEPS
 * steps in which the body holds one pose is where the garment settles before playback; once no cloth vertex has
 * moved more than LEAD_IN_REST_TOLERANCE (m) for LEAD_IN_REST_STEPS steps there, the recording skips to the end of
 * the stretch, repeating the resting cloth for the steps it skips.
 */
export const LEAD_IN_MIN_STEPS = 90;
export const LEAD_IN_REST_STEPS = 60;
export const LEAD_IN_REST_TOLERANCE = 0.001;

/** The body and the floor of the draped scene, as the session holds them. */
export interface SceneBody { positions: Float32Array; triangles: Uint32Array }

/** The number of skinned body vertices, or null when the body has no floor quad (its last four vertices, level). */
export function skinnedCount(body: Float32Array): number | null {
  const skinned = body.length / 3 - 4;
  if (skinned < 1) return null;
  const y = body[3 * skinned + 1];
  for (let row = 0; row < 4; row++) if (Math.abs(body[3 * (skinned + row) + 1] - y) > 1e-6) return null;
  return skinned;
}

/** begin_motion's floor: the draped floor, grown to cover the path of the body's centre under every bone, every 30 steps. */
export function motionFloor(motion: ValidMotion, bind: Float32Array, floorRows: Float32Array): Float32Array {
  const count = bind.length / 3;
  let cx = 0, cy = 0, cz = 0;
  for (let v = 0; v < count; v++) { cx += bind[3 * v]; cy += bind[3 * v + 1]; cz += bind[3 * v + 2]; }
  cx /= count; cy /= count; cz /= count;
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  const matrices = motion.matrices, perStep = motion.boneCount * 12;
  for (let step = 0; step <= motion.steps; step += 30) {
    for (let bone = 0; bone < motion.boneCount; bone++) {
      const m = step * perStep + bone * 12;
      for (let axis = 0; axis < 3; axis++) {
        const value = matrices[m + 4 * axis] * cx + matrices[m + 4 * axis + 1] * cy + matrices[m + 4 * axis + 2] * cz + matrices[m + 4 * axis + 3];
        if (value < low[axis]) low[axis] = value;
        if (value > high[axis]) high[axis] = value;
      }
    }
  }
  for (let axis = 0; axis < 3; axis++) {
    let floorLow = Infinity, floorHigh = -Infinity;
    for (let row = 0; row < 4; row++) { floorLow = Math.min(floorLow, floorRows[3 * row + axis]); floorHigh = Math.max(floorHigh, floorRows[3 * row + axis]); }
    low[axis] = Math.min(low[axis] - MOTION_FLOOR_MARGIN, floorLow);
    high[axis] = Math.max(high[axis] + MOTION_FLOOR_MARGIN, floorHigh);
  }
  const y = floorRows[1];
  return Float32Array.of(low[0], y, low[2], low[0], y, high[2], high[0], y, high[2], high[0], y, low[2]);
}

/** _skinned: linear blend skinning of the draped body at a fixed step, into `out` (skinned vertices only). */
export function skinBody(motion: ValidMotion, bind: Float32Array, step: number, out: Float32Array): void {
  const { matrices, skinIndices, skinWeights } = motion, base = step * motion.boneCount * 12, count = bind.length / 3;
  for (let v = 0; v < count; v++) {
    const x = bind[3 * v], y = bind[3 * v + 1], z = bind[3 * v + 2];
    let sx = 0, sy = 0, sz = 0;
    for (let k = 0; k < 4; k++) {
      const w = skinWeights[4 * v + k];
      if (w === 0) continue;
      const m = base + skinIndices[4 * v + k] * 12;
      sx += w * (matrices[m] * x + matrices[m + 1] * y + matrices[m + 2] * z + matrices[m + 3]);
      sy += w * (matrices[m + 4] * x + matrices[m + 5] * y + matrices[m + 6] * z + matrices[m + 7]);
      sz += w * (matrices[m + 8] * x + matrices[m + 9] * y + matrices[m + 10] * z + matrices[m + 11]);
    }
    out[3 * v] = sx; out[3 * v + 1] = sy; out[3 * v + 2] = sz;
  }
}

/** _gaps_to for one point: its signed distance to the nearest of `count` triangles (corner ids in `near`, from `points`). */
export function gapTo(px: number, py: number, pz: number, points: ArrayLike<number>, near: ArrayLike<number>, offset: number, count: number): number {
  let best = Infinity, bestPlane = 0;
  for (let k = 0; k < count; k++) {
    const a = 3 * near[offset + 3 * k], b = 3 * near[offset + 3 * k + 1], c = 3 * near[offset + 3 * k + 2];
    const ax = points[a], ay = points[a + 1], az = points[a + 2];
    const abx = points[b] - ax, aby = points[b + 1] - ay, abz = points[b + 2] - az;
    const acx = points[c] - ax, acy = points[c + 1] - ay, acz = points[c + 2] - az;
    const apx = px - ax, apy = py - ay, apz = pz - az;
    const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
    const plane = (apx * nx + apy * ny + apz * nz) / Math.max(Math.hypot(nx, ny, nz), 1e-12);
    const d00 = abx * abx + aby * aby + abz * abz, d01 = abx * acx + aby * acy + abz * acz, d11 = acx * acx + acy * acy + acz * acz;
    const d20 = apx * abx + apy * aby + apz * abz, d21 = apx * acx + apy * acy + apz * acz;
    const denominator = Math.max(d00 * d11 - d01 * d01, 1e-20);
    const v = (d11 * d20 - d01 * d21) / denominator, w = (d00 * d21 - d01 * d20) / denominator;
    let distance: number;
    if (v >= 0 && w >= 0 && v + w <= 1) distance = Math.abs(plane);
    else {
      const segment = (sx: number, sy: number, sz: number, ex: number, ey: number, ez: number) => {
        const lx = ex - sx, ly = ey - sy, lz = ez - sz;
        const t = Math.min(1, Math.max(0, ((px - sx) * lx + (py - sy) * ly + (pz - sz) * lz) / Math.max(lx * lx + ly * ly + lz * lz, 1e-20)));
        return Math.hypot(px - sx - t * lx, py - sy - t * ly, pz - sz - t * lz);
      };
      const bx = points[b], by = points[b + 1], bz = points[b + 2], cx = points[c], cy = points[c + 1], cz = points[c + 2];
      distance = Math.min(segment(ax, ay, az, bx, by, bz), segment(bx, by, bz, cx, cy, cz), segment(cx, cy, cz, ax, ay, az));
    }
    if (distance < best) { best = distance; bestPlane = plane; }
  }
  return best * (bestPlane === 0 ? 1 : Math.sign(bestPlane));
}

/** _leg_relief: each leg's thigh vertices and the body triangles that touch them, and the room the cloth needs between them. */
export class LegRelief {
  readonly vertices: Uint32Array;
  /** Corner ids of the left leg's triangles, then the right leg's (a triangle touching both is in both). */
  readonly faces: Uint32Array;
  readonly leftCount: number;
  readonly leftFaceCount: number;
  readonly room: number;
  private readonly slot: Int32Array;
  private readonly cache = new Map<number, Float64Array>();

  /**
   * `skinned`: the body's skinned vertices (the floor's follow). ONLINE (review of Stage 4), the browser's own
   * refusals (422, before the World changes): a thigh triangle with a floor corner, which the relief, working on the
   * skinned body alone, cannot move; and more than MAX_LEG_RELIEF_PAIRS pairs.
   */
  constructor(legs: { left: number[]; right: number[] }, bodyFaces: Uint32Array, bodyVertexCount: number, quality: Quality, skinned = bodyVertexCount) {
    const side = new Int8Array(bodyVertexCount);
    for (const v of legs.left) side[v] = 1;
    for (const v of legs.right) side[v] = 2;
    const left: number[] = [], right: number[] = [];
    for (let f = 0; f < bodyFaces.length; f += 3) {
      const corners = [side[bodyFaces[f]], side[bodyFaces[f + 1]], side[bodyFaces[f + 2]]];
      if (!corners.includes(1) && !corners.includes(2)) continue;
      if (bodyFaces[f] >= skinned || bodyFaces[f + 1] >= skinned || bodyFaces[f + 2] >= skinned) throw new SceneValidationError('legRelief names a thigh vertex that shares a triangle with the floor.');
      if (corners.includes(1)) left.push(bodyFaces[f], bodyFaces[f + 1], bodyFaces[f + 2]);
      if (corners.includes(2)) right.push(bodyFaces[f], bodyFaces[f + 1], bodyFaces[f + 2]);
    }
    const pairs = legs.left.length * (right.length / 3) + legs.right.length * (left.length / 3);
    if (pairs > MAX_LEG_RELIEF_PAIRS) throw new SceneValidationError(`legRelief compares ${pairs} thigh vertices and triangles of the other leg; at most ${MAX_LEG_RELIEF_PAIRS} are allowed.`);
    this.vertices = Uint32Array.from([...legs.left, ...legs.right]);
    this.faces = Uint32Array.from([...left, ...right]);
    this.leftCount = legs.left.length;
    this.leftFaceCount = left.length / 3;
    this.room = 2.0 * BODY_CONTACT_RADIUS[quality] + CLOTH_CONTACT_RADIUS;
    this.slot = new Int32Array(bodyVertexCount).fill(-1);
    this.vertices.forEach((vertex, at) => { this.slot[vertex] = at; });
  }

  /** _leg_relief_normals: each relief vertex's unit normal from the relief triangles, weighted by their area. */
  normals(positions: ArrayLike<number>): Float64Array {
    const out = new Float64Array(this.vertices.length * 3), faces = this.faces;
    for (let f = 0; f < faces.length; f += 3) {
      const a = 3 * faces[f], b = 3 * faces[f + 1], c = 3 * faces[f + 2];
      const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
      const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      for (let k = 0; k < 3; k++) {
        const at = this.slot[faces[f + k]];
        if (at < 0) continue;
        out[3 * at] += cx; out[3 * at + 1] += cy; out[3 * at + 2] += cz;
      }
    }
    for (let at = 0; at < this.vertices.length; at++) {
      const length = Math.max(Math.hypot(out[3 * at], out[3 * at + 1], out[3 * at + 2]), 1e-12);
      out[3 * at] /= length; out[3 * at + 1] /= length; out[3 * at + 2] /= length;
    }
    return out;
  }

  /** _leg_relief_amounts: each thigh vertex's inward move (m; left leg first) for a body. */
  amounts(positions: ArrayLike<number>): Float64Array {
    const vertices = this.vertices, faces = this.faces, count = vertices.length, faceCount = faces.length / 3, k = LEG_RELIEF_CANDIDATES;
    const units = this.normals(positions);
    const centres = new Float64Array(faceCount * 3);
    for (let f = 0; f < faceCount; f++) {
      for (let axis = 0; axis < 3; axis++) {
        centres[3 * f + axis] = (positions[3 * faces[3 * f] + axis] + positions[3 * faces[3 * f + 1] + axis] + positions[3 * faces[3 * f + 2] + axis]) / 3;
      }
    }
    // Each vertex's K nearest triangles of the other leg, by distance to their centres. (The local engine masks its
    // own leg's triangles with an infinite distance; on a body every thigh has far more than K triangles, so the K it
    // keeps are the other leg's, as here.) Only the other leg's range is visited, so the work is the pairs that the
    // constructor bounds (second review of Stage 4: skipping its own leg inside the loop cost every vertex every triangle).
    const near = new Uint32Array(count * k * 3), found = new Uint8Array(count), best = new Float64Array(k), bestFace = new Int32Array(k);
    for (let at = 0; at < count; at++) {
      const v = 3 * vertices[at], px = positions[v], py = positions[v + 1], pz = positions[v + 2];
      const left = at < this.leftCount;
      best.fill(Infinity); bestFace.fill(-1);
      for (let f = left ? this.leftFaceCount : 0, end = left ? faceCount : this.leftFaceCount; f < end; f++) {
        const dx = px - centres[3 * f], dy = py - centres[3 * f + 1], dz = pz - centres[3 * f + 2];
        const distance = dx * dx + dy * dy + dz * dz;
        if (!(distance < best[k - 1])) continue;
        let slot = k - 1;
        while (slot > 0 && distance < best[slot - 1]) { best[slot] = best[slot - 1]; bestFace[slot] = bestFace[slot - 1]; slot--; }
        best[slot] = distance; bestFace[slot] = f;
      }
      for (let j = 0; j < k && bestFace[j] >= 0; j++) {
        const f = bestFace[j];
        near[(at * k + j) * 3] = faces[3 * f]; near[(at * k + j) * 3 + 1] = faces[3 * f + 1]; near[(at * k + j) * 3 + 2] = faces[3 * f + 2];
        found[at] = j + 1;
      }
    }
    const moved = Float64Array.from(positions), total = new Float64Array(count), gaps = new Float64Array(count);
    for (let pass = 0; pass < LEG_RELIEF_PASSES; pass++) {
      for (let at = 0; at < count; at++) {
        const v = 3 * vertices[at];
        gaps[at] = gapTo(moved[v], moved[v + 1], moved[v + 2], moved, near, at * k * 3, found[at]);
      }
      for (let at = 0; at < count; at++) {
        const amount = Math.min(Math.max((this.room + LEG_RELIEF_MARGIN - gaps[at]) * 0.5, 0), LEG_RELIEF_MAX - total[at]);
        total[at] += amount;
        const v = 3 * vertices[at];
        moved[v] -= units[3 * at] * amount; moved[v + 1] -= units[3 * at + 1] * amount; moved[v + 2] -= units[3 * at + 2] * amount;
      }
    }
    return total;
  }

  /**
   * _relieve_legs: moves the thigh vertices of a skinned body (in place) by the amounts of the steps either side
   * that are multiples of LEG_RELIEF_EVERY, blended, eased in over LEG_RELIEF_RAMP_STEPS.
   */
  relieve(positions: Float32Array, step: number, steps: number, skinnedAt: (step: number) => Float32Array): void {
    const before = step - (step % LEG_RELIEF_EVERY), after = Math.min(before + LEG_RELIEF_EVERY, steps);
    for (const key of [...this.cache.keys()]) if (key < before) this.cache.delete(key);
    for (const key of [before, after]) if (!this.cache.has(key)) this.cache.set(key, this.amounts(key === step ? positions : skinnedAt(key)));
    const blend = after === before ? 0 : (step - before) / (after - before);
    const fraction = Math.min(1, step / LEG_RELIEF_RAMP_STEPS), ease = fraction * fraction * (3 - 2 * fraction);
    const first = this.cache.get(before)!, second = this.cache.get(after)!, units = this.normals(positions);
    for (let at = 0; at < this.vertices.length; at++) {
      const amount = first[at] * ((1 - blend) * ease) + second[at] * (blend * ease), v = 3 * this.vertices[at];
      positions[v] -= units[3 * at] * amount; positions[v + 1] -= units[3 * at + 1] * amount; positions[v + 2] -= units[3 * at + 2] * amount;
    }
  }

  /** Forgets the amounts worked out so far (a recording that skips ahead starts them again). */
  forget(): void { this.cache.clear(); }
}

/** The walking body of one recording: the skinned body, its leg relief and the grown floor, at any fixed step. */
export class MotionBody {
  readonly motion: ValidMotion;
  readonly steps: number;
  readonly skinned: number;
  readonly bind: Float32Array;
  readonly floor: Float32Array;
  readonly relief: LegRelief | null;

  constructor(motion: ValidMotion, body: SceneBody, skinned: number, quality: Quality) {
    this.motion = motion; this.steps = motion.steps; this.skinned = skinned;
    this.bind = body.positions.slice(0, 3 * skinned);
    this.floor = motionFloor(motion, this.bind, body.positions.slice(3 * skinned, 3 * skinned + 12));
    this.relief = motion.legRelief ? new LegRelief(motion.legRelief, body.triangles, body.positions.length / 3, quality, skinned) : null;
  }

  /** The skinned body alone at a step (no relief, no floor). */
  skinnedAt(step: number, out = new Float32Array(this.bind.length)): Float32Array {
    skinBody(this.motion, this.bind, step, out);
    return out;
  }

  /**
   * _motion_body: the collision body at a fixed step, into `out` (all body vertices): skinned, the thighs relieved
   * (after step 0), then the grown floor. Returns the mean of the skinned vertices, for the speed cap's frame.
   */
  at(step: number, out: Float32Array): [number, number, number] {
    const skinned = out.subarray(0, this.bind.length);
    skinBody(this.motion, this.bind, step, skinned);
    if (this.relief && step > 0) this.relief.relieve(skinned, step, this.steps, (key) => this.skinnedAt(key));
    out.set(this.floor, this.bind.length);
    let x = 0, y = 0, z = 0;
    for (let v = 0; v < this.skinned; v++) { x += skinned[3 * v]; y += skinned[3 * v + 1]; z += skinned[3 * v + 2]; }
    return [x / this.skinned, y / this.skinned, z / this.skinned];
  }

  /** Whether the body holds the same pose at two steps (every skinning matrix equal). */
  samePose(a: number, b: number): boolean {
    const size = this.motion.boneCount * 12, matrices = this.motion.matrices;
    for (let i = 0; i < size; i++) if (matrices[a * size + i] !== matrices[b * size + i]) return false;
    return true;
  }

  /**
   * The first stretch of at least LEAD_IN_MIN_STEPS steps in which the body holds one pose, as [first, last] step,
   * or null. The walk's is the standing before the first step, where the garment settles before playback.
   */
  stillStretch(): [number, number] | null {
    let start = 0;
    for (let step = 1; step <= this.steps + 1; step++) {
      if (step <= this.steps && this.samePose(step, start)) continue;
      if (step - 1 - start >= LEAD_IN_MIN_STEPS) return [start, step - 1];
      start = step;
    }
    return null;
  }

  /** Whether another recording's body is this one's up to and including `last` (poses, skin, relief, floor). */
  sameUpTo(other: MotionBody, last: number): boolean {
    const size = this.motion.boneCount * 12;
    if (other.motion.boneCount !== this.motion.boneCount || other.steps < last || this.steps < last || other.skinned !== this.skinned) return false;
    const equal = (a: ArrayLike<number>, b: ArrayLike<number>, count = a.length) => {
      if (a.length < count || b.length < count) return false;
      for (let i = 0; i < count; i++) if (a[i] !== b[i]) return false;
      return true;
    };
    return equal(this.motion.matrices, other.motion.matrices, (last + 1) * size)
      && equal(this.motion.skinIndices, other.motion.skinIndices) && this.motion.skinIndices.length === other.motion.skinIndices.length
      && equal(this.motion.skinWeights, other.motion.skinWeights) && this.motion.skinWeights.length === other.motion.skinWeights.length
      && equal(this.floor, other.floor) && equal(this.bind, other.bind)
      && JSON.stringify(this.motion.legRelief) === JSON.stringify(other.motion.legRelief);
  }

  /** The largest distance (m) between the first pose's skinned body and the draped body. */
  startError(): number {
    const first = this.skinnedAt(0);
    let error = 0;
    for (let i = 0; i < first.length; i++) error = Math.max(error, Math.abs(first[i] - this.bind[i]));
    return error;
  }
}

/**
 * _update_air_drag: still air, F = 1/2 rho Cd A v_n |v_n| n per triangle, frozen for one batch of `holdSeconds`,
 * written into `out`. Each vertex's force is divided by (1 + k dt / m), its implicit linearisation, so light fabric
 * cannot overshoot while the force is held.
 */
export function airDrag(out: Float32Array, positions: ArrayLike<number>, velocities: ArrayLike<number>, triangles: ArrayLike<number>,
  masses: ArrayLike<number>, holdSeconds: number): void {
  const count = out.length / 3, force = new Float64Array(out.length), stiffness = new Float64Array(count);
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const a = 3 * triangles[t], b = 3 * triangles[t + 1], c = 3 * triangles[t + 2];
    const ux = positions[b] - positions[a], uy = positions[b + 1] - positions[a + 1], uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a], vy = positions[c + 1] - positions[a + 1], vz = positions[c + 2] - positions[a + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    const twiceArea = Math.max(Math.hypot(cx, cy, cz), 1e-12);
    const nx = cx / twiceArea, ny = cy / twiceArea, nz = cz / twiceArea;
    const mx = (velocities[a] + velocities[b] + velocities[c]) / 3, my = (velocities[a + 1] + velocities[b + 1] + velocities[c + 1]) / 3, mz = (velocities[a + 2] + velocities[b + 2] + velocities[c + 2]) / 3;
    const normalSpeed = -(mx * nx + my * ny + mz * nz);
    const kFace = 0.5 * AIR_DENSITY * AIR_DRAG_COEFFICIENT * (0.5 * twiceArea) * Math.abs(normalSpeed);
    const fx = kFace * normalSpeed * nx / 3, fy = kFace * normalSpeed * ny / 3, fz = kFace * normalSpeed * nz / 3;
    for (const v of [a, b, c]) { force[v] += fx; force[v + 1] += fy; force[v + 2] += fz; stiffness[v / 3] += kFace / 3; }
  }
  for (let v = 0; v < count; v++) {
    // A vertex outside every triangle has no mass and no drag (the Python would divide 0 by 0 there).
    const divisor = masses[v] > 0 ? 1 + stiffness[v] * holdSeconds / masses[v] : 1;
    out[3 * v] = force[3 * v] / divisor; out[3 * v + 1] = force[3 * v + 1] / divisor; out[3 * v + 2] = force[3 * v + 2] / divisor;
  }
}
