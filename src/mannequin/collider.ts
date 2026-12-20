import * as THREE from 'three';
import type { BodyCollider, BodyContact } from '../physics/bodyCollider';
import type { BodySettings } from '../types/mannequin';
import type { PoseType } from '../types/garment';
import { getMannequinMetadata } from './geometry';
import { sampleBodySections, TAU } from './sections';

interface TaperedCapsule {
  ax: number; ay: number; az: number;
  dx: number; dy: number; dz: number;
  lengthSquared: number;
  startRadius: number;
  endRadius: number;
  // NEW: conservative bounds reject distant queries before capsule projection.
  minX: number; maxX: number;
  minY: number; maxY: number;
  minZ: number; maxZ: number;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

/** NEW: mesh-derived torso contours and fitted, tapered limb capsules. The torso
 * contours are rebuilt after every morph and preserve breast shape. All expensive
 * triangle intersections happen here, never inside the per-particle query. */
export function buildBodyCollider(
  geometry: THREE.BufferGeometry, _settings?: BodySettings, _pose?: PoseType,
): BodyCollider {
  const info = getMannequinMetadata(geometry);
  const positions = geometry.getAttribute('position').array;
  const index = geometry.getIndex();
  if (!index) throw new Error('The mannequin collider requires indexed geometry.');
  const angularCount = 128;
  const low = Math.max(info.crotch - 0.005, info.height * 0.40);
  const high = info.height;
  const rows = Math.max(100, Math.ceil((high - low) / 0.007));
  const step = (high - low) / (rows - 1);
  const sections = sampleBodySections(positions, index.array,
    Array.from({ length: rows }, (_, i) => low + step * i), info.armWeights, angularCount);
  const radii = new Float32Array(rows * angularCount);
  // NEW: a conservative radial envelope rejects torso queries before atan2 and
  // bilinear interpolation. Keep the original query arithmetic for all contacts.
  const rowRadiusBounds = new Float64Array(rows);
  for (let row = 0; row < rows; row++) {
    radii.set(sections[row].radii, row * angularCount);
    let maximum = 0;
    for (let column = 0; column < angularCount; column++) maximum = Math.max(maximum, radii[row * angularCount + column]);
    rowRadiusBounds[row] = maximum + 1e-9;
  }
  const capsules: TaperedCapsule[] = [];

  function pushCapsule(start: THREE.Vector3, end: THREE.Vector3, aRadius: number, bRadius: number): void {
    const dx = end.x - start.x, dy = end.y - start.y, dz = end.z - start.z;
    // NEW: every tapered cross-section lies within the endpoint range expanded
    // by the larger radius. Per-query clearance expands these bounds again.
    const radius = Math.max(aRadius, bRadius);
    capsules.push({ ax: start.x, ay: start.y, az: start.z, dx, dy, dz,
      lengthSquared: dx * dx + dy * dy + dz * dz, startRadius: aRadius, endRadius: bRadius,
      minX: Math.min(start.x, end.x) - radius, maxX: Math.max(start.x, end.x) + radius,
      minY: Math.min(start.y, end.y) - radius, maxY: Math.max(start.y, end.y) + radius,
      minZ: Math.min(start.z, end.z) - radius, maxZ: Math.max(start.z, end.z) + radius });
  }

  function fitLimb(start: THREE.Vector3, end: THREE.Vector3, side: 'L' | 'R', arm: boolean): void {
    const axis = end.clone().sub(start);
    const length = axis.length();
    if (length < 0.02) return;
    axis.multiplyScalar(1 / length);
    const samples = 6;
    const buckets: number[][] = Array.from({ length: samples }, () => []);
    const sideSign = side === 'L' ? 1 : -1;
    for (let i = 0; i < positions.length / 3; i++) {
      const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
      if (x * sideSign < 0.005) continue;
      if (arm ? info.armWeights[i] < 0.45 : (info.armWeights[i] > 0.1 || y > info.crotch + 0.11)) continue;
      const ox = x - start.x, oy = y - start.y, oz = z - start.z;
      const distance = ox * axis.x + oy * axis.y + oz * axis.z;
      const t = distance / length;
      if (t < -0.07 || t > 1.07) continue;
      const radial = Math.sqrt(Math.max(0, ox * ox + oy * oy + oz * oz - distance * distance));
      if (radial > (arm ? 0.13 : 0.17)) continue;
      const bin = clamp(Math.round(t * (samples - 1)), 0, samples - 1);
      buckets[bin].push(radial);
    }
    const fallback = arm ? info.measurements.upperArmCm / 100 / TAU : info.measurements.thighCm / 100 / TAU;
    const sizes = buckets.map((bucket) => {
      if (bucket.length < 4) return fallback * (arm ? 0.8 : 0.7);
      bucket.sort((a, b) => a - b);
      // The 96th percentile rejects isolated vertices from the shoulder/crotch seam.
      return clamp(bucket[Math.floor((bucket.length - 1) * 0.96)], 0.012, arm ? 0.105 : 0.155);
    });
    for (let i = 0; i < samples - 1; i++) {
      pushCapsule(start.clone().lerp(end, i / (samples - 1)), start.clone().lerp(end, (i + 1) / (samples - 1)), sizes[i], sizes[i + 1]);
    }
  }

  for (const side of ['L', 'R'] as const) {
    const landmark = (joint: string) => info.landmarks[`${joint}.${side}`];
    fitLimb(landmark('shoulder'), landmark('elbow'), side, true);
    fitLimb(landmark('elbow'), landmark('wrist'), side, true);
    fitLimb(landmark('hip'), landmark('knee'), side, false);
    fitLimb(landmark('knee'), landmark('ankle'), side, false);
    const ankle = landmark('ankle');
    pushCapsule(new THREE.Vector3(ankle.x, 0.045, ankle.z), new THREE.Vector3(ankle.x, 0.04, ankle.z + 0.17), 0.045, 0.042);
  }

  // NEW: the limbs are static for the lifetime of a collider. Index their
  // conservative XY bounds once, rather than scanning all 42 limb capsules for
  // each particle, seam junction and triangle probe. Candidate order is retained
  // so equal-depth contacts and normals stay identical to the full scan.
  const indexedMargin = 0.02;
  const cellSize = 0.08;
  const minCellX = Math.floor((Math.min(...capsules.map((capsule) => capsule.minX)) - indexedMargin - 1e-9) / cellSize);
  const maxCellX = Math.floor((Math.max(...capsules.map((capsule) => capsule.maxX)) + indexedMargin + 1e-9) / cellSize);
  const minCellY = Math.floor((Math.min(...capsules.map((capsule) => capsule.minY)) - indexedMargin - 1e-9) / cellSize);
  const maxCellY = Math.floor((Math.max(...capsules.map((capsule) => capsule.maxY)) + indexedMargin + 1e-9) / cellSize);
  const gridWidth = maxCellX - minCellX + 1, gridHeight = maxCellY - minCellY + 1;
  const capsuleCells: TaperedCapsule[][] = Array.from({ length: gridWidth * gridHeight }, () => []);
  const emptyCandidates: TaperedCapsule[] = [];
  for (const capsule of capsules) {
    const firstX = Math.floor((capsule.minX - indexedMargin - 1e-9) / cellSize) - minCellX;
    const lastX = Math.floor((capsule.maxX + indexedMargin + 1e-9) / cellSize) - minCellX;
    const firstY = Math.floor((capsule.minY - indexedMargin - 1e-9) / cellSize) - minCellY;
    const lastY = Math.floor((capsule.maxY + indexedMargin + 1e-9) / cellSize) - minCellY;
    for (let y = Math.max(0, firstY); y <= Math.min(gridHeight - 1, lastY); y++) {
      for (let x = Math.max(0, firstX); x <= Math.min(gridWidth - 1, lastX); x++) capsuleCells[y * gridWidth + x].push(capsule);
    }
  }

  function sample(y: number, angle: number): number {
    const fy = clamp((y - low) / step, 0, rows - 1.00001);
    const row = Math.floor(fy), blendY = fy - row;
    const fa = ((angle / TAU * angularCount) % angularCount + angularCount) % angularCount;
    const col = Math.floor(fa), next = (col + 1) % angularCount, blendA = fa - col;
    const a = radii[row * angularCount + col] * (1 - blendA) + radii[row * angularCount + next] * blendA;
    const b = radii[(row + 1) * angularCount + col] * (1 - blendA) + radii[(row + 1) * angularCount + next] * blendA;
    return a * (1 - blendY) + b * blendY;
  }

  return {
    project(x: number, y: number, z: number, margin: number, out: BodyContact): boolean {
      let penetration = 0;
      let cx = x, cy = y, cz = z, nx = 0, ny = 0, nz = 1;
      const torsoRow = Math.max(0, Math.min(rows - 2, Math.floor((y - low) / step)));
      const torsoBound = Math.max(rowRadiusBounds[torsoRow], rowRadiusBounds[torsoRow + 1]) + margin;
      if (y >= low && y < high && x * x + z * z <= torsoBound * torsoBound) {
        const radius = Math.hypot(x, z);
        const angle = Math.atan2(z, x);
        const surface = sample(y, angle);
        if (surface > 0.004 && radius < surface + margin) {
          const cosine = radius > 1e-8 ? x / radius : 0;
          const sine = radius > 1e-8 ? z / radius : 1;
          penetration = surface + margin - radius;
          const angleStep = TAU / angularCount;
          const angularSlope = (sample(y, angle + angleStep) - sample(y, angle - angleStep)) / (2 * angleStep);
          const verticalSlope = (sample(y + step, angle) - sample(y - step, angle)) / (2 * step);
          const tangent = angularSlope / Math.max(surface, 0.015);
          nx = cosine + sine * tangent;
          ny = -clamp(verticalSlope, -4, 4);
          nz = sine - cosine * tangent;
          const normalLength = Math.hypot(nx, ny, nz) || 1;
          nx /= normalLength; ny /= normalLength; nz /= normalLength;
          // Radial projection reliably leaves the body even for deep initial overlap.
          cx = cosine * (surface + margin); cz = sine * (surface + margin);
        }
      }

      let candidates = capsules;
      // Larger or unusual clearances retain the complete original scan.
      if (margin >= 0 && margin <= indexedMargin) {
        const column = Math.floor(x / cellSize) - minCellX, row = Math.floor(y / cellSize) - minCellY;
        candidates = column >= 0 && column < gridWidth && row >= 0 && row < gridHeight
          ? capsuleCells[row * gridWidth + column] : emptyCandidates;
      }
      for (let i = 0; i < candidates.length; i++) {
        const capsule = candidates[i];
        // NEW: this exact broadphase changes no projection or normal calculation
        // for points that could touch the capsule, including the requested margin.
        if (x < capsule.minX - margin || x > capsule.maxX + margin
          || y < capsule.minY - margin || y > capsule.maxY + margin
          || z < capsule.minZ - margin || z > capsule.maxZ + margin) continue;
        const ox = x - capsule.ax, oy = y - capsule.ay, oz = z - capsule.az;
        const t = clamp((ox * capsule.dx + oy * capsule.dy + oz * capsule.dz) / Math.max(capsule.lengthSquared, 1e-10), 0, 1);
        const dx = ox - capsule.dx * t, dy = oy - capsule.dy * t, dz = oz - capsule.dz * t;
        const radius = capsule.startRadius + (capsule.endRadius - capsule.startRadius) * t + margin;
        const distanceSquared = dx * dx + dy * dy + dz * dz;
        if (distanceSquared >= radius * radius) continue;
        const distance = Math.sqrt(distanceSquared);
        const depth = radius - distance;
        if (depth <= penetration) continue;
        penetration = depth;
        nx = distance > 1e-8 ? dx / distance : 0;
        ny = distance > 1e-8 ? dy / distance : 0;
        nz = distance > 1e-8 ? dz / distance : 1;
        cx = x + nx * depth; cy = y + ny * depth; cz = z + nz * depth;
      }
      if (penetration <= 1e-7) return false;
      out.x = cx; out.y = cy; out.z = cz;
      out.nx = nx; out.ny = ny; out.nz = nz;
      return true;
    },
  };
}
