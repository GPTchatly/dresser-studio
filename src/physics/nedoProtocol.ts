// NEW: shared browser-side contract for the actual local NeDO CUDA solver.
import type { SimulationQuality } from './clothMesh';

export interface NedoFabric {
  weightGsm: number; drapeStiffness: number;
  // NEW (fabric model 2, "Woven / knit"): see src/physics/fabricPhysics.ts and backend/PROTOCOL.md.
  model?: 2; bendingRigidity?: number; shearModulus?: number; warpStiffness?: number; weftStiffness?: number;
  compression?: number; friction?: number; clothFriction?: number; grain?: Record<string, number>;
}
export interface NedoGrab { vertex: number; target: [number, number, number] }
export interface NedoControls {
  pins: number[];
  pinTargets: number[];
  grab: NedoGrab | null;
  fabric: NedoFabric;
  windStrength: number;
}
export interface NedoScene extends Omit<NedoControls, 'grab'> {
  protocol: 1;
  rest: number[];
  positions: number[];
  triangles: number[];
  stitches: number[];
  stitchRatios: number[];
  assemblyAnchors: number[];
  assemblyHold: number[];
  body: { positions: number[]; triangles: number[] };
  quality: SimulationQuality;
  pieces: Array<{ id: string; startVertex: number; vertexCount: number }>;
  /** NEW (trousers, 12-11): friction's slip speed while draping, m/s (backend FRICTION_SLIP, 0.01 when absent); trousers only. */
  drapeFrictionSlip?: number;
}
export interface NedoHealth {
  engine: 'NeDO'; protocol: 1; ready: boolean; device?: string; reason?: string; upstreamCommit?: string;
  /** NEW: present when the service can record a body motion (backend/PROTOCOL.md "Motion"). */
  motion?: number;
}
export interface NedoFrame {
  /** ONLINE: a Float32Array when the sim worker transfers it, a JSON array from the local HTTP service. */
  positions: number[] | Float32Array;
  time: number;
  fixedSteps: number;
  maxVelocity: number;
  rmsVelocity: number;
  settled: boolean;
  sewingFraction: number;
  seamGapMm?: number;
  maxSeamGapMm?: number;
  assemblyPhase?: string;
  assemblyTimedOut?: boolean;
  /** NEW: optimizer stall rescues so far, and whether the fabric's threads were softened to keep the solver calm. */
  stallRescues?: number;
  stretchCapped?: boolean;
}
export const NEDO_DT = 1 / 300;
export const NEDO_MAX_BATCH = 8;

// NEW: validate a complete result before mutating any visible cloth buffer.
export function readNedoFrame(value: unknown, vertexCount: number, minimumStep = 0): NedoFrame {
  if (!value || typeof value !== 'object') throw new Error('NeDO returned an invalid frame.');
  const frame = value as Record<string, unknown>;
  const positions = frame.positions;
  if (!(Array.isArray(positions) || positions instanceof Float32Array) || positions.length !== vertexCount * 3
    || !Array.prototype.every.call(positions, (v: unknown) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1000)) {
    throw new Error('NeDO returned invalid cloth coordinates. Simulation has stopped without replacing the last valid mesh.');
  }
  const finite = (key: string, maximum = Infinity) => typeof frame[key] === 'number' && Number.isFinite(frame[key]) && Number(frame[key]) >= 0 && Number(frame[key]) <= maximum;
  if (!finite('time') || !finite('fixedSteps') || !Number.isSafeInteger(frame.fixedSteps) || Number(frame.fixedSteps) < minimumStep
    || !finite('maxVelocity') || !finite('rmsVelocity') || !finite('sewingFraction', 1) || typeof frame.settled !== 'boolean'
    || Math.abs(Number(frame.time) - Number(frame.fixedSteps) * NEDO_DT) > 0.001) throw new Error('NeDO returned inconsistent simulation timing or diagnostics.');
  if ((frame.seamGapMm !== undefined && !finite('seamGapMm')) || (frame.maxSeamGapMm !== undefined && !finite('maxSeamGapMm'))) throw new Error('NeDO returned invalid seam diagnostics.');
  if (frame.assemblyTimedOut !== undefined && typeof frame.assemblyTimedOut !== 'boolean') throw new Error('NeDO returned invalid assembly diagnostics.');
  if (frame.assemblyPhase !== undefined && typeof frame.assemblyPhase !== 'string') throw new Error('NeDO returned invalid assembly state.');
  return frame as unknown as NedoFrame;
}

// NEW: motion recording. Bulk arrays travel as base64 little-endian binary.
// ONLINE: the sim worker hands a part's frames over as a transferred Float32Array instead.
/** UPDATED (trousers): `legRelief` names each leg's thigh vertices; NeDO (motion protocol 2) keeps room for the cloth between them. */
export interface NedoMotionRequest { boneCount: number; steps: number; matrices: string; skinIndices: string; skinWeights: string; legRelief?: { left: number[]; right: number[] } }
export interface NedoMotionChunk { steps: number; step: number; done: boolean; frameSteps: number[]; frames: Float32Array; maxSeamGapMm: number }

export function encodeBase64(view: ArrayBufferView): string {
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  let text = '';
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}
export function decodeBase64(text: string): Uint8Array {
  const binary = atob(text), bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

// NEW: validate a recorded chunk before any of it can reach the visible cloth.
export function readNedoMotionChunk(value: unknown, vertexCount: number, previousStep: number): NedoMotionChunk {
  const invalid = () => new Error('NeDO returned an invalid motion recording. Reset the simulation before retrying.');
  if (!value || typeof value !== 'object') throw invalid();
  const chunk = value as Record<string, unknown>;
  const { steps, step, done, frameSteps, frames, maxSeamGapMm } = chunk;
  if (!Number.isSafeInteger(steps) || !Number.isSafeInteger(step) || typeof done !== 'boolean' || !Array.isArray(frameSteps) || (typeof frames !== 'string' && !(frames instanceof Float32Array))
    || Number(step) <= previousStep || Number(step) > Number(steps) || done !== (step === steps)
    || typeof maxSeamGapMm !== 'number' || !Number.isFinite(maxSeamGapMm) || maxSeamGapMm < 0) throw invalid();
  let last = previousStep;
  for (const frameStep of frameSteps) {
    if (!Number.isSafeInteger(frameStep) || Number(frameStep) <= last || Number(frameStep) > Number(step)) throw invalid();
    last = Number(frameStep);
  }
  let positions: Float32Array;
  if (frames instanceof Float32Array) positions = frames;
  else {
    let bytes: Uint8Array;
    try { bytes = decodeBase64(frames); } catch { throw invalid(); }
    if (bytes.byteLength % 4) throw invalid();
    positions = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
  }
  if (positions.length !== frameSteps.length * vertexCount * 3) throw invalid();
  for (const coordinate of positions) if (!Number.isFinite(coordinate) || Math.abs(coordinate) > 1000) throw invalid();
  return { steps: Number(steps), step: Number(step), done, frameSteps: frameSteps.map(Number), frames: positions, maxSeamGapMm };
}
