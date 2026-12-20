// NEW (appearance step 6): hair resting on the cloth (PLAN-appearance-and-prints.md §4.4).
// NeDO does not know about hair: the dress is simulated alone. After every cloth frame (at rest, while
// simulating and in playback) the hair that lies inside or behind the cloth is pushed out to rest on it.
// The push is one way: the dress does not feel the hair's weight.
//
// The hair is moved through "probes": a free strand's own points, or the centre line of a tail or braid,
// whose cards all move with it so the tail keeps its round section. Each probe has a clearance (how far
// above the cloth it rests). The cloth is read as a field of "needles": each cloth vertex covers the
// space a few centimetres behind and in front of it along its outward normal, and a probe takes the
// weighted plane of the needles around it that face the way the body faces under it (so the dress's far
// side, reaching through a thin part of the body, is never taken for the cloth the hair lies on).
import type { HairGuides } from './guides';

/** How the hair of one style rests on the cloth. Built once per hair mesh; rest positions are kept. */
export interface HairDrape {
  /** Rest positions of the probes (x, y, z each). */
  probes: Float32Array;
  /** Height above the cloth each probe rests at, metres. */
  clearance: Float32Array;
  /** 1 where a probe is low enough to meet the cloth (below the chin, with a collar's allowance). */
  eligible: Uint8Array;
  /** Chains of probes (start, count pairs), root to tip: the push is eased along them. */
  runs: Int32Array;
  /** Probe of each card vertex, or −1 for vertices that never move (hair high on the head). */
  vertexProbe: Int32Array;
  /** Card vertex positions at rest. */
  rest: Float32Array;
  /** Probe that each solid part (by hair part name) follows rigidly. */
  anchors: Record<string, number>;
  /** The body's outward normal under each probe, at rest (zero where it is not known). */
  outward: Float32Array;
}

/** The standing body the hair grows on, for the outward direction under each probe. */
export interface HairBody { positions: ArrayLike<number>; normals: ArrayLike<number> }

/** Probes higher than this above the chin never meet the cloth (metres). */
const COLLAR_ALLOWANCE = 0.03;

/** The drape of a style's cards: the vertex order is that of `createHairCardGeometry` (two vertices per guide point). */
export function createHairDrape(guides: HairGuides, chinY: number, rest: Float32Array, body?: HairBody | null): HairDrape | null {
  const probes: number[] = [], clearance: number[] = [], runs: number[] = [];
  const low = (y: number) => y < chinY + COLLAR_ALLOWANCE;
  // Tails and braids: their centre lines.
  const chainBase: number[] = [];
  for (const chain of guides.chains ?? []) {
    let reaches = false;
    for (let k = 1; k < chain.points.length; k += 3) if (low(chain.points[k])) { reaches = true; break; }
    if (!reaches) { chainBase.push(-1); continue; }
    chainBase.push(probes.length / 3);
    runs.push(probes.length / 3, chain.points.length / 3);
    for (let k = 0; k < chain.points.length; k++) probes.push(chain.points[k]);
    for (let k = 0; k < chain.clearance.length; k++) clearance.push(chain.clearance[k]);
  }
  const vertexCount = rest.length / 3, vertexProbe = new Int32Array(vertexCount).fill(-1);
  let vertex = 0;
  for (const guide of guides.guides) {
    const count = guide.points.length / 3;
    if (guide.chain) {
      const base = chainBase[guide.chain.index];
      if (base >= 0) for (let k = 0; k < count; k++) vertexProbe[vertex + k * 2] = vertexProbe[vertex + k * 2 + 1] = base + guide.chain.offset + k;
    } else {
      let reaches = false;
      for (let k = 1; k < guide.points.length; k += 3) if (low(guide.points[k])) { reaches = true; break; }
      if (reaches) {
        const base = probes.length / 3;
        runs.push(base, count);
        for (let k = 0; k < guide.points.length; k++) probes.push(guide.points[k]);
        for (let k = 0; k < count; k++) { clearance.push(guide.clearance); vertexProbe[vertex + k * 2] = vertexProbe[vertex + k * 2 + 1] = base + k; }
      }
    }
    vertex += count * 2;
  }
  if (vertex !== vertexCount) throw new Error('The hair cards do not match their guides.');
  if (!probes.length) return null;
  const anchors: Record<string, number> = {};
  for (const solid of guides.solids) {
    if (!solid.anchor) continue;
    const base = chainBase[solid.anchor.chain];
    if (base >= 0) anchors[solid.kind] = base + solid.anchor.point;
  }
  const probeArray = Float32Array.from(probes), eligible = new Uint8Array(probeArray.length / 3);
  for (let k = 0; k < eligible.length; k++) eligible[k] = low(probeArray[k * 3 + 1]) ? 1 : 0;
  return { probes: probeArray, clearance: Float32Array.from(clearance), eligible, runs: Int32Array.from(runs), vertexProbe, rest: rest.slice(), anchors, outward: outwardUnder(probeArray, eligible, chinY, body) };
}

/** The normal of the body vertex nearest each eligible probe (searched on a 3 cm grid, out to 12 cm). */
function outwardUnder(probes: Float32Array, eligible: Uint8Array, chinY: number, body?: HairBody | null): Float32Array {
  const outward = new Float32Array(probes.length);
  if (!body) return outward;
  const { positions, normals } = body, cell = 0.03, grid = new Map<number, number[]>();
  const key = (i: number, j: number, k: number) => ((i + 512) * 1024 + (j + 512)) * 1024 + (k + 512);
  for (let v = 0; v < positions.length / 3; v++) {
    const y = positions[v * 3 + 1]; if (y > chinY + 0.15 || y < chinY - 1.2) continue;
    const id = key(Math.floor(positions[v * 3] / cell), Math.floor(y / cell), Math.floor(positions[v * 3 + 2] / cell));
    let list = grid.get(id); if (!list) grid.set(id, list = []); list.push(v);
  }
  for (let p = 0; p < eligible.length; p++) {
    if (!eligible[p]) continue;
    const x = probes[p * 3], y = probes[p * 3 + 1], z = probes[p * 3 + 2], i = Math.floor(x / cell), j = Math.floor(y / cell), k = Math.floor(z / cell);
    let best = -1, distance = Infinity;
    for (let ring = 1; ring <= 4 && best < 0; ring++) {
      for (let a = -ring; a <= ring; a++) for (let b = -ring; b <= ring; b++) for (let c = -ring; c <= ring; c++) {
        const list = grid.get(key(i + a, j + b, k + c)); if (!list) continue;
        for (const v of list) {
          const d = (positions[v * 3] - x) ** 2 + (positions[v * 3 + 1] - y) ** 2 + (positions[v * 3 + 2] - z) ** 2;
          if (d < distance) { distance = d; best = v; }
        }
      }
    }
    if (best >= 0) { outward[p * 3] = normals[best * 3]; outward[p * 3 + 1] = normals[best * 3 + 1]; outward[p * 3 + 2] = normals[best * 3 + 2]; }
  }
  return outward;
}

/** Cloth surface for one frame: positions, and triangles wound so their normals face away from the body. */
export interface ClothFrame { positions: ArrayLike<number>; triangles: ArrayLike<number> }

/**
 * How far behind the cloth (metres) hair is still taken to be under it and pushed out. In mid-stride the dress
 * bridges the spine's hollow and swings about 4 cm off the hair skinned to the back. Needles of the far side of
 * a thin part of the body that reach this deep are left out by facing (see `push`).
 */
const BEHIND = 0.06;
/** How far in front of the cloth a probe is still checked (the largest clearance, a tail's half depth). */
const AHEAD = 0.03;
/** Most the push may change per metre along a strand, so hair eases onto the cloth at a neckline. */
const EASE = 0.5;
/** Points of a chain looked up first (see `restOnCloth`). */
const STRIDE = 3;
/** Extra clearance of a point drawn across a gap, for the curve of the cloth under the chord. */
const CHORD = 0.001;
/** Cosine between two pushes for the cloth between them to count as flat. */
const FLAT = 0.995;
/** Two points clear of the cloth by this much (metres) leave the points between clear: a ringlet's coil swings about 2 cm. */
const CLEAR = 0.025;
/** Least cosine between a needle and the way the cloth faces at a probe for the needle to count. */
const FACING = 0.3;

/**
 * The cloth as a field of needles in a grid around the hair. Reused between frames: its arrays grow as
 * needed and are never shrunk.
 */
export class ClothField {
  private normals = new Float32Array(0);
  private inside = new Uint8Array(0);
  private starts = new Int32Array(0);
  /** Each needle in a cell: its cloth vertex and normal (x, y, z, nx, ny, nz), packed for a fast scan. */
  private items = new Float32Array(0);
  private stamp = new Int32Array(0);
  private min = [0, 0, 0];
  private dims = [0, 0, 0];
  private cell = 0.02;
  private radius = 0.02;
  /** Scratch for `push`: the needles within reach (item offset, height). */
  private near = new Float32Array(256);
  /** False when no cloth lies near the hair. */
  ready = false;

  /** Builds the field for the cloth near the box [min, max] (the hair probes' bounds). */
  build(cloth: ClothFrame, min: ArrayLike<number>, max: ArrayLike<number>): void {
    const { positions, triangles } = cloth, vertexCount = positions.length / 3;
    this.ready = false;
    if (!vertexCount || !triangles.length) return;
    if (this.normals.length < vertexCount * 3) { this.normals = new Float32Array(vertexCount * 3); this.inside = new Uint8Array(vertexCount); }
    const normals = this.normals, inside = this.inside, pad = BEHIND + 0.05;
    normals.fill(0, 0, vertexCount * 3); inside.fill(0, 0, vertexCount);
    let any = false;
    for (let v = 0; v < vertexCount; v++) {
      const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
      if (x > min[0] - pad && x < max[0] + pad && y > min[1] - pad && y < max[1] + pad && z > min[2] - pad && z < max[2] + pad) { inside[v] = 1; any = true; }
    }
    if (!any) return;
    // Area-weighted vertex normals of the triangles near the hair, and their mean edge length.
    let edges = 0, edgeCount = 0;
    for (let t = 0; t < triangles.length; t += 3) {
      const a = triangles[t], b = triangles[t + 1], c = triangles[t + 2];
      if (!inside[a] && !inside[b] && !inside[c]) continue;
      const ux = positions[b * 3] - positions[a * 3], uy = positions[b * 3 + 1] - positions[a * 3 + 1], uz = positions[b * 3 + 2] - positions[a * 3 + 2];
      const vx = positions[c * 3] - positions[a * 3], vy = positions[c * 3 + 1] - positions[a * 3 + 1], vz = positions[c * 3 + 2] - positions[a * 3 + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      normals[a * 3] += nx; normals[a * 3 + 1] += ny; normals[a * 3 + 2] += nz;
      normals[b * 3] += nx; normals[b * 3 + 1] += ny; normals[b * 3 + 2] += nz;
      normals[c * 3] += nx; normals[c * 3 + 1] += ny; normals[c * 3 + 2] += nz;
      edges += Math.sqrt(ux * ux + uy * uy + uz * uz) + Math.sqrt(vx * vx + vy * vy + vz * vz); edgeCount += 2;
    }
    for (let v = 0; v < vertexCount; v++) {
      if (!inside[v]) continue;
      const length = Math.sqrt(normals[v * 3] * normals[v * 3] + normals[v * 3 + 1] * normals[v * 3 + 1] + normals[v * 3 + 2] * normals[v * 3 + 2]);
      if (length < 1e-12) { inside[v] = 0; continue; }
      normals[v * 3] /= length; normals[v * 3 + 1] /= length; normals[v * 3 + 2] /= length;
    }
    // A probe reads the needles within about one cloth edge and a quarter of it. A cell is twice that wide,
    // and each needle sample marks the 2×2×2 cells around it, so a probe finds every needle within reach in
    // its own cell.
    this.radius = Math.min(0.05, Math.max(0.01, 1.25 * (edgeCount ? edges / edgeCount : 0.02)));
    this.cell = 2 * this.radius;
    const cell = this.cell;
    for (let axis = 0; axis < 3; axis++) {
      this.min[axis] = min[axis] - pad;
      this.dims[axis] = Math.max(1, Math.ceil((max[axis] + pad - this.min[axis]) / cell));
    }
    const cells = this.dims[0] * this.dims[1] * this.dims[2];
    if (this.starts.length < cells + 1) { this.starts = new Int32Array(cells + 1); this.stamp = new Int32Array(cells); }
    const starts = this.starts, stamp = this.stamp;
    starts.fill(0, 0, cells + 1); stamp.fill(-1, 0, cells);
    // Two passes over the same needle cells: count, then fill.
    const visit = (each: (cellIndex: number, vertex: number) => void) => {
      const [dx, dy, dz] = this.dims, step = this.radius;
      for (let v = 0; v < vertexCount; v++) {
        if (!inside[v]) continue;
        const nx = normals[v * 3], ny = normals[v * 3 + 1], nz = normals[v * 3 + 2];
        for (let along = -BEHIND; along <= AHEAD + 1e-9; along += step) {
          const fx = (positions[v * 3] + nx * along - this.min[0]) / cell, fy = (positions[v * 3 + 1] + ny * along - this.min[1]) / cell, fz = (positions[v * 3 + 2] + nz * along - this.min[2]) / cell;
          const ix = Math.floor(fx - 0.5), iy = Math.floor(fy - 0.5), iz = Math.floor(fz - 0.5);
          for (let i = ix; i <= ix + 1; i++) { if (i < 0 || i >= dx) continue;
            for (let j = iy; j <= iy + 1; j++) { if (j < 0 || j >= dy) continue;
              for (let k = iz; k <= iz + 1; k++) { if (k < 0 || k >= dz) continue;
                const index = (i * dy + j) * dz + k;
                if (stamp[index] === v) continue;
                stamp[index] = v; each(index, v);
              } } }
        }
      }
    };
    visit((index) => { starts[index + 1]++; });
    for (let k = 0; k < cells; k++) starts[k + 1] += starts[k];
    const total = starts[cells];
    if (this.items.length < total * 6) this.items = new Float32Array(Math.ceil(total * 1.25) * 6);
    const fill = starts.slice(0, cells), items = this.items;
    stamp.fill(-1, 0, cells);
    visit((index, vertex) => {
      const at = fill[index]++ * 6;
      items[at] = positions[vertex * 3]; items[at + 1] = positions[vertex * 3 + 1]; items[at + 2] = positions[vertex * 3 + 2];
      items[at + 3] = normals[vertex * 3]; items[at + 4] = normals[vertex * 3 + 1]; items[at + 5] = normals[vertex * 3 + 2];
    });
    this.ready = total > 0;
  }

  /** How far the last `push` point was above its resting height (metres; Infinity when no cloth was near). */
  spare = Infinity;

  /**
   * The push (world, metres) that brings a point to rest `clearance` above the cloth, written to `out`.
   * Returns false (and zero) when the point is clear of the cloth or not over it.
   */
  push(x: number, y: number, z: number, clearance: number, out: Float32Array, at: number, facing?: ArrayLike<number>, facingAt = 0): boolean {
    out[at] = out[at + 1] = out[at + 2] = 0;
    this.spare = Infinity;
    if (!this.ready) return false;
    const cell = this.cell, [dx, dy, dz] = this.dims;
    const i = Math.floor((x - this.min[0]) / cell), j = Math.floor((y - this.min[1]) / cell), k = Math.floor((z - this.min[2]) / cell);
    if (i < 0 || j < 0 || k < 0 || i >= dx || j >= dy || k >= dz) return false;
    const index = (i * dy + j) * dz + k, items = this.items, r2 = this.radius * this.radius, ahead = AHEAD + clearance;
    const first = this.starts[index] * 6, last = this.starts[index + 1] * 6;
    // One scan keeps the needles within reach. The way the cloth faces here is the body's outward direction
    // under the point (`facing`), or else that of the needle nearest the point. Needles facing another way
    // (the other side of the dress, reaching through a thin part of the body such as the armhole) are left out.
    let found = 0, best = Infinity, fx = 0, fy = 0, fz = 0;
    const near = this.near.length >= (last - first) / 6 * 2 ? this.near : (this.near = new Float32Array((last - first) / 3 + 64));
    for (let at = first; at < last; at += 6) {
      const ox = x - items[at], oy = y - items[at + 1], oz = z - items[at + 2];
      const h = ox * items[at + 3] + oy * items[at + 4] + oz * items[at + 5];
      if (h < -BEHIND || h > ahead) continue;
      const distance = ox * ox + oy * oy + oz * oz, lateral = distance - h * h;
      if (lateral >= r2) continue;
      near[found * 2] = at; near[found * 2 + 1] = h; found++;
      if (distance < best) { best = distance; fx = items[at + 3]; fy = items[at + 4]; fz = items[at + 5]; }
    }
    if (!found) return false;
    if (facing) {
      const ux = facing[facingAt], uy = facing[facingAt + 1], uz = facing[facingAt + 2];
      if (ux * ux + uy * uy + uz * uz > 0.25) { fx = ux; fy = uy; fz = uz; }
    }
    let weight = 0, nx = 0, ny = 0, nz = 0, height = 0, cx = 0, cy = 0, cz = 0;
    for (let n = 0; n < found; n++) {
      const at = near[n * 2], h = near[n * 2 + 1];
      const ax = items[at + 3], ay = items[at + 4], az = items[at + 5];
      if (ax * fx + ay * fy + az * fz < FACING) continue;
      const ox = x - items[at], oy = y - items[at + 1], oz = z - items[at + 2];
      const lateral = ox * ox + oy * oy + oz * oz - h * h;
      // A surface the point lies well in front of (another fold, the bust's underside) says little about the
      // cloth it rests on: it counts for less the farther in front it is.
      const u = 1 - lateral / r2, over = h > clearance ? (h - clearance) / 0.008 : 0, over2 = over * over, w = u * u / (1 + over2 * over2);
      weight += w; height += w * h;
      nx += w * ax; ny += w * ay; nz += w * az;
      cx += w * items[at]; cy += w * items[at + 1]; cz += w * items[at + 2];
    }
    if (weight < 1e-6) return false;
    height /= weight;
    this.spare = height - clearance;
    if (height >= clearance) return false;
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz); if (length < 1e-9) return false;
    nx /= length; ny /= length; nz /= length;
    // Past the cloth's edge (a neckline) the needles all lie to one side: the push fades out there.
    cx = x - cx / weight; cy = y - cy / weight; cz = z - cz / weight;
    const along = cx * nx + cy * ny + cz * nz, beyond = Math.sqrt(Math.max(0, cx * cx + cy * cy + cz * cz - along * along));
    const fade = 1 - smooth(0.4 * this.radius, 0.9 * this.radius, beyond);
    if (fade <= 0) return false;
    const amount = (clearance - height) * fade;
    out[at] = nx * amount; out[at + 1] = ny * amount; out[at + 2] = nz * amount;
    return true;
  }
}

const smooth = (edge0: number, edge1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0))); return t * t * (3 - 2 * t); };

/** Scratch: how far above its resting height each probe was found. */
let spareOf = new Float32Array(0);

/** Bounds of the eligible probes (world positions). False if there are none. */
function eligibleBounds(drape: HairDrape, world: Float32Array, min: number[], max: number[]): boolean {
  min[0] = min[1] = min[2] = Infinity; max[0] = max[1] = max[2] = -Infinity;
  let any = false;
  for (let p = 0; p < drape.eligible.length; p++) {
    if (!drape.eligible[p]) continue;
    any = true;
    for (let axis = 0; axis < 3; axis++) { const value = world[p * 3 + axis]; if (value < min[axis]) min[axis] = value; if (value > max[axis]) max[axis] = value; }
  }
  return any;
}

/**
 * The push of every probe (world, metres) for the cloth of one frame. `world` holds the probes where they
 * are this frame (their rest positions for the standing mannequin). Returns the number of probes moved.
 */
export function restOnCloth(drape: HairDrape, world: Float32Array, cloth: ClothFrame | null, field: ClothField, out: Float32Array, outward: Float32Array = drape.outward): number {
  out.fill(0);
  const min = [0, 0, 0], max = [0, 0, 0];
  if (!cloth || !eligibleBounds(drape, world, min, max)) return 0;
  field.build(cloth, min, max);
  if (!field.ready) return 0;
  // Every third point of a chain is looked up first (they are about a centimetre apart). Between two that
  // agree (both pushed, or both well clear of the cloth) the push is drawn straight across; elsewhere every
  // point is looked up.
  let moved = 0;
  const eligible = drape.eligible, clearance = drape.clearance, count = eligible.length;
  if (spareOf.length < count) spareOf = new Float32Array(count);
  const look = (p: number) => {
    spareOf[p] = Infinity;
    if (!eligible[p]) return;
    if (field.push(world[p * 3], world[p * 3 + 1], world[p * 3 + 2], clearance[p], out, p * 3, outward, p * 3)) moved++;
    spareOf[p] = field.spare;
  };
  for (let r = 0; r < drape.runs.length; r += 2) {
    const start = drape.runs[r], end = start + drape.runs[r + 1];
    let previous = start;
    look(start);
    for (let p = start + STRIDE; ; p += STRIDE) {
      const next = Math.min(p, end - 1);
      if (next <= previous) break;
      look(next);
      const a = spareOf[previous], b = spareOf[next];
      // Both pushed the same way (flat cloth between them), or both well clear of it.
      const pa = previous * 3, pb = next * 3;
      const bothPushed = a < 0 && b < 0 && out[pa] * out[pb] + out[pa + 1] * out[pb + 1] + out[pa + 2] * out[pb + 2] > FLAT * Math.sqrt((out[pa] * out[pa] + out[pa + 1] * out[pa + 1] + out[pa + 2] * out[pa + 2]) * (out[pb] * out[pb] + out[pb + 1] * out[pb + 1] + out[pb + 2] * out[pb + 2]));
      const bothClear = a > CLEAR && b > CLEAR;
      let gap = true;
      for (let q = previous + 1; q < next; q++) if (!eligible[q]) gap = false;
      if (gap && eligible[previous] && eligible[next] && (bothPushed || bothClear)) {
        if (bothPushed) {
          // The cloth under each end (its resting point less its clearance along the push), drawn straight
          // across; each point between rests on that line by its own height (a wave may dip deeper), with a
          // millimetre more for the curve of the cloth under the chord (the side of the bust).
          let nx = out[pa] + out[pb], ny = out[pa + 1] + out[pb + 1], nz = out[pa + 2] + out[pb + 2];
          const length = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1; nx /= length; ny /= length; nz /= length;
          const ax = world[pa] + out[pa] - nx * clearance[previous], ay = world[pa + 1] + out[pa + 1] - ny * clearance[previous], az = world[pa + 2] + out[pa + 2] - nz * clearance[previous];
          const bx = world[pb] + out[pb] - nx * clearance[next], by = world[pb + 1] + out[pb + 1] - ny * clearance[next], bz = world[pb + 2] + out[pb + 2] - nz * clearance[next];
          for (let q = previous + 1; q < next; q++) {
            const t = (q - previous) / (next - previous), at = q * 3;
            const h = (world[at] - ax - (bx - ax) * t) * nx + (world[at + 1] - ay - (by - ay) * t) * ny + (world[at + 2] - az - (bz - az) * t) * nz;
            const amount = clearance[q] + CHORD - h;
            spareOf[q] = -amount;
            if (amount <= 0) continue;
            out[at] = nx * amount; out[at + 1] = ny * amount; out[at + 2] = nz * amount; moved++;
          }
        } else for (let q = previous + 1; q < next; q++) spareOf[q] = Infinity;
      } else for (let q = previous + 1; q < next; q++) look(q);
      previous = next;
      if (next === end - 1) break;
    }
  }
  if (!moved) return 0;
  // Ease along each chain: the push changes by at most EASE per metre, both ways, so a strand climbs onto
  // the cloth at a neckline instead of stepping up.
  const runs = drape.runs, size = (p: number) => Math.sqrt(out[p * 3] * out[p * 3] + out[p * 3 + 1] * out[p * 3 + 1] + out[p * 3 + 2] * out[p * 3 + 2]);
  for (let r = 0; r < runs.length; r += 2) {
    const start = runs[r], end = start + runs[r + 1];
    let any = false;
    for (let p = start; p < end && !any; p++) any = out[p * 3] !== 0 || out[p * 3 + 1] !== 0 || out[p * 3 + 2] !== 0;
    if (!any) continue;
    for (const [from, to, step] of [[start + 1, end, 1], [end - 2, start - 1, -1]] as const) {
      for (let p = from; p !== to; p += step) {
        const q = p - step, theirs = size(q);
        if (theirs < 1e-9) continue;
        const dx = world[p * 3] - world[q * 3], dy = world[p * 3 + 1] - world[q * 3 + 1], dz = world[p * 3 + 2] - world[q * 3 + 2];
        const least = theirs - EASE * Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (least <= size(p)) continue;
        const scale = least / theirs;
        out[p * 3] = out[q * 3] * scale; out[p * 3 + 1] = out[q * 3 + 1] * scale; out[p * 3 + 2] = out[q * 3 + 2] * scale;
      }
    }
  }
  return moved;
}

/** Card vertex positions: rest plus the push of each vertex's probe (`push` in the cards' own space). */
export function applyHairPush(drape: HairDrape, push: Float32Array, target: Float32Array): void {
  target.set(drape.rest);
  const vertexProbe = drape.vertexProbe;
  for (let v = 0; v < vertexProbe.length; v++) {
    const p = vertexProbe[v]; if (p < 0) continue;
    target[v * 3] += push[p * 3]; target[v * 3 + 1] += push[p * 3 + 1]; target[v * 3 + 2] += push[p * 3 + 2];
  }
}

/** Skin of the probes: four bones and weights each, as on the cards. */
export interface ProbeSkin { indices: Uint16Array; weights: Float32Array }

/**
 * The cards (or a tie, `probe` given) skinned exactly as their probes, so a push carried back to rest space by a
 * probe's inverse moves its card points by that same push in the pose. Points with no probe keep `own`.
 */
export function adoptProbeSkin(drape: HairDrape, skin: ProbeSkin, own: { skinIndices: Uint16Array; skinWeights: Float32Array }, probe?: number): { skinIndices: Uint16Array; skinWeights: Float32Array } {
  const skinIndices = own.skinIndices.slice(), skinWeights = own.skinWeights.slice(), count = skinIndices.length / 4;
  for (let v = 0; v < count; v++) {
    const p = probe ?? drape.vertexProbe[v]; if (p === undefined || p < 0) continue;
    for (let j = 0; j < 4; j++) { skinIndices[v * 4 + j] = skin.indices[p * 4 + j]; skinWeights[v * 4 + j] = skin.weights[p * 4 + j]; }
  }
  return { skinIndices, skinWeights };
}

/**
 * Skinned probes: `matrices` carry rest positions into the pose (column-major 4×4, as three.js stores them).
 * Writes the posed probes to `world`, and fills `inverse` with the inverse of each probe's blended 3×3, so a
 * world push can be carried back to rest space.
 */
export function skinProbes(drape: HairDrape, skin: ProbeSkin, matrices: ArrayLike<ArrayLike<number>>, world: Float32Array, inverse: Float32Array, outward?: Float32Array): void {
  const probes = drape.probes, m = new Float64Array(12);
  for (let p = 0; p < probes.length / 3; p++) {
    m.fill(0);
    for (let k = p * 4; k < p * 4 + 4; k++) {
      const w = skin.weights[k]; if (!w) continue;
      const e = matrices[skin.indices[k]];
      m[0] += w * e[0]; m[1] += w * e[1]; m[2] += w * e[2];
      m[3] += w * e[4]; m[4] += w * e[5]; m[5] += w * e[6];
      m[6] += w * e[8]; m[7] += w * e[9]; m[8] += w * e[10];
      m[9] += w * e[12]; m[10] += w * e[13]; m[11] += w * e[14];
    }
    const x = probes[p * 3], y = probes[p * 3 + 1], z = probes[p * 3 + 2];
    world[p * 3] = m[0] * x + m[3] * y + m[6] * z + m[9];
    world[p * 3 + 1] = m[1] * x + m[4] * y + m[7] * z + m[10];
    world[p * 3 + 2] = m[2] * x + m[5] * y + m[8] * z + m[11];
    // Inverse of the 3×3 [m0 m3 m6; m1 m4 m7; m2 m5 m8], stored row-major.
    const a = m[0], b = m[3], c = m[6], d = m[1], e = m[4], f = m[7], g = m[2], h = m[5], i = m[8];
    const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g), s = Math.abs(det) > 1e-12 ? 1 / det : 0;
    const at = p * 9;
    inverse[at] = (e * i - f * h) * s; inverse[at + 1] = (c * h - b * i) * s; inverse[at + 2] = (b * f - c * e) * s;
    inverse[at + 3] = (f * g - d * i) * s; inverse[at + 4] = (a * i - c * g) * s; inverse[at + 5] = (c * d - a * f) * s;
    inverse[at + 6] = (d * h - e * g) * s; inverse[at + 7] = (b * g - a * h) * s; inverse[at + 8] = (a * e - b * d) * s;
    // The outward normal turns with the inverse transpose.
    if (outward && drape.eligible[p]) {
      const nx = drape.outward[p * 3], ny = drape.outward[p * 3 + 1], nz = drape.outward[p * 3 + 2];
      const ox = inverse[at] * nx + inverse[at + 3] * ny + inverse[at + 6] * nz, oy = inverse[at + 1] * nx + inverse[at + 4] * ny + inverse[at + 7] * nz, oz = inverse[at + 2] * nx + inverse[at + 5] * ny + inverse[at + 8] * nz;
      const length = Math.sqrt(ox * ox + oy * oy + oz * oz) || 1;
      outward[p * 3] = ox / length; outward[p * 3 + 1] = oy / length; outward[p * 3 + 2] = oz / length;
    }
  }
}

/** Carries world pushes back to rest space with the inverses from `skinProbes` (in place). */
export function pushToRest(push: Float32Array, inverse: Float32Array): void {
  for (let p = 0; p < push.length / 3; p++) {
    const x = push[p * 3], y = push[p * 3 + 1], z = push[p * 3 + 2]; if (!x && !y && !z) continue;
    const at = p * 9;
    push[p * 3] = inverse[at] * x + inverse[at + 1] * y + inverse[at + 2] * z;
    push[p * 3 + 1] = inverse[at + 3] * x + inverse[at + 4] * y + inverse[at + 5] * z;
    push[p * 3 + 2] = inverse[at + 6] * x + inverse[at + 7] * y + inverse[at + 8] * z;
  }
}
