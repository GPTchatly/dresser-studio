// NEW: bounded asynchronous connection to the real NeDO engine. No local physics fallback.
// ONLINE: the engine is reached through a SimTransport (src/physics/sim/): the sim worker in
// the browser, or in development the local CUDA service over HTTP. This client's behaviour is unchanged.
import { NEDO_DT, NEDO_MAX_BATCH, readNedoFrame, readNedoMotionChunk } from './nedoProtocol';
import type { NedoControls, NedoFrame, NedoHealth, NedoMotionRequest, NedoScene } from './nedoProtocol';
import type { MotionRecording } from '../motion/motion';
import { defaultTransport } from './sim/defaultTransport';
import type { SimTransport } from './sim/transport';

export async function getNedoHealth(transport: SimTransport = defaultTransport()): Promise<NedoHealth> {
  const value = await transport.health();
  if (!value || typeof value !== 'object') throw new Error(`The NeDO service returned an invalid status. ${transport.help}`);
  const health = value as Record<string, unknown>;
  if (health.engine !== 'NeDO' || health.protocol !== 1 || typeof health.ready !== 'boolean') throw new Error(`This server does not provide the required NeDO protocol. ${transport.help}`);
  return health as unknown as NedoHealth;
}
export interface NedoClientCallbacks { onFrame: (frame: NedoFrame, submittedControls?: NedoControls) => void; onStatus?: (message: string) => void }

export class NedoClient {
  private sessionId: string | null = null;
  private creating: Promise<void> | null = null;
  private disposed = false;
  private running = false;
  private inFlight = false;
  /** ONLINE (review of Stage 3): a device check waits for its turn; no new step starts until it has its answer. */
  private checking = false;
  private debt = 0;
  private fixedSteps = 0;
  private latestControls = '';
  private recording = false;
  private motionCancelled = false;
  private readonly scene: NedoScene;
  private readonly callbacks: NedoClientCallbacks;
  private readonly transport: SimTransport;

  constructor(scene: NedoScene, callbacks: NedoClientCallbacks, transport: SimTransport = defaultTransport()) {
    this.scene = scene; this.callbacks = callbacks; this.transport = transport;
  }
  setRunning(running: boolean): void { this.running = running && !this.disposed && !this.recording; if (!this.running) this.debt = 0; }
  get isDisposed(): boolean { return this.disposed; }
  /** NEW: a draped session exists and no motion is being recorded. */
  get canRecordMotion(): boolean { return !this.disposed && !!this.sessionId && !this.recording; }
  /** NEW (body sizes stage 2): a session can still be opened: a remembered drape opens one for a walk. */
  get canOpen(): boolean { return !this.disposed && !this.recording; }
  /** NEW (body sizes stage 2): opens the GPU session now, without stepping. A failure releases the client, as a failed step does. */
  async open(): Promise<void> {
    try { await this.ensureSession(); } catch (error) { this.setRunning(false); void this.dispose(); throw error; }
  }
  // NEW: keepalive lets the release outlive a page that is closing or reloading.
  private async release(id: string, keepalive = false): Promise<void> {
    // NEW: a stalled GPU request must not hold browser cleanup indefinitely.
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    // ONLINE: the bound holds whatever the transport does with the signal.
    const bounded = new Promise<void>((resolve) => { timeout = setTimeout(() => { controller.abort(); resolve(); }, 5000); });
    try { await Promise.race([this.transport.close(id, { keepalive, signal: controller.signal }), bounded]); }
    catch { /* The engine also expires idle sessions. */ }
    finally { clearTimeout(timeout); }
  }
  async dispose(pageClosing = false): Promise<void> {
    this.disposed = true; this.setRunning(false);
    const id = this.sessionId; this.sessionId = null;
    if (id) await this.release(id, pageClosing);
    // Pending creation deliberately completes; its response handler deletes the resulting session.
  }
  private async ensureSession(): Promise<void> {
    if (this.sessionId || this.disposed) return;
    if (this.creating) return this.creating;
    this.callbacks.onStatus?.('Preparing NeDO on the GPU…');
    this.creating = (async () => {
      const value = await this.transport.open(this.scene);
      if (!value || typeof value !== 'object') throw new Error('NeDO returned an invalid session.');
      const result = value as Record<string, unknown>;
      const id = typeof result.sessionId === 'string' && /^[a-zA-Z0-9_-]{16,128}$/.test(result.sessionId) ? result.sessionId : null;
      if (result.engine !== 'NeDO' || result.protocol !== 1 || !id || result.vertexCount !== this.scene.positions.length / 3) {
        // NEW: a valid returned token still owns a GPU session even when its mesh metadata is wrong.
        if (id) void this.release(id);
        throw new Error('NeDO returned an incompatible session.');
      }
      if (this.disposed) { await this.release(id); return; }
      this.sessionId = id;
      try {
        const frame = readNedoFrame(result.frame, this.scene.positions.length / 3);
        this.fixedSteps = frame.fixedSteps; this.callbacks.onFrame(frame); this.callbacks.onStatus?.('NeDO ready');
      } catch (error) { this.sessionId = null; void this.release(id); throw error; }
    })();
    try { await this.creating; } finally { this.creating = null; }
  }
  /**
   * ONLINE: asks the engine, between steps, whether this drape's graphics device still answers. A step in
   * flight may finish before the loss, so the check waits for it, then holds the one request slot: no step is sent
   * behind it. A failure releases the client, as a failed step does.
   */
  async checkDevice(): Promise<void> {
    if (this.disposed || this.recording || this.checking) return;
    this.checking = true;
    try {
      while (this.inFlight || this.creating) await new Promise((resolve) => setTimeout(resolve, 20));
      if (this.disposed || this.recording || !this.sessionId) return;
      this.inFlight = true;
      try { await this.transport.check(this.sessionId); } finally { this.inFlight = false; }
    } catch (error) { this.setRunning(false); void this.dispose(); throw error; } finally { this.checking = false; }
  }
  async advance(elapsedSeconds: number, controls: NedoControls): Promise<void> {
    if (this.disposed || !this.running || this.recording) return;
    this.latestControls = JSON.stringify(controls);
    this.debt = Math.min(NEDO_MAX_BATCH * NEDO_DT, this.debt + (Number.isFinite(elapsedSeconds) ? Math.max(0, elapsedSeconds) : 0));
    if (this.inFlight || this.checking) return;
    if (this.debt < NEDO_DT && this.sessionId) return;
    this.inFlight = true;
    try {
      await this.ensureSession();
      if (this.disposed || !this.running || !this.sessionId) return;
      const steps = Math.max(1, Math.min(NEDO_MAX_BATCH, Math.floor(this.debt / NEDO_DT + 1e-9)));
      this.debt = Math.max(0, this.debt - steps * NEDO_DT);
      const controlKey = this.latestControls;
      // Controls are sampled again after a potentially long initial GPU warm-up.
      const currentControls = JSON.parse(controlKey) as NedoControls;
      const value = await this.transport.step(this.sessionId, { ...currentControls, steps });
      if (this.disposed) return;
      const frame = readNedoFrame(value, this.scene.positions.length / 3, this.fixedSteps);
      if (frame.fixedSteps !== this.fixedSteps + steps) throw new Error('NeDO returned an unexpected step count; reset before continuing.');
      this.fixedSteps = frame.fixedSteps;
      if (this.latestControls !== controlKey) frame.settled = false;
      this.callbacks.onFrame(frame, currentControls);
    } catch (error) {
      this.setRunning(false);
      // NEW: surface the original failure immediately; cleanup has its own short timeout.
      void this.dispose();
      throw error;
    } finally { this.inFlight = false; }
  }
  cancelMotion(): void { this.motionCancelled = true; }
  /**
   * NEW: record a body motion under the current drape (backend/PROTOCOL.md "Motion"). Live stepping
   * pauses; afterwards the engine restores the drape it saved, and onFrame shows it again.
   * Resolves to null when cancelled. A refused motion leaves the session usable; any other
   * failure releases it, as a failed step does.
   * ONLINE: `onPart` receives the recording as it grows, after every part, so the page can
   * play it while NeDO records the rest; its frames buffer may be larger than the frames recorded so far, and is
   * replaced as it grows. The recording resolved at the end is that same object, its frames trimmed.
   */
  async recordMotion(motion: NedoMotionRequest, onProgress?: (fraction: number) => void,
    onPart?: (recording: MotionRecording, fraction: number) => void): Promise<MotionRecording | null> {
    if (!this.canRecordMotion) throw new Error(this.recording ? 'A motion is already being recorded.' : 'Drape the garment with NeDO before recording a motion.');
    this.recording = true; this.motionCancelled = false; this.setRunning(false);
    while (this.inFlight) await new Promise((resolve) => setTimeout(resolve, 20));
    const id = this.sessionId, vertexCount = this.scene.positions.length / 3, size = vertexCount * 3;
    let began = false, result: MotionRecording | null = null, failure: unknown = null, live: MotionRecording | null = null;
    try {
      if (this.disposed || !id || this.sessionId !== id) throw new Error('This NeDO session was reset. Drape the garment again.');
      let chunk = readNedoMotionChunk(await this.transport.motion(id, 'begin', motion), vertexCount, -1);
      began = true;
      live = { steps: chunk.steps, vertexCount, frameSteps: [], frames: new Float32Array(Math.max(chunk.frames.length, 64 * size)), maxSeamGapMm: 0 };
      for (;;) {
        if (chunk.steps !== live.steps) throw new Error('NeDO returned an invalid motion recording. Reset the simulation before retrying.');
        const used = live.frameSteps.length * size;
        if (used + chunk.frames.length > live.frames.length) {
          const grown = new Float32Array(Math.max(2 * live.frames.length, used + chunk.frames.length));
          grown.set(live.frames.subarray(0, used)); live.frames = grown;
        }
        live.frames.set(chunk.frames, used); live.frameSteps.push(...chunk.frameSteps); live.maxSeamGapMm = Math.max(live.maxSeamGapMm, chunk.maxSeamGapMm);
        onProgress?.(chunk.step / chunk.steps);
        // ONLINE (review of Stage 4): a failure while the page shows the walk is the page's, not the engine's; the recording goes on.
        if (!this.motionCancelled && !this.disposed && live.frameSteps.length) {
          try { onPart?.(live, chunk.step / chunk.steps); } catch (error) { console.error(`Showing the walk while it records failed: ${error instanceof Error ? error.message : String(error)}`); }
        }
        if (chunk.done || this.disposed || this.motionCancelled) break;
        chunk = readNedoMotionChunk(await this.transport.motion(id, 'step'), vertexCount, chunk.step);
      }
      if (chunk.done && !this.motionCancelled && !this.disposed) {
        live.frames = live.frames.slice(0, live.frameSteps.length * size);
        result = live;
      }
    } catch (error) { failure = error; }
    if (began && !this.disposed && this.sessionId === id) {
      try {
        const frame = readNedoFrame(await this.transport.motion(id ?? '', 'end'), vertexCount);
        this.fixedSteps = frame.fixedSteps; this.callbacks.onFrame(frame);
      } catch (error) { failure ??= error; }
    }
    this.recording = false;
    if (failure) {
      if ((failure as { status?: number }).status !== 422 || began) void this.dispose();
      throw failure;
    }
    return result;
  }
}
