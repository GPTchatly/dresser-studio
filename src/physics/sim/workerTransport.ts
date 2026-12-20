// ONLINE: the production transport. Engine requests become messages to the sim worker
// (src/engine/worker.ts), which runs every session of this tab on the visitor's GPU. The worker starts on the
// first request. A request it does not answer in time, or a worker that fails, ends the worker and every session
// in it; the next request starts a fresh one.
import type { NedoScene } from '../nedoProtocol';
import type { MotionAction, WorkerReply, WorkerRequest } from '../../engine/messages';
import { transportError } from './transport';
import type { SimTransport } from './transport';

/** What NedoClient needs of a Worker; tests give a fake one. */
export interface WorkerLike {
  postMessage(message: WorkerRequest): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<WorkerReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror?: ((event: MessageEvent) => void) | null;
}

export const WORKER_HELP = 'Reload the page to start the cloth engine again. Draping needs a current Chrome or Edge with WebGPU.';
/** Milliseconds a request may take: the health check, and anything else (the first open compiles the solver). */
export const HEALTH_TIMEOUT_MS = 15_000;
export const REQUEST_TIMEOUT_MS = 180_000;

interface Pending { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }

export function workerTransport(start: () => WorkerLike): SimTransport {
  let worker: WorkerLike | null = null;
  let nextId = 1;
  const pending = new Map<number, Pending>();

  const stop = (error: Error) => {
    const current = worker;
    worker = null;
    if (current) { current.onmessage = null; current.onerror = null; try { current.terminate(); } catch { /* already gone */ } }
    for (const [id, waiting] of pending) { clearTimeout(waiting.timer); pending.delete(id); waiting.reject(error); }
  };

  const running = (): WorkerLike => {
    if (worker) return worker;
    let created: WorkerLike;
    try { created = start(); } catch (error) {
      throw transportError(`The cloth engine could not start in this browser: ${error instanceof Error ? error.message : String(error)}. ${WORKER_HELP}`, 503, 'worker_unavailable');
    }
    created.onmessage = (event) => {
      const reply = event.data;
      const waiting = reply && typeof reply === 'object' ? pending.get(reply.id) : undefined;
      if (!waiting) return;
      pending.delete(reply.id); clearTimeout(waiting.timer);
      if (reply.ok) waiting.resolve(reply.value);
      else waiting.reject(transportError(reply.message, reply.status, reply.code));
    };
    created.onerror = (event) => {
      event.preventDefault?.();
      stop(transportError(`The cloth engine stopped${event.message ? `: ${event.message}` : ''}. Reset the simulation; ${WORKER_HELP}`, 500, 'worker_failed'));
    };
    created.onmessageerror = () => stop(transportError(`The cloth engine sent a message this page could not read. ${WORKER_HELP}`, 500, 'worker_failed'));
    worker = created;
    return created;
  };

  const call = (message: Omit<WorkerRequest, 'id'>, timeoutMs = REQUEST_TIMEOUT_MS): Promise<unknown> => new Promise((resolve, reject) => {
    let target: WorkerLike;
    try { target = running(); } catch (error) { reject(error as Error); return; }
    const id = nextId++;
    const timer = setTimeout(() => {
      // A GPU request that never returns holds the worker's queue: end the worker and its sessions.
      stop(transportError('NeDO did not respond before the timeout. Reset the simulation; if this repeats, reload the page.', 500, 'timeout'));
    }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    try { target.postMessage({ ...message, id }); } catch (error) {
      pending.delete(id); clearTimeout(timer);
      reject(transportError(`The cloth engine could not receive this garment: ${error instanceof Error ? error.message : String(error)}`, 500, 'worker_failed'));
    }
  });

  return {
    help: WORKER_HELP,
    health: () => call({ method: 'health' }, HEALTH_TIMEOUT_MS),
    open: (scene: NedoScene) => call({ method: 'open', payload: scene }),
    step: (sessionId: string, request: unknown) => call({ method: 'step', sessionId, payload: request }),
    check: (sessionId: string) => call({ method: 'check', sessionId }),
    motion: (sessionId: string, action: MotionAction, payload?: unknown) => call({ method: 'motion', sessionId, action, payload }),
    close: async (sessionId: string) => { if (worker) await call({ method: 'close', sessionId }); },
  };
}
