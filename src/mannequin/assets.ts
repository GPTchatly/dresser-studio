import * as THREE from 'three';
import type { BodyModel } from '../types/mannequin';
import { appAssetUrls, fetchPacked } from '../assets/registry';

// NEW: bundled CC0 MakeHuman graphical data; no external model service is used.
export interface SparseMorph {
  indices: Uint16Array;
  deltas: Float32Array;
}

export interface MannequinAssets {
  /** Same topology, skinning, UVs and attachments, with distinct rest coordinates. */
  male?: MannequinAssets;
  positions: Float32Array;
  indices: Uint16Array;
  morphs: ReadonlyMap<string, SparseMorph>;
  weights: ReadonlyMap<string, Float32Array>;
  landmarks: Readonly<Record<string, THREE.Vector3>>;
  groups: ReadonlyArray<{ name: string; start: number; count: number }>;
  baseHeightM: number;
  sourceCommit: string;
  /** NEW (appearance): display-only data; absent in older asset files. */
  render?: RenderLayout;
  eyes?: Readonly<Record<'L' | 'R', EyeData>>;
  lashes?: BoundMesh;
  hairCage?: BoundMesh;
  /** File name of the body masks PNG (R lips, G brows, B cheeks, A nails), beside the asset. */
  masksFile?: string;
}

/**
 * NEW (appearance): the physics vertices split along the UV seams. Display vertex i copies physics
 * vertex `sourceVertex[i]`; the first N display vertices are the N physics vertices in order. The
 * triangles are the physics triangles, in the same order.
 */
export interface RenderLayout {
  sourceVertex: Uint16Array;
  uvs: Float32Array;
  indices: Uint16Array;
}

/** A sparse weight list: physics vertices and their weights. */
export interface SparseWeights {
  vertices: Uint16Array;
  weights: Float32Array;
}

export interface EyeData {
  /** Physics vertices of the helper eyeball. */
  vertices: Uint16Array;
  /** Rest-pose gaze target, straight ahead of the eye (metres). */
  target: THREE.Vector3;
  upperLid: SparseWeights;
  lowerLid: SparseWeights;
}

/**
 * NEW (appearance): a mesh bound to the body surface the .mhclo way. Vertex k lies at
 * Σ weights[3k+j] · body[triangles[3k+j]] + offsets[k] · (unit normal of that body triangle).
 */
export interface BoundMesh {
  vertexCount: number;
  indices: Uint16Array;
  groups: ReadonlyArray<{ name: string; start: number; count: number }>;
  uvs?: Float32Array;
  triangles: Uint16Array;
  weights: Float32Array;
  offsets: Float32Array;
}

interface PackedBoundMesh {
  vertexCount: number;
  indices: number[];
  groups: { name: string; start: number; count: number }[];
  uvs?: number[];
  binding: number[];
}

type Point = [number, number, number];
interface PackedAssets {
  male?: { positions: number[]; landmarks: Record<string, Point>; eyeTargets: Record<'L' | 'R', Point> };
  version: number;
  positions: number[];
  indices: number[];
  morphs: Record<string, { indices: number[]; deltas: number[] }>;
  weights: Record<string, number[]>;
  landmarks: Record<string, [number, number, number]>;
  groups: { name: string; start: number; count: number }[];
  baseHeightM: number;
  sourceCommit: string;
  render?: { sourceVertex: number[]; uvs: number[]; indices: number[] };
  eyes?: Record<'L' | 'R', { vertices: number[]; target: [number, number, number]; upperLid: number[]; lowerLid: number[] }>;
  lashes?: PackedBoundMesh;
  hairCage?: PackedBoundMesh;
  masks?: { file: string };
}

const INVALID_APPEARANCE = 'The mannequin contains invalid appearance data. Restore the models folder from the ZIP.';
const index = (value: unknown, limit: number) => Number.isInteger(value) && (value as number) >= 0 && (value as number) < limit;

function parseRender(packed: NonNullable<PackedAssets['render']>, physics: Uint16Array, count: number): RenderLayout {
  const { sourceVertex, uvs, indices } = packed;
  if (!Array.isArray(sourceVertex) || !Array.isArray(uvs) || !Array.isArray(indices) || sourceVertex.length < count ||
      uvs.length !== sourceVertex.length * 2 || indices.length !== physics.length) throw new Error(INVALID_APPEARANCE);
  for (let i = 0; i < sourceVertex.length; i++) if (!index(sourceVertex[i], count) || (i < count && sourceVertex[i] !== i)) throw new Error(INVALID_APPEARANCE);
  if (!uvs.every((value) => Number.isFinite(value) && value >= 0 && value <= 1)) throw new Error(INVALID_APPEARANCE);
  for (let k = 0; k < indices.length; k++) if (!index(indices[k], sourceVertex.length) || sourceVertex[indices[k]] !== physics[k]) throw new Error(INVALID_APPEARANCE);
  return { sourceVertex: new Uint16Array(sourceVertex), uvs: new Float32Array(uvs), indices: new Uint16Array(indices) };
}

function parseSparse(pairs: unknown, count: number): SparseWeights {
  if (!Array.isArray(pairs) || pairs.length % 2) throw new Error(INVALID_APPEARANCE);
  const vertices = new Uint16Array(pairs.length / 2), weights = new Float32Array(pairs.length / 2);
  for (let k = 0; k < vertices.length; k++) {
    if (!index(pairs[k * 2], count) || !Number.isFinite(pairs[k * 2 + 1])) throw new Error(INVALID_APPEARANCE);
    vertices[k] = pairs[k * 2]; weights[k] = pairs[k * 2 + 1];
  }
  return { vertices, weights };
}

function parseBoundMesh(packed: PackedBoundMesh, count: number): BoundMesh {
  const { vertexCount, indices, groups, uvs, binding } = packed;
  if (!Number.isInteger(vertexCount) || vertexCount < 3 || !Array.isArray(indices) || indices.length % 3 || !Array.isArray(groups) ||
      !indices.every((value) => index(value, vertexCount)) || !Array.isArray(binding) || binding.length !== vertexCount * 7 ||
      (uvs !== undefined && (!Array.isArray(uvs) || uvs.length !== vertexCount * 2 || !uvs.every(Number.isFinite)))) throw new Error(INVALID_APPEARANCE);
  const triangles = new Uint16Array(vertexCount * 3), weights = new Float32Array(vertexCount * 3), offsets = new Float32Array(vertexCount);
  for (let k = 0; k < vertexCount; k++) {
    for (let j = 0; j < 3; j++) {
      if (!index(binding[k * 7 + j], count) || !Number.isFinite(binding[k * 7 + 3 + j])) throw new Error(INVALID_APPEARANCE);
      triangles[k * 3 + j] = binding[k * 7 + j]; weights[k * 3 + j] = binding[k * 7 + 3 + j];
    }
    if (!Number.isFinite(binding[k * 7 + 6])) throw new Error(INVALID_APPEARANCE);
    offsets[k] = binding[k * 7 + 6];
  }
  return { vertexCount, indices: new Uint16Array(indices), groups: groups.map(({ name, start, count: size }) => ({ name, start, count: size })),
    ...(uvs ? { uvs: new Float32Array(uvs) } : {}), triangles, weights, offsets };
}

let cached: Promise<MannequinAssets> | null = null;

export function parseMannequinAssets(value: unknown): MannequinAssets {
  const packed = value as PackedAssets;
  if (
    !packed || packed.version !== 1 || !Array.isArray(packed.positions) ||
    !Array.isArray(packed.indices) || packed.positions.length % 3 !== 0 ||
    packed.positions.length < 3000 || !packed.morphs || !packed.weights || !packed.landmarks
  ) throw new Error('The bundled mannequin asset is incomplete. Restore the models folder from the ZIP.');

  const count = packed.positions.length / 3;
  if (!packed.positions.every(Number.isFinite) ||
      !packed.indices.every((index) => Number.isInteger(index) && index >= 0 && index < count)) {
    throw new Error('The mannequin contains invalid mesh data.');
  }
  const morphs = new Map<string, SparseMorph>();
  for (const [name, target] of Object.entries(packed.morphs)) {
    if (target.indices.length * 3 !== target.deltas.length) throw new Error(`Invalid mannequin morph: ${name}`);
    morphs.set(name, { indices: new Uint16Array(target.indices), deltas: new Float32Array(target.deltas) });
  }
  const weights = new Map<string, Float32Array>();
  for (const [name, sparse] of Object.entries(packed.weights)) {
    const dense = new Float32Array(count);
    for (let i = 0; i < sparse.length; i += 2) dense[sparse[i]] = sparse[i + 1];
    weights.set(name, dense);
  }
  const landmarks: Record<string, THREE.Vector3> = {};
  for (const [name, point] of Object.entries(packed.landmarks)) landmarks[name] = new THREE.Vector3(...point);
  const indices = new Uint16Array(packed.indices);
  // NEW (appearance): optional display-only blocks, validated when present.
  let eyes: Record<'L' | 'R', EyeData> | undefined;
  if (packed.eyes) {
    eyes = {} as Record<'L' | 'R', EyeData>;
    for (const side of ['L', 'R'] as const) {
      const eye = packed.eyes[side];
      if (!eye || !Array.isArray(eye.vertices) || !eye.vertices.length || !eye.vertices.every((vertex) => index(vertex, count)) ||
          !Array.isArray(eye.target) || eye.target.length !== 3 || !eye.target.every(Number.isFinite)) throw new Error(INVALID_APPEARANCE);
      eyes[side] = { vertices: new Uint16Array(eye.vertices), target: new THREE.Vector3(...eye.target),
        upperLid: parseSparse(eye.upperLid, count), lowerLid: parseSparse(eye.lowerLid, count) };
    }
  }
  const shared: MannequinAssets = {
    positions: new Float32Array(packed.positions), indices,
    morphs, weights, landmarks, groups: packed.groups, baseHeightM: packed.baseHeightM,
    sourceCommit: packed.sourceCommit,
    ...(packed.render ? { render: parseRender(packed.render, indices, count) } : {}),
    ...(eyes ? { eyes } : {}),
    ...(packed.lashes ? { lashes: parseBoundMesh(packed.lashes, count) } : {}),
    ...(packed.hairCage ? { hairCage: parseBoundMesh(packed.hairCage, count) } : {}),
    ...(packed.masks && typeof packed.masks.file === 'string' && /^[\w.-]+\.png$/.test(packed.masks.file) ? { masksFile: packed.masks.file } : {}),
  };
  if (packed.male) {
    const { positions, landmarks: joints, eyeTargets } = packed.male;
    const valid = (p: Point) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
    if (!Array.isArray(positions) || positions.length !== packed.positions.length || !positions.every(Number.isFinite)
      || !joints || !Object.keys(landmarks).every(name => valid(joints[name]))
      || !eyeTargets || !valid(eyeTargets.L) || !valid(eyeTargets.R)) throw new Error('Invalid male mannequin data.');
    shared.male = {
      ...shared, positions: new Float32Array(positions),
      // Exclude the female bust masks from NeDO's collision-only rounding.
      weights: new Map([...weights].filter(([name]) => !name.startsWith('breast.'))),
      landmarks: Object.fromEntries(Object.keys(landmarks).map(name => [name, new THREE.Vector3(...joints[name])])),
      ...(eyes ? { eyes: {
        L: { ...eyes.L, target: new THREE.Vector3(...eyeTargets.L) },
        R: { ...eyes.R, target: new THREE.Vector3(...eyeTargets.R) },
      } } : {}),
    };
  }
  return shared;
}

export function assetsForBody(assets: MannequinAssets, model?: BodyModel): MannequinAssets {
  if (model !== 'male') return assets;
  if (!assets.male) throw new Error('The model bundle is missing the male mannequin.');
  return assets.male;
}

export function loadMannequinAssets(): Promise<MannequinAssets> {
  if (!cached) {
    // ONLINE: the shared model is published as gzip parts under the 600 KB file cap.
    cached = fetchPacked(appAssetUrls().modelParts, 'The mannequin could not be loaded.')
      .then((bytes) => parseMannequinAssets(JSON.parse(new TextDecoder().decode(bytes)) as unknown))
      .catch((error: unknown) => {
        cached = null;
        throw error;
      });
  }
  return cached;
}
