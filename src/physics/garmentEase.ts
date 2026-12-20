// NEW (body sizes stage 3): ease, how much room the dress gives at the body's bust, waist and hips. The draped dress
// is cut at the height of each of the mannequin's measurement rings and measured the way the rings themselves are
// (sections.ts: the outer outline around the body's axis, 128 directions), then the body's girth is subtracted.
// Sleeves are left out, as the rings leave out the arms. Where the dress leaves a gap at that height (a deep armhole
// at the bust line), the measure runs straight across it, from one edge of the dress to the other, and the reading
// says so. (Following the body through the gap instead made the reading depend on how wide each size's armhole gap
// happened to be: on the sample project, bust ease rose from size 36 to 38 while waist and hips fell as they should.)
import { addSegment, circumferenceOfRadii, closeMissingSamples } from '../mannequin/sections';

export interface EasePiece {
  startVertex: number; vertexCount: number;
  /** Triangles, as vertex indices local to the piece. */
  indices: ArrayLike<number>;
  /** Wrapped round an arm (a sleeve). */
  limb?: boolean;
}
export interface EaseRing { id: string; label: string; y: number; bodyCm: number }
export interface EaseReading {
  id: string; label: string; bodyCm: number;
  /** The dress's girth at the ring, or null where the dress does not go all the way round. */
  garmentCm: number | null;
  easeCm: number | null;
  /** The share of the way round where the measure ran across a gap in the dress (0 when it goes all round). */
  bridged: number;
}
export interface GarmentGirth { girth: number; bridged: number }

const DIRECTIONS = 128;
/** The dress must be found in this share of directions round the body; otherwise it does not go round there. */
const MIN_COVERAGE = 0.6;
/** Gaps of up to this many directions are seams or rounding and are closed straight across. */
const SMALL_GAP = 2;

/** The girth (metres) of the cloth's outline at height `y` round the vertical axis through the origin, or null where it does not go round. */
export function garmentGirth(pieces: ReadonlyArray<EasePiece>, positions: ArrayLike<number>, y: number): GarmentGirth | null {
  const radii = new Float32Array(DIRECTIONS);
  for (const piece of pieces) {
    if (piece.limb) continue;
    const tris = piece.indices, start = piece.startVertex;
    for (let t = 0; t + 2 < tris.length; t += 3) {
      const corners = [start + tris[t], start + tris[t + 1], start + tris[t + 2]];
      let firstX = 0, firstZ = 0, found = 0;
      for (let edge = 0; edge < 3; edge++) {
        const from = corners[edge], to = corners[(edge + 1) % 3];
        const fy = positions[from * 3 + 1], ty = positions[to * 3 + 1];
        if (!((fy <= y && ty > y) || (ty <= y && fy > y))) continue;
        const fraction = (y - fy) / (ty - fy);
        const x = positions[from * 3] + (positions[to * 3] - positions[from * 3]) * fraction;
        const z = positions[from * 3 + 2] + (positions[to * 3 + 2] - positions[from * 3 + 2]) * fraction;
        if (found === 0) { firstX = x; firstZ = z; found = 1; } else { addSegment(radii, firstX, firstZ, x, z); break; }
      }
    }
  }
  let covered = 0;
  for (const radius of radii) if (radius > 0) covered++;
  if (covered < MIN_COVERAGE * DIRECTIONS) return null;
  // Longer gaps are openings in the dress; they are reported.
  let bridgedDirections = 0;
  if (covered < DIRECTIONS) {
    const first = radii.findIndex((radius) => radius > 0);
    for (let offset = 0; offset < DIRECTIONS;) {
      const start = (first + offset) % DIRECTIONS;
      if (radii[start] > 0) { offset++; continue; }
      let length = 0;
      while (length < DIRECTIONS && radii[(start + length) % DIRECTIONS] <= 0) length++;
      if (length > SMALL_GAP) bridgedDirections += length;
      offset += length;
    }
  }
  closeMissingSamples(radii);
  return { girth: circumferenceOfRadii(radii), bridged: bridgedDirections / DIRECTIONS };
}

/** Ease at each ring: the dress's girth minus the body's, in centimetres. */
export function measureEase(pieces: ReadonlyArray<EasePiece>, positions: ArrayLike<number>, rings: ReadonlyArray<EaseRing>): EaseReading[] {
  return rings.map((ring) => {
    const measured = garmentGirth(pieces, positions, ring.y);
    const garmentCm = measured === null ? null : measured.girth * 100;
    return { id: ring.id, label: ring.label, bodyCm: ring.bodyCm, garmentCm, easeCm: garmentCm === null ? null : garmentCm - ring.bodyCm, bridged: measured?.bridged ?? 0 };
  });
}
