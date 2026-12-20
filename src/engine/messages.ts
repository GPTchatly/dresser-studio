// ONLINE: the messages between the page (src/physics/sim/workerTransport.ts) and the sim
// worker (worker.ts). Each request carries an id; the worker answers it once, with a value or with the status,
// code and message the local engine's HTTP service would have answered. Frame positions travel as transferred
// Float32Array buffers.

export type WorkerMethod = 'health' | 'open' | 'step' | 'check' | 'motion' | 'close';
export type MotionAction = 'begin' | 'step' | 'end';

export interface WorkerRequest {
  id: number;
  method: WorkerMethod;
  sessionId?: string;
  action?: MotionAction;
  payload?: unknown;
}

export type WorkerReply =
  | { id: number; ok: true; value: unknown }
  | { id: number; ok: false; status: number; code: string; message: string };

const METHODS: ReadonlySet<string> = new Set<WorkerMethod>(['health', 'open', 'step', 'check', 'motion', 'close']);

/** A well-formed request, or null. */
export function readWorkerRequest(data: unknown): WorkerRequest | null {
  if (!data || typeof data !== 'object') return null;
  const request = data as Record<string, unknown>;
  if (!Number.isSafeInteger(request.id) || typeof request.method !== 'string' || !METHODS.has(request.method)) return null;
  if (request.sessionId !== undefined && typeof request.sessionId !== 'string') return null;
  if (request.action !== undefined && request.action !== 'begin' && request.action !== 'step' && request.action !== 'end') return null;
  return request as unknown as WorkerRequest;
}
