// NEW (appearance step 5): the head the hair is grown on (PLAN-appearance-and-prints.md §4.2).
// Everything is measured on the physics body the app just built, so the hair follows every body,
// including the vertical head stretch of tall or short bodies (§0.7). Display only: nothing here
// reaches the collider, NeDO or the rig.
import type { MannequinAssets } from '../../mannequin/assets';

/** Cells of the head shell: azimuth (0 = straight ahead, +π/2 = the body's left, ±π = back) × elevation. */
export const SHELL_AZIMUTHS = 128, SHELL_ELEVATIONS = 64;

export interface EarBox { centre: [number, number, number]; half: [number, number, number] }

/**
 * The head in its own frame. A point p has head coordinates q = (p − origin) / semi (per axis), so the
 * cranium is close to a unit sphere whatever the body's proportions. The shell holds, for each direction of
 * q, the largest |q| of the head surface: the outside of the scalp, the ears and the face.
 */
export interface HeadFit {
  origin: [number, number, number];
  semi: [number, number, number];
  eyeY: number; eyeZ: number; browY: number; chinY: number; topY: number;
  /** Lowest point of the jaw line at the side (below the ear), metres. */
  jawY: number;
  /** NEW (appearance step 6): the lowest point of the body (the soles), metres. Long hair is measured against the body's height. */
  floorY: number;
  ears: [EarBox, EarBox];
  shell: Float32Array;
  /** The shell smoothed outward (about 8 mm): strands slide over the ears and the brow instead of catching. */
  hull: Float32Array;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Head fit of a body built by `createMannequinGeometry` (physics vertex order); null without eye data. */
export function fitHead(positions: ArrayLike<number>, assets: MannequinAssets): HeadFit | null {
  const eyes = assets.eyes;
  if (!eyes) return null;
  const helpers = new Set<number>([...eyes.L.vertices, ...eyes.R.vertices]);
  let eyeY = 0, eyeZ = 0, eyeCount = 0;
  for (const side of ['L', 'R'] as const) for (const vertex of eyes[side].vertices) { eyeY += positions[vertex * 3 + 1]; eyeZ += positions[vertex * 3 + 2]; eyeCount++; }
  eyeY /= eyeCount; eyeZ /= eyeCount;
  const count = positions.length / 3;
  let topY = -Infinity, back = Infinity, front = -Infinity, width = 0, chinY = Infinity, widest = 0, floorY = Infinity;
  for (let vertex = 0; vertex < count; vertex++) {
    if (helpers.has(vertex)) continue;
    const x = positions[vertex * 3], y = positions[vertex * 3 + 1], z = positions[vertex * 3 + 2];
    floorY = Math.min(floorY, y);
    if (y < eyeY - 0.25) continue;
    if (Math.abs(x) < 0.03 && y > eyeY) topY = Math.max(topY, y);
    if (Math.abs(x) < 0.02 && y > eyeY && y < eyeY + 0.2) back = Math.min(back, z);
    if (Math.abs(x) < 0.02 && y > eyeY + 0.02 && y < eyeY + 0.2) front = Math.max(front, z);
    if (Math.abs(x) < 0.015 && z > eyeZ - 0.03 && y < eyeY && y > eyeY - 0.2) chinY = Math.min(chinY, y);
    if (y > eyeY - 0.06 && y < eyeY + 0.03 && Math.abs(z - eyeZ) < 0.15) widest = Math.max(widest, Math.abs(x));
  }
  for (let vertex = 0; vertex < count; vertex++) {
    if (helpers.has(vertex)) continue;
    const x = positions[vertex * 3], y = positions[vertex * 3 + 1];
    if (y > eyeY + 0.025 && y < topY - 0.01) width = Math.max(width, Math.abs(x));
  }
  // The ears: the outermost vertices around eye level.
  const ears = ([1, -1] as const).map((sign): EarBox => {
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let vertex = 0; vertex < count; vertex++) {
      const x = positions[vertex * 3], y = positions[vertex * 3 + 1], z = positions[vertex * 3 + 2];
      if (x * sign < widest * 0.9 || y < eyeY - 0.07 || y > eyeY + 0.03 || Math.abs(z - eyeZ) > 0.15) continue;
      for (let axis = 0; axis < 3; axis++) { min[axis] = Math.min(min[axis], positions[vertex * 3 + axis]); max[axis] = Math.max(max[axis], positions[vertex * 3 + axis]); }
    }
    return { centre: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2], half: [(max[0] - min[0]) / 2, (max[1] - min[1]) / 2, (max[2] - min[2]) / 2] };
  }) as [EarBox, EarBox];
  const origin: [number, number, number] = [0, eyeY + 0.25 * (topY - eyeY), (front + back) / 2];
  const semi: [number, number, number] = [width, topY - origin[1], (front - back) / 2];
  // Jaw line below the ears: the lowest side vertex in front of the ear.
  let jawY = Infinity;
  for (let vertex = 0; vertex < count; vertex++) {
    const x = positions[vertex * 3], y = positions[vertex * 3 + 1], z = positions[vertex * 3 + 2];
    if (Math.abs(x) > width * 0.55 && Math.abs(x) < width * 0.85 && z > ears[0].centre[2] && z < eyeZ && y < eyeY && y > chinY - 0.02) jawY = Math.min(jawY, y);
  }
  const head: HeadFit = { origin, semi, eyeY, eyeZ, browY: eyeY + 0.016 * (semi[1] / 0.085), chinY, topY, jawY: Number.isFinite(jawY) ? jawY : chinY + 0.02, floorY, ears, shell: new Float32Array(SHELL_AZIMUTHS * SHELL_ELEVATIONS), hull: new Float32Array(SHELL_AZIMUTHS * SHELL_ELEVATIONS) };
  buildShell(head, positions, assets, helpers);
  return head;
}

/** Head coordinates of a world point. */
export function toHead(head: HeadFit, x: number, y: number, z: number, out: number[] = [0, 0, 0]): number[] {
  out[0] = (x - head.origin[0]) / head.semi[0]; out[1] = (y - head.origin[1]) / head.semi[1]; out[2] = (z - head.origin[2]) / head.semi[2];
  return out;
}

function cell(ux: number, uy: number, uz: number): [number, number] {
  const azimuth = Math.atan2(ux, uz), elevation = Math.asin(clamp(uy, -1, 1));
  return [(azimuth / (2 * Math.PI) + 0.5) * SHELL_AZIMUTHS, (elevation / Math.PI + 0.5) * SHELL_ELEVATIONS];
}

function buildShell(head: HeadFit, positions: ArrayLike<number>, assets: MannequinAssets, helpers: ReadonlySet<number>): void {
  const shell = head.shell, q = [0, 0, 0];
  shell.fill(-1);
  const splat = (x: number, y: number, z: number) => {
    toHead(head, x, y, z, q);
    const length = Math.hypot(q[0], q[1], q[2]);
    if (length > 2.2 || length < 1e-6 || y < head.chinY - 0.04) return;
    const [a, e] = cell(q[0] / length, q[1] / length, q[2] / length);
    const index = clamp(Math.floor(e), 0, SHELL_ELEVATIONS - 1) * SHELL_AZIMUTHS + (Math.floor(a) % SHELL_AZIMUTHS);
    if (length > shell[index]) shell[index] = length;
  };
  // Body triangles sampled densely enough that every 4 mm cell gets a sample of the surface over it.
  const body = assets.groups.find((group) => group.name === 'body') ?? { start: 0, count: assets.indices.length };
  for (let k = body.start; k < body.start + body.count; k += 3) {
    const a = assets.indices[k], b = assets.indices[k + 1], c = assets.indices[k + 2];
    if (helpers.has(a) || helpers.has(b) || helpers.has(c)) continue;
    if (positions[a * 3 + 1] < head.chinY - 0.05) continue;
    const steps = 4;
    for (let i = 0; i <= steps; i++) for (let j = 0; j <= steps - i; j++) {
      const wb = i / steps, wc = j / steps, wa = 1 - wb - wc;
      splat(wa * positions[a * 3] + wb * positions[b * 3] + wc * positions[c * 3],
        wa * positions[a * 3 + 1] + wb * positions[b * 3 + 1] + wc * positions[c * 3 + 1],
        wa * positions[a * 3 + 2] + wb * positions[b * 3 + 2] + wc * positions[c * 3 + 2]);
    }
  }
  // Empty cells (straight down, inside the neck) take their neighbours' largest radius.
  for (let pass = 0; pass < 80; pass++) {
    let empty = 0;
    const next = shell.slice();
    for (let e = 0; e < SHELL_ELEVATIONS; e++) for (let a = 0; a < SHELL_AZIMUTHS; a++) {
      if (shell[e * SHELL_AZIMUTHS + a] >= 0) continue;
      let best = -1;
      for (let de = -1; de <= 1; de++) for (let da = -1; da <= 1; da++) {
        const ee = e + de; if (ee < 0 || ee >= SHELL_ELEVATIONS) continue;
        best = Math.max(best, shell[ee * SHELL_AZIMUTHS + (a + da + SHELL_AZIMUTHS) % SHELL_AZIMUTHS]);
      }
      if (best >= 0) next[e * SHELL_AZIMUTHS + a] = best; else empty++;
    }
    shell.set(next);
    if (!empty) break;
  }
  for (let k = 0; k < shell.length; k++) if (shell[k] < 0) shell[k] = 1;
  // One pass of a 3×3 maximum: a sampled maximum sits slightly inside a curved surface between samples.
  const sampled = shell.slice();
  for (let e = 0; e < SHELL_ELEVATIONS; e++) for (let a = 0; a < SHELL_AZIMUTHS; a++) {
    let best = 0;
    for (let de = -1; de <= 1; de++) for (let da = -1; da <= 1; da++) {
      const ee = clamp(e + de, 0, SHELL_ELEVATIONS - 1);
      best = Math.max(best, sampled[ee * SHELL_AZIMUTHS + (a + da + SHELL_AZIMUTHS) % SHELL_AZIMUTHS]);
    }
    shell[e * SHELL_AZIMUTHS + a] = best;
  }
  // The hull: a wider maximum, then a box blur of the same size, which never dips below the shell.
  const reach = 2, widened = shell.slice(), around = (source: Float32Array, e: number, a: number, pick: (values: number[]) => number) => {
    const values: number[] = [];
    for (let de = -reach; de <= reach; de++) for (let da = -reach; da <= reach; da++) values.push(source[clamp(e + de, 0, SHELL_ELEVATIONS - 1) * SHELL_AZIMUTHS + (a + da + SHELL_AZIMUTHS) % SHELL_AZIMUTHS]);
    return pick(values);
  };
  for (let e = 0; e < SHELL_ELEVATIONS; e++) for (let a = 0; a < SHELL_AZIMUTHS; a++) widened[e * SHELL_AZIMUTHS + a] = around(shell, e, a, (values) => Math.max(...values));
  // Low on the head a cell spans much more of the neck than of the skull, so the smoothing fades out below the
  // ears, and the hull never stands more than 15 mm off the shell.
  for (let e = 0; e < SHELL_ELEVATIONS; e++) for (let a = 0; a < SHELL_AZIMUTHS; a++) {
    const index = e * SHELL_AZIMUTHS + a, elevation = ((e + 0.5) / SHELL_ELEVATIONS - 0.5) * Math.PI;
    const azimuth = ((a + 0.5) / SHELL_AZIMUTHS - 0.5) * 2 * Math.PI;
    const ux = Math.cos(elevation) * Math.sin(azimuth), uy = Math.sin(elevation), uz = Math.cos(elevation) * Math.cos(azimuth);
    const smoothed = around(widened, e, a, (values) => values.reduce((sum, value) => sum + value, 0) / values.length);
    const weight = clamp((elevation + 1.0) / 0.45, 0, 1), limit = 0.015 / unitLength(head, ux, uy, uz);
    head.hull[index] = shell[index] + Math.min(limit, (smoothed - shell[index]) * weight);
  }
}

/** Shell radius (head units) in the direction of the unit head vector (ux, uy, uz), interpolated. */
export function shellRadius(head: HeadFit, ux: number, uy: number, uz: number, grid: Float32Array = head.shell): number {
  const [a, e] = cell(ux, uy, uz);
  const fa = a - 0.5, fe = clamp(e - 0.5, 0, SHELL_ELEVATIONS - 1.0001);
  const a0 = Math.floor(fa), e0 = Math.floor(fe), ta = fa - a0, te = fe - e0;
  const i0 = (a0 + SHELL_AZIMUTHS) % SHELL_AZIMUTHS, i1 = (a0 + 1 + SHELL_AZIMUTHS) % SHELL_AZIMUTHS;
  const e1 = Math.min(SHELL_ELEVATIONS - 1, e0 + 1), s = grid;
  return (s[e0 * SHELL_AZIMUTHS + i0] * (1 - ta) + s[e0 * SHELL_AZIMUTHS + i1] * ta) * (1 - te) +
    (s[e1 * SHELL_AZIMUTHS + i0] * (1 - ta) + s[e1 * SHELL_AZIMUTHS + i1] * ta) * te;
}

/** Metres per head unit along the head direction u. */
export const unitLength = (head: HeadFit, ux: number, uy: number, uz: number) => Math.hypot(ux * head.semi[0], uy * head.semi[1], uz * head.semi[2]);

/**
 * The hull point in the head direction of a world point, and the hull's outward normal there (world, unit).
 * The normal comes from the hull's own slope, so at the nape it points back, not down the neck.
 */
export function hullFrame(head: HeadFit, x: number, y: number, z: number): { point: number[]; normal: number[]; radius: number; length: number; u: number[] } {
  const q = toHead(head, x, y, z), length = Math.hypot(q[0], q[1], q[2]) || 1e-9;
  const u = [q[0] / length, q[1] / length, q[2] / length];
  const at = (ux: number, uy: number, uz: number) => {
    const r = shellRadius(head, ux, uy, uz, head.hull);
    return [head.origin[0] + ux * r * head.semi[0], head.origin[1] + uy * r * head.semi[1], head.origin[2] + uz * r * head.semi[2], r];
  };
  const centre = at(u[0], u[1], u[2]);
  // Two small turns of the direction: around the vertical (azimuth) and up (elevation).
  const d = 0.03, horizontal = Math.hypot(u[0], u[2]) || 1e-9;
  const a = at(u[0] * Math.cos(d) + u[2] * Math.sin(d), u[1], u[2] * Math.cos(d) - u[0] * Math.sin(d));
  const lift = [-u[0] / horizontal * u[1], horizontal, -u[2] / horizontal * u[1]];
  const eu = [u[0] + lift[0] * d, u[1] + lift[1] * d, u[2] + lift[2] * d], el = Math.hypot(eu[0], eu[1], eu[2]);
  const e = at(eu[0] / el, eu[1] / el, eu[2] / el);
  const ta = [a[0] - centre[0], a[1] - centre[1], a[2] - centre[2]], te = [e[0] - centre[0], e[1] - centre[1], e[2] - centre[2]];
  let normal = [ta[1] * te[2] - ta[2] * te[1], ta[2] * te[0] - ta[0] * te[2], ta[0] * te[1] - ta[1] * te[0]];
  const nl = Math.hypot(normal[0], normal[1], normal[2]);
  const outward = [centre[0] - head.origin[0], centre[1] - head.origin[1], centre[2] - head.origin[2]];
  if (nl < 1e-12) { const ol = Math.hypot(outward[0], outward[1], outward[2]) || 1; normal = outward.map((value) => value / ol); }
  else { normal = normal.map((value) => value / nl); if (normal[0] * outward[0] + normal[1] * outward[1] + normal[2] * outward[2] < 0) normal = normal.map((value) => -value); }
  return { point: centre.slice(0, 3), normal, radius: centre[3], length, u };
}

/**
 * Keeps a world point at least `lift` metres outside the head's smoothed hull, measured along the hull's
 * normal. Returns true if it moved.
 */
export function keepOutside(head: HeadFit, point: number[], lift: number, hullShare = 1): boolean {
  const frame = hullFrame(head, point[0], point[1], point[2]);
  if (hullShare < 1) {
    // Part way between the skin (shell) and the hull: a strand leaves its root along the scalp, not
    // straight out to the hull where the hull bridges a hollow (temples, behind the ears).
    const { u } = frame, shell = shellRadius(head, u[0], u[1], u[2]);
    frame.radius = shell + hullShare * (frame.radius - shell);
    frame.point = [head.origin[0] + u[0] * frame.radius * head.semi[0], head.origin[1] + u[1] * frame.radius * head.semi[1], head.origin[2] + u[2] * frame.radius * head.semi[2]];
  }
  const inside = frame.length < frame.radius;
  const height = (point[0] - frame.point[0]) * frame.normal[0] + (point[1] - frame.point[1]) * frame.normal[1] + (point[2] - frame.point[2]) * frame.normal[2];
  if (!inside && height >= lift) return false;
  const base = inside ? frame.point : point, push = inside ? lift : lift - height;
  point[0] = base[0] + frame.normal[0] * push; point[1] = base[1] + frame.normal[1] * push; point[2] = base[2] + frame.normal[2] * push;
  return true;
}

/** Pulls a world point that floats more than `lift` metres off the hull back toward it by the share `hug`. */
export function hugHead(head: HeadFit, point: number[], lift: number, hug: number): void {
  const frame = hullFrame(head, point[0], point[1], point[2]);
  const height = (point[0] - frame.point[0]) * frame.normal[0] + (point[1] - frame.point[1]) * frame.normal[1] + (point[2] - frame.point[2]) * frame.normal[2];
  if (height <= lift) return;
  const pull = (height - lift) * hug;
  point[0] -= frame.normal[0] * pull; point[1] -= frame.normal[1] * pull; point[2] -= frame.normal[2] * pull;
}

/** World point on the head surface (plus lift, metres) in the head direction u (need not be unit). */
export function surfacePoint(head: HeadFit, ux: number, uy: number, uz: number, lift: number, out: number[] = [0, 0, 0]): number[] {
  const length = Math.hypot(ux, uy, uz) || 1;
  ux /= length; uy /= length; uz /= length;
  const radius = shellRadius(head, ux, uy, uz) + lift / unitLength(head, ux, uy, uz);
  out[0] = head.origin[0] + ux * radius * head.semi[0]; out[1] = head.origin[1] + uy * radius * head.semi[1]; out[2] = head.origin[2] + uz * radius * head.semi[2];
  return out;
}

/** Outward direction of the head at a world point (the normal of the head-frame ellipsoid through it). */
export function headNormal(head: HeadFit, x: number, y: number, z: number, out: number[] = [0, 0, 0]): number[] {
  const q = toHead(head, x, y, z);
  out[0] = q[0] / head.semi[0]; out[1] = q[1] / head.semi[1]; out[2] = q[2] / head.semi[2];
  const length = Math.hypot(out[0], out[1], out[2]) || 1;
  out[0] /= length; out[1] /= length; out[2] /= length;
  return out;
}
