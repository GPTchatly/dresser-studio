// NEW (appearance step 3): open, coloured eyes with lids and lashes (PLAN-appearance-and-prints.md §3).
// Everything here is display-only. The physics body, its eye helpers and NeDO's collision body never change:
// the lids are turned on a copy of the positions, and the eyeballs and lashes are separate meshes.
import * as THREE from 'three';
import type { BoundMesh, MannequinAssets } from '../mannequin/assets';
import { evaluateBoundMesh } from './attachments';

export type EyeSide = 'L' | 'R';

/** The openness at which the lids are exactly the mesh's own (today's look). */
export const NEUTRAL_OPENNESS = 0.6;

/** Nearest lid vertex to globe, metres. The lids turn about the eye centre, so this holds at every opening. */
const CLEARANCE = 0.0004;
/** Physical iris radius, metres (an adult iris is 11–12 mm across; this mannequin's eye opening is small, about 25 mm). */
const IRIS_RADIUS = 0.0056;
/** Texture radius (in UV units from the centre) of the iris edge; the sclera takes the rest. */
const IRIS_UV = 0.3;
/** Share of a full blink done by the lower lid. */
const LOWER_SHARE = 0.2;
/** Extra opening at "wide", radians: the upper lid lifts, the lower drops a little. */
const WIDE_UPPER = THREE.MathUtils.degToRad(8), WIDE_LOWER = THREE.MathUtils.degToRad(2);
/** A lid vertex turns fully within FADE_START of the lid line (the front edge of the margin, so the whole
 * margin face turns as one, like the tarsal plate) and not at all beyond FADE_END (metres). */
const FADE_START = 0.0045, FADE_END = 0.011;
/** Within this distance of a corner (metres) the lids meet on the line between the corners instead. */
const CORNER_BLEND = 0.004;
/** Closing a little past the meeting line makes up for the smoothing below; the upper lid passes in front. */
const CLOSE_MARGIN = THREE.MathUtils.degToRad(1.5);
/** The last stretch before each fixed corner (metres) eases out, so its small triangles never flip. */
const CORNER_EASE = 0.0008;
/** Rounds of neighbour averaging that spread each lid turn smoothly over the mesh. */
const SMOOTHING_ROUNDS = 4;
/** Template lashes run long: beyond about 1.5 mm from the root they are brought in to 0.62 of their reach. */
const LASH_REACH = 0.62;
/** Lower lashes are shorter than the upper ones (and drawn sparser, in their own band of the texture). */
const LOWER_LASH_REACH = 0.42;

export interface LidVertex {
  vertex: number;
  /** True on the upper lid. */
  upper: boolean;
  /** Turn for a full close, radians; positive turns down (the upper lid), negative up (the lower lid). */
  close: number;
  /** Turn at "wide", radians, in the same sense: the upper lid gets a negative turn, the lower a positive one. */
  wide: number;
}

/** One fitted eye. Positions are in metres in the body's frame; the frame axes are unit vectors. */
export interface EyeFit {
  side: EyeSide;
  centre: THREE.Vector3;
  /** Per-axis stretch of this body's eye region against the rest mesh (world axes). */
  stretch: THREE.Vector3;
  /** Globe radius before the stretch. The globe is the ellipsoid centre + stretch ⊙ (radius · unit). */
  radius: number;
  /** Straight-ahead gaze, up and right of the eye, before the stretch. Right = up × gaze. */
  gaze: THREE.Vector3;
  up: THREE.Vector3;
  right: THREE.Vector3;
  lids: LidVertex[];
  /** Lid margin vertices (physics order), inner corner to outer corner; the corners are in neither list. */
  margin: { upper: number[]; lower: number[]; corners: [number, number] };
}

interface EyeTopology {
  side: EyeSide;
  /** Body vertices of the lid margin: the rim of the socket as seen from the eye centre. */
  ring: Uint32Array;
  /** Non-helper body vertices within reach of the lids. */
  candidates: Uint32Array;
  /** Mesh neighbours of each candidate, among the candidates. */
  neighbours: ReadonlyMap<number, readonly number[]>;
  restCentre: THREE.Vector3;
  restSize: THREE.Vector3;
  gaze: THREE.Vector3;
}

const topologies = new WeakMap<MannequinAssets, EyeTopology[]>();
const vector = (array: ArrayLike<number>, vertex: number, target = new THREE.Vector3()) => target.set(array[vertex * 3], array[vertex * 3 + 1], array[vertex * 3 + 2]);

function helperBox(positions: ArrayLike<number>, vertices: ArrayLike<number>): THREE.Box3 {
  const box = new THREE.Box3(), point = new THREE.Vector3();
  for (let k = 0; k < vertices.length; k++) box.expandByPoint(vector(positions, vertices[k], point));
  return box;
}

/** Does the segment from `origin` to `end` pass through the triangle (a, b, c) before it reaches `end`? */
function blocks(origin: THREE.Vector3, end: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): boolean {
  const direction = end.clone().sub(origin), e1 = b.clone().sub(a), e2 = c.clone().sub(a);
  const p = direction.clone().cross(e2), det = e1.dot(p);
  if (Math.abs(det) < 1e-14) return false;
  const inverse = 1 / det, s = origin.clone().sub(a), u = s.dot(p) * inverse;
  if (u < 0 || u > 1) return false;
  const q = s.cross(e1), v = direction.dot(q) * inverse;
  if (v < 0 || u + v > 1) return false;
  const t = e2.dot(q) * inverse;
  return t > 1e-4 && t < 1 - 1e-4;
}

/**
 * The lid margin of each eye, found once on the rest mesh: the socket vertices seen from the eye centre
 * that border a vertex hidden behind the lid. It is a vertex list, so it holds for every body built from it.
 */
function eyeTopology(assets: MannequinAssets): EyeTopology[] {
  const cached = topologies.get(assets);
  if (cached) return cached;
  const eyes = assets.eyes;
  if (!eyes) return [];
  const positions = assets.positions, helpers = new Set<number>([...eyes.L.vertices, ...eyes.R.vertices]);
  const bodyTriangles = assets.groups.find((group) => group.name === 'body') ?? { start: 0, count: assets.indices.length };
  const result = (['L', 'R'] as const).map((side): EyeTopology => {
    const eye = eyes[side], box = helperBox(positions, eye.vertices);
    const centre = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const gaze = eye.target.clone().sub(centre).normalize();
    const point = new THREE.Vector3(), reach = 0.032;
    const candidates: number[] = [];
    for (let vertex = 0; vertex < positions.length / 3; vertex++) if (!helpers.has(vertex) && vector(positions, vertex, point).distanceTo(centre) < reach) candidates.push(vertex);
    const near = new Set(candidates);
    const triangles: number[] = [], neighbours = new Map<number, Set<number>>();
    for (let k = bodyTriangles.start; k < bodyTriangles.start + bodyTriangles.count; k += 3) {
      const corners = [assets.indices[k], assets.indices[k + 1], assets.indices[k + 2]];
      if (!corners.some((vertex) => near.has(vertex))) continue;
      triangles.push(...corners);
      for (const a of corners) for (const b of corners) if (a !== b) (neighbours.get(a) ?? neighbours.set(a, new Set()).get(a)!).add(b);
    }
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), end = new THREE.Vector3();
    const visible = new Set<number>();
    for (const vertex of candidates) {
      vector(positions, vertex, end);
      if (end.clone().sub(centre).dot(gaze) < -0.004) continue;
      let hidden = false;
      for (let k = 0; k < triangles.length && !hidden; k += 3) {
        if (triangles[k] === vertex || triangles[k + 1] === vertex || triangles[k + 2] === vertex) continue;
        hidden = blocks(centre, end, vector(positions, triangles[k], a), vector(positions, triangles[k + 1], b), vector(positions, triangles[k + 2], c));
      }
      if (!hidden) visible.add(vertex);
    }
    const ring = [...visible].filter((vertex) => {
      const offset = vector(positions, vertex, point).sub(centre);
      return offset.dot(gaze) > 0.3 * offset.length() && [...(neighbours.get(vertex) ?? [])].some((other) => !visible.has(other));
    });
    const nearby = new Map<number, number[]>();
    for (const vertex of candidates) nearby.set(vertex, [...(neighbours.get(vertex) ?? [])].filter((other) => near.has(other)));
    return { side, ring: new Uint32Array(ring), candidates: new Uint32Array(candidates), neighbours: nearby, restCentre: centre, restSize: size, gaze };
  });
  topologies.set(assets, result);
  return result;
}

/** A piecewise-linear profile of elevation against position along the eye; null outside it. */
function profile(points: Array<[number, number]>): (s: number) => number | null {
  const sorted = [...points].sort((x, y) => x[0] - y[0]);
  return (s) => {
    if (!sorted.length || s < sorted[0][0] || s > sorted[sorted.length - 1][0]) return null;
    for (let k = 1; k < sorted.length; k++) if (s <= sorted[k][0]) {
      const [s0, f0] = sorted[k - 1], [s1, f1] = sorted[k];
      return s1 - s0 < 1e-9 ? Math.min(f0, f1) : f0 + (f1 - f0) * (s - s0) / (s1 - s0);
    }
    return sorted[sorted.length - 1][1];
  };
}

const smooth = (edge0: number, edge1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0))); return t * t * (3 - 2 * t); };

/** Fits both eyes to a body built by `createMannequinGeometry` (physics vertex order). */
export function fitEyes(positions: ArrayLike<number>, assets: MannequinAssets): EyeFit[] {
  const eyes = assets.eyes;
  if (!eyes) return [];
  return eyeTopology(assets).map((topology): EyeFit => {
    const box = helperBox(positions, eyes[topology.side].vertices);
    const centre = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const stretch = new THREE.Vector3(size.x / topology.restSize.x, size.y / topology.restSize.y, size.z / topology.restSize.z);
    const gaze = topology.gaze.clone();
    const up = new THREE.Vector3(0, 1, 0).addScaledVector(gaze, -gaze.y).normalize();
    const right = up.clone().cross(gaze).normalize();
    // Work in the unstretched frame, where the eye region has its rest proportions.
    const local = (vertex: number, target = new THREE.Vector3()) => vector(positions, vertex, target).sub(centre).divide(stretch);
    const point = new THREE.Vector3();
    let nearest = Infinity;
    for (const vertex of topology.candidates) nearest = Math.min(nearest, local(vertex, point).length());
    const radius = nearest - CLEARANCE;
    const frame = (vertex: number) => { local(vertex, point); return { s: point.dot(right), elevation: Math.atan2(point.dot(up), point.dot(gaze)), at: point.clone() }; };
    const ring = [...topology.ring].map((vertex) => ({ vertex, ...frame(vertex) }));
    const inner = ring.reduce((x, y) => y.s < x.s ? y : x), outer = ring.reduce((x, y) => y.s > x.s ? y : x);
    const chord = (s: number) => inner.elevation + (outer.elevation - inner.elevation) * (s - inner.s) / (outer.s - inner.s || 1);
    const upperRing = ring.filter((item) => item !== inner && item !== outer && item.elevation > chord(item.s));
    const lowerRing = ring.filter((item) => item !== inner && item !== outer && item.elevation <= chord(item.s));
    const corners: Array<[number, number]> = [[inner.s, inner.elevation], [outer.s, outer.elevation]];
    const upperProfile = profile([...corners, ...upperRing.map((item): [number, number] => [item.s, item.elevation])]);
    const lowerProfile = profile([...corners, ...lowerRing.map((item): [number, number] => [item.s, item.elevation])]);
    // Closed lids meet a fifth of the way up from the lower lid; toward the fixed corners the meeting line
    // bends onto the line between the corners, so both lids reach it and the corners stay where they are.
    const meeting = (s: number) => {
      const top = upperProfile(s), bottom = lowerProfile(s);
      if (top === null || bottom === null) return null;
      const blend = smooth(0, CORNER_BLEND, Math.min(s - inner.s, outer.s - s));
      const middle = bottom + LOWER_SHARE * Math.max(0, top - bottom);
      const ease = smooth(0, CORNER_EASE, Math.min(s - inner.s, outer.s - s));
      return { top, bottom, line: blend * middle + (1 - blend) * Math.min(top, Math.max(bottom, chord(s))), blend, ease };
    };
    const opening = (s: number) => { const at = meeting(s); return at ? Math.max(0, at.top - at.bottom) : 0; };
    let widest = 0;
    for (const item of ring) widest = Math.max(widest, opening(item.s));
    // Signed turns per vertex (positive = down), then spread over the mesh so neighbours turn alike.
    let close = new Map<number, number>(), wide = new Map<number, number>();
    const side = new Map<number, boolean>();
    for (const vertex of topology.candidates) {
      const { s, at } = frame(vertex), meet = meeting(s);
      let toUpper = Infinity, toLower = Infinity;
      for (const item of upperRing) toUpper = Math.min(toUpper, at.distanceTo(item.at));
      for (const item of lowerRing) toLower = Math.min(toLower, at.distanceTo(item.at));
      const upper = toUpper <= toLower, weight = 1 - smooth(FADE_START, FADE_END, Math.min(toUpper, toLower));
      side.set(vertex, upper);
      if (!meet) continue;
      const turn = upper ? meet.top - meet.line + CLOSE_MARGIN * meet.blend : meet.line - meet.bottom;
      close.set(vertex, Math.max(0, turn) * meet.ease * weight * (upper ? 1 : -1));
      wide.set(vertex, (widest ? (meet.top - meet.bottom) / widest : 0) * weight * (upper ? -WIDE_UPPER : WIDE_LOWER));
    }
    // The lid lines keep their exact turns; the skin around them is averaged.
    const pinned = new Set<number>(ring.map((item) => item.vertex));
    const spread = (values: Map<number, number>) => {
      for (let round = 0; round < SMOOTHING_ROUNDS; round++) {
        const next = new Map<number, number>();
        for (const [vertex, value] of values) {
          if (pinned.has(vertex)) { next.set(vertex, value); continue; }
          const around = topology.neighbours.get(vertex) ?? [];
          next.set(vertex, around.length ? 0.5 * value + 0.5 * around.reduce((sum, other) => sum + (values.get(other) ?? 0), 0) / around.length : value);
        }
        values = next;
      }
      return values;
    };
    close = spread(close); wide = spread(wide);
    const lids: LidVertex[] = [];
    for (const vertex of topology.candidates) {
      const c = close.get(vertex) ?? 0, w = wide.get(vertex) ?? 0;
      if (Math.abs(c) < 1e-5 && Math.abs(w) < 1e-5) continue;
      lids.push({ vertex, upper: side.get(vertex) ?? c >= 0, close: c, wide: w });
    }
    const along = (items: typeof ring) => [...items].sort((x, y) => x.s - y.s).map((item) => item.vertex);
    return { side: topology.side, centre, stretch, radius, gaze, up, right, lids, margin: { upper: along(upperRing), lower: along(lowerRing), corners: [inner.vertex, outer.vertex] } };
  });
}

/** Turn of one lid vertex at an opening, radians; positive turns down. */
function lidTurn(lid: LidVertex, openness: number): number {
  if (openness < NEUTRAL_OPENNESS) return lid.close * (NEUTRAL_OPENNESS - openness) / NEUTRAL_OPENNESS;
  return lid.wide * (openness - NEUTRAL_OPENNESS) / (1 - NEUTRAL_OPENNESS);
}

/**
 * A copy of the body positions with the lids at the given openness. Each lid vertex turns about the
 * eye's horizontal axis through the eye centre, so it keeps its distance from the globe. At the neutral
 * openness the copy equals the input exactly.
 */
export function liddedPositions(positions: ArrayLike<number>, fits: readonly EyeFit[], openness: number, target = new Float32Array(positions.length)): Float32Array {
  target.set(positions);
  const point = new THREE.Vector3();
  for (const fit of fits) for (const lid of fit.lids) {
    const turn = lidTurn(lid, openness);
    if (!turn) continue;
    vector(positions, lid.vertex, point).sub(fit.centre).divide(fit.stretch);
    const a = point.dot(fit.right), b = point.dot(fit.up), c = point.dot(fit.gaze);
    const cos = Math.cos(turn), sin = Math.sin(turn);
    point.copy(fit.right).multiplyScalar(a).addScaledVector(fit.up, b * cos - c * sin).addScaledVector(fit.gaze, b * sin + c * cos)
      .multiply(fit.stretch).add(fit.centre);
    point.toArray(target, lid.vertex * 3);
  }
  return target;
}

/** Normals of a lidded copy, computed on the physics triangles the way `createMannequinGeometry` does. */
export function liddedNormals(positions: Float32Array, assets: MannequinAssets): Float32Array {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(assets.indices, 1));
  geometry.computeVertexNormals();
  return geometry.getAttribute('normal').array as Float32Array;
}

/** Elevation of the upper lid margin straight above the iris at an opening, as a sine (for the lid shadow). */
export function upperLidHeight(fit: EyeFit, positions: ArrayLike<number>): number {
  const point = new THREE.Vector3();
  let best = 1, bestS = Infinity;
  for (const lid of fit.lids) {
    if (!lid.upper) continue;
    vector(positions, lid.vertex, point).sub(fit.centre).divide(fit.stretch);
    const s = Math.abs(point.dot(fit.right)), length = point.length();
    if (length > fit.radius + 0.0016 || point.dot(fit.gaze) <= 0) continue;
    if (s < bestS - 0.0005 || (s < bestS + 0.0005 && point.dot(fit.up) / length < best)) { bestS = s; best = point.dot(fit.up) / length; }
  }
  return best;
}

/** Polar texture radius of a polar angle from the gaze; the iris gets a larger share of the texture. */
function polarRadius(theta: number, irisAngle: number): number {
  return theta <= irisAngle ? IRIS_UV * theta / irisAngle : IRIS_UV + (0.5 - IRIS_UV) * (theta - irisAngle) / (Math.PI - irisAngle);
}

/** The eyeball: a sphere with its pole along the gaze and polar texture coordinates (iris at the pole). */
export function createEyeGeometry(fit: EyeFit, segments = 48, rings = 32): THREE.BufferGeometry {
  const irisAngle = Math.asin(Math.min(0.95, IRIS_RADIUS / fit.radius));
  const count = (segments + 1) * (rings + 1);
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3), uvs = new Float32Array(count * 2);
  const unit = new THREE.Vector3(), normal = new THREE.Vector3();
  // A ring of extra latitude lines close to the limbus keeps the iris edge round.
  const thetas = Array.from({ length: rings + 1 }, (_, k) => { const t = k / rings; return t < 0.5 ? irisAngle * 1.3 * (t / 0.5) : irisAngle * 1.3 + (Math.PI - irisAngle * 1.3) * ((t - 0.5) / 0.5); });
  let k = 0;
  for (const theta of thetas) {
    const rho = polarRadius(theta, irisAngle);
    for (let j = 0; j <= segments; j++, k++) {
      const psi = (j / segments) * Math.PI * 2;
      unit.copy(fit.right).multiplyScalar(Math.sin(theta) * Math.cos(psi)).addScaledVector(fit.up, Math.sin(theta) * Math.sin(psi)).addScaledVector(fit.gaze, Math.cos(theta));
      normal.copy(unit).divide(fit.stretch).normalize();
      unit.multiplyScalar(fit.radius).multiply(fit.stretch).add(fit.centre);
      unit.toArray(positions, k * 3); normal.toArray(normals, k * 3);
      uvs[k * 2] = 0.5 + rho * Math.cos(psi); uvs[k * 2 + 1] = 0.5 + rho * Math.sin(psi);
    }
  }
  const indices: number[] = [];
  for (let r = 0; r < rings; r++) for (let j = 0; j < segments; j++) {
    const a = r * (segments + 1) + j, b = a + segments + 1;
    // Counter-clockwise seen from outside, so the front faces face out.
    if (r > 0) indices.push(a, b, a + 1);
    if (r < rings - 1) indices.push(a + 1, b, b + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  return geometry;
}

/** Skin weights binding every vertex rigidly to one bone. */
export function rigidSkin(vertexCount: number, bone: number): { skinIndices: Uint16Array; skinWeights: Float32Array } {
  const skinIndices = new Uint16Array(vertexCount * 4), skinWeights = new Float32Array(vertexCount * 4);
  for (let k = 0; k < vertexCount; k++) { skinIndices[k * 4] = bone; skinWeights[k * 4] = 1; }
  return { skinIndices, skinWeights };
}

interface LashLayout {
  /** New texture coordinates: across the strip, then root (0) to tip (1). */
  uvs: Float32Array;
  /** The root vertex each lash vertex grows from. */
  anchor: Uint32Array;
  /** 1 on the upper lashes (tips above roots), 0 on the lower ones. */
  upper: Uint8Array;
}
const lashLayouts = new WeakMap<BoundMesh, LashLayout>();

/**
 * Texture coordinates for the code-drawn strand texture. The source strips run along the lid in u and
 * from root to tip in v; v is renormalised per position along the strip so every lash runs 0 → 1.
 */
function lashLayout(mesh: BoundMesh, body: ArrayLike<number>): LashLayout {
  const cached = lashLayouts.get(mesh);
  if (cached) return cached;
  const source = mesh.uvs;
  const uvs = new Float32Array(mesh.vertexCount * 2), anchor = new Uint32Array(mesh.vertexCount), upper = new Uint8Array(mesh.vertexCount);
  if (!source) { lashLayouts.set(mesh, { uvs, anchor, upper }); return { uvs, anchor, upper }; }
  const raw = evaluateBoundMesh(mesh, body);
  // Strips are the connected parts of the lash mesh.
  const parent = Array.from({ length: mesh.vertexCount }, (_, k) => k);
  const find = (k: number): number => parent[k] === k ? k : (parent[k] = find(parent[k]));
  for (let k = 0; k < mesh.indices.length; k += 3) for (let j = 1; j < 3; j++) parent[find(mesh.indices[k + j])] = find(mesh.indices[k]);
  const strips = new Map<number, number[]>();
  for (let k = 0; k < mesh.vertexCount; k++) (strips.get(find(k)) ?? strips.set(find(k), []).get(find(k))!).push(k);
  for (const members of strips.values()) {
    const u = (k: number) => source[k * 2], v = (k: number) => source[k * 2 + 1];
    // Roots sit on the lid (small offset); orient v so that it grows toward the tips.
    const mean = (pick: (k: number) => number) => members.reduce((sum, k) => sum + pick(k), 0) / members.length;
    const mv = mean(v), mo = mean((k) => mesh.offsets[k]);
    const sign = members.reduce((sum, k) => sum + (v(k) - mv) * (mesh.offsets[k] - mo), 0) >= 0 ? 1 : -1;
    const uMin = Math.min(...members.map(u)), uMax = Math.max(...members.map(u)), width = uMax - uMin || 1;
    // Roots lie on the lid. Each vertex grows from the root nearest to it across the strip that is not
    // further along than itself; its place along the lash is its distance in v, over its lash's full length.
    let roots = members.filter((k) => mesh.offsets[k] < 0.00025);
    if (!roots.length) roots = [...members].sort((a, b) => sign * (v(a) - v(b))).slice(0, Math.max(1, Math.round(members.length / 5)));
    for (const k of members) {
      let best = roots[0], distance = Infinity;
      for (const root of roots) {
        const d = Math.abs(u(root) - u(k)) + (sign * (v(root) - v(k)) > 1e-4 ? 1 : 0);
        if (d < distance) { distance = d; best = root; }
      }
      anchor[k] = best;
    }
    const length = new Map<number, number>();
    for (const k of members) length.set(anchor[k], Math.max(length.get(anchor[k]) ?? 0, sign * (v(k) - v(anchor[k]))));
    // Upper or lower: which way the lashes grow from their roots.
    const rise = members.reduce((sum, k) => sum + raw[k * 3 + 1] - raw[anchor[k] * 3 + 1], 0) > 0 ? 1 : 0;
    for (const k of members) {
      const full = length.get(anchor[k]) ?? 0;
      upper[k] = rise;
      // The texture holds two bands: upper lashes in v 0–0.48, lower lashes in v 0.52–1, roots at the band's start.
      const along = full > 0 ? Math.min(1, Math.max(0, sign * (v(k) - v(anchor[k])) / full)) : 0;
      uvs[k * 2] = (u(k) - uMin) / width;
      uvs[k * 2 + 1] = rise ? 0.48 * along : 0.52 + 0.48 * along;
    }
  }
  const layout = { uvs, anchor, upper };
  lashLayouts.set(mesh, layout);
  return layout;
}

/** Lash positions on a (lidded) body, with long template lashes brought in toward their roots. */
export function lashPositions(mesh: BoundMesh, body: ArrayLike<number>): Float32Array {
  const raw = evaluateBoundMesh(mesh, body), { anchor, upper } = lashLayout(mesh, body), out = new Float32Array(raw.length);
  const root = new THREE.Vector3(), point = new THREE.Vector3();
  for (let k = 0; k < mesh.vertexCount; k++) {
    vector(raw, anchor[k], root); vector(raw, k, point);
    const reach = point.distanceTo(root), scale = 1 - (1 - (upper[k] ? LASH_REACH : LOWER_LASH_REACH)) * smooth(0.001, 0.0025, reach);
    point.sub(root).multiplyScalar(scale).add(root).toArray(out, k * 3);
  }
  return out;
}

/** The lashes as geometry on a (lidded) body in physics vertex order. */
export function createLashGeometry(mesh: BoundMesh, body: ArrayLike<number>): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(lashPositions(mesh, body), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(lashLayout(mesh, body).uvs.slice(), 2));
  geometry.setIndex(new THREE.BufferAttribute(mesh.indices.slice(), 1));
  geometry.computeVertexNormals(); geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  return geometry;
}

// ---- Textures and materials (browser only) ----

/** A small seeded random generator, so every iris of one colour is drawn the same way. */
function seeded(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
}
const rgb = (hex: string) => new THREE.Color(hex);
const css = (color: THREE.Color, alpha = 1) => `rgba(${Math.round(color.r * 255)},${Math.round(color.g * 255)},${Math.round(color.b * 255)},${alpha})`;

/** The iris and sclera texture, 512², redrawn when the iris colour or the upper lid height changes. */
export class EyeTexture {
  readonly texture: THREE.CanvasTexture;
  private readonly canvas: HTMLCanvasElement;
  private key = '';

  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.canvas.height = 512;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace; this.texture.anisotropy = 8;
  }

  /** `lid` is the sine of the upper lid margin's elevation over the iris; the lid shades the globe above it. */
  update(iris: string, lid: number, irisAngle: number): void {
    const key = `${iris}:${lid.toFixed(3)}:${irisAngle.toFixed(4)}`;
    if (key === this.key) return;
    this.key = key;
    const size = 512, half = size / 2, context = this.canvas.getContext('2d')!;
    const random = seeded(parseInt(iris.slice(1), 16) + 7);
    const base = rgb(iris), hsl = { h: 0, s: 0, l: 0 }; base.getHSL(hsl);
    const sclera = new THREE.Color('#efe6dd');
    context.globalCompositeOperation = 'source-over';
    context.fillStyle = css(sclera); context.fillRect(0, 0, size, size);
    // Faint vessels from the corners toward the limbus.
    for (let k = 0; k < 26; k++) {
      const side = k % 2 ? 0 : Math.PI, angle = side + (random() - 0.5) * 1.3;
      let r = (0.47 - random() * 0.03) * size, a = angle;
      context.beginPath(); context.moveTo(half + r * Math.cos(a), half - r * Math.sin(a));
      const end = (IRIS_UV + 0.05 + random() * 0.06) * size;
      while (r > end) { r -= 6 + random() * 6; a += (random() - 0.5) * 0.12; context.lineTo(half + r * Math.cos(a), half - r * Math.sin(a)); }
      context.strokeStyle = `rgba(178,74,70,${0.06 + random() * 0.1})`; context.lineWidth = 0.6 + random() * 1.1; context.stroke();
    }
    // The sclera greys toward the limbus, so the iris edge never reads as a white ring.
    const irisR = IRIS_UV * size;
    const limbus = context.createRadialGradient(half, half, irisR * 0.96, half, half, irisR * 1.28);
    limbus.addColorStop(0, 'rgba(120,108,100,0.55)'); limbus.addColorStop(1, 'rgba(120,108,100,0)');
    context.fillStyle = limbus; context.beginPath(); context.arc(half, half, irisR * 1.3, 0, Math.PI * 2); context.fill();
    // Iris: base colour, lighter warm collarette, darker limbal ring.
    const warm = base.clone().lerp(new THREE.Color('#8a5a2b'), hsl.h > 0.15 && hsl.h < 0.45 ? 0.6 : 0.22).multiplyScalar(1.15);
    const dark = base.clone().multiplyScalar(0.55), light = base.clone().lerp(new THREE.Color('#ffffff'), 0.25);
    const pupilR = irisR * 0.29;
    const body = context.createRadialGradient(half, half, pupilR, half, half, irisR);
    body.addColorStop(0, css(warm)); body.addColorStop(0.32, css(warm.clone().lerp(base, 0.5))); body.addColorStop(0.45, css(light));
    body.addColorStop(0.8, css(base.clone().multiplyScalar(1.1))); body.addColorStop(0.93, css(base.clone().multiplyScalar(0.8))); body.addColorStop(1, css(dark));
    context.fillStyle = body; context.beginPath(); context.arc(half, half, irisR, 0, Math.PI * 2); context.fill();
    // Radial fibres and a few crypts.
    for (let k = 0; k < 420; k++) {
      const a = random() * Math.PI * 2, from = pupilR * (1 + random() * 0.15), to = irisR * (0.75 + random() * 0.24);
      const tint = random() < 0.5 ? light : dark;
      context.strokeStyle = css(tint, 0.08 + random() * 0.22); context.lineWidth = 0.6 + random() * 1.4;
      context.beginPath(); context.moveTo(half + from * Math.cos(a), half - from * Math.sin(a));
      const bend = a + (random() - 0.5) * 0.08; context.lineTo(half + to * Math.cos(bend), half - to * Math.sin(bend)); context.stroke();
    }
    for (let k = 0; k < 18; k++) {
      const a = random() * Math.PI * 2, r = irisR * (0.5 + random() * 0.35);
      context.fillStyle = css(dark, 0.18 + random() * 0.2); context.beginPath();
      context.ellipse(half + r * Math.cos(a), half - r * Math.sin(a), 2 + random() * 5, 1 + random() * 2.5, -a, 0, Math.PI * 2); context.fill();
    }
    const outerRing = context.createRadialGradient(half, half, irisR * 0.86, half, half, irisR * 1.04);
    outerRing.addColorStop(0, 'rgba(20,14,10,0)'); outerRing.addColorStop(0.7, 'rgba(20,14,10,0.38)'); outerRing.addColorStop(1, 'rgba(20,14,10,0)');
    context.fillStyle = outerRing; context.beginPath(); context.arc(half, half, irisR * 1.05, 0, Math.PI * 2); context.fill();
    // Pupil with a soft edge.
    const pupil = context.createRadialGradient(half, half, pupilR * 0.85, half, half, pupilR * 1.12);
    pupil.addColorStop(0, 'rgba(6,5,5,1)'); pupil.addColorStop(1, 'rgba(6,5,5,0)');
    context.fillStyle = pupil; context.beginPath(); context.arc(half, half, pupilR * 1.12, 0, Math.PI * 2); context.fill();
    // Lid shadow above the upper lid line and a little in the corners: the shadow map cannot resolve a lid.
    const image = context.getImageData(0, 0, size, size), data = image.data;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - half) / size, dy = (half - y - 0.5) / size, rho = Math.hypot(dx, dy);
      const theta = rho <= IRIS_UV ? irisAngle * rho / IRIS_UV : irisAngle + (Math.PI - irisAngle) * (rho - IRIS_UV) / (0.5 - IRIS_UV);
      const sin = Math.sin(Math.min(Math.PI, theta)), up = rho ? sin * dy / rho : 0, across = rho ? Math.abs(sin * dx / rho) : 0;
      const shade = (1 - 0.55 * smooth(lid - 0.12, lid + 0.06, up)) * (1 - 0.18 * smooth(0.55, 0.9, across)) * (1 - 0.25 * smooth(0.5, 0.95, theta / Math.PI));
      const at = (y * size + x) * 4;
      data[at] *= shade; data[at + 1] *= shade; data[at + 2] *= shade;
    }
    context.putImageData(image, 0, 0);
    // A soft catchlight up and to the side of the pupil. The key light's own highlight falls under the
    // upper lid and the scene has no environment, so without it the eye looks dull.
    const glint = context.createRadialGradient(half - irisR * 0.32, half - irisR * 0.34, 0, half - irisR * 0.32, half - irisR * 0.34, irisR * 0.16);
    glint.addColorStop(0, 'rgba(255,255,255,0.85)'); glint.addColorStop(0.45, 'rgba(255,255,255,0.35)'); glint.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = glint; context.fillRect(0, 0, size, size);
    this.texture.needsUpdate = true;
  }

  dispose(): void { this.texture.dispose(); }
}

export function createEyeMaterial(texture: THREE.Texture): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({ map: texture, roughness: 0.35, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.03, specularIntensity: 0.6 });
  material.name = 'Eye';
  return material;
}

/** White strands on a clear ground, alpha-tested; the material colour makes them dark brown. */
export function createLashTexture(): THREE.CanvasTexture {
  const width = 512, height = 256, canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d')!, random = seeded(1234);
  context.clearRect(0, 0, width, height); context.fillStyle = '#ffffff';
  // Lashes are about 0.1 mm thick; drawn that thin they vanish under the alpha cut at normal viewing
  // distances, so the strands are thicker than life and fewer, tapering from root to tip.
  const strands = (count: number, rootRow: number, band: number, rootWidth: number, shortest: number) => {
    for (let k = 0; k < count; k++) {
      const x = ((k + 0.2 + random() * 0.6) / count) * width, length = (shortest + random() * (1 - shortest)) * band, lean = (random() - 0.5) * 8, root = rootWidth * (0.8 + random() * 0.5);
      context.beginPath();
      context.moveTo(x - root / 2, rootRow); context.quadraticCurveTo(x - root * 0.3 + lean * 0.3, rootRow - length * 0.55, x + lean - 0.8, rootRow - length);
      context.lineTo(x + lean + 0.8, rootRow - length); context.quadraticCurveTo(x + root * 0.3 + lean * 0.3, rootRow - length * 0.55, x + root / 2, rootRow);
      context.closePath(); context.fill();
    }
  };
  // Canvas rows run top-down while v runs bottom-up: v 0 is the bottom row.
  strands(72, height, height * 0.47, 6, 0.7);        // upper lashes: v 0 → 0.48
  strands(34, height * 0.48, height * 0.46, 4, 0.55); // lower lashes: v 0.52 → 1
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 8;
  return texture;
}

export function createLashMaterial(texture: THREE.Texture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ map: texture, alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.6, metalness: 0 });
  material.color.setRGB(0.085, 0.062, 0.048, THREE.LinearSRGBColorSpace);
  material.name = 'Lashes';
  return material;
}

export const EYE_MESH_NAMES: Readonly<Record<EyeSide, string>> = Object.freeze({ L: 'Eye_L', R: 'Eye_R' });
export const LASH_MESH_NAME = 'Lashes';
/** Iris angle of a fit, for the texture. */
export const irisAngle = (fit: EyeFit) => Math.asin(Math.min(0.95, IRIS_RADIUS / fit.radius));
