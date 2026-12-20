// ONLINE: how NedoClient reaches the engine. Every call the client makes to NeDO goes
// through a SimTransport; the client keeps its own behaviour (step debt, one request in flight, session life
// cycle, frame checks). Production uses the sim worker (workerTransport.ts). Development can drive the local CUDA
// engine over HTTP instead (httpTransport.dev.ts, `?engine=local`), which never reaches the production bundle.
import type { NedoScene } from '../nedoProtocol';
import type { MotionAction } from '../../engine/messages';

export type { MotionAction };

/** A refused or failed engine request. `status` is the local service's HTTP status: 404, 409, 422, 500 or 503. */
export interface TransportError extends Error { status?: number; code?: string }

export function transportError(message: string, status?: number, code?: string): TransportError {
  return Object.assign(new Error(message), status === undefined ? {} : { status }, code === undefined ? {} : { code });
}

export interface SimTransport {
  /** What to tell a visitor when the engine cannot be reached at all. */
  readonly help: string;
  health(): Promise<unknown>;
  open(scene: NedoScene): Promise<unknown>;
  step(sessionId: string, request: unknown): Promise<unknown>;
  /** Whether a session's graphics device still answers, between steps; rejects as a failed step would. */
  check(sessionId: string): Promise<unknown>;
  motion(sessionId: string, action: MotionAction, payload?: unknown): Promise<unknown>;
  /** Ends a session. `keepalive` lets an HTTP release outlive a closing page; `signal` bounds it. */
  close(sessionId: string, options?: { keepalive?: boolean; signal?: AbortSignal }): Promise<void>;
}
