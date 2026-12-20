// NEW: mesh-plane intersections provide measurements and a common collision hull.
export const TAU = Math.PI * 2;

export interface RadialSection {
  y: number;
  radii: Float32Array;
  circumference: number;
}

export function closeMissingSamples(radii: Float32Array): void {
  const count = radii.length;
  let first = -1;
  for (let i = 0; i < count; i++) if (radii[i] > 0) { first = i; break; }
  if (first < 0) return;
  let previous = first;
  for (let offset = 1; offset <= count; offset++) {
    const index = (first + offset) % count;
    if (radii[index] <= 0) continue;
    const gap = (index - previous + count) % count || count;
    for (let step = 1; step < gap; step++) {
      radii[(previous + step) % count] = radii[previous] +
        (radii[index] - radii[previous]) * (step / gap);
    }
    previous = index;
  }
}

export function addSegment(radii: Float32Array, ax: number, az: number, bx: number, bz: number): void {
  const count = radii.length;
  let start = Math.atan2(az, ax);
  let end = Math.atan2(bz, bx);
  while (end - start > Math.PI) end -= TAU;
  while (end - start < -Math.PI) end += TAU;
  if (start > end) [start, end] = [end, start];
  const first = Math.ceil(start / TAU * count - 1e-8);
  const last = Math.floor(end / TAU * count + 1e-8);
  const sx = bx - ax;
  const sz = bz - az;
  for (let bin = first; bin <= last; bin++) {
    const angle = bin / count * TAU;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const denominator = dx * sz - dz * sx;
    if (Math.abs(denominator) < 1e-10) continue;
    const radius = (ax * sz - az * sx) / denominator;
    if (radius <= 0) continue;
    const normalized = ((bin % count) + count) % count;
    if (radius > radii[normalized]) radii[normalized] = radius;
  }
}

export function circumferenceOfRadii(radii: Float32Array): number {
  let length = 0;
  const cosine = Math.cos(TAU / radii.length);
  for (let i = 0; i < radii.length; i++) {
    const a = radii[i];
    const b = radii[(i + 1) % radii.length];
    length += Math.sqrt(Math.max(0, a * a + b * b - 2 * a * b * cosine));
  }
  return length;
}

export function sampleBodySections(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  heights: readonly number[],
  armWeights: ArrayLike<number>,
  angularSamples = 128,
): RadialSection[] {
  const sections = heights.map((y) => ({ y, radii: new Float32Array(angularSamples), circumference: 0 }));
  const minY = heights[0];
  const maxY = heights[heights.length - 1];
  for (let offset = 0; offset < indices.length; offset += 3) {
    const a = indices[offset], b = indices[offset + 1], c = indices[offset + 2];
    // Skin masks keep upper arms and hands from being mistaken for torso circumference.
    if (Math.max(armWeights[a], armWeights[b], armWeights[c]) > 0.45) continue;
    const ay = positions[a * 3 + 1], by = positions[b * 3 + 1], cy = positions[c * 3 + 1];
    const low = Math.min(ay, by, cy), high = Math.max(ay, by, cy);
    if (high < minY || low > maxY || high - low < 1e-10) continue;
    let start = 0, end = heights.length;
    // Binary search skips every plane that cannot cross this triangle.
    while (start < end) {
      const mid = (start + end) >>> 1;
      if (heights[mid] < low) start = mid + 1; else end = mid;
    }
    for (let sectionIndex = start; sectionIndex < heights.length && heights[sectionIndex] < high; sectionIndex++) {
      const y = heights[sectionIndex];
      let firstX = 0, firstZ = 0, found = 0;
      for (let edge = 0; edge < 3; edge++) {
        const from = edge === 0 ? a : edge === 1 ? b : c;
        const to = edge === 0 ? b : edge === 1 ? c : a;
        const fy = positions[from * 3 + 1], ty = positions[to * 3 + 1];
        if ((fy <= y && ty > y) || (ty <= y && fy > y)) {
          const fraction = (y - fy) / (ty - fy);
          const x = positions[from * 3] + (positions[to * 3] - positions[from * 3]) * fraction;
          const z = positions[from * 3 + 2] + (positions[to * 3 + 2] - positions[from * 3 + 2]) * fraction;
          if (found === 0) { firstX = x; firstZ = z; found = 1; }
          else { addSegment(sections[sectionIndex].radii, firstX, firstZ, x, z); break; }
        }
      }
    }
  }
  for (const section of sections) {
    closeMissingSamples(section.radii);
    section.circumference = circumferenceOfRadii(section.radii);
  }
  return sections;
}
