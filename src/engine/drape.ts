// ONLINE: what the local engine (backend/nedo_engine.py) does around the NeDO solver between
// two batches of steps, ported one to one and kept free of the GPU so it can be tested on its own: the assembly
// support and its phases, seam gaps and progress, the bounded seam pull, wind, pin order, the grab target and the
// settle rule. The sim worker's session (session.ts) feeds it the positions and velocities it reads back after
// every batch, as the Python reads its CUDA tensors.
import type { Quality } from './materials';

export const FIXED_DT = 1 / 300;
/** Preview needs as many optimizer iterations as balanced to reach rest; fewer leave a lasting shimmer. */
export const ITERATIONS: Readonly<Record<Quality, number>> = { preview: 20, balanced: 20, precise: 30 };
/** The coarse preview mesh keeps a wider body contact band, so the body cannot pass between its vertices. */
export const BODY_CONTACT_RADIUS: Readonly<Record<Quality, number>> = { preview: 0.008, balanced: 0.0065, precise: 0.005 };
export const CLOTH_CONTACT_RADIUS = 0.0015;
export const BODY_CONTACT_STIFFNESS = 2000;
export const CLOTH_CONTACT_STIFFNESS = 1000;
export const DAMPING_RATE = 1.5;
export const GRAVITY = 9.81;
/** No vertex enters a step faster than this (m/s): patch P5, as the local engine's limited_predict. */
export const MAX_SPEED = 5.0;
/** While a body moves, the limit applies relative to its mean velocity (relative_predict; Stage 4). */
export const MOTION_MAX_RELATIVE_SPEED = 10.0;
/** The optimizer stall guard (patch P6, _guard_stall): after this many steps in a row with the learned step size at
 * or below STALL_LOG_SCALE, the step size restarts from the network's initial scale. */
export const STALL_STEPS = 30;
export const STALL_LOG_SCALE = -19.5;
/** Every hinge resists its rate of bending, torque = beta w dtheta/dt (patch P3, bending_damping.py), beta in seconds. */
export const BENDING_DAMPING_SECONDS = 0.04;
/** Friction's slip speed (m/s) unless the scene asks for less while it drapes. */
export const FRICTION_SLIP = 0.01;
/** Seams pull with at most this many garment weights, shared by the seams, doubling every 0.5 s. */
export const STITCH_PULL_WEIGHTS = 15;
export const STITCH_PULL_DOUBLING_SECONDS = 0.5;
export const STITCH_STIFFNESS = 1000;
export const GRAB_STIFFNESS = 1000;
export const MAX_GRAB_TARGET_DISTANCE = 0.04;
/** Rest: no vertex moved more than REST_TOLERANCE (m) during the last REST_SECONDS. */
export const REST_SECONDS = 1.0;
export const REST_TOLERANCE = 0.001;
/** After this much undisturbed draping, low (time-averaged) speeds also count as rest. */
export const DRAPE_TIME_LIMIT = 15.0;
export const SETTLE_AVERAGE_SECONDS = 0.25;
export const SETTLE_AVERAGE_SPEED = 0.04;
export const AIR_DENSITY = 1.225;
export const AIR_DRAG_COEFFICIENT = 1.1;
/** The assembly anchors' one-sided vertical spring (N/m at full support): lift-only springs, patch P4. */
export const ANCHOR_STIFFNESS = 30.0;

/** A request the engine refuses (the local engine's ValueError), with its message. */
export class DrapeRequestError extends Error {
  constructor(message: string) { super(message); this.name = 'DrapeRequestError'; }
}

/** Keep target correspondence while matching NeDO's sorted pin indices (ordered_pin_targets). */
export function orderedPinTargets(pins: readonly number[], flatTargets: readonly number[]): [number[], number[]] {
  if (flatTargets.length !== pins.length * 3) throw new DrapeRequestError('pinTargets must contain exactly three coordinates per pin');
  if (new Set(pins).size !== pins.length) throw new DrapeRequestError('pins cannot contain duplicate vertex indices');
  const rows = pins.map((vertex, index) => [Math.trunc(vertex), flatTargets.slice(3 * index, 3 * index + 3)] as const)
    .sort((a, b) => a[0] - b[0]);
  return [rows.map((row) => row[0]), rows.flatMap((row) => row[1].map(Number))];
}

/** Measure closure rather than declaring seams sewn after a timer expires (seam_progress). */
export function sewingFraction(initialRms: number, rmsGap: number, maxGap: number, hasStitches: boolean): number {
  if (!hasStitches || (rmsGap <= 0.0015 && maxGap <= 0.004)) return 1.0;
  const reference = Math.max(initialRms, 0.0015);
  return Math.min(0.999, Math.max(0.0, 1.0 - rmsGap / reference));
}

export type AssemblyPhase = 'closing' | 'releasing' | 'draping';

/** Bounded, measured closure phase followed by a smooth support release (_AssemblySupport). */
export class AssemblySupport {
  phase: AssemblyPhase = 'closing';
  releaseStarted: number | null = null;
  closedSince: number | null = null;
  timedOut = false;
  readonly maxClosingSeconds = 4.0;
  readonly releaseSeconds = 0.4;
  readonly enabled: boolean;

  constructor(enabled: boolean) { this.enabled = enabled; if (!enabled) this.phase = 'draping'; }

  observe(seconds: number, rmsGap: number, maxGap: number): void {
    if (this.phase === 'closing') {
      const close = rmsGap <= 0.006 && maxGap <= 0.02;
      this.closedSince = close ? (this.closedSince ?? seconds) : null;
      const measuredReady = seconds >= 0.15 && this.closedSince !== null && seconds - this.closedSince >= 0.05;
      if (measuredReady || seconds >= this.maxClosingSeconds) {
        this.timedOut = !measuredReady;
        this.releaseStarted = seconds;
        this.phase = 'releasing';
      }
    }
    if (this.phase === 'releasing' && this.releaseStarted !== null && seconds - this.releaseStarted >= this.releaseSeconds) this.phase = 'draping';
  }

  weight(seconds: number): number {
    if (this.phase === 'closing') return 1.0;
    if (this.phase === 'draping' || this.releaseStarted === null) return 0.0;
    const t = Math.min(1.0, Math.max(0.0, (seconds - this.releaseStarted) / this.releaseSeconds));
    return 1.0 - t * t * (3.0 - 2.0 * t);
  }
}

/** The garment's sewing: one [vertex, segment start, segment end] triple and one ratio per stitch. */
export interface Stitches { readonly indices: ArrayLike<number>; readonly ratios: ArrayLike<number> }

/** RMS and largest distance (m) between each stitched vertex and its point on the other edge (_seam_gaps). */
export function seamGaps(positions: ArrayLike<number>, stitches: Stitches): [number, number] {
  const count = stitches.ratios.length;
  if (!count) return [0, 0];
  let squares = 0, maximum = 0;
  for (let s = 0; s < count; s++) {
    const a = 3 * stitches.indices[3 * s], b = 3 * stitches.indices[3 * s + 1], c = 3 * stitches.indices[3 * s + 2], r = stitches.ratios[s];
    const x = positions[a] - ((1 - r) * positions[b] + r * positions[c]);
    const y = positions[a + 1] - ((1 - r) * positions[b + 1] + r * positions[c + 1]);
    const z = positions[a + 2] - ((1 - r) * positions[b + 2] + r * positions[c + 2]);
    const gap = Math.sqrt(x * x + y * y + z * z);
    squares += gap * gap; if (gap > maximum) maximum = gap;
  }
  return [Math.sqrt(squares / count), maximum];
}

/** The stitches whose pull is bounded: a vertex sewn to a vertex (ratio 0, segment start = end). */
export function limitedStitches(stitches: Stitches): number[] {
  const limited: number[] = [];
  for (let s = 0; s < stitches.ratios.length; s++) if (stitches.ratios[s] === 0 && stitches.indices[3 * s + 1] === stitches.indices[3 * s + 2]) limited.push(s);
  return limited;
}

/**
 * The bounded seam pull (_limit_stitch_pull): every seam that sews a vertex to a vertex pulls with at most
 * STITCH_PULL_WEIGHTS garment weights, shared among those seams, and the bound doubles every
 * STITCH_PULL_DOUBLING_SECONDS; a seam that is already closed keeps full stiffness. After 40 doublings every seam
 * is at full stiffness for good.
 */
export class StitchPull {
  private pull: number;
  private readonly stitches: Stitches;
  private readonly limited: readonly number[];
  constructor(stitches: Stitches, limited: readonly number[], totalMass: number) {
    this.stitches = stitches; this.limited = limited;
    this.pull = limited.length ? STITCH_PULL_WEIGHTS * totalMass * GRAVITY / limited.length : 0;
  }
  get active(): boolean { return this.pull !== 0; }
  /**
   * The stiffness of each limited stitch for the next batch, from the positions before it; null when the pull
   * has ended this time (every stitch then returns to STITCH_STIFFNESS), undefined when it ended before.
   */
  stiffness(positions: ArrayLike<number>, seconds: number): Float64Array | null | undefined {
    if (!this.pull) return undefined;
    const doublings = seconds / STITCH_PULL_DOUBLING_SECONDS;
    if (doublings > 40.0) { this.pull = 0; return null; }
    const pull = this.pull * 2.0 ** doublings, out = new Float64Array(this.limited.length);
    this.limited.forEach((s, at) => {
      const a = 3 * this.stitches.indices[3 * s], b = 3 * this.stitches.indices[3 * s + 1];
      const gap = Math.hypot(positions[a] - positions[b], positions[a + 1] - positions[b + 1], positions[a + 2] - positions[b + 2]);
      out[at] = Math.min(STITCH_STIFFNESS, pull / Math.max(gap, 1e-9));
    });
    return out;
  }
}

/** Each vertex's mass (kg): a third of each of its triangles' rest area times the density, as NeDO lumps it. */
export function vertexMasses(rest: ArrayLike<number>, triangles: ArrayLike<number>, density: number): Float64Array {
  const masses = new Float64Array(Math.floor(rest.length / 3));
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const a = 3 * triangles[t], b = 3 * triangles[t + 1], c = 3 * triangles[t + 2];
    const ux = rest[b] - rest[a], uy = rest[b + 1] - rest[a + 1], uz = rest[b + 2] - rest[a + 2];
    const vx = rest[c] - rest[a], vy = rest[c + 1] - rest[a + 1], vz = rest[c + 2] - rest[a + 2];
    const third = density * 0.5 * Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 3;
    masses[triangles[t]] += third; masses[triangles[t + 1]] += third; masses[triangles[t + 2]] += third;
  }
  return masses;
}

/**
 * The external forces (N) of the next batch (_update_external_loads), written into `out`: the held pieces' weight
 * carried while the support lasts, and two-sided air pressure on every triangle from the wind, frozen for the batch.
 */
export function externalForces(out: Float32Array, input: {
  support: number; hold: ArrayLike<number>; masses: ArrayLike<number>; windStrength: number;
  positions: ArrayLike<number>; velocities: ArrayLike<number>; triangles: ArrayLike<number>;
}): void {
  out.fill(0);
  if (input.support > 0) for (let at = 0; at < input.hold.length; at++) out[3 * input.hold[at] + 1] = input.masses[input.hold[at]] * GRAVITY * input.support;
  if (input.windStrength <= 0) return;
  // F_face = 1/2 rho Cd A v_normal |v_normal| normal; one third per vertex.
  const { positions: x, velocities: v, triangles } = input;
  const norm = Math.hypot(1, 0, 0.35), speed = 2 * input.windStrength;
  const air = [speed / norm, 0, speed * 0.35 / norm];
  for (let t = 0; t + 2 < triangles.length; t += 3) {
    const a = 3 * triangles[t], b = 3 * triangles[t + 1], c = 3 * triangles[t + 2];
    const ux = x[b] - x[a], uy = x[b + 1] - x[a + 1], uz = x[b + 2] - x[a + 2];
    const wx = x[c] - x[a], wy = x[c + 1] - x[a + 1], wz = x[c + 2] - x[a + 2];
    const cx = uy * wz - uz * wy, cy = uz * wx - ux * wz, cz = ux * wy - uy * wx;
    const twiceArea = Math.max(Math.hypot(cx, cy, cz), 1e-12);
    const nx = cx / twiceArea, ny = cy / twiceArea, nz = cz / twiceArea;
    const tx = (v[a] + v[b] + v[c]) / 3, ty = (v[a + 1] + v[b + 1] + v[c + 1]) / 3, tz = (v[a + 2] + v[b + 2] + v[c + 2]) / 3;
    const normal = (air[0] - tx) * nx + (air[1] - ty) * ny + (air[2] - tz) * nz;
    const third = 0.5 * AIR_DENSITY * AIR_DRAG_COEFFICIENT * (0.5 * twiceArea) * normal * Math.abs(normal) / 3;
    for (const vertex of [a, b, c]) { out[vertex] += third * nx; out[vertex + 1] += third * ny; out[vertex + 2] += third * nz; }
  }
}

/** Where the grabbed vertex is pulled: toward the pointer, at most MAX_GRAB_TARGET_DISTANCE from where it is. */
export function grabTarget(origin: readonly number[], requested: readonly number[]): [number, number, number] {
  const delta = [requested[0] - origin[0], requested[1] - origin[1], requested[2] - origin[2]];
  const scale = MAX_GRAB_TARGET_DISTANCE / Math.max(Math.hypot(delta[0], delta[1], delta[2]), MAX_GRAB_TARGET_DISTANCE);
  return [origin[0] + delta[0] * scale, origin[1] + delta[1] * scale, origin[2] + delta[2] * scale];
}

/** What one batch tells the settle rule. */
export interface SettleInput {
  positions: ArrayLike<number>; velocities: ArrayLike<number>; elapsed: number;
  /** The cloth is left to drape: assembly over, nothing grabbed, no wind, seams within 10 mm. */
  draping: boolean;
}
export interface SettleOutput { maximum: number; rms: number; settled: boolean }
/** The settle rule's whole state, kept while a motion is recorded and restored with the drape (end_motion). */
export interface SettleSnapshot { quietTime: number; drapeTime: number; averages: Float64Array | null; reference: Float64Array | null }

/**
 * The settle rule of _refresh_frame. Rest means the drape has stopped changing: no vertex moved more than
 * REST_TOLERANCE during the last REST_SECONDS. After DRAPE_TIME_LIMIT of undisturbed draping, low speeds also
 * count, and each vertex's time-averaged speed may stand in for its instantaneous one.
 */
export class SettleRule {
  quietTime = 0;
  drapeTime = 0;
  private averages: Float64Array | null = null;
  private reference: Float64Array | null = null;

  /** A changed control starts the count again (_apply_controls, _rebuild_solver). */
  wake(): void { this.quietTime = 0; this.drapeTime = 0; }

  /** ONLINE (Stage 4): a copy of the rule's state (begin_motion saves the quiet and drape times, rest reference and averages). */
  snapshot(): SettleSnapshot {
    return { quietTime: this.quietTime, drapeTime: this.drapeTime, averages: this.averages?.slice() ?? null, reference: this.reference?.slice() ?? null };
  }
  /** ONLINE (Stage 4): the state a snapshot holds (end_motion). */
  restore(snapshot: SettleSnapshot): void {
    this.quietTime = snapshot.quietTime; this.drapeTime = snapshot.drapeTime;
    this.averages = snapshot.averages?.slice() ?? null; this.reference = snapshot.reference?.slice() ?? null;
  }

  observe({ positions, velocities, elapsed, draping }: SettleInput): SettleOutput {
    const count = Math.floor(velocities.length / 3);
    const blend = 1 - Math.exp(-elapsed / SETTLE_AVERAGE_SECONDS);
    // The first observation starts every average at its vertex's speed, as the Python's clone does.
    const first = !this.averages;
    if (!this.averages) this.averages = new Float64Array(count);
    if (!this.reference) this.reference = Float64Array.from(positions);
    let maximum = 0, squares = 0, averageMax = 0, moved = 0;
    for (let v = 0; v < count; v++) {
      const speed = Math.hypot(velocities[3 * v], velocities[3 * v + 1], velocities[3 * v + 2]);
      if (speed > maximum) maximum = speed;
      squares += speed * speed;
      this.averages[v] = first ? speed : this.averages[v] + (speed - this.averages[v]) * blend;
      if (this.averages[v] > averageMax) averageMax = this.averages[v];
      for (let axis = 0; axis < 3; axis++) moved = Math.max(moved, Math.abs(positions[3 * v + axis] - this.reference[3 * v + axis]));
    }
    const rms = Math.sqrt(squares / Math.max(count, 1));
    if (moved > REST_TOLERANCE) this.reference.set(positions);
    this.drapeTime = draping ? this.drapeTime + elapsed : 0;
    const slow = rms < 0.004 && (maximum < 0.06 || averageMax < SETTLE_AVERAGE_SPEED);
    const quiet = draping && (moved <= REST_TOLERANCE || (this.drapeTime >= DRAPE_TIME_LIMIT && slow));
    this.quietTime = quiet ? this.quietTime + elapsed : 0;
    return { maximum, rms, settled: this.quietTime >= REST_SECONDS };
  }
}
