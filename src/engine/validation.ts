// ONLINE: a one-to-one port of the local engine's backend/validation.py (validate_scene,
// validate_step, validate_motion). It runs in the sim worker before anything is allocated on the GPU, refuses
// the same requests with the same messages, and neither repairs nor rescales a garment.
//
// Differences that JavaScript forces, and why they do not matter here:
// - JavaScript has one number type, so an integral float (1.0) is an integer. The browser sends JSON-like data
//   in which 1.0 and 1 cannot be told apart either (JSON.stringify(1.0) is "1").
// - A key that is present with the value undefined counts as absent, as JSON.stringify drops it.
// One refusal is the browser's own (review of Stage 3): a cloth point sewn point to point to more than
// MAX_SEAM_PARTNERS others, which the local engine accepts. It bounds the seam preparation in seams.ts.
import { pyLength, pyRepr, pySum } from './python';

export const MAX_CLOTH_VERTICES = 60_000;
export const MAX_BODY_VERTICES = 100_000;
export const MAX_CLOTH_TRIANGLES = 120_000;
export const MAX_BODY_TRIANGLES = 200_000;
export const MAX_STITCHES = 240_000;
export const MAX_COORDINATE_M = 1_000;
/** The friction slip speeds (m/s) a scene may ask for while it drapes (validation.FRICTION_SLIP_RANGE). */
export const FRICTION_SLIP_RANGE = [0.0001, 0.01] as const;
export const MAX_GRAIN_PIECES = 1000;
export const MAX_MOTION_STEPS = 6_000;
export const MAX_MOTION_BONES = 128;
export const MOTION_INFLUENCES = 4;
/**
 * ONLINE (review of Stage 3): the most other points one cloth point may be sewn to point to point. The local engine
 * has no such limit; the browser has one so that preparing the seams of a crafted file (seams.ts) stays bounded.
 * Real patterns use at most 2 (darts, gathers, sleeves and the trousers' crotch, measured 2026-12-15); 8 lets nine
 * panels meet at one apex.
 */
export const MAX_SEAM_PARTNERS = 8;

/** An invalid request, with a message suitable for displaying in Dresser. */
export class SceneValidationError extends Error {
  constructor(message: string) { super(message); this.name = 'SceneValidationError'; }
}

/** ONLINE (review of Stage 3): refuses a cloth point sewn point to point to more than MAX_SEAM_PARTNERS others. */
function seamPartners(stitches: readonly number[], ratios: readonly unknown[]): void {
  const partners = new Map<number, Set<number>>();
  for (let s = 0; s < ratios.length; s++) {
    const a = stitches[3 * s], b = stitches[3 * s + 1], c = stitches[3 * s + 2];
    if (ratios[s] !== 0 || b !== c) continue;
    for (const [x, y] of [[a, b], [b, a]]) {
      let set = partners.get(x);
      if (!set) partners.set(x, set = new Set());
      set.add(y);
      if (set.size > MAX_SEAM_PARTNERS) {
        throw new SceneValidationError(`Cloth point ${x} is sewn point to point to more than ${MAX_SEAM_PARTNERS} other points. Sew each seam once, between two edges.`);
      }
    }
  }
}

/** Limits a test may lower, as the Python tests patch the module's constants. */
export interface ValidationLimits { maxClothVertices?: number }

type Data = Record<string, unknown>;
/** A bound as a number and as Python prints it in a message (1000.0, 1e-08). */
type Bound = readonly [number, string];
const bound = (value: number, text = String(value)): Bound => [value, text];
const COORDINATE: readonly [Bound, Bound] = [bound(-MAX_COORDINATE_M, '-1000.0'), bound(MAX_COORDINATE_M, '1000.0')];
const UNIT: readonly [Bound, Bound] = [bound(0), bound(1)];
const FRICTION: readonly [Bound, Bound] = [bound(0), bound(1.5)];

const has = (data: Data, key: string): boolean => Object.hasOwn(data, key) && data[key] !== undefined;

function object(value: unknown, name: string): Data {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ArrayBuffer.isView(value)) throw new SceneValidationError(`${name} must be a JSON object.`);
  return value as Data;
}
function required(data: Data, key: string, name = 'Scene'): unknown {
  if (!has(data, key)) throw new SceneValidationError(`${name} is missing ${key}.`);
  return data[key];
}
function number(value: unknown, name: string, range?: readonly [Bound, Bound]): number {
  if (typeof value !== 'number') throw new SceneValidationError(`${name} must be a finite number; booleans are not numbers.`);
  if (!Number.isFinite(value)) throw new SceneValidationError(`${name} must be finite.`);
  if (range && (value < range[0][0] || value > range[1][0])) throw new SceneValidationError(`${name} must be between ${range[0][1]} and ${range[1][1]}.`);
  return value;
}
function integer(value: unknown, name: string, low: number, high: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < low || value > high) throw new SceneValidationError(`${name} must be an integer between ${low} and ${high}.`);
  return value;
}
function list(value: unknown, name: string, maximum: number): unknown[] {
  if (!Array.isArray(value)) throw new SceneValidationError(`${name} must be a flat JSON array.`);
  if (value.length > maximum) throw new SceneValidationError(`${name} exceeds the supported limit of ${maximum} entries. Reduce mesh quality.`);
  return value;
}
function coordinates(value: unknown, name: string, maximumVertices: number): number[] {
  const values = list(value, name, maximumVertices * 3);
  if (values.length % 3) throw new SceneValidationError(`${name} must contain exactly three coordinates per vertex.`);
  values.forEach((item, index) => number(item, `${name}[${index}]`, COORDINATE));
  return values.slice() as number[];
}
function indices(value: unknown, name: string, vertices: number, maximum: number, stride = 1, unique = false): number[] {
  const values = list(value, name, maximum);
  if (values.length % stride) throw new SceneValidationError(`${name} must contain ${stride} indices per entry.`);
  values.forEach((item, index) => integer(item, `${name}[${index}]`, 0, vertices - 1));
  if (unique && new Set(values).size !== values.length) throw new SceneValidationError(`${name} contains duplicate vertex IDs.`);
  return values.slice() as number[];
}

/** Fabric model 2 ("Woven / knit") states its own constants, in SI units. */
const TEXTILE_FIELDS: ReadonlyArray<readonly [string, Bound, Bound]> = [
  ['bendingRigidity', bound(1e-8, '1e-08'), bound(1e-3, '0.001')], // N m
  ['shearModulus', bound(1), bound(500)],                            // N/m
  ['warpStiffness', bound(0), bound(20000)],                         // N/m along the grainline
  ['weftStiffness', bound(0), bound(20000)],                         // N/m across it
  ['compression', bound(0), bound(1)],                               // share of thread stiffness kept when shortened
  ['friction', bound(0), bound(1.5)],                                // against the body
  ['clothFriction', bound(0), bound(1.5)],                           // against itself
];

export type ValidFabric = Record<string, unknown> & { weightGsm: number; drapeStiffness: number; model?: 2; grain?: Record<string, number> };

function fabric(value: unknown): ValidFabric {
  const data = object(value, 'fabric');
  const output: ValidFabric = {
    weightGsm: number(required(data, 'weightGsm', 'fabric'), 'fabric.weightGsm', [bound(20), bound(1200)]),
    drapeStiffness: number(required(data, 'drapeStiffness', 'fabric'), 'fabric.drapeStiffness', UNIT),
  };
  const model = has(data, 'model') ? data.model : 1;
  integer(model, 'fabric.model', 1, 2);
  if (model === 1) {
    // Classic may state the fabric's frictions; without them the engine uses 0.6.
    for (const key of ['friction', 'clothFriction']) if (has(data, key)) output[key] = number(data[key], `fabric.${key}`, FRICTION);
    return output;
  }
  output.model = 2;
  for (const [key, low, high] of TEXTILE_FIELDS) output[key] = number(required(data, key, 'fabric'), `fabric.${key}`, [low, high]);
  const grain = object(has(data, 'grain') ? data.grain : {}, 'fabric.grain');
  const entries = Object.entries(grain).filter(([, degrees]) => degrees !== undefined);
  if (entries.length > MAX_GRAIN_PIECES) throw new SceneValidationError(`fabric.grain names more than ${MAX_GRAIN_PIECES} pieces.`);
  for (const [identifier, degrees] of entries) {
    if (!identifier || pyLength(identifier) > 256) throw new SceneValidationError('fabric.grain keys must be piece IDs of 1 to 256 characters.');
    number(degrees, `fabric.grain[${pyRepr(identifier)}]`, [bound(-360), bound(360)]);
  }
  output.grain = Object.fromEntries(entries) as Record<string, number>;
  return output;
}

export type Vec3 = readonly [number, number, number];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const length = (a: Vec3): number => Math.sqrt(dot(a, a));
export const vec = { sub, dot, cross, length };

/** The exact coordinate precision consumed by the GPU buffers. */
export const float32 = (values: readonly number[]): number[] => values.map(Math.fround);
export function points(values: readonly number[]): Vec3[] {
  const out: Vec3[] = [];
  for (let at = 0; at + 2 < values.length; at += 3) out.push([values[at], values[at + 1], values[at + 2]]);
  return out;
}
export function faces(values: readonly number[]): Array<[number, number, number]> {
  const out: Array<[number, number, number]> = [];
  for (let at = 0; at + 2 < values.length; at += 3) out.push([values[at], values[at + 1], values[at + 2]]);
  return out;
}

function meshChecks(coordinatesF32: readonly number[], triangleIndices: readonly number[], name: string, manifold: boolean, referenced: boolean): void {
  const corners = points(coordinatesF32);
  const edges = new Map<number, number>();
  const used = new Set<number>(), seen = new Set<string>();
  const vertexCount = corners.length;
  faces(triangleIndices).forEach((face, faceIndex) => {
    if (new Set(face).size !== 3) throw new SceneValidationError(`${name} triangle ${faceIndex} repeats a vertex. Repair or retriangulate this pattern.`);
    const key = [...face].sort((a, b) => a - b).join(',');
    if (seen.has(key)) throw new SceneValidationError(`${name} contains duplicate triangle ${faceIndex}. Repair or retriangulate this mesh.`);
    seen.add(key);
    const [a, b, c] = face.map((index) => corners[index]);
    if (length(cross(sub(b, a), sub(c, a))) <= 2e-12) throw new SceneValidationError(`${name} triangle ${faceIndex} has zero or negligible area. Check pattern scale and remove collapsed details.`);
    for (const index of face) used.add(index);
    if (manifold) {
      for (const [i, j] of [[face[0], face[1]], [face[1], face[2]], [face[2], face[0]]]) {
        const low = Math.min(i, j), high = Math.max(i, j), edge = low * vertexCount + high;
        const count = (edges.get(edge) ?? 0) + 1;
        edges.set(edge, count);
        if (count > 2) throw new SceneValidationError(`${name} edge ${low}–${high} belongs to more than two triangles. NeDO needs manifold cloth panels.`);
      }
    }
  });
  if (referenced && used.size !== vertexCount) {
    let unused = 0;
    while (used.has(unused)) unused++;
    throw new SceneValidationError(`${name} vertex ${unused} belongs to no triangle and has zero fabric mass. Retriangulate the pattern.`);
  }
}

function pins(data: Data, vertices: number, label: string): [number[], number[]] {
  const pinned = indices(has(data, 'pins') ? data.pins : [], 'pins', vertices, vertices, 1, true);
  const targetData = pinned.length ? required(data, 'pinTargets', label) : (has(data, 'pinTargets') ? data.pinTargets : []);
  const targets = coordinates(targetData, 'pinTargets', vertices);
  if (targets.length !== 3 * pinned.length) throw new SceneValidationError('pinTargets must contain exactly three coordinates for every pinned vertex, in pins order.');
  return [pinned, targets];
}

export interface ValidPiece { id: string; startVertex: number; vertexCount: number }
export interface ValidScene {
  protocol: 1; rest: number[]; positions: number[]; triangles: number[]; stitches: number[]; stitchRatios: number[];
  pins: number[]; pinTargets: number[]; assemblyAnchors: number[]; assemblyHold: number[];
  body: { positions: number[]; triangles: number[] }; fabric: ValidFabric; quality: 'preview' | 'balanced' | 'precise';
  windStrength: number; drapeFrictionSlip?: number; pieces?: ValidPiece[];
}

/** Validate a complete scene before anything is allocated for it. */
export function validateScene(scene: unknown, limits: ValidationLimits = {}): ValidScene {
  const maxClothVertices = limits.maxClothVertices ?? MAX_CLOTH_VERTICES;
  const data = object(scene, 'Scene');
  integer(required(data, 'protocol'), 'protocol', 1, 1);
  const rest = coordinates(required(data, 'rest'), 'rest', maxClothVertices);
  const vertices = Math.floor(rest.length / 3);
  if (vertices < 3) throw new SceneValidationError('The scene needs at least one cloth triangle. Import or create a pattern first.');
  const positions = coordinates(required(data, 'positions'), 'positions', maxClothVertices);
  if (positions.length !== rest.length) throw new SceneValidationError('positions and rest must have the same vertex count.');
  const triangles = indices(required(data, 'triangles'), 'triangles', vertices, MAX_CLOTH_TRIANGLES * 3, 3);
  if (!triangles.length) throw new SceneValidationError('The cloth mesh contains no triangles. Retriangulate the pattern.');
  meshChecks(float32(rest), triangles, 'Rest cloth at float32 precision', true, true);
  meshChecks(float32(positions), triangles, 'Initial cloth at float32 precision', false, false);
  const stitches = indices(required(data, 'stitches'), 'stitches', vertices, MAX_STITCHES * 3, 3);
  const ratios = list(required(data, 'stitchRatios'), 'stitchRatios', MAX_STITCHES);
  if (stitches.length !== 3 * ratios.length) throw new SceneValidationError('Each stitch needs one [vertex, segment start, segment end] triple and one stitch ratio.');
  ratios.forEach((ratio, index) => number(ratio, `stitchRatios[${index}]`, UNIT));
  seamPartners(stitches, ratios);
  const [pinned, pinTargets] = pins(data, vertices, 'Scene');
  const anchors = indices(required(data, 'assemblyAnchors'), 'assemblyAnchors', vertices, vertices, 1, true);
  const hold = indices(required(data, 'assemblyHold'), 'assemblyHold', vertices, vertices, 1, true);
  const held = new Set(hold);
  if (!anchors.every((vertex) => held.has(vertex))) throw new SceneValidationError('assemblyAnchors must be a subset of assemblyHold: each temporary anchor must belong to a supported piece.');
  const body = object(required(data, 'body'), 'body');
  const bodyPositions = coordinates(required(body, 'positions', 'body'), 'body.positions', MAX_BODY_VERTICES);
  const bodyTriangles = indices(required(body, 'triangles', 'body'), 'body.triangles', Math.floor(bodyPositions.length / 3), MAX_BODY_TRIANGLES * 3, 3);
  if ((bodyPositions.length > 0) !== (bodyTriangles.length > 0)) throw new SceneValidationError('body.positions and body.triangles must both be populated, or both empty.');
  meshChecks(float32(bodyPositions), bodyTriangles, 'Body at float32 precision', false, false);
  const quality = required(data, 'quality');
  if (quality !== 'preview' && quality !== 'balanced' && quality !== 'precise') throw new SceneValidationError('quality must be preview, balanced or precise.');
  const output: ValidScene = {
    protocol: 1, rest, positions, triangles, stitches, stitchRatios: ratios.slice() as number[], pins: pinned, pinTargets,
    assemblyAnchors: anchors, assemblyHold: hold, body: { positions: bodyPositions, triangles: bodyTriangles },
    fabric: fabric(required(data, 'fabric')), quality,
    windStrength: number(required(data, 'windStrength'), 'windStrength', [bound(0), bound(2)]),
  };
  // Friction's slip speed while draping (m/s); kept only when named.
  if (has(data, 'drapeFrictionSlip')) {
    output.drapeFrictionSlip = number(data.drapeFrictionSlip, 'drapeFrictionSlip', [bound(FRICTION_SLIP_RANGE[0]), bound(FRICTION_SLIP_RANGE[1])]);
  }
  if (has(data, 'pieces')) {
    const pieces = list(data.pieces, 'pieces', MAX_CLOTH_VERTICES);
    const normalized: ValidPiece[] = [], identifiers = new Set<string>(), spans: Array<[number, number]> = [];
    pieces.forEach((raw, index) => {
      const piece = object(raw, `pieces[${index}]`);
      const identifier = required(piece, 'id', 'Piece');
      if (typeof identifier !== 'string' || !identifier || pyLength(identifier) > 256 || identifiers.has(identifier)) {
        throw new SceneValidationError('Each piece needs a unique nonempty ID of at most 256 characters.');
      }
      identifiers.add(identifier);
      const start = integer(required(piece, 'startVertex', 'Piece'), `pieces[${index}].startVertex`, 0, vertices - 1);
      const count = integer(required(piece, 'vertexCount', 'Piece'), `pieces[${index}].vertexCount`, 1, vertices);
      if (start + count > vertices) throw new SceneValidationError(`Piece ${pyRepr(identifier)} extends beyond the cloth vertex array.`);
      spans.push([start, start + count]);
      normalized.push({ id: identifier, startVertex: start, vertexCount: count });
    });
    const ordered = spans.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    if (ordered.some((span, index) => index + 1 < ordered.length && span[1] > ordered[index + 1][0])) throw new SceneValidationError('Piece vertex ranges must not overlap.');
    output.pieces = normalized;
  }
  return output;
}

export interface ValidGrab { vertex: number; target: number[] }
export interface ValidStep { steps: number; pins?: number[]; pinTargets?: number[]; grab?: ValidGrab | null; fabric?: ValidFabric; windStrength?: number }

/** Validate a bounded update; omitted controls keep their existing values. */
export function validateStep(request: unknown, vertexCount: number): ValidStep {
  const data = object(request, 'Step');
  const vertices = integer(vertexCount, 'vertex_count', 3, MAX_CLOTH_VERTICES);
  const output: ValidStep = { steps: integer(required(data, 'steps', 'Step'), 'steps', 1, 8) };
  if (has(data, 'pins') || has(data, 'pinTargets')) {
    if (!has(data, 'pins')) throw new SceneValidationError('Provide pins together with pinTargets, in the same order.');
    [output.pins, output.pinTargets] = pins(data, vertices, 'Step');
  }
  if (Object.hasOwn(data, 'grab') && data.grab !== undefined) {
    let grab: ValidGrab | null = null;
    if (data.grab !== null) {
      const raw = object(data.grab, 'grab');
      const vertex = integer(required(raw, 'vertex', 'grab'), 'grab.vertex', 0, vertices - 1);
      const target = coordinates(required(raw, 'target', 'grab'), 'grab.target', 1);
      if (target.length !== 3) throw new SceneValidationError('grab.target must contain exactly three coordinates.');
      grab = { vertex, target };
    }
    output.grab = grab;
  }
  if (has(data, 'fabric')) output.fabric = fabric(data.fabric);
  if (has(data, 'windStrength')) output.windStrength = number(data.windStrength, 'windStrength', [bound(0), bound(2)]);
  return output;
}

/** Decode strict base64 (validate=True): only the alphabet, then at most two '=', in whole groups of four. */
function decodeBase64Strict(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4) return null;
  try {
    const binary = atob(text), bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch { return null; }
}
function packed<T extends Float32Array | Uint16Array>(value: unknown, name: string, Kind: { new(buffer: ArrayBuffer): T; BYTES_PER_ELEMENT: number }, count: number): T {
  if (typeof value !== 'string') throw new SceneValidationError(`${name} must be base64 text.`);
  const raw = decodeBase64Strict(value);
  if (!raw) throw new SceneValidationError(`${name} is not valid base64.`);
  if (raw.byteLength !== count * Kind.BYTES_PER_ELEMENT) throw new SceneValidationError(`${name} must contain exactly ${count} values.`);
  // Little-endian, as the browser writes it; every platform this runs on is little-endian, and DataView makes it so regardless.
  const buffer = new ArrayBuffer(raw.byteLength), view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength), out = new Kind(buffer);
  for (let index = 0; index < count; index++) out[index] = Kind.BYTES_PER_ELEMENT === 4 ? view.getFloat32(index * 4, true) : view.getUint16(index * 2, true);
  return out;
}

export interface ValidMotion {
  boneCount: number; steps: number; matrices: Float32Array; skinIndices: Uint16Array; skinWeights: Float32Array;
  legRelief: { left: number[]; right: number[] } | null;
}

/** Validate a recorded body motion for a body of `bodyVertexCount` skinned vertices (pose k is the body at fixed step k). */
export function validateMotion(request: unknown, bodyVertexCount: number): ValidMotion {
  const data = object(request, 'Motion');
  const vertices = integer(bodyVertexCount, 'body_vertex_count', 1, MAX_BODY_VERTICES);
  const bones = integer(required(data, 'boneCount', 'Motion'), 'boneCount', 1, MAX_MOTION_BONES);
  const steps = integer(required(data, 'steps', 'Motion'), 'steps', 1, MAX_MOTION_STEPS);
  const matrices = packed(required(data, 'matrices', 'Motion'), 'matrices', Float32Array, (steps + 1) * bones * 12);
  if (!matrices.every((value) => Number.isFinite(value) && Math.abs(value) <= MAX_COORDINATE_M)) throw new SceneValidationError('Motion matrices must be finite and within 1000 m.');
  const skinIndices = packed(required(data, 'skinIndices', 'Motion'), 'skinIndices', Uint16Array, vertices * MOTION_INFLUENCES);
  if (skinIndices.some((index) => index >= bones)) throw new SceneValidationError('skinIndices refer to a bone the motion does not contain.');
  const skinWeights = packed(required(data, 'skinWeights', 'Motion'), 'skinWeights', Float32Array, vertices * MOTION_INFLUENCES);
  for (let vertex = 0; vertex < vertices; vertex++) {
    const row = skinWeights.subarray(vertex * MOTION_INFLUENCES, (vertex + 1) * MOTION_INFLUENCES);
    if (!row.every((value) => Number.isFinite(value) && value >= 0 && value <= 1) || Math.abs(pySum(row) - 1) > 1e-3) {
      throw new SceneValidationError(`The skin weights of body vertex ${vertex} must lie in 0..1 and sum to 1.`);
    }
  }
  let legRelief: ValidMotion['legRelief'] = null;
  if (has(data, 'legRelief') && data.legRelief !== null) {
    const relief = object(data.legRelief, 'legRelief');
    const left = indices(required(relief, 'left', 'legRelief'), 'legRelief.left', vertices, vertices, 1, true);
    const right = indices(required(relief, 'right', 'legRelief'), 'legRelief.right', vertices, vertices, 1, true);
    if (!left.length || !right.length) throw new SceneValidationError('legRelief needs vertices of both legs.');
    const leftSet = new Set(left);
    if (right.some((vertex) => leftSet.has(vertex))) throw new SceneValidationError('legRelief names a vertex in both legs.');
    legRelief = { left, right };
  }
  return { boneCount: bones, steps, matrices, skinIndices, skinWeights, legRelief };
}
