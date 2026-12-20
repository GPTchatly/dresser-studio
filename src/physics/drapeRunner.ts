// NEW (body sizes stage 2): the draping pipeline outside the 3D view. `prepareCloth` builds the cloth and its NeDO
// scene exactly as the fitting room does (Viewport3D uses it too, so a drape made here matches there), and
// `drapeSizes` drapes a dress on several sizes in turn, one NeDO session at a time, remembering each result.
import type * as THREE from 'three';
import type { BodySettings, SimulationSettings } from '../types/mannequin';
import type { FabricPreset, PatternPiece, PoseType, SeamLink } from '../types/garment';
import type { BodyCollider } from './bodyCollider';
import { createClothSimulationState } from './clothMesh';
import type { ClothSimulationState } from './clothMesh';
import { applyNedoFrame, buildNedoScene, nedoControls } from './nedoScene';
import { NedoClient } from './nedoClient';
import type { SimTransport } from './sim/transport';
import { pageEngineIdentity } from './sim/defaultTransport';
import { NEDO_DT, NEDO_MAX_BATCH } from './nedoProtocol';
import type { NedoScene } from './nedoProtocol';
import { drapeKey } from './drapeMemory';
import type { DrapeMemory, RememberedDrape } from './drapeMemory';
import { buildBodyCollider, createMannequinGeometry, loadMannequinAssets } from '../mannequin/mannequin';
import { createBodyArrangementContext } from '../project/bodyArrangement';
import type { BodyArrangementContext } from '../project/bodyArrangement';
import type { SizeId } from '../data/sizeChart';
import type { MannequinAssets } from '../mannequin/mannequin';

/** Cloth mesh spacing (mm) for each quality. */
export const CLOTH_GRID_MM = { preview: 36, balanced: 26, precise: 18 } as const;
/** Drape sizes… stops a size that has not settled after this much simulated time (sizes 52 and 54 of the sample project never report settled). */
export const DRAPE_SIZES_LIMIT_SECONDS = 40;

/** NEW: Drape sizes… and Compare sizes always drape in still air. NeDO never reports a windy drape settled, and wind
 *  would make the sizes differ by the moment each one stopped rather than by fit. */
export function stillAir(settings: SimulationSettings): SimulationSettings {
  return settings.windStrength === 0 ? settings : { ...settings, windStrength: 0 };
}

export interface ClothInput {
  pieces: PatternPiece[]; seamLinks: SeamLink[]; fabric: FabricPreset; settings: SimulationSettings;
  heightCm: number; collider: BodyCollider; geometry: THREE.BufferGeometry;
}
export interface PreparedCloth { state: ClothSimulationState; scene: NedoScene; separatedPieceIds: string[]; key: string }

/** The cloth at its starting arrangement and the scene NeDO drapes it from, with the drape-memory key of that scene. */
export function prepareCloth(input: ClothInput): PreparedCloth {
  const quality = input.settings.quality;
  const state = createClothSimulationState(input.pieces, input.seamLinks, input.fabric, CLOTH_GRID_MM[quality],
    { bodyCollider: input.collider, bodyHeightCm: input.heightCm, windStrength: input.settings.windStrength, quality });
  const prepared = buildNedoScene(state, input.geometry, input.fabric, input.pieces);
  state.positions.set(prepared.scene.positions); state.pinPositions.set(prepared.scene.positions);
  return { state, scene: prepared.scene, separatedPieceIds: prepared.separatedPieceIds, key: drapeKey(prepared.scene, pageEngineIdentity()) };
}

export interface OffscreenDrape { positions: Float32Array; simTime: number; settled: boolean; sewn: boolean }

/** Drapes prepared cloth in its own NeDO session until it settles or reaches the limit. Resolves to null when cancelled. */
export async function drapeOffscreen(cloth: PreparedCloth, fabric: FabricPreset, pieces: PatternPiece[], options: {
  signal?: AbortSignal; limitSeconds?: number; onProgress?: (simTime: number) => void; transport?: SimTransport;
} = {}): Promise<OffscreenDrape | null> {
  const { state, scene } = cloth, limit = options.limitSeconds ?? DRAPE_SIZES_LIMIT_SECONDS;
  let frames = 0;
  const engine = new NedoClient(scene, { onFrame: (frame) => { frames++; applyNedoFrame(state, frame); options.onProgress?.(state.simTime); } }, options.transport);
  const cancel = () => { void engine.dispose(); };
  options.signal?.addEventListener('abort', cancel);
  try {
    engine.setRunning(true);
    while (!options.signal?.aborted && !engine.isDisposed && !state.settled && state.simTime < limit) {
      const before = frames;
      await engine.advance(NEDO_MAX_BATCH * NEDO_DT, nedoControls(state, fabric, pieces));
      // Each advance here sends one request; should one ever send none, the loop must not spin.
      if (frames === before) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (options.signal?.aborted) return null;
    return { positions: state.positions.slice(), simTime: state.simTime, settled: state.settled, sewn: state.sewingFraction >= 0.999 };
  } finally {
    options.signal?.removeEventListener('abort', cancel);
    await engine.dispose();
  }
}

export type SizeDrapeUpdate =
  | { phase: 'preparing' }
  | { phase: 'draping'; simTime: number }
  | { phase: 'done'; simTime: number; settled: boolean; already: boolean }
  | { phase: 'open'; simTime: number }
  | { phase: 'failed'; message: string };
export interface SizeDrapeJob {
  sizes: SizeId[];
  /** The body of each size, as choosing it would set it. */
  body: (size: SizeId) => BodySettings;
  pose: PoseType;
  /** NEW (trousers): as FigureJob.openLegs. */
  openLegs?: boolean;
  /** The pieces as they would be placed on this body (body-aligned pieces follow it, hand-placed ones stay). */
  arrange: (context: BodyArrangementContext) => PatternPiece[];
  seamLinks: SeamLink[]; fabric: FabricPreset; settings: SimulationSettings;
  memory: DrapeMemory; signal: AbortSignal;
  onUpdate: (size: SizeId, update: SizeDrapeUpdate) => void;
  assets?: MannequinAssets;
}

// NEW (multi-pattern, PLAN-multi-pattern.md §7.2): Compare sizes varies the body; Fit patterns varies the garment. Both are
// lists of figures: a body and a garment arranged on it. Bodies are built once per distinct shape.
export interface FigureJob {
  /** A size id, or a pattern's tab id. */
  id: string; label: string;
  body: BodySettings; pose: PoseType;
  /** NEW (trousers): the garment is round the legs, so the body's legs open (garmentOpensLegs). */
  openLegs?: boolean;
  /** The pieces as they would be placed on this body (body-aligned pieces follow it, hand-placed ones stay). */
  arrange: (context: BodyArrangementContext) => PatternPiece[];
  seamLinks: SeamLink[]; fabric: FabricPreset; settings: SimulationSettings;
  /** Stored with a new drape for display: the size it was draped on ('custom' for your own body), and the pattern's name. */
  size: string; pattern?: string;
}
export interface Figure {
  job: FigureJob; body: BodySettings; geometry: THREE.BufferGeometry; collider: BodyCollider;
  pieces: PatternPiece[]; cloth: PreparedCloth; drape: RememberedDrape | null;
}
interface FigureBody { geometry: THREE.BufferGeometry; collider: BodyCollider; context: BodyArrangementContext }
const bodyKey = (job: FigureJob): string => JSON.stringify({ measurements: job.body.measurements, breasts: job.body.breasts, pose: job.pose, ...(job.openLegs ? { openLegs: true } : {}) });
/** Builds each distinct body once; `release` disposes a body when no figure still to come needs it. */
function bodies(figures: FigureJob[], assets: MannequinAssets) {
  const built = new Map<string, FigureBody>(), remaining = new Map<string, number>();
  for (const figure of figures) remaining.set(bodyKey(figure), (remaining.get(bodyKey(figure)) ?? 0) + 1);
  return {
    get(job: FigureJob): FigureBody {
      const key = bodyKey(job), known = built.get(key); if (known) return known;
      const geometry = createMannequinGeometry(assets, job.body, job.pose, { openLegs: !!job.openLegs });
      try {
        const made = { geometry, collider: buildBodyCollider(geometry, job.body, job.pose), context: createBodyArrangementContext(geometry) };
        built.set(key, made); return made;
      } catch (failure: unknown) { geometry.dispose(); throw failure; }
    },
    /** One figure of this body is done; dispose it when it was the last. */
    done(job: FigureJob): void {
      const key = bodyKey(job), left = (remaining.get(key) ?? 1) - 1; remaining.set(key, left);
      if (left <= 0) { built.get(key)?.geometry.dispose(); built.delete(key); }
    },
    disposeAll(): void { for (const body of built.values()) body.geometry.dispose(); built.clear(); },
  };
}
/** The figure's cloth as the fitting room builds it, in still air. */
function figureCloth(job: FigureJob, body: FigureBody): { pieces: PatternPiece[]; cloth: PreparedCloth } {
  const pieces = job.arrange(body.context);
  return { pieces, cloth: prepareCloth({ pieces, seamLinks: job.seamLinks, fabric: job.fabric, settings: stillAir(job.settings),
    heightCm: job.body.measurements.heightCm, collider: body.collider, geometry: body.geometry }) };
}

/** Builds every figure and finds its remembered still-air drape. Nothing is simulated. Resolves to null when cancelled; the caller disposes with `disposeFigures`. */
export async function findDrapes(jobs: FigureJob[], options: { memory: Pick<DrapeMemory, 'find'>; signal?: AbortSignal; assets?: MannequinAssets }): Promise<Figure[] | null> {
  const assets = options.assets ?? await loadMannequinAssets(), figures: Figure[] = [], shared = bodies(jobs, assets);
  // Every body still held (by a figure or not) is disposed when the lookup stops early.
  const release = () => { shared.disposeAll(); };
  for (const job of jobs) {
    if (options.signal?.aborted) { release(); return null; }
    try {
      const body = shared.get(job), { pieces, cloth } = figureCloth(job, body);
      const known = await options.memory.find(cloth.key);
      figures.push({ job, body: job.body, geometry: body.geometry, collider: body.collider, pieces, cloth, drape: known && known.positions.length === cloth.state.positions.length ? known : null });
    } catch (failure: unknown) { release(); throw failure; }
    // Let the view show progress between figures.
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (options.signal?.aborted) { release(); return null; }
  return figures;
}
/** Disposes each distinct body of these figures once. */
export function disposeFigures(figures: Array<Pick<Figure, 'geometry'>>): void {
  for (const geometry of new Set(figures.map((figure) => figure.geometry))) geometry.dispose();
}

/** Drapes each figure in turn, in still air, one NeDO session at a time, and remembers each drape. A figure already remembered is skipped. */
export async function drapeFigures(jobs: FigureJob[], options: { memory: DrapeMemory; signal: AbortSignal; onUpdate: (id: string, update: SizeDrapeUpdate) => void; assets?: MannequinAssets; failure?: string }): Promise<void> {
  const assets = options.assets ?? await loadMannequinAssets(), shared = bodies(jobs, assets);
  try {
    for (const job of jobs) {
      if (options.signal.aborted) return;
      options.onUpdate(job.id, { phase: 'preparing' });
      try {
        const { pieces, cloth } = figureCloth(job, shared.get(job));
        const known = await options.memory.find(cloth.key);
        if (known && known.positions.length === cloth.state.positions.length) { options.onUpdate(job.id, { phase: 'done', simTime: known.simTime, settled: known.settled, already: true }); continue; }
        // Let the list show the new row before the first GPU request.
        await new Promise((resolve) => setTimeout(resolve, 0));
        const result = await drapeOffscreen(cloth, job.fabric, pieces, { signal: options.signal, onProgress: (simTime) => options.onUpdate(job.id, { phase: 'draping', simTime }) });
        if (!result) return;
        if (!result.sewn) { options.onUpdate(job.id, { phase: 'open', simTime: result.simTime }); continue; }
        await options.memory.remember({ key: cloth.key, positions: result.positions, simTime: result.simTime, settled: result.settled, size: job.size, ...(job.pattern ? { pattern: job.pattern } : {}) });
        options.onUpdate(job.id, { phase: 'done', simTime: result.simTime, settled: result.settled, already: false });
      } catch (failure: unknown) {
        if (options.signal.aborted) return;
        options.onUpdate(job.id, { phase: 'failed', message: failure instanceof Error ? failure.message : options.failure ?? 'NeDO could not drape this pattern.' });
      } finally { shared.done(job); }
    }
  } finally { shared.disposeAll(); }
}

/** The figures of a size job: one per size, the same dress on each size's body. */
export function sizeFigures(job: Omit<SizeDrapeJob, 'sizes' | 'signal' | 'onUpdate' | 'memory'>, sizes: SizeId[]): FigureJob[] {
  return sizes.map((size) => ({ id: size, label: size, body: job.body(size), pose: job.pose, ...(job.openLegs ? { openLegs: true } : {}), arrange: job.arrange, seamLinks: job.seamLinks, fabric: job.fabric, settings: job.settings, size }));
}

/** Drapes the dress on each size in turn, in still air, and remembers each drape. A size already remembered is skipped.
 *  UPDATED (multi-pattern): a wrapper of drapeFigures; the drapes and their keys are those it made before. */
export async function drapeSizes(job: SizeDrapeJob): Promise<void> {
  await drapeFigures(sizeFigures(job, job.sizes), { memory: job.memory, signal: job.signal, assets: job.assets, failure: 'NeDO could not drape this size.',
    onUpdate: (id, update) => job.onUpdate(id as SizeId, update) });
}

// NEW (body sizes stage 3): Compare sizes. Each size's body and cloth, built as Drape sizes… builds them, with the drape
// remembered for exactly that scene, if any. Nothing is simulated.
export interface SizeFigure {
  size: SizeId; body: BodySettings; geometry: THREE.BufferGeometry; collider: BodyCollider;
  pieces: PatternPiece[]; cloth: PreparedCloth; drape: RememberedDrape | null;
}
export type SizeLookupJob = Omit<SizeDrapeJob, 'sizes' | 'signal' | 'onUpdate'> & { sizes: SizeId[]; signal?: AbortSignal };

/** Builds every size of the job and finds its remembered still-air drape. Resolves to null when cancelled; the caller disposes each `geometry`.
 *  UPDATED (multi-pattern): a wrapper of findDrapes. */
export async function findSizeDrapes(job: SizeLookupJob): Promise<SizeFigure[] | null> {
  const figures = await findDrapes(sizeFigures(job, job.sizes), { memory: job.memory, signal: job.signal, assets: job.assets });
  return figures && figures.map((figure) => ({ size: figure.job.id as SizeId, body: figure.body, geometry: figure.geometry, collider: figure.collider, pieces: figure.pieces, cloth: figure.cloth, drape: figure.drape }));
}
