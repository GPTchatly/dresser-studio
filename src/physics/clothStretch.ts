// NEW (body sizes stage 3): the stretch map. How far the cloth on screen is pulled longer than its
// cut, measured against each piece's stress-free pattern mesh (`materialPositions`, the same rest
// shape NeDO simulates from). Each triangle's largest principal stretch is compared with its cut;
// cloth pressed shorter than its cut (folds, gathers) counts as zero.

/** A piece of the cloth: its vertices in the shared position buffer, its triangles and its cut. */
export interface StretchPiece {
  startVertex: number;
  vertexCount: number;
  /** Triangles, as vertex indices local to the piece. */
  indices: ArrayLike<number>;
  /** Stress-free positions of the piece's vertices, three per vertex, in metres. */
  materialPositions: ArrayLike<number>;
}

/** Stretch beyond the cut, in percent, for every vertex of every piece, and the largest value. */
export interface StretchMeasure {
  /** One array per piece, one value per vertex: the area-weighted mean of its triangles' stretch. */
  vertexPercent: Float32Array[];
  /** The largest vertex value anywhere on the cloth. */
  maxPercent: number;
}

/**
 * Largest principal stretch of one triangle, as a ratio (1 = as cut). Frame-free: the eigenvalues
 * of G⁻¹H, where G and H are the Gram matrices of two edges in the cut and on the body.
 */
export function triangleStretch(
  rest: ArrayLike<number>, ra: number, rb: number, rc: number,
  now: ArrayLike<number>, na: number, nb: number, nc: number,
): number {
  const e1x = rest[rb * 3] - rest[ra * 3], e1y = rest[rb * 3 + 1] - rest[ra * 3 + 1], e1z = rest[rb * 3 + 2] - rest[ra * 3 + 2];
  const e2x = rest[rc * 3] - rest[ra * 3], e2y = rest[rc * 3 + 1] - rest[ra * 3 + 1], e2z = rest[rc * 3 + 2] - rest[ra * 3 + 2];
  const f1x = now[nb * 3] - now[na * 3], f1y = now[nb * 3 + 1] - now[na * 3 + 1], f1z = now[nb * 3 + 2] - now[na * 3 + 2];
  const f2x = now[nc * 3] - now[na * 3], f2y = now[nc * 3 + 1] - now[na * 3 + 1], f2z = now[nc * 3 + 2] - now[na * 3 + 2];
  const g11 = e1x * e1x + e1y * e1y + e1z * e1z, g12 = e1x * e2x + e1y * e2y + e1z * e2z, g22 = e2x * e2x + e2y * e2y + e2z * e2z;
  const h11 = f1x * f1x + f1y * f1y + f1z * f1z, h12 = f1x * f2x + f1y * f2y + f1z * f2z, h22 = f2x * f2x + f2y * f2y + f2z * f2z;
  const det = g11 * g22 - g12 * g12;
  if (!(det > 1e-18)) return 1; // a degenerate cut triangle has no meaningful stretch
  // M = G⁻¹H; its eigenvalues are the squared principal stretches.
  const m11 = (g22 * h11 - g12 * h12) / det, m12 = (g22 * h12 - g12 * h22) / det;
  const m21 = (g11 * h12 - g12 * h11) / det, m22 = (g11 * h22 - g12 * h12) / det;
  const half = (m11 + m22) / 2, disc = half * half - (m11 * m22 - m12 * m21);
  const largest = half + Math.sqrt(Math.max(0, disc));
  return Math.sqrt(Math.max(0, largest));
}

/** Measures the whole cloth. `positions` is the shared buffer of all pieces, three per vertex, in metres. */
export function measureStretch(pieces: ReadonlyArray<StretchPiece>, positions: ArrayLike<number>): StretchMeasure {
  let maxPercent = 0;
  const vertexPercent = pieces.map((piece) => {
    const sum = new Float64Array(piece.vertexCount), weight = new Float64Array(piece.vertexCount);
    const rest = piece.materialPositions, tris = piece.indices, start = piece.startVertex;
    for (let t = 0; t + 2 < tris.length; t += 3) {
      const a = tris[t], b = tris[t + 1], c = tris[t + 2];
      const stretch = triangleStretch(rest, a, b, c, positions, start + a, start + b, start + c);
      // Weight by the triangle's cut area, so small slivers at a seam do not dominate a vertex.
      const ux = rest[b * 3] - rest[a * 3], uy = rest[b * 3 + 1] - rest[a * 3 + 1], uz = rest[b * 3 + 2] - rest[a * 3 + 2];
      const vx = rest[c * 3] - rest[a * 3], vy = rest[c * 3 + 1] - rest[a * 3 + 1], vz = rest[c * 3 + 2] - rest[a * 3 + 2];
      const area = Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
      const percent = Math.max(0, stretch - 1) * 100;
      for (const vertex of [a, b, c]) { sum[vertex] += percent * area; weight[vertex] += area; }
    }
    const out = new Float32Array(piece.vertexCount);
    for (let v = 0; v < piece.vertexCount; v++) {
      out[v] = weight[v] > 0 ? sum[v] / weight[v] : 0;
      if (out[v] > maxPercent) maxPercent = out[v];
    }
    return out;
  });
  return { vertexPercent, maxPercent };
}

/** The colour scale: percent of stretch beyond the cut, and its colour (linear RGB, 0–1). */
export const STRETCH_STOPS: ReadonlyArray<{ percent: number; color: readonly [number, number, number]; css: string }> = [
  { percent: 0, color: srgb(0xdc, 0xe0, 0xd8), css: '#dce0d8' },
  { percent: 1, color: srgb(0xdc, 0xe0, 0xd8), css: '#dce0d8' },
  { percent: 3, color: srgb(0xf0, 0xc2, 0x4b), css: '#f0c24b' },
  { percent: 6, color: srgb(0xd0, 0x45, 0x3a), css: '#d0453a' },
  { percent: 10, color: srgb(0x8a, 0x1c, 0x2c), css: '#8a1c2c' },
];

function srgb(r: number, g: number, b: number): readonly [number, number, number] {
  const linear = (value: number) => { const c = value / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return [linear(r), linear(g), linear(b)];
}

/** Writes the colour of `percent` (linear RGB) into `out` at `offset`. */
export function stretchColor(percent: number, out: Float32Array, offset: number): void {
  const stops = STRETCH_STOPS;
  let upper = 1;
  while (upper < stops.length - 1 && percent > stops[upper].percent) upper++;
  const low = stops[upper - 1], high = stops[upper];
  const t = Math.min(1, Math.max(0, (percent - low.percent) / (high.percent - low.percent)));
  for (let k = 0; k < 3; k++) out[offset + k] = low.color[k] + (high.color[k] - low.color[k]) * t;
}
