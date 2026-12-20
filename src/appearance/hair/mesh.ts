// NEW (appearance step 5): hair meshes from guides (PLAN-appearance-and-prints.md §4.2–4.3): cards (ribbons
// along the guides), a scalp cap in the hair colour so no bald gaps show between cards, and the solid parts
// (bun core, ponytail band). Skin weights for the walk follow the plan's rule: the head bone carries the hair
// down to the chin line; below it the weight passes gradually to the neck and upper spine.
import * as THREE from 'three';
import type { MannequinAssets } from '../../mannequin/assets';
import type { MannequinRig } from '../../mannequin/rig';
import type { HairGuide, HairGuides, HairSolid } from './guides';
import { scalpDensity } from './guides';
import type { HeadFit } from './head';
import { toHead } from './head';
import type { HairDrape } from './onCloth';
import { createHairDrape } from './onCloth';

export const HAIR_MESH_NAMES = Object.freeze({ cards: 'Hair', cap: 'Hair_scalp', core: 'Hair_bun', tie: 'Hair_tie', 'tie-end': 'Hair_tie_end' });
/** Texture variants side by side in the strand atlas. */
export const HAIR_VARIANTS = 4;
/** Scalp cap offset along the skin normal, metres. */
const CAP_OFFSET = 0.0012;

const smooth = (edge0: number, edge1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0))); return t * t * (3 - 2 * t); };

/** Root-to-tip shading of the cards: darker roots, slightly lighter tips; the inner layer is darker. */
function cardShade(guide: HairGuide, t: number): number {
  // Nearly even along the card: a darker root would show every overlapping card start as a scale.
  return guide.tone * (guide.layer ? 1 : 0.86) * (0.96 + 0.04 * smooth(0, 0.15, t));
}

/** Length (metres) over which a card's root fades in. */
const ROOT_FADE = 0.004;
/** Length (metres) over which a card thins out at its tip; at most 30% of a short card. */
const TIP_FADE = 0.01;

/** One mesh of all cards: two vertices per guide point, UVs across (u) and along (v) the card. */
export function createHairCardGeometry(guides: readonly HairGuide[]): THREE.BufferGeometry {
  let vertexCount = 0, indexCount = 0;
  for (const guide of guides) { const n = guide.widths.length; vertexCount += n * 2; indexCount += (n - 1) * 6; }
  const positions = new Float32Array(vertexCount * 3), normals = new Float32Array(vertexCount * 3), uvs = new Float32Array(vertexCount * 2), colors = new Float32Array(vertexCount * 4), tangents = new Float32Array(vertexCount * 4);
  const indices = vertexCount > 65535 ? new Uint32Array(indexCount) : new Uint16Array(indexCount);
  let v = 0, i = 0;
  const tangent = new THREE.Vector3(), normal = new THREE.Vector3(), side = new THREE.Vector3(), lastSide = new THREE.Vector3(), point = new THREE.Vector3();
  for (const guide of guides) {
    const n = guide.widths.length, p = guide.points;
    let total = 0;
    const along = [0];
    for (let k = 1; k < n; k++) { total += Math.hypot(p[k * 3] - p[k * 3 - 3], p[k * 3 + 1] - p[k * 3 - 2], p[k * 3 + 2] - p[k * 3 - 1]); along.push(total); }
    const u0 = (guide.variant + 0.04) / HAIR_VARIANTS, u1 = (guide.variant + 0.96) / HAIR_VARIANTS;
    const first = v;
    lastSide.set(0, 0, 0);
    for (let k = 0; k < n; k++) {
      const a = Math.max(0, k - 1), b = Math.min(n - 1, k + 1);
      tangent.set(p[b * 3] - p[a * 3], p[b * 3 + 1] - p[a * 3 + 1], p[b * 3 + 2] - p[a * 3 + 2]).normalize();
      normal.fromArray(guide.normals, k * 3);
      // Where the strand leaves the head steeply its own direction says little about which way the card
      // should face: use where the strand is heading over its next few points, along the scalp.
      if (Math.abs(tangent.dot(normal)) > 0.6) {
        const ahead = Math.min(n - 1, k + 4);
        if (ahead > k) tangent.set(p[ahead * 3] - p[k * 3], p[ahead * 3 + 1] - p[k * 3 + 1], p[ahead * 3 + 2] - p[k * 3 + 2]).normalize();
      }
      tangent.addScaledVector(normal, -tangent.dot(normal));
      side.crossVectors(tangent, normal);
      if (side.lengthSq() < 1e-10) side.copy(lastSide.lengthSq() ? lastSide : new THREE.Vector3(1, 0, 0)); else side.normalize();
      if (lastSide.lengthSq() && side.dot(lastSide) < 0) side.negate();
      lastSide.copy(side);
      // The card faces outward; its normals lean a little to each edge so it shades as a rounded bundle.
      normal.crossVectors(side, tangent).normalize();
      if (normal.dot(point.fromArray(guide.normals, k * 3)) < 0) normal.negate();
      const half = guide.widths[k] / 2, t = total ? along[k] / total : 0, shade = cardShade(guide, t);
      // The root fades in over its first few millimetres and the tip thins out over its last centimetre:
      // only the densest strands of the texture reach the very ends.
      const tipFade = Math.min(TIP_FADE, 0.3 * total);
      const alpha = (0.6 + 0.4 * smooth(0, ROOT_FADE, along[k])) * (0.55 + 0.45 * smooth(0, tipFade, total - along[k]));
      point.fromArray(p, k * 3);
      for (const sign of [-1, 1]) {
        positions[v * 3] = point.x + side.x * half * sign; positions[v * 3 + 1] = point.y + side.y * half * sign; positions[v * 3 + 2] = point.z + side.z * half * sign;
        const nx = normal.x + side.x * 0.2 * sign, ny = normal.y + side.y * 0.2 * sign, nz = normal.z + side.z * 0.2 * sign, nl = Math.hypot(nx, ny, nz);
        normals[v * 3] = nx / nl; normals[v * 3 + 1] = ny / nl; normals[v * 3 + 2] = nz / nl;
        uvs[v * 2] = sign < 0 ? u0 : u1; uvs[v * 2 + 1] = t;
        colors[v * 4] = colors[v * 4 + 1] = colors[v * 4 + 2] = shade; colors[v * 4 + 3] = alpha;
        // The anisotropic highlight's frame: u runs along `side`, v along the strand. Without it three.js
        // derives the frame from screen-space UV changes, which fail on folded cards and flash white.
        tangents[v * 4] = side.x; tangents[v * 4 + 1] = side.y; tangents[v * 4 + 2] = side.z; tangents[v * 4 + 3] = 1;
        v++;
      }
    }
    // Each quad is wound so its front face looks the way its normals point: a double-sided material flips
    // the normal on back faces, and a card wound against its normals is lit from the wrong side.
    for (let k = 0; k < n - 1; k++) {
      const a = first + k * 2;
      const ex = positions[(a + 1) * 3] - positions[a * 3], ey = positions[(a + 1) * 3 + 1] - positions[a * 3 + 1], ez = positions[(a + 1) * 3 + 2] - positions[a * 3 + 2];
      const fx = positions[(a + 2) * 3] - positions[a * 3], fy = positions[(a + 2) * 3 + 1] - positions[a * 3 + 1], fz = positions[(a + 2) * 3 + 2] - positions[a * 3 + 2];
      const facing = (ey * fz - ez * fy) * (normals[a * 3] + normals[(a + 1) * 3]) + (ez * fx - ex * fz) * (normals[a * 3 + 1] + normals[(a + 1) * 3 + 1]) + (ex * fy - ey * fx) * (normals[a * 3 + 2] + normals[(a + 1) * 3 + 2]);
      if (facing >= 0) { indices[i++] = a; indices[i++] = a + 1; indices[i++] = a + 2; indices[i++] = a + 1; indices[i++] = a + 3; indices[i++] = a + 2; }
      else { indices[i++] = a; indices[i++] = a + 2; indices[i++] = a + 1; indices[i++] = a + 1; indices[i++] = a + 2; indices[i++] = a + 3; }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  geometry.setAttribute('tangent', new THREE.BufferAttribute(tangents, 4));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  return geometry;
}

/** A torus (bun core or band) as geometry. */
export function createHairSolidGeometry(solid: HairSolid, segments = 40, sides = 16): THREE.BufferGeometry {
  const axis = new THREE.Vector3(...solid.axis).normalize();
  const e1 = new THREE.Vector3(1, 0, 0).cross(axis); if (e1.lengthSq() < 1e-6) e1.set(0, 0, 1).cross(axis); e1.normalize();
  const e2 = axis.clone().cross(e1).normalize();
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [], indices: number[] = [];
  const centre = new THREE.Vector3(...solid.centre), radial = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i <= segments; i++) {
    const phi = (i / segments) * Math.PI * 2;
    radial.copy(e1).multiplyScalar(Math.cos(phi)).addScaledVector(e2, Math.sin(phi));
    for (let j = 0; j <= sides; j++) {
      const theta = (j / sides) * Math.PI * 2;
      n.copy(radial).multiplyScalar(Math.cos(theta)).addScaledVector(axis, Math.sin(theta));
      const p = centre.clone().addScaledVector(radial, solid.radius).addScaledVector(n, solid.tube);
      positions.push(p.x, p.y, p.z); normals.push(n.x, n.y, n.z); uvs.push(i / segments, j / sides);
    }
  }
  for (let i = 0; i < segments; i++) for (let j = 0; j < sides; j++) {
    const a = i * (sides + 1) + j, b = a + sides + 1;
    indices.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  return geometry;
}

/**
 * The scalp cap: the body triangles inside the hairline, offset 1.2 mm along the skin normal, with an alpha
 * that fades over the hairline's edge. `userData.sourceVertex` holds the physics vertex of each cap vertex
 * (for skinning). UVs are the head azimuth and height, for the cap's strand texture.
 */
export function createScalpCapGeometry(head: HeadFit, positions: ArrayLike<number>, normals: ArrayLike<number>, assets: MannequinAssets): THREE.BufferGeometry {
  const eyes = assets.eyes, helpers = new Set<number>(eyes ? [...eyes.L.vertices, ...eyes.R.vertices] : []);
  const body = assets.groups.find((group) => group.name === 'body') ?? { start: 0, count: assets.indices.length };
  const density = new Map<number, number>(), q = [0, 0, 0];
  const densityOf = (vertex: number) => {
    let value = density.get(vertex);
    if (value === undefined) {
      toHead(head, positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2], q);
      const length = Math.hypot(q[0], q[1], q[2]) || 1;
      value = length < 0.6 || helpers.has(vertex) ? 0 : scalpDensity(head, q[0] / length, q[1] / length, q[2] / length);
      density.set(vertex, value);
    }
    return value;
  };
  const used = new Map<number, number>(), triangles: number[] = [];
  for (let k = body.start; k < body.start + body.count; k += 3) {
    const corners = [assets.indices[k], assets.indices[k + 1], assets.indices[k + 2]];
    if (corners.some((vertex) => positions[vertex * 3 + 1] < head.chinY - 0.03)) continue;
    if (Math.max(...corners.map(densityOf)) <= 0.01) continue;
    for (const vertex of corners) { if (!used.has(vertex)) used.set(vertex, used.size); triangles.push(used.get(vertex)!); }
  }
  const count = used.size, cap = new Float32Array(count * 3), capNormals = new Float32Array(count * 3), uvs = new Float32Array(count * 2), colors = new Float32Array(count * 4);
  const sourceVertex = new Uint16Array(count);
  for (const [vertex, index] of used) {
    sourceVertex[index] = vertex;
    for (let axis = 0; axis < 3; axis++) {
      cap[index * 3 + axis] = positions[vertex * 3 + axis] + normals[vertex * 3 + axis] * CAP_OFFSET;
      capNormals[index * 3 + axis] = normals[vertex * 3 + axis];
    }
    toHead(head, positions[vertex * 3], positions[vertex * 3 + 1], positions[vertex * 3 + 2], q);
    uvs[index * 2] = Math.atan2(q[0], q[2]) / (2 * Math.PI) * 8; uvs[index * 2 + 1] = q[1] * 0.8;
    colors[index * 4] = colors[index * 4 + 1] = colors[index * 4 + 2] = 0.85; colors[index * 4 + 3] = Math.min(1, densityOf(vertex) * 1.25);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(cap, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(capNormals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  geometry.setIndex(triangles);
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  geometry.userData.sourceVertex = sourceVertex;
  return geometry;
}

export interface HairMeshes {
  cards: THREE.BufferGeometry | null;
  cap: THREE.BufferGeometry | null;
  solids: Array<{ kind: HairSolid['kind']; geometry: THREE.BufferGeometry }>;
  /** Triangles of all hair parts. */
  triangles: number;
  /** NEW (step 6): how the cards rest on the cloth; null when no hair reaches below the chin. */
  drape: HairDrape | null;
}

export function createHairMeshes(head: HeadFit, guides: HairGuides, positions: ArrayLike<number>, normals: ArrayLike<number>, assets: MannequinAssets): HairMeshes {
  if (!guides.guides.length) return { cards: null, cap: null, solids: [], triangles: 0, drape: null };
  const cards = createHairCardGeometry(guides.guides), cap = createScalpCapGeometry(head, positions, normals, assets);
  const solids = guides.solids.map((solid) => ({ kind: solid.kind, geometry: createHairSolidGeometry(solid) }));
  const triangles = [cards, cap, ...solids.map((solid) => solid.geometry)].reduce((sum, geometry) => sum + (geometry.getIndex()?.count ?? 0) / 3, 0);
  const drape = createHairDrape(guides, head.chinY, cards.getAttribute('position').array as Float32Array, { positions, normals });
  return { cards, cap, solids, triangles, drape };
}

/**
 * Skin weights of a hair part for the walk. The cap takes the body's own weights through its source
 * vertices. Everything else is held by the head down to the chin line; below it, the weight moves
 * smoothly toward neck01 and then spine01 (at most half off the head), so a tail follows the upper back
 * instead of cutting through it.
 *
 * NEW (step 6): long styles (`geometry.userData.hairFollowsBody`) lie on the shoulders and back. Given the
 * rest body (`body`, physics vertex order), their hair below the chin takes the weights of the body under
 * it instead (trunk, neck and collarbones only, never the arms), fully so 10 cm below the chin.
 */
export function hairSkin(geometry: THREE.BufferGeometry, rig: MannequinRig, chinY: number, body?: ArrayLike<number> | null): { skinIndices: Uint16Array; skinWeights: Float32Array } {
  const count = geometry.getAttribute('position').count;
  const source = geometry.userData.sourceVertex as Uint16Array | undefined;
  if (source) {
    const skinIndices = new Uint16Array(count * 4), skinWeights = new Float32Array(count * 4);
    for (let k = 0; k < count; k++) for (let j = 0; j < 4; j++) { skinIndices[k * 4 + j] = rig.skinIndices[source[k] * 4 + j]; skinWeights[k * 4 + j] = rig.skinWeights[source[k] * 4 + j]; }
    return { skinIndices, skinWeights };
  }
  const follow = body && geometry.userData.hairFollowsBody ? bodyUnder(rig, body, chinY) : null;
  return hairSkinAt(geometry.getAttribute('position').array, rig, chinY, follow);
}

/** Bones long hair may follow: the trunk, neck, head, collarbones and breasts. */
const FOLLOW_BONES = /^(head|neck0\d|spine0\d|clavicle\.[LR]|breast\.[LR])$/;

/** Nearest rest-body vertex (of those the trunk carries) to a point, as a function; −1 if none is near. */
export type BodyUnder = (x: number, y: number, z: number) => number;

/** A grid over the trunk's vertices from the chin down to the hips. */
export function bodyUnder(rig: MannequinRig, body: ArrayLike<number>, chinY: number): BodyUnder {
  const cell = 0.03, grid = new Map<number, number[]>(), follows = rig.bones.map((bone) => FOLLOW_BONES.test(bone.name));
  const key = (i: number, j: number, k: number) => ((i + 512) * 1024 + (j + 512)) * 1024 + (k + 512);
  for (let v = 0; v < rig.vertexCount; v++) {
    const y = body[v * 3 + 1];
    if (y > chinY + 0.06 || y < chinY - 0.9) continue;
    let kept = 0;
    for (let j = v * 4; j < v * 4 + 4; j++) if (follows[rig.skinIndices[j]]) kept += rig.skinWeights[j];
    if (kept < 0.6) continue;
    const id = key(Math.floor(body[v * 3] / cell), Math.floor(y / cell), Math.floor(body[v * 3 + 2] / cell));
    const list = grid.get(id); if (list) list.push(v); else grid.set(id, [v]);
  }
  return (x, y, z) => {
    const i = Math.floor(x / cell), j = Math.floor(y / cell), k = Math.floor(z / cell);
    let best = -1, bestDistance = Infinity;
    for (let reach = 1; reach <= 4 && best < 0; reach++) {
      for (let a = i - reach; a <= i + reach; a++) for (let b = j - reach; b <= j + reach; b++) for (let c = k - reach; c <= k + reach; c++) {
        const list = grid.get(key(a, b, c)); if (!list) continue;
        for (const v of list) {
          const d = (body[v * 3] - x) ** 2 + (body[v * 3 + 1] - y) ** 2 + (body[v * 3 + 2] - z) ** 2;
          if (d < bestDistance) { bestDistance = d; best = v; }
        }
      }
    }
    return best;
  };
}

/** The hair skinning rule at each of a list of points (x, y, z each). See `hairSkin`. */
export function hairSkinAt(positions: ArrayLike<number>, rig: MannequinRig, chinY: number, follow: BodyUnder | null): { skinIndices: Uint16Array; skinWeights: Float32Array } {
  const count = positions.length / 3;
  const skinIndices = new Uint16Array(count * 4), skinWeights = new Float32Array(count * 4);
  const bone = (name: string) => Math.max(0, rig.bones.findIndex((item) => item.name === name));
  const head = bone('head'), neck = bone('neck01'), spine = bone('spine01');
  const follows = rig.bones.map((item) => FOLLOW_BONES.test(item.name)), mix = new Map<number, number>();
  for (let k = 0; k < count; k++) {
    const below = chinY - positions[k * 3 + 1];
    const under = follow && below > 0 ? follow(positions[k * 3], positions[k * 3 + 1], positions[k * 3 + 2]) : -1;
    if (under < 0) {
      const off = 0.5 * smooth(0, 0.16, below), toSpine = off * smooth(0.06, 0.2, below);
      skinIndices[k * 4] = head; skinWeights[k * 4] = 1 - off;
      skinIndices[k * 4 + 1] = neck; skinWeights[k * 4 + 1] = off - toSpine;
      skinIndices[k * 4 + 2] = spine; skinWeights[k * 4 + 2] = toSpine;
      continue;
    }
    // Head near the chin, the body under the hair lower down; the four largest weights are kept.
    const share = smooth(0, 0.1, below);
    mix.clear(); mix.set(head, 1 - share);
    let kept = 0;
    for (let j = under * 4; j < under * 4 + 4; j++) if (follows[rig.skinIndices[j]]) kept += rig.skinWeights[j];
    for (let j = under * 4; j < under * 4 + 4; j++) {
      const index = rig.skinIndices[j]; if (!follows[index] || !rig.skinWeights[j]) continue;
      mix.set(index, (mix.get(index) ?? 0) + share * rig.skinWeights[j] / kept);
    }
    const top = [...mix].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((total, [, weight]) => total + weight, 0) || 1;
    top.forEach(([index, weight], j) => { skinIndices[k * 4 + j] = index; skinWeights[k * 4 + j] = weight / sum; });
  }
  return { skinIndices, skinWeights };
}
