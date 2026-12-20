// ONLINE: how sewn seams bend, ported from backend/nedo_engine.py. The vendored
// library takes the hinges and their weights (extraHinges, hingeWeightScale); this file decides them, as the
// local engine does in seam_hinges, seam_allowance_scale and _rebuild_solver.
// tests/engine-seams.test.mjs holds them to the Python's own results (tools/reference/patch-vectors.py).
import { SceneValidationError } from './validation';
import type { ValidPiece } from './validation';

/** A sewn seam is the cloth plus its two allowances: it bends this many times as stiffly (layered textiles add). */
export const SEAM_BENDING_FACTOR = 2.0;
/** Cloth within this distance (m, rest space) of a sewn vertex of its own piece lies on the seam allowance... */
export const SEAM_ALLOWANCE_WIDTH = 0.020;
/** ...and bends this many times as stiffly: two layers held by the stitching. */
export const SEAM_ALLOWANCE_FACTOR = 4.0;
/**
 * ONLINE (review of Stage 3): bounds on preparing the seams of a crafted file, which the local engine does not have.
 * Real patterns have at most 0.41 seam hinges per boundary edge and make at most 14,309 allowance distance checks
 * (11 patterns, 13 scenes at balanced and precise, measured 2026-12-15); validation.MAX_SEAM_PARTNERS bounds the
 * pairs seamHinges tries.
 */
export const MAX_SEAM_HINGES_PER_BOUNDARY_EDGE = 1;
export const MAX_ALLOWANCE_CHECKS = 4_000_000;

/**
 * seam_hinges: bending hinges across sewn seams, 4 indices each as (opposite, opposite, edge, edge). A boundary
 * edge whose two ends are sewn point to point (ratio 0, segment of one vertex) to the two ends of another boundary
 * edge forms one hinge with it, flat at rest. A dart's point sews an edge to its neighbour; that shares a vertex
 * and has no hinge. The order follows the boundary edges as the faces list them, as the Python does.
 */
export function seamHinges(triangles: ArrayLike<number>, stitches: ArrayLike<number>, ratios: ArrayLike<number>): Uint32Array {
  // Boundary edges (one face) with their opposite vertex, in the order the faces first name them.
  const opposite = new Map<string, number | null>();
  const ends = new Map<string, [number, number]>();
  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t], b = triangles[t + 1], c = triangles[t + 2];
    for (const [u, v, w] of [[a, b, c], [b, c, a], [c, a, b]]) {
      const lo = Math.min(u, v), hi = Math.max(u, v), key = `${lo},${hi}`;
      if (opposite.has(key)) opposite.set(key, null);
      else { opposite.set(key, w); ends.set(key, [lo, hi]); }
    }
  }
  // Boundary edges by a numeric key (lo * vertexBound + hi), so the pair loop below builds no strings.
  let vertexBound = 1;
  for (let t = 0; t < triangles.length; t++) vertexBound = Math.max(vertexBound, triangles[t] + 1);
  const numeric = (lo: number, hi: number) => lo * vertexBound + hi;
  const boundary = new Map<string, number>(), boundaryByNumber = new Map<number, number>();
  for (const [key, w] of opposite) if (w !== null) { boundary.set(key, w); const [lo, hi] = ends.get(key)!; boundaryByNumber.set(numeric(lo, hi), w); }
  const limit = boundary.size * MAX_SEAM_HINGES_PER_BOUNDARY_EDGE;
  const partners = new Map<number, Set<number>>();
  const partner = (x: number, y: number) => { let set = partners.get(x); if (!set) partners.set(x, set = new Set()); set.add(y); };
  for (let s = 0; s < ratios.length; s++) {
    const a = stitches[s * 3], b = stitches[s * 3 + 1], c = stitches[s * 3 + 2];
    if (ratios[s] === 0 && b === c) { partner(a, b); partner(b, a); }
  }
  const hinges: number[] = [];
  const seen = new Set<string>();
  for (const [key, own] of boundary) {
    const [u, v] = ends.get(key)!;
    for (const pu of partners.get(u) ?? []) {
      for (const pv of partners.get(v) ?? []) {
        const far = pu < vertexBound && pv < vertexBound ? boundaryByNumber.get(numeric(Math.min(pu, pv), Math.max(pu, pv))) : undefined;
        // Six different vertices first: a try that fails it builds no strings.
        if (far === undefined || !allDifferent([u, v, pu, pv, own, far])) continue;
        const other = `${Math.min(pu, pv)},${Math.max(pu, pv)}`;
        const pair = key < other ? `${key}|${other}` : `${other}|${key}`;
        if (!seen.has(pair)) {
          seen.add(pair);
          hinges.push(own, far, u, v);
          if (hinges.length / 4 > limit) {
            throw new SceneValidationError('The seams join more edge pairs than the pattern has edges. Sew each seam once, between two edges.');
          }
        }
      }
    }
  }
  return Uint32Array.from(hinges);
}

/** No two of the values are equal (as new Set(values).size === values.length, without building a set). */
function allDifferent(values: readonly number[]): boolean {
  for (let i = 1; i < values.length; i++) for (let j = 0; j < i; j++) if (values[i] === values[j]) return false;
  return true;
}

/** Each vertex's piece number, as the Python numbers the scene's pieces (vertices in no piece count as the first). */
export function pieceNumbers(vertexCount: number, pieces: readonly ValidPiece[] = []): Int32Array {
  const piece = new Int32Array(vertexCount);
  pieces.forEach((entry, number) => piece.fill(number, entry.startVertex, Math.min(vertexCount, entry.startVertex + entry.vertexCount)));
  return piece;
}

/**
 * seam_allowance_scale: per hinge, `factor` where the midpoint of its edge (columns 2 and 3) lies within `width` of a
 * sewn vertex of its own piece (the piece of column 2), 1 elsewhere. Distances in float32, compared with the width in
 * float32, as the Python's float32 tensors.
 */
export function seamAllowanceScale(rest: Float32Array, hinges: Uint32Array, stitches: ArrayLike<number>, piece: Int32Array,
  width = SEAM_ALLOWANCE_WIDTH, factor = SEAM_ALLOWANCE_FACTOR, budget = MAX_ALLOWANCE_CHECKS): Float32Array {
  const count = hinges.length / 4;
  const scale = new Float32Array(count).fill(1);
  if (count === 0 || stitches.length === 0 || factor === 1) return scale;
  // Sewn vertices by piece, in a grid of `width` cells so each hinge looks only at its neighbourhood.
  const sewn = [...new Set(Array.from(stitches))];
  const cells = new Map<string, number[]>();
  const cell = (x: number, y: number, z: number, p: number) => `${p}:${Math.floor(x / width)},${Math.floor(y / width)},${Math.floor(z / width)}`;
  for (const s of sewn) {
    const key = cell(rest[s * 3], rest[s * 3 + 1], rest[s * 3 + 2], piece[s]);
    let list = cells.get(key); if (!list) cells.set(key, list = []); list.push(s);
  }
  const limit = Math.fround(width);
  let checks = 0;
  for (let h = 0; h < count; h++) {
    const k = hinges[h * 4 + 2], l = hinges[h * 4 + 3], p = piece[k];
    const mx = Math.fround(Math.fround(rest[k * 3] + rest[l * 3]) / 2);
    const my = Math.fround(Math.fround(rest[k * 3 + 1] + rest[l * 3 + 1]) / 2);
    const mz = Math.fround(Math.fround(rest[k * 3 + 2] + rest[l * 3 + 2]) / 2);
    const cx = Math.floor(mx / width), cy = Math.floor(my / width), cz = Math.floor(mz / width);
    let near = false;
    for (let dx = -1; dx <= 1 && !near; dx++) for (let dy = -1; dy <= 1 && !near; dy++) for (let dz = -1; dz <= 1 && !near; dz++) {
      for (const s of cells.get(`${p}:${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
        if (++checks > budget) throw new SceneValidationError('The pattern has too many sewn points close together to prepare its seams. Simplify the seams or use a coarser mesh.');
        if (Math.fround(Math.hypot(mx - rest[s * 3], my - rest[s * 3 + 1], mz - rest[s * 3 + 2])) <= limit) { near = true; break; }
      }
    }
    if (near) scale[h] = factor;
  }
  return scale;
}

/**
 * The bending weight multiplier of every hinge the library builds (its mesh hinges, then `seamHingeCount` seam
 * hinges appended last): the allowance factor, and for a seam hinge also SEAM_BENDING_FACTOR, as _rebuild_solver
 * weights seam hinges by SEAM_BENDING_FACTOR * edge_ke * length and then multiplies every hinge by the allowance scale.
 */
export function hingeWeights(rest: Float32Array, stitches: ArrayLike<number>, piece: Int32Array, seamHingeCount: number) {
  return (hinges: Uint32Array): Float32Array => {
    const scale = seamAllowanceScale(rest, hinges, stitches, piece);
    for (let h = scale.length - seamHingeCount; h < scale.length; h++) scale[h] *= SEAM_BENDING_FACTOR;
    return scale;
  };
}
