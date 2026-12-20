// Patch P2's per-triangle thread data, ported from Dresser's CUDA engine: thread_directions (backend/fibre_energy.py)
// and NedoEngine._grain_per_face (backend/nedo_engine.py). The library's thread pass (clothThreads.wgsl) reads it.
import type { ValidPiece } from './validation';

/**
 * _grain_per_face: each triangle's grainline in degrees, from fabric.grain by piece ID (0 = the pattern's +y). A
 * triangle belongs to the piece of its first vertex; a later piece wins, as the Python's loop. Float32, as its tensor.
 */
export function grainPerFace(triangles: ArrayLike<number>, pieces: readonly ValidPiece[] = [], grain: Readonly<Record<string, number>> = {}): Float32Array {
  const faceCount = Math.floor(triangles.length / 3);
  const angles = new Float32Array(faceCount);
  for (const piece of pieces) {
    const degrees = Object.hasOwn(grain, piece.id) ? Number(grain[piece.id]) : 0;
    if (!degrees) continue;
    const end = piece.startVertex + piece.vertexCount;
    for (let face = 0; face < faceCount; face++) {
      const first = triangles[face * 3];
      if (first >= piece.startVertex && first < end) angles[face] = degrees;
    }
  }
  return angles;
}

/**
 * thread_directions: per triangle, 9 floats for the library's ClothThreads.faces: the rest-shape inverse in the flat
 * pattern frame (m00, m01, m10, m11, row-major), the warp (x, y) and weft (x, y) directions, and the rest area.
 * Computed in float64 from the float32 pattern, then stored as float32, as the Python's .double() and .float().
 * Warp is +y turned counter-clockwise by the grain; weft is the warp turned clockwise by 90 degrees. A triangle with
 * no area in the pattern plane gets area 0 and carries no thread energy.
 */
export function threadFaces(rest: Float32Array, triangles: ArrayLike<number>, grainDegrees: Float32Array): Float32Array {
  const faceCount = Math.floor(triangles.length / 3);
  const out = new Float32Array(faceCount * 9);
  for (let face = 0; face < faceCount; face++) {
    const a = triangles[face * 3], b = triangles[face * 3 + 1], c = triangles[face * 3 + 2];
    const ax = rest[a * 3], ay = rest[a * 3 + 1];
    const d00 = rest[b * 3] - ax, d10 = rest[b * 3 + 1] - ay;   // column 0: b - a
    const d01 = rest[c * 3] - ax, d11 = rest[c * 3 + 1] - ay;   // column 1: c - a
    const det = d00 * d11 - d01 * d10;
    const usable = Math.abs(det) > 1e-14;
    const safe = usable ? det : 1;
    const theta = grainDegrees[face] * (Math.PI / 180.0);
    const sin = Math.sin(theta), cos = Math.cos(theta);
    out.set([d11 / safe, -d01 / safe, -d10 / safe, d00 / safe, -sin, cos, cos, sin, usable ? 0.5 * Math.abs(det) : 0], face * 9);
  }
  return out;
}
