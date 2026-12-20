// ONLINE: the local engine's fabric mapping (backend/nedo_engine.py material_parameters,
// _textile_value, thread_parameters and mean_hinge_length), ported one to one. The sim worker turns the editor's
// fabric controls into the material numbers of nedo-web-sim with it. Same constants, same order of operations,
// same refusals. tests/engine-materials.test.mjs holds it to the Python answers in tests/fixtures/materials-parity.json.
import type { ValidFabric } from './validation';

export type Quality = 'preview' | 'balanced' | 'precise';

/** drapeStiffness sets a bending rigidity B = SOFTEST_BENDING_RIGIDITY * 250**stiffness (N m). */
export const SOFTEST_BENDING_RIGIDITY = 3.77e-7;
/** B / (edge_ke * mean hinge length), measured by bending Dresser pattern meshes onto cylinders. */
export const HINGE_RIGIDITY_FACTOR = 1.1;
/** Fabric model 2 keeps NeDO's shear modulus and only this share of it as bulk stiffness. */
export const TEXTILE_BULK_FRACTION = 0.2;
/** Classic physics friction (body and cloth) when the fabric names none. */
export const CLASSIC_FRICTION = 0.6;
/** In-plane stiffness / density (m²/s²) the learned optimizer handles cleanly, by quality. */
export const TEXTILE_STRETCH_LIMIT: Readonly<Record<Quality, number>> = { preview: 2400, balanced: 2400, precise: 1200 };

/** A fabric the engine cannot turn into a material, with the local engine's message. */
export class MaterialError extends Error {
  constructor(message: string) { super(message); this.name = 'MaterialError'; }
}

/** NeDO's material numbers, in SI units, named as the local engine names them. */
export interface MaterialParameters {
  density: number; tri_ke: number; tri_ka: number; edge_ke: number; friction: number; cloth_friction: number;
}
/** Warp and weft thread stiffness (N/m) after the cap, and whether the fabric asked for more. */
export interface ThreadParameters { warp: number; weft: number; compression: number; capped: boolean; cap: number }

// A bound as Python prints a float in an f-string: 1.0, 500.0, 1e-08, 0.001.
const pyFloat = (value: number): string => {
  if (Number.isInteger(value) && Math.abs(value) < 1e16) return `${value}.0`;
  const text = String(value);
  return text.replace(/e([+-])(\d)$/, 'e$10$2');
};

/** The value as Python's float() reads it: numbers as they are, anything else as not a number. */
const toFloat = (value: unknown): number => (typeof value === 'number' ? value : typeof value === 'boolean' ? Number(value) : Number.NaN);

function textileValue(fabric: Readonly<Record<string, unknown>>, key: string, low: number, high: number): number {
  const value = toFloat(Object.hasOwn(fabric, key) ? fabric[key] : Number.NaN);
  if (!Number.isFinite(value) || !(low <= value && value <= high)) throw new MaterialError(`fabric.${key} must be between ${pyFloat(low)} and ${pyFloat(high)}`);
  return value;
}

/**
 * The editor's fabric controls as NeDO's material, for a mesh whose bending hinges have this mean rest length
 * (metres). Classic physics: weight and the Stiffness slider. Fabric model 2: the fabric's own constants.
 */
export function deriveMaterial(fabric: Readonly<ValidFabric>, meanHingeLength: number): MaterialParameters {
  const weight = toFloat(fabric.weightGsm);
  const stiffness = toFloat(fabric.drapeStiffness);
  if (!Number.isFinite(weight) || !(weight >= 20 && weight <= 1200)) throw new MaterialError('fabric.weightGsm must be between 20 and 1200');
  if (!Number.isFinite(stiffness) || !(stiffness >= 0 && stiffness <= 1)) throw new MaterialError('fabric.drapeStiffness must be between 0 and 1');
  if (!Number.isFinite(meanHingeLength) || meanHingeLength <= 0) throw new MaterialError('mean_hinge_length must be a positive length in metres');
  if (fabric.model === 2) {
    const bending = textileValue(fabric, 'bendingRigidity', 1e-8, 1e-3);
    const shear = textileValue(fabric, 'shearModulus', 1.0, 500.0);
    return {
      density: weight / 1000.0,
      tri_ke: shear,
      tri_ka: TEXTILE_BULK_FRACTION * shear,
      edge_ke: bending / (HINGE_RIGIDITY_FACTOR * meanHingeLength),
      friction: textileValue(fabric, 'friction', 0.0, 1.5),
      cloth_friction: textileValue(fabric, 'clothFriction', 0.0, 1.5),
    };
  }
  const shear = 10.0 + 30.0 * stiffness;
  const bendingRigidity = SOFTEST_BENDING_RIGIDITY * (250.0 ** stiffness);
  return {
    density: weight / 1000.0,
    tri_ke: shear,
    tri_ka: 2.0 * shear,
    edge_ke: bendingRigidity / (HINGE_RIGIDITY_FACTOR * meanHingeLength),
    friction: Object.hasOwn(fabric, 'friction') ? textileValue(fabric, 'friction', 0.0, 1.5) : CLASSIC_FRICTION,
    cloth_friction: Object.hasOwn(fabric, 'clothFriction') ? textileValue(fabric, 'clothFriction', 0.0, 1.5) : CLASSIC_FRICTION,
  };
}

/**
 * Fabric model 2's thread stiffness, capped so the whole in-plane stiffness along a thread (threads plus the base
 * membrane, E = 4KG/(K+G)) stays below TEXTILE_STRETCH_LIMIT[quality] x density. Null for classic physics.
 */
export function threadParameters(fabric: Readonly<ValidFabric>, quality: Quality): ThreadParameters | null {
  if (fabric.model !== 2) return null;
  const density = toFloat(fabric.weightGsm) / 1000.0;
  const shear = textileValue(fabric, 'shearModulus', 1.0, 500.0);
  const bulk = (1.0 + TEXTILE_BULK_FRACTION) * shear;
  const base = 4.0 * bulk * shear / (bulk + shear);
  const cap = Math.max(0.0, TEXTILE_STRETCH_LIMIT[quality] * density - base);
  const warp = textileValue(fabric, 'warpStiffness', 0.0, 20000.0);
  const weft = textileValue(fabric, 'weftStiffness', 0.0, 20000.0);
  return {
    warp: Math.min(warp, cap), weft: Math.min(weft, cap),
    compression: textileValue(fabric, 'compression', 0.0, 1.0),
    capped: Math.max(warp, weft) > cap + 1e-9, cap,
  };
}

/**
 * Mean rest length (metres) of the edges two triangles share: NeDO's bending hinges. A mesh with no shared edge
 * (one triangle) uses all its edges, as the local engine does. `rest` holds float32 values, as on the GPU.
 */
export function meanHingeLength(rest: ArrayLike<number>, triangles: ArrayLike<number>): number {
  const vertexCount = Math.floor(rest.length / 3);
  const counts = new Map<number, number>();
  for (let at = 0; at + 2 < triangles.length; at += 3) {
    const a = triangles[at], b = triangles[at + 1], c = triangles[at + 2];
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const key = Math.min(u, v) * vertexCount + Math.max(u, v);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  let shared = false;
  for (const count of counts.values()) if (count === 2) { shared = true; break; }
  let total = 0, edges = 0;
  for (const [key, count] of counts) {
    if (shared && count !== 2) continue;
    const u = Math.floor(key / vertexCount), v = key - u * vertexCount;
    const dx = rest[3 * u] - rest[3 * v], dy = rest[3 * u + 1] - rest[3 * v + 1], dz = rest[3 * u + 2] - rest[3 * v + 2];
    total += Math.sqrt(dx * dx + dy * dy + dz * dz);
    edges++;
  }
  return total / edges;
}
