// ONLINE: the sim worker's sessions, the browser's counterpart of the local engine's
// backend/server.py: health, open (scene validation, then the starting-arrangement check, then the World), step,
// close, with the same limits, status codes and messages. One request that uses the GPU runs at a time, as the local
// server holds one GPU lock; the health check does not wait for them. Stage 4 adds walk recording (motion
// protocol 2, with the trousers' leg relief, as the local server's).
import { ENGINE_IDENTITY, LIBRARY, LIBRARY_COMMIT, PRECISION } from './identity';
import type { WebGpuProbe } from './libraryWorld';
import type { MotionAction } from './messages';
import { initialPreflight } from './preflight';
import type { PreflightReport } from './preflight';
import { DeviceLostFailure, EngineSession } from './session';
import type { MotionChunk, SessionFrame, WorldFactory } from './session';
import { SceneValidationError, validateScene, validateStep } from './validation';
import type { ValidScene } from './validation';
import { deviceClothLimit } from './deviceLimits';

export const PROTOCOL = 1;
/** The motion protocol of this build: 2, as the local server's (begin, step, end; the optional legRelief). */
export const MOTION_PROTOCOL = 2;

/** A refused or failed request, as the local server answers it: an HTTP-like status, a code and a message. */
export class ServiceError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) { super(message); this.name = 'ServiceError'; this.status = status; this.code = code; }
}

export const NO_WEBGPU = 'Draping needs WebGPU, which this browser does not offer here. Use a current Chrome or Edge on a computer with a graphics card. The pattern editor, the mannequin and the exports work as usual.';
export const DEVICE_LOST = 'The graphics card stopped the simulation: the browser lost its WebGPU device. Your pattern and its autosave are unchanged. Reset the garment, then simulate again; if this repeats, close other tabs or apps that use the graphics card.';

export interface EngineHealth {
  engine: 'NeDO'; protocol: 1; motion: number; ready: boolean; reason?: string; device?: string;
  library: string; libraryCommit: string; engineIdentity: string; precision: string;
  /** ONLINE (Stage 5): the largest garment this device may simulate (deviceLimits.ts), and what it was worked out from. */
  maxClothVertices: number; memoryGB: number | null; shaderF16: boolean;
}
export interface OpenedSession { engine: 'NeDO'; protocol: 1; sessionId: string; vertexCount: number; frame: SessionFrame; preflight: PreflightReport }

export interface ServiceOptions {
  createWorld: WorldFactory;
  probe: () => Promise<WebGpuProbe>;
  /** Milliseconds. */
  clock?: () => number;
  maxSessions?: number;
  /** Seconds a session may stay unstepped before it is closed. */
  sessionTtl?: number;
  /** Seconds after which an idle session gives way to a new one at the session limit. */
  idleReclaim?: number;
  token?: () => string;
}

interface Entry { session: EngineSession; vertexCount: number; touched: number }

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** ONLINE (Stage 5): the garment over this device's limit, with both figures and what to do. */
export function deviceLimitMessage(points: number, health: Pick<EngineHealth, 'maxClothVertices' | 'memoryGB'>): string {
  const memory = health.memoryGB ? ` (it reports ${health.memoryGB} GB of memory)` : '';
  return `This garment has ${points.toLocaleString('en-US')} cloth points; this device simulates at most ${health.maxClothVertices.toLocaleString('en-US')}${memory}. Choose the Preview quality or drape fewer pieces.`;
}

export class EngineService {
  private readonly sessions = new Map<string, Entry>();
  private queue: Promise<unknown> = Promise.resolve();
  private healthCache: [number, EngineHealth] | null = null;
  private readonly clock: () => number;
  private readonly maxSessions: number;
  private readonly sessionTtl: number;
  private readonly idleReclaim: number;
  private readonly token: () => string;
  private readonly options: ServiceOptions;

  constructor(options: ServiceOptions) {
    this.options = options;
    this.clock = options.clock ?? (() => performance.now());
    this.maxSessions = options.maxSessions ?? 2;
    this.sessionTtl = options.sessionTtl ?? 600;
    this.idleReclaim = options.idleReclaim ?? 60;
    this.token = options.token ?? randomToken;
  }

  get sessionCount(): number { return this.sessions.size; }

  /** Runs one request after the previous one has finished, whatever its outcome. */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private closeEntry(entry: Entry): void {
    try { entry.session.close(); } catch (error) { console.warn(`NeDO session cleanup: ${messageOf(error)}`); }
  }

  private expire(): void {
    const cutoff = this.clock() - this.sessionTtl * 1000;
    for (const [id, entry] of this.sessions) if (entry.touched < cutoff) { this.sessions.delete(id); this.closeEntry(entry); }
  }

  private async currentHealth(fresh = false): Promise<EngineHealth> {
    const now = this.clock();
    if (!fresh && this.healthCache && now - this.healthCache[0] < 5000) return { ...this.healthCache[1] };
    const base = { engine: 'NeDO' as const, protocol: PROTOCOL as 1, motion: MOTION_PROTOCOL, library: LIBRARY, libraryCommit: LIBRARY_COMMIT,
      engineIdentity: ENGINE_IDENTITY, precision: PRECISION };
    let result: EngineHealth;
    try {
      const probe = await this.options.probe();
      const device = { maxClothVertices: deviceClothLimit(probe.memoryGB), memoryGB: probe.memoryGB ?? null, shaderF16: probe.shaderF16 === true };
      result = probe.webgpu ? { ...base, ...device, ready: true, device: probe.device ? `${probe.device} (WebGPU)` : 'WebGPU' } : { ...base, ...device, ready: false, reason: NO_WEBGPU };
    } catch (error) {
      result = { ...base, maxClothVertices: deviceClothLimit(null), memoryGB: null, shaderF16: false, ready: false, reason: `${NO_WEBGPU} (${messageOf(error)})` };
    }
    this.healthCache = [now, result];
    return { ...result };
  }

  /**
   * Answered at once, not behind the GPU queue: the page gives a health check 15 s, and a first garment that takes
   * longer to open (library, weights, shader compilation) must not make the page end the worker and its sessions.
   */
  health(): Promise<EngineHealth> { return this.currentHealth(); }

  /** Closes sessions unstepped for the TTL even when no request comes (the local server's idle sweep). */
  sweep(): Promise<void> { return this.serial(async () => this.expire()); }

  open(payload: unknown): Promise<OpenedSession> {
    return this.serial(async () => {
      this.expire();
      if (this.sessions.size >= this.maxSessions) {
        // A session whose page part stopped without closing it must not block new ones for the whole TTL.
        let oldest: [string, Entry] | null = null;
        for (const item of this.sessions) if (!oldest || item[1].touched < oldest[1].touched) oldest = item;
        if (oldest && this.clock() - oldest[1].touched >= this.idleReclaim * 1000) { this.sessions.delete(oldest[0]); this.closeEntry(oldest[1]); }
      }
      if (this.sessions.size >= this.maxSessions) throw new ServiceError(409, 'session_limit', 'Two NeDO sessions are already open in this tab. Reset another drape, then retry.');
      const health = await this.currentHealth();
      if (!health.ready) throw new ServiceError(503, 'nedo_unavailable', health.reason || NO_WEBGPU);
      let scene: ValidScene, report: PreflightReport;
      try {
        scene = validateScene(payload);
        // ONLINE (Stage 5): the device's own limit, named with the garment's own figure, before anything is built.
        const points = scene.rest.length / 3;
        if (points > health.maxClothVertices) throw new ServiceError(422, 'device_limit', deviceLimitMessage(points, health));
        report = initialPreflight(scene);
        if (report.ok === false) throw new SceneValidationError(String(report.message || 'The initial panels intersect. Adjust their arrangement before simulating.'));
      } catch (error) {
        if (error instanceof SceneValidationError) throw new ServiceError(422, 'invalid_scene', error.message);
        throw error;
      }
      let session: EngineSession | null = null;
      try {
        session = await EngineSession.open(scene, this.options.createWorld);
        const frame = session.frame();
        const sessionId = this.token();
        const vertexCount = scene.positions.length / 3;
        this.sessions.set(sessionId, { session, vertexCount, touched: this.clock() });
        return { engine: 'NeDO', protocol: 1, sessionId, vertexCount, frame, preflight: report };
      } catch (error) {
        session?.close();
        // Seams too crowded to prepare (seams.ts, while the World builds the cloth) are the scene's fault, as validation's.
        if (error instanceof SceneValidationError) throw new ServiceError(422, 'invalid_scene', error.message);
        console.error(`NeDO initialization failed: ${messageOf(error)}`);
        if (error instanceof DeviceLostFailure) throw new ServiceError(503, 'device_lost', DEVICE_LOST);
        throw new ServiceError(503, 'nedo_initialization_failed', `NeDO could not initialize this garment: ${messageOf(error)}`);
      }
    });
  }

  step(sessionId: string, payload: unknown): Promise<SessionFrame> {
    return this.serial(async () => {
      this.expire();
      const entry = this.sessions.get(sessionId);
      if (!entry) throw new ServiceError(404, 'session_missing', 'This NeDO session expired or was reset. Start the simulation again.');
      let request;
      try {
        request = validateStep(payload, entry.vertexCount);
      } catch (error) {
        if (error instanceof SceneValidationError) throw new ServiceError(422, 'invalid_step', error.message);
        throw error;
      }
      try {
        const frame = await entry.session.step(request);
        entry.touched = this.clock();
        return frame;
      } catch (error) {
        throw this.stopped(sessionId, entry, error);
      }
    });
  }

  /** Whether a session's graphics device still answers (session.check); a lost device ends it, as a failed step does. */
  check(sessionId: string): Promise<{ ok: true }> {
    return this.serial(async () => {
      this.expire();
      const entry = this.sessions.get(sessionId);
      if (!entry) throw new ServiceError(404, 'session_missing', 'This NeDO session expired or was reset. Start the simulation again.');
      try {
        await entry.session.check();
        return { ok: true as const };
      } catch (error) {
        throw this.stopped(sessionId, entry, error);
      }
    });
  }

  /** Ends a session whose step or check failed and says why, as the local engine's HTTP service does. */
  private stopped(sessionId: string, entry: Entry, error: unknown): ServiceError {
    this.sessions.delete(sessionId); this.closeEntry(entry);
    console.error(`NeDO step failed: ${messageOf(error)}`);
    if (error instanceof DeviceLostFailure) return new ServiceError(500, 'device_lost', DEVICE_LOST);
    return new ServiceError(500, 'nedo_step_failed', `NeDO stopped this simulation: ${messageOf(error)}. Reset the garment before retrying.`);
  }

  /**
   * Stage 4: records a body motion in one session (server.py motion): begin uploads the poses, step records the
   * next part, end restores the drape. An invalid or premature request (422) leaves the drape and the session as
   * they were; any other failure ends the session.
   */
  motion(sessionId: string, action: MotionAction | undefined, payload?: unknown): Promise<MotionChunk | SessionFrame> {
    return this.serial(async () => {
      this.expire();
      const entry = this.sessions.get(sessionId);
      if (!entry) throw new ServiceError(404, 'session_missing', 'This NeDO session expired or was reset. Start the simulation again.');
      let result: MotionChunk | SessionFrame;
      try {
        if (action === 'begin') result = await entry.session.beginMotion(payload);
        else if (action === 'step') result = await entry.session.advanceMotion();
        else if (action === 'end') result = await entry.session.endMotion();
        else throw new SceneValidationError('A motion request needs the action begin, step or end.');
      } catch (error) {
        if (error instanceof SceneValidationError) throw new ServiceError(422, 'invalid_motion', error.message);
        this.sessions.delete(sessionId); this.closeEntry(entry);
        console.error(`NeDO motion failed: ${messageOf(error)}`);
        if (error instanceof DeviceLostFailure) throw new ServiceError(500, 'device_lost', DEVICE_LOST);
        throw new ServiceError(500, 'nedo_motion_failed', `NeDO stopped this simulation: ${messageOf(error)}. Reset the garment before retrying.`);
      }
      entry.touched = this.clock();
      return result;
    });
  }

  close(sessionId: string): Promise<void> {
    return this.serial(async () => {
      const entry = this.sessions.get(sessionId);
      if (entry) { this.sessions.delete(sessionId); this.closeEntry(entry); }
    });
  }

  closeAll(): Promise<void> {
    return this.serial(async () => {
      for (const entry of this.sessions.values()) this.closeEntry(entry);
      this.sessions.clear();
    });
  }
}
