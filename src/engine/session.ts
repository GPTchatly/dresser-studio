// ONLINE: one garment session in the sim worker, the browser's counterpart of the local
// engine's NedoEngine (backend/nedo_engine.py) for draping. The scene becomes a nedo-web-sim World through the
// library's public API (plan section 4, class A); what Dresser does around the solver between batches comes from
// drape.ts (class B). Dresser's patches to the solver (seam hinges, threads, bending damping, the anchor spring,
// the speed cap, the stall guard: P1 to P6) arrive in Stage 3; until then a frame reports no stall rescues.
// Stage 4 adds recording a body motion (begin_motion, advance_motion, end_motion): the walking body comes from
// motionBody.ts and moves the library's mesh collider every step (patch P8); the drape is restored afterwards.
//
// The World is reached through the narrow WorldPort below, so the session runs in Node tests on a fake world.
import { AssemblySupport, BODY_CONTACT_RADIUS, BODY_CONTACT_STIFFNESS, CLOTH_CONTACT_RADIUS, CLOTH_CONTACT_STIFFNESS, DAMPING_RATE,
  ANCHOR_STIFFNESS, BENDING_DAMPING_SECONDS, FIXED_DT, FRICTION_SLIP, GRAB_STIFFNESS, GRAVITY, ITERATIONS, MAX_SPEED, MOTION_MAX_RELATIVE_SPEED, SettleRule, STALL_LOG_SCALE, STALL_STEPS, STITCH_STIFFNESS, StitchPull, externalForces, grabTarget,
  limitedStitches, orderedPinTargets, seamGaps, sewingFraction, vertexMasses } from './drape';
import type { AssemblyPhase, SettleSnapshot, Stitches } from './drape';
import { deriveMaterial, meanHingeLength, threadParameters } from './materials';
import { LEAD_IN_REST_STEPS, LEAD_IN_REST_TOLERANCE, MOTION_RECORD_STEPS, MOTION_START_TOLERANCE, MOTION_STEPS_PER_REQUEST, MotionBody, WALK_ITERATIONS,
  WALK_ITERATIONS_LEGS, airDrag, skinnedCount } from './motionBody';
import { grainPerFace, threadFaces } from './threads';
import { hingeWeights, pieceNumbers, seamHinges } from './seams';
import type { MaterialParameters, Quality, ThreadParameters } from './materials';
import { SceneValidationError, validateMotion } from './validation';
import type { ValidFabric, ValidPiece, ValidScene, ValidStep } from './validation';

// ---- The part of nedo-web-sim's World this session uses (src/core/types.ts of the library). ----
/** Patch P2: warp/weft thread stiffness, with 9 floats of pattern-frame data per triangle (threads.ts). */
export interface PortThreads { faces: Float32Array; warp: number; weft: number; compression: number }
export interface PortMaterial { density: number; triKe: number; triKa: number; edgeKe: number; friction: number; clothFriction: number; dampingRate: number;
  threads: PortThreads | null }
export interface PortGrab { setTarget(target: [number, number, number]): void; release(): void }
export interface PortCloth {
  readPositions(out?: Float32Array): Promise<Float32Array>;
  readVelocities(out?: Float32Array): Promise<Float32Array>;
  setExternalForces(forces: Float32Array): void;
  setPinTargets(indices: Uint32Array, targets: Float32Array): void;
  unpinVertex(vertexIndex: number): void;
  setMaterial(patch: Partial<PortMaterial>): void;
  grab(vertexIndex: number, target: [number, number, number], options: { stiffness: number }): PortGrab;
  /** Positions and velocities (both vertexCount x 3) replace the cloth's, and the solver's history starts again. */
  reset(positions: Float32Array, velocities: Float32Array): void;
}
/** The body's mesh collider. */
export interface PortCollider {
  /** The mesh takes these positions, its tree built again (the draped body, or a recording's first body). */
  updateMeshPositions(positions: Float32Array): void;
  /** Patch P8: the mesh moves from `previous` to `positions` during the next step (a refit; friction follows the motion). */
  moveMesh(positions: Float32Array, previous: Float32Array): void;
}
export interface PortStitch { setStiffness(stiffness: number): void }
export interface PortSpring { setStiffness(stiffness: number): void }
export interface WorldPort {
  readonly precision: 'fp32' | 'f16';
  addCloth(descriptor: { positions: Float32Array; initialPositions: Float32Array; triangles: Uint32Array; material: PortMaterial;
    label: string; renderExport: boolean;
    /** Patch P1: hinges across sewn seams, appended after the mesh's own, and every hinge's weight multiplier. */
    extraHinges: Uint32Array; hingeWeightScale: (hinges: Uint32Array) => Float32Array }): PortCloth;
  addCollider(descriptor: { type: 'trimesh'; positions: Float32Array; indices: Uint32Array; friction: number; label: string }): PortCollider;
  addStitch(descriptor: { bodyA: PortCloth; vertexA: number; bodyB: PortCloth; edgeVertexB0: number; edgeVertexB1: number; ratio: number; stiffness: number }): PortStitch;
  /** Patch P4: a lift-only spring pulls straight up, and only while its vertex is below the target. */
  addSpring(descriptor: { body: PortCloth; vertexIndex: number; target: [number, number, number]; stiffness: number; liftOnly: true }): PortSpring;
  step(count: number): void;
  /** Patch P5: no vertex enters a step faster than maxSpeed (m/s) relative to frameVelocity; 0 = off. */
  setSpeedLimit(maxSpeed: number, frameVelocity?: [number, number, number]): void;
  /** Patch P6: restart the learned step size after `steps` steps in a row at or below `floorLogScale`; 0 = off. */
  setStallGuard(steps: number, floorLogScale: number): void;
  readStallRescues(): Promise<number>;
  /** Patch P3: every hinge resists its rate of bending (torque = seconds x weight x dtheta/dt); 0 = off. */
  setBendingDamping(seconds: number): void;
  /** The solver's iterations per step, from the next step on. */
  setSolverIterations(iterations: number): void;
  /** Patch P7: friction's slip speed (m/s), from the next step on. */
  setFrictionSlip(frictionEps: number): void;
  /**
   * Settles when the World's device is lost. A promise, not an event: a loss during setup, before the session
   * listens, still counts (the library's own deviceLost event is emitted once, to the listeners it has then).
   */
  readonly lost: Promise<{ reason: string; message: string }>;
  on(event: 'nanDetected', listener: (payload: { stepCount: number; simTime: number }) => void): () => void;
  dispose(): void;
}
/** createWorld's options as this session sets them (nedo-web-sim WorldOptions). */
export interface PortWorldOptions {
  fixedDt: number; solverIterations: number; gravity: [number, number, number]; initialization: 'adaptive';
  sleeping: { enabled: false };
  contact: { dat: true; datGamma: number; selfContact: true; refreshMode: 'dat-exact'; queryRadius: number; filterRings: number;
    clothContactRadius: number; clothContactStiffness: number; bodyContactRadius: number; bodyContactStiffness: number; frictionEps: number };
}
export type WorldFactory = (options: PortWorldOptions) => Promise<WorldPort>;

/** A collider's friction is the smaller of its own and the cloth's: the body collider leaves the cloth's own in charge. */
export const BODY_COLLIDER_FRICTION = 1.5;
/** How long a failed step waits for the device-loss notice that may explain it (ms). */
const LOSS_NOTICE_MS = 100;

/** One frame of the drape, the shape of NedoFrame (src/physics/nedoProtocol.ts). */
export interface SessionFrame {
  positions: Float32Array; time: number; fixedSteps: number; maxVelocity: number; rmsVelocity: number; settled: boolean;
  sewingFraction: number; seamGapMm: number; maxSeamGapMm: number; assemblyPhase: AssemblyPhase; assemblyTimedOut: boolean;
  stallRescues: number; stretchCapped: boolean;
}

/**
 * A part of a recorded motion (backend/PROTOCOL.md "Motion"): the cloth at each recorded fixed step, xyz of every
 * vertex frame after frame. The local engine sends the frames as base64 text; the worker transfers the floats.
 */
export interface MotionChunk {
  steps: number; step: number; done: boolean; frameSteps: number[]; frames: Float32Array; maxSeamGapMm: number; maxSpeed: number;
  /** In the first part only. */
  recordSteps?: number; vertexCount?: number;
}
/** What begin_motion saves and end_motion restores. */
interface SavedDrape {
  positions: Float32Array; velocities: Float32Array; fixedSteps: number; settle: SettleSnapshot; lastFrame: SessionFrame; revision: number;
}
/**
 * ONLINE (Stage 4): a recorded lead-in, kept with the drape it started from: the frames up to the end of the body's
 * still stretch (`last`) and the cloth there. A second walk of the same drape starts from it.
 */
interface LeadIn {
  revision: number; body: MotionBody; last: number; frameSteps: number[]; frames: Float32Array[]; seamMax: number;
  positions: Float32Array; velocities: Float32Array;
}
interface ActiveMotion {
  body: MotionBody; step: number;
  /** The body at `step` and a buffer for the next one, and the current body's mean (for the speed cap's frame). */
  current: Float32Array; next: Float32Array; currentMean: [number, number, number];
  saved: SavedDrape; iterations: number;
  /** The body's still stretch and the recorded step where its lead-in ends (a multiple of MOTION_RECORD_STEPS), or null. */
  still: [number, number] | null; leadInEnd: number | null;
  rest: { reference: Float32Array | null; since: number };
  /** The lead-in's frames while they are being recorded, to be kept with the drape; null once kept or when reused. */
  lead: { frameSteps: number[]; frames: Float32Array[]; seamMax: number } | null;
}

/** The session cannot go on (the local engine's NedoSimulationError): the garment must be reset. */
export class SessionFailure extends Error {
  constructor(message: string) { super(message); this.name = 'SessionFailure'; }
}
/** The browser lost its graphics device; every session on it has ended. */
export class DeviceLostFailure extends SessionFailure {
  readonly reason: string;
  constructor(reason: string, detail: string) {
    super(`the browser lost its graphics device (${reason}${detail ? `: ${detail}` : ''})`);
    this.name = 'DeviceLostFailure';
    this.reason = reason;
  }
}

const libraryMaterial = (material: MaterialParameters, threads: PortThreads | null): PortMaterial => ({
  density: material.density, triKe: material.tri_ke, triKa: material.tri_ka, edgeKe: material.edge_ke,
  friction: material.friction, clothFriction: material.cloth_friction, dampingRate: DAMPING_RATE, threads,
});
/** Patch P2 (_rebuild_solver): fabric model 2's threads, when either stiffness is above 0; null otherwise. */
function libraryThreads(threads: ThreadParameters | null, rest: Float32Array, triangles: Uint32Array, pieces: readonly ValidPiece[] | undefined, fabric: ValidFabric): PortThreads | null {
  if (threads === null || !(threads.warp > 0 || threads.weft > 0)) return null;
  return { faces: threadFaces(rest, triangles, grainPerFace(triangles, pieces, fabric.grain)), warp: threads.warp, weft: threads.weft, compression: threads.compression };
}
const sameNumbers = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((value, index) => value === b[index]);
/** Equal as Python compares dicts: the same keys and values, in any order. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>, keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
}
const sameFabric = (a: ValidFabric, b: ValidFabric): boolean => sameValue(a, b);
/** Stage 4: recorded frames, one after another in one array (a copy: the frames themselves may be kept). */
function joinFrames(frames: readonly Float32Array[], size: number): Float32Array {
  const out = new Float32Array(frames.length * size);
  frames.forEach((frame, at) => out.set(frame, at * size));
  return out;
}
/** Stage 4: the largest distance (m) any vertex has moved between two copies of the cloth. */
function largestMove(a: Float32Array, b: Float32Array): number {
  let largest = 0;
  for (let i = 0; i < a.length; i += 3) largest = Math.max(largest, Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]));
  return largest;
}

export class EngineSession {
  readonly vertexCount: number;
  readonly quality: Quality;
  private fabric: ValidFabric;
  private windStrength: number;
  private pinIndices: number[];
  private pinValues: number[];
  private grabVertex: number | null = null;
  private grabRequested: number[] | null = null;
  private grabHandle: PortGrab | null = null;
  private fixedSteps = 0;
  private closed = false;
  private failed = false;
  private lost: DeviceLostFailure | null = null;
  private nonFinite = false;
  private threads: ThreadParameters | null;
  private lastFrame!: SessionFrame;
  private readonly settle = new SettleRule();
  private readonly support: AssemblySupport;
  private readonly anchorSprings: PortSpring[];
  private anchorStiffness = 0;
  private stallRescues = 0;
  private readonly pull: StitchPull;
  private readonly limited: number[];
  private readonly stitches: Stitches;
  private readonly stitchHandles: PortStitch[];
  private readonly hold: Uint32Array;
  private masses: Float64Array;
  private readonly triangles: Uint32Array;
  private readonly hinge: number;
  private readonly positions: Float32Array;
  private readonly velocities: Float32Array;
  private readonly forces: Float32Array;
  private readonly initialSeamRms: number;
  private readonly unsubscribe: Array<() => void>;
  private readonly world: WorldPort;
  private readonly cloth: PortCloth;
  private readonly rest: Float32Array;
  private readonly pieces: ValidPiece[];
  /** Stage 4: the draped body (its last four vertices the floor), its collider, and the drape's friction slip. */
  private readonly bodyPositions: Float32Array;
  private readonly bodyTriangles: Uint32Array;
  private readonly bodyCollider: PortCollider | null;
  private readonly frictionSlip: number;
  private motion: ActiveMotion | null = null;
  private leadIn: LeadIn | null = null;
  /** Counts the steps that changed the drape; a recording restores it with the drape. */
  private revision = 0;

  private constructor(scene: ValidScene, world: WorldPort, cloth: PortCloth, rest: Float32Array, hinge: number, collider: PortCollider | null) {
    this.world = world; this.cloth = cloth; this.rest = rest;
    this.bodyPositions = Float32Array.from(scene.body.positions);
    this.bodyTriangles = Uint32Array.from(scene.body.triangles);
    this.bodyCollider = collider;
    this.frictionSlip = scene.drapeFrictionSlip ?? FRICTION_SLIP;
    this.pieces = scene.pieces ?? [];
    this.vertexCount = scene.positions.length / 3;
    this.quality = scene.quality;
    this.fabric = { ...scene.fabric };
    this.windStrength = scene.windStrength;
    [this.pinIndices, this.pinValues] = orderedPinTargets(scene.pins, scene.pinTargets);
    this.threads = threadParameters(this.fabric, this.quality);
    this.hinge = hinge;
    this.triangles = Uint32Array.from(scene.triangles);
    this.stitches = { indices: Uint32Array.from(scene.stitches), ratios: Float32Array.from(scene.stitchRatios) };
    this.limited = limitedStitches(this.stitches);
    this.hold = Uint32Array.from(scene.assemblyHold);
    this.masses = vertexMasses(rest, this.triangles, deriveMaterial(this.fabric, hinge).density);
    this.positions = Float32Array.from(scene.positions);
    this.velocities = new Float32Array(this.positions.length);
    this.forces = new Float32Array(this.positions.length);
    void world.lost.then(({ reason, message }) => { if (!this.closed) this.lost ??= new DeviceLostFailure(reason, message); });
    this.unsubscribe = [world.on('nanDetected', () => { this.nonFinite = true; })];
    if (this.pinIndices.length) cloth.setPinTargets(Uint32Array.from(this.pinIndices), Float32Array.from(this.pinValues));
    this.stitchHandles = [];
    for (let s = 0; s < this.stitches.ratios.length; s++) {
      this.stitchHandles.push(world.addStitch({ bodyA: cloth, vertexA: this.stitches.indices[3 * s], bodyB: cloth,
        edgeVertexB0: this.stitches.indices[3 * s + 1], edgeVertexB1: this.stitches.indices[3 * s + 2],
        ratio: this.stitches.ratios[s], stiffness: STITCH_STIFFNESS }));
    }
    // Patch P4: the assembly anchors' one-sided vertical springs, to their starting heights (anchor_targets).
    this.anchorSprings = Array.from(scene.assemblyAnchors, (vertex) => world.addSpring({ body: cloth, vertexIndex: vertex,
      target: [this.positions[3 * vertex], this.positions[3 * vertex + 1], this.positions[3 * vertex + 2]], stiffness: 0, liftOnly: true }));
    this.support = new AssemblySupport(this.stitches.ratios.length > 0 && this.hold.length > 0);
    this.pull = new StitchPull(this.stitches, this.limited, this.masses.reduce((total, mass) => total + mass, 0));
    this.initialSeamRms = seamGaps(this.positions, this.stitches)[0];
    this.refreshFrame(0);
  }

  /** Builds the World for a validated scene (validateScene, then initialPreflight, come first). */
  static async open(scene: ValidScene, createWorld: WorldFactory): Promise<EngineSession> {
    const rest = Float32Array.from(scene.rest), triangles = Uint32Array.from(scene.triangles);
    const hinge = meanHingeLength(rest, triangles);
    const material = libraryMaterial(deriveMaterial(scene.fabric, hinge), libraryThreads(threadParameters(scene.fabric, scene.quality), rest, triangles, scene.pieces, scene.fabric));
    // Patch P1: seams bend as the cloth plus its allowances (seam_hinges, seam_allowance_scale). The seam hinges are
    // found before the World exists, so a scene whose seams are too crowded is refused before anything is on the GPU.
    const extraHinges = seamHinges(triangles, scene.stitches, scene.stitchRatios);
    const world = await createWorld({
      fixedDt: FIXED_DT, solverIterations: ITERATIONS[scene.quality], gravity: [0, -GRAVITY, 0], initialization: 'adaptive',
      sleeping: { enabled: false },
      contact: { dat: true, datGamma: 0.85, selfContact: true, refreshMode: 'dat-exact', queryRadius: 0.02, filterRings: 2,
        clothContactRadius: CLOTH_CONTACT_RADIUS, clothContactStiffness: CLOTH_CONTACT_STIFFNESS,
        bodyContactRadius: BODY_CONTACT_RADIUS[scene.quality], bodyContactStiffness: BODY_CONTACT_STIFFNESS,
        frictionEps: scene.drapeFrictionSlip ?? FRICTION_SLIP },
    });
    let session: EngineSession;
    try {
      const hingeWeightScale = hingeWeights(rest, scene.stitches, pieceNumbers(rest.length / 3, scene.pieces), extraHinges.length / 4);
      const cloth = world.addCloth({ positions: rest, initialPositions: Float32Array.from(scene.positions), triangles, material,
        label: 'garment', renderExport: false, extraHinges, hingeWeightScale });
      const collider = scene.body.triangles.length
        ? world.addCollider({ type: 'trimesh', positions: Float32Array.from(scene.body.positions), indices: Uint32Array.from(scene.body.triangles),
          friction: BODY_COLLIDER_FRICTION, label: 'body' })
        : null;
      world.setSpeedLimit(MAX_SPEED);
      world.setStallGuard(STALL_STEPS, STALL_LOG_SCALE);
      world.setBendingDamping(BENDING_DAMPING_SECONDS);
      session = new EngineSession(scene, world, cloth, rest, hinge, collider);
    } catch (error) {
      world.dispose();
      throw error;
    }
    // A device lost while the World was being built is reported as the loss, not as a garment that failed.
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (session.lost) { const lost = session.lost; session.close(); throw lost; }
    return session;
  }

  /** The latest frame; its positions are a copy the caller may transfer. */
  frame(): SessionFrame {
    if (this.closed) throw new SessionFailure('This NeDO session has been closed.');
    return { ...this.lastFrame, positions: this.lastFrame.positions.slice() };
  }

  /** Applies the controls of a validated step request, runs its fixed steps and returns the new frame. */
  async step(request: ValidStep): Promise<SessionFrame> {
    if (this.closed || this.failed) throw new SessionFailure('This NeDO session is no longer usable. Reset the simulation.');
    // Stage 4: live draping continues from the drape saved before an unfinished recording.
    if (this.motion) await this.endMotion();
    // The drape changes from here on: a lead-in kept for the drape before no longer fits it, and its frames are let go.
    this.revision += 1;
    this.leadIn = null;
    try {
      this.throwIfLost();
      this.applyControls(request);
      this.updateExternalLoads();
      this.limitStitchPull();
      if (this.grabHandle && this.grabVertex !== null && this.grabRequested) {
        const at = 3 * this.grabVertex;
        this.grabHandle.setTarget(grabTarget([this.positions[at], this.positions[at + 1], this.positions[at + 2]], this.grabRequested));
      }
    } catch (error) {
      this.failed = true;
      throw error;
    }
    try {
      this.world.step(request.steps);
      this.fixedSteps += request.steps;
      await this.cloth.readPositions(this.positions);
      await this.cloth.readVelocities(this.velocities);
      this.stallRescues = await this.world.readStallRescues();
    } catch (error) {
      await this.stoppedOnGpu(error);
    }
    this.throwIfLost();
    return this.refreshFrame(request.steps * FIXED_DT);
  }

  /**
   * Whether the session's graphics device still answers, between steps: one read-back of the cloth, which changes
   * nothing. The page asks when its own WebGL context is lost, which a crash of the browser's GPU process also does
   * to this device; a loss is reported as a step reports it.
   */
  async check(): Promise<void> {
    if (this.closed || this.failed) throw new SessionFailure('This NeDO session is no longer usable. Reset the simulation.');
    this.throwIfLost();
    try {
      await this.cloth.readPositions(new Float32Array(this.positions.length));
    } catch (error) {
      await this.stoppedOnGpu(error);
    }
    this.throwIfLost();
  }

  /** A failed GPU step or read: the device's loss if it was lost (announced asynchronously), else the failure. */
  private async stoppedOnGpu(error: unknown, during = ''): Promise<never> {
    this.failed = true;
    if (!this.lost && error instanceof Error && error.name === 'DeviceLostError') this.lost = new DeviceLostFailure('unknown', error.message);
    if (!this.lost) await new Promise((resolve) => setTimeout(resolve, LOSS_NOTICE_MS));
    this.throwIfLost();
    throw new SessionFailure(`The NeDO WebGPU solver stopped${during}: ${error instanceof Error ? error.message : String(error)}. Reset the simulation; if memory is exhausted, use a coarser pattern mesh.`);
  }

  // ---- Stage 4: a recorded body motion (begin_motion, advance_motion, end_motion). ----

  /**
   * begin_motion: refuses as the local engine does (422 for the request, the session untouched), then saves the
   * drape and sets the motion's physics: seams at full stiffness, no supports, still air, no damping, the engine's
   * own friction slip. Returns the first part: the cloth at step 0, or, when this drape's lead-in was kept (item 2
   * of your choice of 2026-12-15), every frame up to the end of the lead-in.
   */
  async beginMotion(request: unknown): Promise<MotionChunk> {
    if (this.closed || this.failed) throw new SessionFailure('This NeDO session is no longer usable. Reset the simulation.');
    this.throwIfLost();
    if (this.motion) await this.endMotion();
    const skinned = skinnedCount(this.bodyPositions);
    if (skinned === null || !this.bodyCollider) throw new SceneValidationError('This body has no floor surface; reset the simulation before recording a motion.');
    const motion = validateMotion(request, skinned);
    if (this.support.phase !== 'draping') throw new SceneValidationError('Let the seams close and the garment drape before recording a motion.');
    if (this.pinIndices.length) throw new SceneValidationError('Release the fabric pins before recording a motion: a pin holds cloth still in the room.');
    if (this.grabVertex !== null) throw new SceneValidationError('Release the grabbed fabric before recording a motion.');
    const body = new MotionBody(motion, { positions: this.bodyPositions, triangles: this.bodyTriangles }, skinned, this.quality);
    const startError = body.startError();
    if (startError > MOTION_START_TOLERANCE) {
      throw new SceneValidationError(`The motion starts ${(startError * 1000).toFixed(1)} mm away from the draped pose; it must start from that pose.`);
    }
    const still = body.stillStretch();
    const leadInEnd = still ? still[1] - (still[1] % MOTION_RECORD_STEPS) : null;
    const kept = this.leadIn;
    const reuse = kept !== null && leadInEnd !== null && kept.revision === this.revision && kept.last === leadInEnd && body.sameUpTo(kept.body, leadInEnd);
    if (!reuse) this.leadIn = null;
    const saved: SavedDrape = { positions: this.positions.slice(), velocities: this.velocities.slice(), fixedSteps: this.fixedSteps,
      settle: this.settle.snapshot(), lastFrame: this.lastFrame, revision: this.revision };
    const start = reuse ? kept.last : 0;
    const current = new Float32Array(this.bodyPositions.length), next = new Float32Array(this.bodyPositions.length);
    const currentMean = body.at(start, current);
    try {
      for (const s of this.limited) this.stitchHandles[s].setStiffness(STITCH_STIFFNESS);
      this.forces.fill(0);
      this.cloth.setExternalForces(this.forces);
      for (const spring of this.anchorSprings) spring.setStiffness(0);
      this.anchorStiffness = 0;
      this.cloth.setMaterial({ dampingRate: 0 });
      this.world.setFrictionSlip(FRICTION_SLIP);
      this.bodyCollider.updateMeshPositions(current);
      if (reuse) {
        this.cloth.reset(kept.positions, kept.velocities);
        this.positions.set(kept.positions);
        this.velocities.set(kept.velocities);
      }
    } catch (error) {
      this.failed = true;
      throw new SessionFailure(`NeDO could not prepare the motion: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.motion = { body, step: start, current, next, currentMean, saved, iterations: ITERATIONS[this.quality], still, leadInEnd,
      rest: { reference: null, since: 0 }, lead: null };
    const head = { steps: body.steps, step: start, done: start >= body.steps, recordSteps: MOTION_RECORD_STEPS, vertexCount: this.vertexCount };
    if (reuse) {
      return { ...head, frameSteps: [...kept.frameSteps], frames: joinFrames(kept.frames, this.positions.length), maxSeamGapMm: kept.seamMax * 1000, maxSpeed: 0 };
    }
    const first = this.positions.slice(), seamMax = seamGaps(first, this.stitches)[1];
    if (leadInEnd !== null) this.motion.lead = { frameSteps: [0], frames: [first], seamMax };
    return { ...head, frameSteps: [0], frames: first.slice(), maxSeamGapMm: seamMax * 1000, maxSpeed: 0 };
  }

  /**
   * advance_motion: up to MOTION_STEPS_PER_REQUEST fixed steps, one World step each, the body's mesh moved before
   * every step and the cloth recorded every MOTION_RECORD_STEPS steps. Item 1: a batch in which the body moves runs
   * WALK_ITERATIONS iterations (a walk with leg relief WALK_ITERATIONS_LEGS), a batch in which it holds still runs the
   * quality's full count. Item 2: in the body's
   * still stretch, once the cloth has come to rest, the recording skips to the stretch's end.
   */
  async advanceMotion(): Promise<MotionChunk> {
    if (this.closed || this.failed) throw new SessionFailure('This NeDO session is no longer usable. Reset the simulation.');
    const m = this.motion;
    if (!m) throw new SceneValidationError('No motion is being recorded in this session.');
    this.throwIfLost();
    const collider = this.bodyCollider!, steps = m.body.steps, end = Math.min(steps, m.step + MOTION_STEPS_PER_REQUEST);
    const frames: Float32Array[] = [], frameSteps: number[] = [];
    let seamMax = 0, speedMax = 0;
    const record = (step: number) => {
      const frame = this.positions.slice(), gap = seamGaps(frame, this.stitches)[1];
      frames.push(frame); frameSteps.push(step);
      seamMax = Math.max(seamMax, gap);
      for (let v = 0; v < this.vertexCount; v++) speedMax = Math.max(speedMax, Math.hypot(this.velocities[3 * v], this.velocities[3 * v + 1], this.velocities[3 * v + 2]));
      if (m.lead) { m.lead.frames.push(frame); m.lead.frameSteps.push(step); m.lead.seamMax = Math.max(m.lead.seamMax, gap); }
    };
    try {
      while (m.step < end) {
        const count = Math.min(MOTION_RECORD_STEPS - (m.step % MOTION_RECORD_STEPS), end - m.step);
        let still = true;
        for (let k = 1; k <= count && still; k++) still = m.body.samePose(m.step, m.step + k);
        const iterations = still ? ITERATIONS[this.quality] : Math.min(ITERATIONS[this.quality], m.body.relief ? WALK_ITERATIONS_LEGS[this.quality] : WALK_ITERATIONS);
        if (iterations !== m.iterations) { this.world.setSolverIterations(iterations); m.iterations = iterations; }
        airDrag(this.forces, this.positions, this.velocities, this.triangles, this.masses, count * FIXED_DT);
        this.cloth.setExternalForces(this.forces);
        for (let k = 0; k < count; k++) {
          const nextMean = m.body.at(m.step + 1, m.next);
          collider.moveMesh(m.next, m.current);
          this.world.setSpeedLimit(MOTION_MAX_RELATIVE_SPEED, [(nextMean[0] - m.currentMean[0]) / FIXED_DT,
            (nextMean[1] - m.currentMean[1]) / FIXED_DT, (nextMean[2] - m.currentMean[2]) / FIXED_DT]);
          this.world.step(1);
          [m.current, m.next] = [m.next, m.current];
          m.currentMean = nextMean;
          m.step += 1;
          this.fixedSteps += 1;
        }
        await this.cloth.readPositions(this.positions);
        await this.cloth.readVelocities(this.velocities);
        this.throwIfLost();
        if (this.nonFinite || !this.positions.every(Number.isFinite) || !this.velocities.every(Number.isFinite)) {
          this.failed = true;
          throw new SessionFailure("NeDO produced a non-finite state during the motion. Reset the simulation and check the garment's fit.");
        }
        if (m.step % MOTION_RECORD_STEPS === 0 || m.step === steps) record(m.step);
        if (m.leadInEnd !== null && m.still && m.step >= m.still[0] && m.step < m.leadInEnd && m.step % MOTION_RECORD_STEPS === 0) {
          if (m.rest.reference === null || largestMove(this.positions, m.rest.reference) > LEAD_IN_REST_TOLERANCE) {
            m.rest.reference = this.positions.slice();
            m.rest.since = m.step;
          } else if (m.step - m.rest.since >= LEAD_IN_REST_STEPS) {
            // At rest on a body holding still: the cloth stays as it is until the stretch ends.
            m.step = m.leadInEnd;
            m.body.relief?.forget();
            m.currentMean = m.body.at(m.step, m.current);
            record(m.step);
          }
        }
        if (m.lead && m.step === m.leadInEnd) {
          this.leadIn = { revision: m.saved.revision, body: m.body, last: m.leadInEnd, frameSteps: m.lead.frameSteps, frames: m.lead.frames,
            seamMax: m.lead.seamMax, positions: this.positions.slice(), velocities: this.velocities.slice() };
          m.lead = null;
        }
      }
    } catch (error) {
      if (error instanceof SessionFailure) { this.failed = true; throw error; }
      await this.stoppedOnGpu(error, ' during the motion');
    }
    return { steps, step: m.step, done: m.step >= steps, frameSteps, frames: joinFrames(frames, this.positions.length),
      maxSeamGapMm: seamMax * 1000, maxSpeed: speedMax };
  }

  /** end_motion: the drape saved by beginMotion comes back, with its physics; live draping continues from there. */
  async endMotion(): Promise<SessionFrame> {
    const m = this.motion;
    this.motion = null;
    if (!m) return this.frame();
    if (this.closed || this.failed) throw new SessionFailure('This NeDO session is no longer usable. Reset the simulation.');
    const saved = m.saved;
    try {
      this.cloth.reset(saved.positions, saved.velocities);
      this.positions.set(saved.positions);
      this.velocities.set(saved.velocities);
      this.fixedSteps = saved.fixedSteps;
      this.forces.fill(0);
      this.cloth.setExternalForces(this.forces);
      this.cloth.setMaterial({ dampingRate: DAMPING_RATE });
      this.world.setFrictionSlip(this.frictionSlip);
      this.world.setSolverIterations(ITERATIONS[this.quality]);
      this.world.setSpeedLimit(MAX_SPEED);
      this.bodyCollider!.updateMeshPositions(this.bodyPositions);
    } catch (error) {
      this.failed = true;
      throw new SessionFailure(`NeDO could not restore the drape after the motion: ${error instanceof Error ? error.message : String(error)}`);
    }
    this.settle.restore(saved.settle);
    this.lastFrame = saved.lastFrame;
    this.revision = saved.revision;
    return this.frame();
  }

  /** Whether a motion is being recorded (the service reports it). */
  get recording(): boolean { return this.motion !== null; }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const stop of this.unsubscribe) stop();
    this.world.dispose();
  }

  get isClosed(): boolean { return this.closed; }

  private throwIfLost(): void {
    if (this.lost) { this.failed = true; throw this.lost; }
  }

  /** _apply_controls: complete controls arrive every frame; only changed values wake the drape. */
  private applyControls(request: ValidStep): void {
    let changed = false;
    if (request.pins !== undefined) {
      const [pins, values] = orderedPinTargets(request.pins, request.pinTargets ?? []);
      changed = !sameNumbers(pins, this.pinIndices) || !sameNumbers(values, this.pinValues);
      if (changed) {
        const kept = new Set(pins);
        for (const vertex of this.pinIndices) if (!kept.has(vertex)) this.cloth.unpinVertex(vertex);
        if (pins.length) this.cloth.setPinTargets(Uint32Array.from(pins), Float32Array.from(values));
      }
      this.pinIndices = pins; this.pinValues = values;
    }
    if (request.fabric !== undefined && !sameFabric(request.fabric, this.fabric)) {
      this.threads = threadParameters(request.fabric, this.quality);
      const material = libraryMaterial(deriveMaterial(request.fabric, this.hinge), libraryThreads(this.threads, this.rest, this.triangles, this.pieces, request.fabric));
      this.cloth.setMaterial(material);
      // The support carries the new weight; the seam pull keeps the bound it started with, as the local engine does.
      this.masses = vertexMasses(this.rest, this.triangles, material.density);
      this.fabric = { ...request.fabric };
      changed = true;
    }
    if (request.windStrength !== undefined) {
      changed ||= this.windStrength !== request.windStrength;
      this.windStrength = request.windStrength;
    }
    if (request.grab !== undefined) {
      const vertex = request.grab === null ? null : request.grab.vertex;
      const target = request.grab === null ? null : [...request.grab.target];
      const sameTarget = target === null || this.grabRequested === null ? target === this.grabRequested : sameNumbers(target, this.grabRequested);
      changed ||= vertex !== this.grabVertex || !sameTarget;
      if (vertex !== this.grabVertex) {
        this.grabHandle?.release();
        this.grabHandle = null;
        if (vertex !== null) {
          const at = 3 * vertex;
          this.grabHandle = this.cloth.grab(vertex, [this.positions[at], this.positions[at + 1], this.positions[at + 2]], { stiffness: GRAB_STIFFNESS });
        }
      }
      this.grabVertex = vertex; this.grabRequested = target;
    }
    if (changed) this.settle.wake();
  }

  /** _update_external_loads: the held pieces' weight while the support lasts, and the wind, for this batch. */
  private updateExternalLoads(): void {
    const support = this.support.weight(this.fixedSteps * FIXED_DT);
    externalForces(this.forces, { support, hold: this.hold, masses: this.masses,
      windStrength: this.windStrength, positions: this.positions, velocities: this.velocities, triangles: this.triangles });
    this.cloth.setExternalForces(this.forces);
    // Patch P4: the anchors hold the held pieces' height while the support lasts (anchor_weights = 30 x support).
    const anchor = support > 0 ? ANCHOR_STIFFNESS * support : 0;
    if (anchor !== this.anchorStiffness) {
      for (const spring of this.anchorSprings) spring.setStiffness(anchor);
      this.anchorStiffness = anchor;
    }
  }

  /** _limit_stitch_pull: each vertex-to-vertex seam's stiffness for this batch. */
  private limitStitchPull(): void {
    const stiffness = this.pull.stiffness(this.positions, this.fixedSteps * FIXED_DT);
    if (stiffness === undefined) return;
    this.limited.forEach((s, at) => this.stitchHandles[s].setStiffness(stiffness === null ? STITCH_STIFFNESS : stiffness[at]));
  }

  /** _refresh_frame: refuse a non-finite state, then measure the seams, the assembly phase and the settle rule. */
  private refreshFrame(elapsed: number): SessionFrame {
    if (this.nonFinite || !this.positions.every(Number.isFinite) || !this.velocities.every(Number.isFinite)) {
      this.failed = true;
      throw new SessionFailure('NeDO produced a non-finite state. Reset the simulation and inspect initial placement, intersections, seam lengths and pattern scale.');
    }
    const [seamRms, seamMax] = seamGaps(this.positions, this.stitches);
    const seconds = this.fixedSteps * FIXED_DT;
    this.support.observe(seconds, seamRms, seamMax);
    const hasStitches = this.stitches.ratios.length > 0;
    const draping = this.support.phase === 'draping' && this.grabVertex === null && this.windStrength === 0 && (!hasStitches || seamMax < 0.01);
    const { maximum, rms, settled } = this.settle.observe({ positions: this.positions, velocities: this.velocities, elapsed, draping });
    this.lastFrame = {
      positions: this.positions.slice(), time: seconds, fixedSteps: this.fixedSteps,
      maxVelocity: maximum, rmsVelocity: rms, settled,
      sewingFraction: sewingFraction(this.initialSeamRms, seamRms, seamMax, hasStitches),
      seamGapMm: seamRms * 1000, maxSeamGapMm: seamMax * 1000,
      assemblyPhase: this.support.phase, assemblyTimedOut: this.support.timedOut,
      stallRescues: this.stallRescues, stretchCapped: Boolean(this.threads?.capped),
    };
    return this.frame();
  }
}
