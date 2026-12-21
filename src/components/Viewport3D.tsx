// UPDATED: the real NeDO CUDA engine drives cloth; this viewport only prepares and displays its meshes.
import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Home, Move, Grab, Play, Pause, RotateCcw, Pin, Palette, Rotate3d, Footprints, Magnet, LoaderCircle, Ruler } from 'lucide-react';
import { bodyGeometryKey } from '../types/mannequin';
import type { BodySettings, SimulationSettings } from '../types/mannequin';
import type { FabricPreset, MeshStats, PatternPiece, PoseType, SeamLink } from '../types/garment';
import type { BodyCollider } from '../physics/bodyCollider';
import { createViewportFrameScheduler } from '../viewport/frameScheduler';
import { getNedoHealth, NedoClient } from '../physics/nedoClient';
import { applyNedoFrame, nedoControls } from '../physics/nedoScene';
import type { NedoScene } from '../physics/nedoProtocol';
import { createDrapeMemory, drapeMemory, mapDrapeBackend, sceneFromDrape } from '../physics/drapeMemory';
import type { DrapeMemory, RememberedDrape } from '../physics/drapeMemory';
import { CLOTH_GRID_MM, prepareCloth } from '../physics/drapeRunner';
import { measureStretch, STRETCH_STOPS, stretchColor } from '../physics/clothStretch';
import { disposeFigures, findDrapes } from '../physics/drapeRunner';
import type { Figure, FigureJob } from '../physics/drapeRunner';
import { FitPatternsBar } from './FitPatterns';
import type { LineupControls } from './FitPatterns';
import { measureEase } from '../physics/garmentEase';
import type { EaseReading } from '../physics/garmentEase';
import { measureTrouserDrape } from '../project/trouserFit';
import { formatBodyLength, fromCentimetres, measurementUnit, type MeasurementSystem } from '../data/measurementUnits';
import type { TrouserDrapeReading } from '../project/trouserFit';
import { isSizeId, SIZE_IDS } from '../data/sizeChart';
import type { SizeId } from '../data/sizeChart';
import { getPatternOutlines } from '../project/seamAllowance';
import { createBodyArrangementContext } from '../project/bodyArrangement';
import { garmentOpensLegs } from '../project/legArrangement';
import type { BodyArrangementContext } from '../project/bodyArrangement';
import { computePieceFocusView } from '../viewport/pieceFocus';
import { beginClothGrab, createClothSimulationState, endClothGrab, toggleClothPin, wakeClothSimulation } from '../physics/clothMesh';
import type { ClothSimulationState } from '../physics/clothMesh';
import { assetsForBody, buildBodyCollider, createMannequinGeometry, createSkinnedMannequinGroup, fitMannequinRig, getBodyMeasurementGuides, getMannequinMetadata, loadMannequinAssets, loadMannequinRig, setSkinnedMannequinGroupPose, skinningMatrices } from '../mannequin/mannequin';
import type { FittedRig, MannequinAssets, MannequinRig, SkinnedMannequinGroup, SkinnedPartSource } from '../mannequin/mannequin';
import { createRenderBody, renderBodySkin, setEyeHelpersDrawn, updateRenderBody } from '../appearance/renderBody';
import { boundMeshSkin } from '../appearance/attachments';
import { createEyeGeometry, createEyeMaterial, createLashGeometry, createLashMaterial, createLashTexture, EYE_MESH_NAMES, EyeTexture, fitEyes, irisAngle, LASH_MESH_NAME, liddedNormals, liddedPositions, NEUTRAL_OPENNESS, rigidSkin, upperLidHeight } from '../appearance/eyes';
import type { EyeFit } from '../appearance/eyes';
import { browColor } from '../appearance/appearance';
import type { AppearanceSettings } from '../appearance/appearance';
import { createBodyMaterial, loadBodyMasks, SkinTextures } from '../appearance/skin';
import { fitHead } from '../appearance/hair/head';
import type { HeadFit } from '../appearance/hair/head';
import { generateHairGuides, HAIR_FOLLOWS_BODY } from '../appearance/hair/guides';
import { bodyUnder, createHairMeshes, HAIR_MESH_NAMES, hairSkin, hairSkinAt } from '../appearance/hair/mesh';
import { adoptProbeSkin, applyHairPush, ClothField, pushToRest, restOnCloth, skinProbes } from '../appearance/hair/onCloth';
import type { ClothFrame, HairDrape, ProbeSkin } from '../appearance/hair/onCloth';
import { createHairCoreMaterial, createHairDepthMaterial, createHairMaterial, createHairStrandTexture, createHairTieMaterial, createScalpMaterial, createScalpTexture, hairSheenColor, keepCanvasOpaque } from '../appearance/hair/look';
import type { BodyLook } from '../appearance/skin';
import { encodeBase64 } from '../physics/nedoProtocol';
import { legReliefVertices } from '../physics/bodyProxy';
import { MOTION_STEP_SECONDS, createMotionClip, recordedClothAt, sampleMotion } from '../motion/motion';
import { livePlaybackClock } from '../motion/livePlayback';
import type { MotionClip, MotionId, MotionRecording } from '../motion/motion';
import { MOTION_EXPORT_FPS, motionExportTimes } from '../export/modelExporter';
import type { MotionExportSource } from '../export/modelExporter';
import { encodeMp4 } from '../export/mp4';
import { createPrintTexture, hasPrint, patternWinding, printTileKey, printUvs, resolvePrintMirror } from '../fabric/prints';
import { getPrintTile, printImageEvents } from '../fabric/printImages';
// NEW (i18n, M2/M3): the fitting room's own words in the page's language (viewport.*, and the shell's Simulate, Pause,
// Resume and Cancel). What the engine, the files and the modules say (nedoClient, drapeRunner, thrown errors) stays as
// they write it; numbers and units keep their formatting.
import { currentLocale, t, textOf } from '../i18n/index';
import type { MessageKey, Text } from '../i18n/index';
import { useAside } from './overlayRoom'; // NEW (i18n, M2/M3, AC-7, R9)

export interface Viewport3DHandle {
  resetSimulation: () => void;
  getBodyArrangementContext: () => BodyArrangementContext | null;
  showBodySide: (side: PatternPiece['side']) => void;
  /** The current drape. Unless `keepMotion` is set, an open motion recording is closed first, so the drape is what is exported. */
  getExportSources: (keepMotion?: boolean) => { garmentMeshes: THREE.Mesh[]; mannequinGroup: THREE.Group | null; meshStats: MeshStats; simState: ClothSimulationState | null };
  /** NEW: the motion recording open in playback, if any. It stays open. */
  getMotionExport: () => MotionExportSource | null;
  /** NEW: renders the open recording from the current camera into an MP4 file, 30 frames a second. */
  renderMotionVideo: (width: number, height: number, onProgress?: (fraction: number) => void) => Promise<Uint8Array>;
  /** NEW (body sizes stage 2): shows the remembered drape of the cloth on screen, if it has one and has not been simulated (after Drape sizes…). */
  recallDrape: () => void;
}
/** What the fitting room reports about the drape, for the step rail and the Drape step. */
export type DrapeState = 'unavailable' | 'loading' | 'ready' | 'running' | 'paused' | 'settled';
interface Viewport3DProps {
  measurementSystem?: MeasurementSystem;
  pieces: PatternPiece[]; selectedPieceId: string | null; onSelectPiece: (id: string | null) => void;
  onBodyArrangementReady?: (context: BodyArrangementContext, signature: string) => void; onAutoAlign?: () => void;
  focusRequest?: { pieceId: string; sequence: number } | null; onFocusPiece?: (id: string) => void; onArrangePiece?: (id: string) => void;
  fabric: FabricPreset; pose: PoseType; body: BodySettings; settings: SimulationSettings;
  /** NEW (appearance): how the mannequin looks. It changes materials only, never the drape. */
  appearance: AppearanceSettings;
  showMannequin: boolean; showSeams: boolean; seamLinks: SeamLink[];
  isSimulating: boolean; isVisible?: boolean; onToggleSimulation: () => void; onStopSimulation: () => void;
  /** NEW: starts the simulation (used to drape again after the fabric type changes). */
  onStartSimulation?: () => void;
  onOpenPrints: () => void;
  onGenerateModel: () => void; onStatsUpdate?: (stats: MeshStats) => void; onNotify: (message: Text) => void;
  /** NEW (prints): for each piece, whether its drawing faces the body when worn (the print is then mirrored). */
  onPrintFacesChange?: (mirrored: Record<string, boolean>) => void;
  /** NEW (body sizes stage 3): sizes shown side by side with their remembered drapes, instead of the fitting room. */
  compare?: CompareRequest | null;
  /** Choose other sizes to compare, or null to leave the comparison. */
  onCompareChange?: (sizes: SizeId[] | null) => void;
  /** Drape the figures that have no remembered drape: sizes (Drape sizes…), or patterns by tab id (Drape patterns…). */
  onDrapeMissing?: (ids: string[]) => void;
  /** NEW (multi-pattern): the open pattern's tab. A new key is another pattern, not an edit: nothing drapes again by itself. */
  documentKey?: string;
  /** NEW (multi-pattern): told when a walk recording starts and ends (the tabs wait for it). */
  onRecordingChange?: (recording: boolean) => void;
  /** Told when the state of the drape changes. */
  onDrapeStateChange?: (state: DrapeState) => void;
  /** The engine and the graphics card it runs on, once it is ready; empty until then and when it is not available. */
  onEngineNote?: (note: Text) => void;
  /** NEW (multi-pattern): the controls of Fit patterns, while the lineup shows patterns. */
  lineup?: LineupControls | null;
  /** NEW (multi-pattern): Edit under a pattern in the lineup. */
  onEditFigure?: (id: string) => void;
}
/** UPDATED (multi-pattern): what the lineup shows, built as Drape sizes… and Drape patterns… build it. Compare sizes: the
 *  dress on several sizes; Fit patterns: several patterns on one avatar. */
export interface CompareRequest { kind: 'sizes' | 'patterns'; figures: FigureJob[]; memory: Pick<DrapeMemory, 'find'> }
/** The most sizes compared at once: more makes each figure small on screen. */
export const COMPARE_MAX = 4;
interface Runtime {
  scene: THREE.Scene; renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; controls: OrbitControls;
  mannequin: THREE.Group; garment: THREE.Group; guides: THREE.Group; seams: THREE.Group;
  meshes: THREE.Mesh[]; state: ClothSimulationState | null; nedo: NedoClient | null; collider: BodyCollider | null;
  /** Startup reveals the body only after the actual prepared (or recalled) garment was drawn on its own. */
  startupCloth: 'waiting' | 'ready' | 'presented' | 'complete';
  bodyArrangement: BodyArrangementContext | null; bodyShapeKey: string;
  geometry: THREE.BufferGeometry | null; seamLines: THREE.LineSegments | null; pins: THREE.Points;
  selection: THREE.Box3Helper; selectedPieceId: string | null; focusPending: () => void;
  invalidate: (shadows?: boolean) => void; refresh: () => void;
  key: THREE.DirectionalLight; motionBody: THREE.Group; playback: Playback | null;
  /** NEW (appearance): the assets of the current body and its display body. `geometry` stays the physics mesh and is not drawn. */
  assets: MannequinAssets | null; renderBody: THREE.BufferGeometry | null;
  /** NEW (appearance step 2): the body's current look and, once the Skin finish is used, its textures. */
  look: BodyLook; skin: SkinTextures | null;
  /** NEW (appearance step 3): the eye fit of the current physics body, and the eye and lash textures once used. */
  eyeFit: { geometry: THREE.BufferGeometry; fits: EyeFit[] } | null; eyeTexture: EyeTexture | null; lashTexture: THREE.Texture | null;
  /** NEW (prints): the fabric print's tile, on the cloth's second texture coordinates. */
  printTexture: THREE.CanvasTexture | null;
  /** NEW (appearance step 5): the head fit of the current physics body, the shape the hair was grown with, and the hair textures once used. */
  headFit: { geometry: THREE.BufferGeometry; head: HeadFit | null } | null; hairShape: string; hairTextures: { strands: THREE.Texture; scalp: THREE.Texture } | null;
  /** NEW (appearance step 6): how the current hair rests on the cloth, its last push (per probe) and the cloth's display triangles. */
  hairDrape: HairDrape | null; hairPush: Float32Array | null; hairPushed: boolean; hairField: ClothField;
  clothTriangles: { meshes: THREE.Mesh[]; count: number; state: ClothSimulationState; triangles: Uint32Array } | null;
  /** NEW (body sizes stage 2): where the cloth on screen came from, for the drape memory. */
  drape: LiveDrape | null;
  /** NEW (body sizes stage 3): the stretch map is shown; its largest value goes to `stretchReport`. */
  stretchOn: boolean; stretchReport: (maxPercent: number) => void;
  /** NEW (body sizes stage 3): the sizes compared side by side, while Compare sizes is open. */
  compare: CompareScene | null;
}
/** NEW (body sizes stage 3): one size in Compare sizes: its body and, if remembered, its drape. */
interface CompareFigure { id: string; group: THREE.Group; meshes: THREE.Mesh[]; state: ClothSimulationState | null; source: Figure }
/** UPDATED (multi-pattern): `textures` are the print textures made for the figures (one per distinct print). */
interface CompareScene { group: THREE.Group; figures: CompareFigure[]; heightCm: number; turn: 'front' | 'side' | 'back'; textures: THREE.Texture[] }
type CompareCard = { id: string; title: string; detail?: Text; remembered: boolean; settled: boolean; simTime: number; ease: EaseReading[]; stretchMax: number; trouser?: TrouserDrapeReading[] | null };
type CompareUi = { phase: 'off' } | { phase: 'loading'; labels: string[] } | { phase: 'ready'; cards: CompareCard[] } | { phase: 'failed'; message: Text };
/** Distance between the compared bodies, in metres: arms and a flared hem stay clear of the next body. */
const COMPARE_SPACING = 1.05;
// UPDATED (i18n, M2): each ring's name is a message, written in the page's language when the card is shown.
const COMPARE_RINGS = [{ id: 'bustCm', nameKey: 'viewport.bust' }, { id: 'waistCm', nameKey: 'viewport.waist' }, { id: 'hipsCm', nameKey: 'viewport.hips' }] as const;
const ringName = (id: string): string => { const ring = COMPARE_RINGS.find((item) => item.id === id); return ring ? t(ring.nameKey) : id; };
/** NEW (i18n, M2): the simulation quality a pattern's card names. */
const QUALITY_NAMES: Record<SimulationSettings['quality'], MessageKey> = { preview: 'viewport.qualityPreview', balanced: 'viewport.qualityBalanced', precise: 'viewport.qualityPrecise' };
/** NEW (body sizes stage 2): the drape memory's view of the cloth on screen. */
interface LiveDrape {
  /** The key of the scene the cloth was built from (drapeMemory.ts). */
  key: string;
  /** The controls that scene was built with. A session that ever sent others (a grab, a pin, a fabric or wind change) is not remembered. */
  controls: string; changed: boolean; stored: boolean;
  /** The remembered drape on screen, until a live session takes over from it. */
  remembered: RememberedDrape | null;
  /** A size or fabric change asked for a new drape; it starts unless the memory has this one. Until the lookup ends,
   * the cloth counts as draped, and a rebuild that replaces it takes the request over. */
  restart: boolean;
  /** NEW (multi-pattern): the drape on screen came from this page's paused drapes, not from the browser's memory. */
  paused: boolean;
}
/** NEW (body sizes stage 2): engines that continue a remembered drape. */
const fromMemory = new WeakSet<NedoClient>();
/** NEW (appearance step 6): the walking body's hair as it rests on the recorded cloth each frame. */
interface PlaybackHair {
  cards: THREE.SkinnedMesh; drape: HairDrape; skin: ProbeSkin; world: Float32Array; inverse: Float32Array; push: Float32Array; outward: Float32Array; pushed: boolean;
  /** Bands that ride on a tail: their rest positions and the probe they follow. */
  ties: Array<{ mesh: THREE.SkinnedMesh; rest: Float32Array; probe: number }>;
}
/** Every mesh of the body's surface (static and in motion) carries this name; the look is applied to it. */
const bodyMeshName = (runtime: Runtime) => runtime.geometry?.userData.model === 'male' ? 'MakeHuman_male_body_CC0' : 'MakeHuman_female_body_CC0';
// NEW: replay of a NeDO motion recording. The body is posed from the clip at the exact time; the
// cloth blends the two nearest recorded frames (30 per simulated second). The draped cloth is kept
// and comes back when playback ends.
interface Playback {
  clip: MotionClip; fitted: FittedRig; body: SkinnedMannequinGroup; recording: MotionRecording; drape: Float32Array; hair: PlaybackHair | null;
  time: number; playing: boolean; loop: boolean; follow: boolean; start: THREE.Vector3; anchor: THREE.Vector3; cameraShift: THREE.Vector3;
  /** ONLINE: set while NeDO is still recording the walk shown; null once it is whole. */
  live: LiveRecording | null;
}
/**
 * ONLINE (Stage 4): a walk shown while NeDO records it: the part recorded, and the pace of recording (recorded
 * seconds per second, measured between parts), which playback keeps to when it has caught up with the recording.
 */
interface LiveRecording { progress: number; clock: ReturnType<typeof livePlaybackClock> }
type MotionUi = { phase: 'idle' } | { phase: 'recording'; label: Text; progress: number; cancelling: boolean }
  | { phase: 'playback'; label: Text; time: number; duration: number; playing: boolean; loop: boolean; follow: boolean; seamGapMm: number;
    /** ONLINE (Stage 4): the part recorded (0..1) while NeDO still records, else null. */
    recording: number | null };
/** NEW (i18n, M2): a motion's name in the page's language, as a name (the playback) and as what is being recorded. The
 *  clip keeps its English label for the files it is exported to. */
const MOTION_NAMES: Record<MotionId, { nameKey: MessageKey; objectKey: MessageKey }> = { walk: { nameKey: 'viewport.walkName', objectKey: 'viewport.walkObject' } };
const KEY_LIGHT_HOME = new THREE.Vector3(-2.2, 4, 3.8);
/** Playback time runs from the end of the clip's lead-in, where the body stands at ease. */
const shownDuration = (clip: MotionClip) => clip.duration - clip.start;
function playbackUi(playback: Playback): MotionUi {
  const { nameKey } = MOTION_NAMES[playback.clip.id];
  return { phase: 'playback', label: () => t(nameKey), time: playback.time, duration: shownDuration(playback.clip), playing: playback.playing,
    loop: playback.loop, follow: playback.follow, seamGapMm: playback.recording.maxSeamGapMm, recording: playback.live ? playback.live.progress : null };
}
/** ONLINE (Stage 4): the clip time (s) up to which the recording reaches. */
const recordedTime = (recording: MotionRecording) => recording.frameSteps[recording.frameSteps.length - 1] * MOTION_STEP_SECONDS;
/** ONLINE (Stage 4): the playback time up to which a walk shown while it is recorded can be played. */
const playableUntil = (playback: Playback) => Math.max(0, Math.min(shownDuration(playback.clip), recordedTime(playback.recording) - playback.clip.start));
const EMPTY_STATS: MeshStats = { objects: 0, vertices: 0, edges: 0, faces: 0, triangles: 0, widthMm: 0, heightMm: 0, areaMm2: 0, perimeterMm: 0 };
function statistics(state: ClothSimulationState | null): MeshStats {
  if (!state) return { ...EMPTY_STATS };
  const stats = { ...EMPTY_STATS, objects: state.pieceMetas.length };
  for (const meta of state.pieceMetas) { stats.vertices += meta.vertexCount; stats.triangles += meta.indices.length / 3; stats.areaMm2 += meta.areaMm2; stats.perimeterMm += meta.perimeterMm; stats.widthMm = Math.max(stats.widthMm, meta.widthMm); stats.heightMm = Math.max(stats.heightMm, meta.heightMm); }
  stats.faces = stats.triangles; stats.edges = state.structuralConstraints.length; return stats;
}
function disposeGroup(group: THREE.Group): void {
  group.traverse((object) => { if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) { object.geometry.dispose(); const materials = Array.isArray(object.material) ? object.material : [object.material]; materials.forEach((material) => material.dispose()); if (object instanceof THREE.Mesh) object.customDepthMaterial?.dispose(); } });
  group.clear();
}
// UPDATED: update only material that actually moved; use one bounds scan for raycasting.
function syncSeams(runtime: Runtime): void {
  const state = runtime.state;
  if (!state || !runtime.seamLines || !runtime.seams.visible) return;
  const attribute = runtime.seamLines.geometry.getAttribute('position') as THREE.BufferAttribute;
  state.stitchPairs.forEach((constraint, index) => {
    attribute.setXYZ(index * 2, state.positions[constraint.a * 3], state.positions[constraint.a * 3 + 1], state.positions[constraint.a * 3 + 2]);
    attribute.setXYZ(index * 2 + 1, state.positions[constraint.b * 3], state.positions[constraint.b * 3 + 1], state.positions[constraint.b * 3 + 2]);
  });
  attribute.needsUpdate = true;
}
function syncPins(runtime: Runtime): void {
  const state = runtime.state; if (!state) return;
  const attribute = runtime.pins.geometry.getAttribute('position') as THREE.BufferAttribute;
  let count = 0;
  for (let index = 0; index < state.vertexCount; index++) if (state.pinned[index]) {
    attribute.setXYZ(count++, state.positions[index * 3], state.positions[index * 3 + 1], state.positions[index * 3 + 2]);
  }
  attribute.needsUpdate = true; runtime.pins.geometry.setDrawRange(0, count); runtime.pins.visible = count > 0;
}
// NEW: one lightweight selection frame reuses each mesh's already-computed bounds.
function syncSelection(runtime: Runtime): void {
  const mesh = runtime.meshes.find((item) => item.userData.pieceId === runtime.selectedPieceId);
  runtime.selection.visible = !!mesh?.geometry.boundingBox;
  if (mesh?.geometry.boundingBox) { mesh.updateWorldMatrix(true, false); runtime.selection.box.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld); }
}
// NEW: three.js offsets the shadow lookup along the geometric normal even for
// DoubleSide cloth, so a piece wound towards the body read its shadow from inside
// the body and rendered dark beside an outward-wound neighbour. Display each piece
// wound away from the body; the solver's own indices are left unchanged.
function outwardRenderIndices(state: ClothSimulationState, meta: ClothSimulationState['pieceMetas'][number], collider: BodyCollider | null): number[] {
  const p = state.positions, local = meta.indices, contact = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
  let facing = 0;
  for (let at = 0; at < local.length; at += 3) {
    const a = (meta.startVertex + local[at]) * 3, b = (meta.startVertex + local[at + 1]) * 3, c = (meta.startVertex + local[at + 2]) * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const cx = (p[a] + p[b] + p[c]) / 3, cy = (p[a + 1] + p[b + 1] + p[c + 1]) / 3, cz = (p[a + 2] + p[b + 2] + p[c + 2]) / 3;
    // Nearest body surface normal; otherwise away from the torso's vertical axis.
    let ox = cx, oy = 0, oz = cz;
    if (collider?.project(cx, cy, cz, 0.5, contact)) { ox = contact.nx; oy = contact.ny; oz = contact.nz; }
    else { const length = Math.hypot(cx, cz) || 1; ox /= length; oz /= length; }
    facing += (uy * vz - uz * vy) * ox + (uz * vx - ux * vz) * oy + (ux * vy - uy * vx) * oz;
  }
  if (facing >= 0) return local;
  const flipped = local.slice();
  for (let at = 0; at < flipped.length; at += 3) { flipped[at + 1] = local[at + 2]; flipped[at + 2] = local[at + 1]; }
  return flipped;
}
// NEW: the plain standard material gave every fabric the sharp, wet highlight of glossy
// plastic. Cloth scatters light towards grazing angles (sheen) under a soft, weak specular
// lobe; glossy fabrics keep a brighter, tighter sheen while matte ones stay nearly diffuse.
function applyFabricLook(material: THREE.MeshPhysicalMaterial, fabric: FabricPreset): void {
  material.roughness = 0.45 + 0.55 * fabric.roughness;
  material.metalness = fabric.metallic;
  material.specularIntensity = 0.6;
  material.sheen = 1;
  material.sheenRoughness = fabric.roughness;
  material.sheenColor.setScalar(0.36 * (1 - fabric.roughness));
}
// NEW (prints): the print rides on a second set of texture coordinates (`uv1`, tile units); `uv` stays the
// pattern's own coordinates. Front faces are the outside (`outwardRenderIndices`); the inside shows the print
// faded toward the ground colour, as a printed fabric's wrong side does.
const INSIDE_FADE = 0.65;
function preparePrintShader(material: THREE.MeshPhysicalMaterial): void {
  const inside = { insideGround: { value: new THREE.Color() }, insideFade: { value: 0 }, stretchOn: { value: 0 } };
  material.userData.inside = inside;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.insideGround = inside.insideGround; shader.uniforms.insideFade = inside.insideFade; shader.uniforms.stretchOn = inside.stretchOn;
    // NEW (body sizes stage 3): the stretch map replaces the fabric's colour and print, keeping its shading.
    shader.vertexShader = `attribute vec3 stretchColor;\nvarying vec3 vStretchColor;\n${shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvStretchColor = stretchColor;')}`;
    shader.fragmentShader = `uniform vec3 insideGround;\nuniform float insideFade;\nuniform float stretchOn;\nvarying vec3 vStretchColor;\n${shader.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n\tif ( !gl_FrontFacing ) diffuseColor.rgb = mix( diffuseColor.rgb, insideGround, insideFade );\n\tdiffuseColor.rgb = mix( diffuseColor.rgb, vStretchColor, stretchOn );')}`;
  };
  material.customProgramCacheKey = () => 'dresser-cloth-inside-stretch';
}
// UPDATED (multi-pattern): a lineup figure passes its own print's texture.
function applyClothShading(runtime: Runtime, mesh: THREE.Mesh, fabric: FabricPreset, texture: THREE.Texture | null = runtime.printTexture): void {
  const material = mesh.material as THREE.MeshPhysicalMaterial;
  const print = hasPrint(fabric.print) ? texture : null, map = print;
  material.color.set(map ? '#ffffff' : fabric.baseColor);
  if (material.map !== map) { material.map = map; material.needsUpdate = true; }
  const inside = material.userData.inside as { insideGround: { value: THREE.Color }; insideFade: { value: number } } | undefined;
  if (inside) { inside.insideFade.value = print ? INSIDE_FADE : 0; inside.insideGround.value.set(fabric.print?.colors[0] ?? fabric.baseColor); }
}
/** Writes each piece's print coordinates: grain, print angle, offset, repeat and right side out. Instant; the cloth is not rebuilt. */
function updatePrintUvs(runtime: Runtime, pieces: PatternPiece[], fabric: FabricPreset, meshes: THREE.Mesh[] = runtime.meshes): void {
  const print = fabric.print; if (!hasPrint(print)) return;
  for (const mesh of meshes) {
    const attribute = mesh.geometry.getAttribute('uv1') as THREE.BufferAttribute | undefined, uv = mesh.geometry.getAttribute('uv') as THREE.BufferAttribute | undefined;
    if (!attribute || !uv) continue;
    const piece = pieces.find((item) => item.id === mesh.userData.pieceId) ?? {};
    printUvs(uv.array, piece, print, resolvePrintMirror((piece as PatternPiece).printFace, mesh.userData.printWinding, mesh.userData.printFlipped), attribute.array as Float32Array<ArrayBuffer>);
    attribute.needsUpdate = true;
  }
}
// NEW: each pattern piece is its own mesh, so the two sides of a seam took their normals from
// their own triangles only and every sewn seam drew a hard light/dark line, sharper than a fold
// of the same angle inside a piece. Vertices of a closed seam share one normal, as on one surface.
const SEAM_NORMAL_GAP = 0.005;
function smoothSeamNormals(state: ClothSimulationState | null, meshes: THREE.Mesh[]): void {
  if (!state?.stitchPairs.length) return;
  const p = state.positions, parent = new Map<number, number>();
  const root = (vertex: number): number => { let at = vertex; while (parent.has(at) && parent.get(at) !== at) at = parent.get(at)!; return at; };
  for (const { a, b } of state.stitchPairs) {
    if (Math.hypot(p[a * 3] - p[b * 3], p[a * 3 + 1] - p[b * 3 + 1], p[a * 3 + 2] - p[b * 3 + 2]) > SEAM_NORMAL_GAP) continue;
    const ra = root(a), rb = root(b); parent.set(ra, ra); if (ra !== rb) parent.set(rb, ra);
  }
  const groups = new Map<number, Array<[THREE.BufferAttribute, number]>>();
  for (const vertex of parent.keys()) {
    const index = state.pieceMetas.findIndex((meta) => vertex >= meta.startVertex && vertex < meta.startVertex + meta.vertexCount);
    const normal = meshes[index]?.geometry.getAttribute('normal') as THREE.BufferAttribute | undefined; if (!normal) continue;
    const key = root(vertex), member: [THREE.BufferAttribute, number] = [normal, vertex - state.pieceMetas[index].startVertex];
    const members = groups.get(key); if (members) members.push(member); else groups.set(key, [member]);
  }
  const reference = new THREE.Vector3(), sum = new THREE.Vector3(), normal = new THREE.Vector3();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    // Pieces are displayed wound away from the body; the sign check only guards a piece that is not.
    reference.fromBufferAttribute(members[0][0], members[0][1]); sum.set(0, 0, 0);
    for (const [attribute, at] of members) { normal.fromBufferAttribute(attribute, at); sum.addScaledVector(normal, normal.dot(reference) < 0 ? -1 : 1); }
    if (sum.lengthSq() < 1e-12) continue; sum.normalize();
    for (const [attribute, at] of members) { const sign = normal.fromBufferAttribute(attribute, at).dot(reference) < 0 ? -1 : 1; attribute.setXYZ(at, sign * sum.x, sign * sum.y, sign * sum.z); attribute.needsUpdate = true; }
  }
}
/** NEW (body sizes stage 3): colours every vertex by its stretch beyond the cut and reports the largest. */
function paintStretch(state: ClothSimulationState, meshes: THREE.Mesh[]): number {
  const { vertexPercent, maxPercent } = measureStretch(state.pieceMetas, state.positions);
  state.pieceMetas.forEach((meta, index) => {
    const attribute = meshes[index]?.geometry.getAttribute('stretchColor') as THREE.BufferAttribute | undefined; if (!attribute) return;
    const colors = attribute.array as Float32Array, values = vertexPercent[index];
    for (let vertex = 0; vertex < meta.vertexCount; vertex++) stretchColor(values[vertex], colors, vertex * 3);
    attribute.needsUpdate = true;
  });
  return maxPercent;
}
function syncStretch(runtime: Runtime): void {
  const state = runtime.state; if (!state) return;
  runtime.stretchReport(paintStretch(state, runtime.meshes));
}
function setStretchShown(runtime: Runtime, meshes: THREE.Mesh[] = runtime.meshes): void {
  for (const mesh of meshes) {
    const inside = (mesh.material as THREE.Material).userData.inside as { stretchOn: { value: number } } | undefined;
    if (inside) inside.stretchOn.value = runtime.stretchOn ? 1 : 0;
  }
}
/** One piece of cloth as drawn, at the state's current positions. Faces are wound away from the body (`outwardRenderIndices`). */
function createClothMesh(state: ClothSimulationState, meta: ClothSimulationState['pieceMetas'][number], collider: BodyCollider | null, fabric: FabricPreset): THREE.Mesh {
  const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(state.positions.subarray(meta.startVertex * 3, (meta.startVertex + meta.vertexCount) * 3)), 3).setUsage(THREE.DynamicDrawUsage)); geometry.setAttribute('uv', new THREE.BufferAttribute(meta.localUvs, 2)); geometry.setAttribute('uv1', new THREE.BufferAttribute(new Float32Array(meta.localUvs.length), 2)); geometry.setAttribute('stretchColor', new THREE.BufferAttribute(new Float32Array(meta.vertexCount * 3), 3).setUsage(THREE.DynamicDrawUsage)); const outward = outwardRenderIndices(state, meta, collider); geometry.setIndex(outward); geometry.computeVertexNormals(); (geometry.getAttribute('normal') as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
  const material = new THREE.MeshPhysicalMaterial({ color: fabric.baseColor, side: THREE.DoubleSide }); applyFabricLook(material, fabric); preparePrintShader(material);
  const mesh = new THREE.Mesh(geometry, material); mesh.name = meta.pieceName; mesh.userData.pieceId = meta.pieceId; mesh.userData.printWinding = patternWinding(meta.localUvs, meta.indices); mesh.userData.printFlipped = outward !== meta.indices; mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false;
  return mesh;
}
// NEW (body sizes stage 3): Compare sizes. Each size stands on its own body, side by side along X, smallest on the left,
// wearing its remembered drape. The cloth is drawn as the fitting room draws it (faces, print, seam shading, stretch map).
// UPDATED (multi-pattern): any figure, sizes or patterns, in its own fabric and print.
function buildCompareFigure(runtime: Runtime, source: Figure, index: number, count: number, texture: THREE.Texture | null, detail?: Text): { figure: CompareFigure; card: CompareCard } {
  const fabric = source.job.fabric;
  const group = new THREE.Group(); group.name = source.job.label; group.position.x = (index - (count - 1) / 2) * COMPARE_SPACING;
  const body = new THREE.Mesh(source.geometry, new THREE.MeshStandardMaterial({ color: runtime.look.color, roughness: 0.62 })); body.castShadow = true; body.receiveShadow = true; group.add(body);
  const meshes: THREE.Mesh[] = [], drape = source.drape;
  let state: ClothSimulationState | null = null, stretchMax = 0, ease: EaseReading[] = [], trouser: TrouserDrapeReading[] | null = null;
  const rings = getMannequinMetadata(source.geometry).rings;
  if (drape) {
    state = source.cloth.state;
    // Faces are oriented at the arrangement, as in the fitting room; then the cloth takes its remembered shape.
    const built = state.pieceMetas.map((meta) => createClothMesh(state!, meta, source.collider, fabric));
    state.positions.set(drape.positions);
    state.pieceMetas.forEach((meta, piece) => {
      const mesh = built[piece], attribute = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
      (attribute.array as Float32Array).set(state!.positions.subarray(meta.startVertex * 3, (meta.startVertex + meta.vertexCount) * 3));
      attribute.needsUpdate = true; mesh.geometry.computeVertexNormals(); mesh.geometry.computeBoundingSphere();
      applyClothShading(runtime, mesh, fabric, texture); group.add(mesh); meshes.push(mesh);
    });
    smoothSeamNormals(state, meshes); updatePrintUvs(runtime, source.pieces, fabric, meshes);
    stretchMax = paintStretch(state, meshes); setStretchShown(runtime, meshes);
    ease = measureEase(state.pieceMetas, state.positions, COMPARE_RINGS.map(({ id, nameKey }) => {
      const ring = rings.get(id)!; return { id, label: t(nameKey), y: ring.y, bodyCm: ring.circumference * 100 };
    }));
    // NEW (trousers): waist edge, hips, thighs, knees, crotch drop and hem in place of bust, waist and hips.
    try { trouser = measureTrouserDrape(source.pieces, source.job.seamLinks, state.pieceMetas, state.positions, source.geometry); } catch { trouser = null; }
  } else {
    ease = COMPARE_RINGS.map(({ id, nameKey }) => ({ id, label: t(nameKey), bodyCm: rings.get(id)!.circumference * 100, garmentCm: null, easeCm: null, bridged: 0 }));
  }
  return { figure: { id: source.job.id, group, meshes, state, source },
    card: { id: source.job.id, title: source.job.label, ...(detail ? { detail } : {}), remembered: !!drape, settled: !!drape?.settled, simTime: drape?.simTime ?? 0, ease, stretchMax, ...(trouser ? { trouser } : {}) } };
}
function disposeCompare(scene: CompareScene): void {
  scene.group.removeFromParent();
  for (const figure of scene.figures) {
    for (const mesh of figure.meshes) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); }
    for (const child of figure.group.children) if (child instanceof THREE.Mesh && !figure.meshes.includes(child)) (child.material as THREE.Material).dispose();
  }
  // UPDATED (multi-pattern): figures on one avatar share one body.
  disposeFigures(scene.figures.map((figure) => figure.source));
  for (const texture of scene.textures) texture.dispose();
}
/** Where each compared body's feet are across the view, in percent of its width, for the readout card under it. */
function compareAnchors(runtime: Runtime): number[] {
  const point = new THREE.Vector3();
  return (runtime.compare?.figures ?? []).map((figure) => { figure.group.getWorldPosition(point).project(runtime.camera); return (point.x + 1) * 50; });
}
/** Turns every compared body to show the same side to a camera in front, and frames them all. */
function frameCompare(runtime: Runtime, turn: CompareScene['turn'], home = false): void {
  const scene = runtime.compare; if (!scene) return;
  scene.turn = turn;
  for (const figure of scene.figures) figure.group.rotation.y = turn === 'side' ? -Math.PI / 2 : turn === 'back' ? Math.PI : 0;
  const height = scene.heightCm / 100, camera = runtime.camera;
  const halfWidth = (scene.figures.length - 1) / 2 * COMPARE_SPACING + 0.45;
  const horizontal = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * camera.aspect);
  const distance = Math.max(height * 2.45, halfWidth / Math.tan(horizontal) * 1.08 + 0.4);
  if (runtime.scene.fog instanceof THREE.Fog) { runtime.scene.fog.near = distance + 2; runtime.scene.fog.far = distance + 9; }
  camera.far = distance + 12; camera.updateProjectionMatrix(); runtime.controls.maxDistance = distance * 1.6;
  // The bodies stand a little high in the view, so the readout below them leaves their feet visible.
  runtime.controls.target.set(0, height * 0.4, 0); camera.position.set(home ? distance * 0.3 : 0, height * 0.5, distance);
  runtime.controls.update(); runtime.invalidate(true);
}
function syncCloth(runtime: Runtime): void {
  const state = runtime.state; if (!state) return;
  state.pieceMetas.forEach((meta, index) => {
    const mesh = runtime.meshes[index]; if (!mesh) return;
    const attribute = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    (attribute.array as Float32Array).set(state.positions.subarray(meta.startVertex * 3, (meta.startVertex + meta.vertexCount) * 3));
    attribute.needsUpdate = true; mesh.geometry.computeVertexNormals();
    mesh.geometry.computeBoundingBox();
    // A conservative sphere from the exact box avoids two extra vertex scans.
    mesh.geometry.boundingSphere ??= new THREE.Sphere();
    mesh.geometry.boundingBox?.getBoundingSphere(mesh.geometry.boundingSphere);
  });
  smoothSeamNormals(runtime.state, runtime.meshes); syncSeams(runtime); syncPins(runtime); syncSelection(runtime);
  if (runtime.stretchOn) syncStretch(runtime);
  restStaticHair(runtime);
}
/** NEW (appearance step 6): the cloth as one surface for hair to rest on: its live positions and its display triangles, wound away from the body. */
function clothFrame(runtime: Runtime): ClothFrame | null {
  const state = runtime.state; if (!state || !runtime.meshes.length) return null;
  const cache = runtime.clothTriangles;
  if (!cache || cache.meshes !== runtime.meshes || cache.count !== runtime.meshes.length || cache.state !== state) {
    const triangles: number[] = [];
    state.pieceMetas.forEach((meta, index) => {
      const indices = runtime.meshes[index]?.geometry.getIndex(); if (!indices) return;
      for (let k = 0; k < indices.count; k++) triangles.push(meta.startVertex + indices.getX(k));
    });
    runtime.clothTriangles = { meshes: runtime.meshes, count: runtime.meshes.length, state, triangles: Uint32Array.from(triangles) };
  }
  return { positions: state.positions, triangles: runtime.clothTriangles!.triangles };
}
/**
 * NEW (appearance step 6): the standing mannequin's hair rests on the cloth as it is now (PLAN §4.4). Called after
 * every cloth frame and whenever the hair is grown. One way: the cloth never feels the hair.
 */
function restStaticHair(runtime: Runtime): void {
  const drape = runtime.hairDrape; if (!drape || runtime.playback) return;
  const cards = runtime.mannequin.children.find((object): object is THREE.Mesh => object instanceof THREE.Mesh && object.userData.hairPart === 'cards'); if (!cards) return;
  const push = runtime.hairPush ??= new Float32Array(drape.probes.length);
  const moved = restOnCloth(drape, drape.probes, clothFrame(runtime), runtime.hairField, push);
  if (!moved && !runtime.hairPushed) return;
  runtime.hairPushed = moved > 0;
  const attribute = cards.geometry.getAttribute('position') as THREE.BufferAttribute;
  applyHairPush(drape, push, attribute.array as Float32Array); attribute.needsUpdate = true;
  for (const object of runtime.mannequin.children) {
    const probe = drape.anchors[object.userData.hairPart]; if (probe === undefined) continue;
    object.position.set(push[probe * 3], push[probe * 3 + 1], push[probe * 3 + 2]);
  }
  runtime.invalidate(true);
}
/** NEW (appearance step 6): the probes' skin weights for the walk, by the same rule as the cards'. */
function probeSkin(runtime: Runtime, drape: HairDrape, rig: MannequinRig, cards: THREE.BufferGeometry): ProbeSkin {
  const chinY = cards.userData.hairChinY ?? 0, body = runtime.geometry?.getAttribute('position').array;
  const follow = body && cards.userData.hairFollowsBody ? bodyUnder(rig, body, chinY) : null;
  const skin = hairSkinAt(drape.probes, rig, chinY, follow);
  return { indices: skin.skinIndices, weights: skin.skinWeights };
}
function playbackHair(runtime: Runtime, body: SkinnedMannequinGroup, fitted: FittedRig): PlaybackHair | null {
  const drape = runtime.hairDrape, cards = body.meshes.find((mesh) => mesh.userData.hairPart === 'cards');
  if (!drape || !cards) return null;
  (cards.geometry.getAttribute('position') as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage);
  const ties = body.meshes.filter((mesh) => drape.anchors[mesh.userData.hairPart] !== undefined)
    .map((mesh) => ({ mesh, rest: Float32Array.from(mesh.geometry.getAttribute('position').array), probe: drape.anchors[mesh.userData.hairPart] }));
  const count = drape.probes.length / 3;
  return { cards, drape, skin: probeSkin(runtime, drape, fitted.rig, cards.geometry), world: new Float32Array(count * 3), inverse: new Float32Array(count * 9), push: new Float32Array(count * 3), outward: new Float32Array(count * 3), pushed: false, ties };
}
/** NEW (appearance step 6): the walking hair rests on the recorded cloth of this frame; the push is carried back to rest space for the skinning. */
function restPlaybackHair(runtime: Runtime, time: number): void {
  const playback = runtime.playback, hair = playback?.hair; if (!playback || !hair) return;
  const matrices = skinningMatrices(playback.fitted, playback.clip.pose(time)).map((matrix) => matrix.elements);
  skinProbes(hair.drape, hair.skin, matrices, hair.world, hair.inverse, hair.outward);
  const moved = restOnCloth(hair.drape, hair.world, clothFrame(runtime), runtime.hairField, hair.push, hair.outward);
  if (!moved && !hair.pushed) return;
  hair.pushed = moved > 0;
  pushToRest(hair.push, hair.inverse);
  const attribute = hair.cards.geometry.getAttribute('position') as THREE.BufferAttribute;
  applyHairPush(hair.drape, hair.push, attribute.array as Float32Array); attribute.needsUpdate = true;
  for (const tie of hair.ties) {
    const target = tie.mesh.geometry.getAttribute('position') as THREE.BufferAttribute, array = target.array as Float32Array, p = tie.probe;
    for (let k = 0; k < array.length; k += 3) { array[k] = tie.rest[k] + hair.push[p * 3]; array[k + 1] = tie.rest[k + 1] + hair.push[p * 3 + 1]; array[k + 2] = tie.rest[k + 2] + hair.push[p * 3 + 2]; }
    target.needsUpdate = true;
  }
}
/**
 * NEW (appearance step 6): for the walk GLB, where every frame cannot carry its own hair, the hair is lifted to
 * clear the cloth in every frame of the walk (the largest push of each probe). It may float a little where
 * the dress swings away.
 */
function bakeWalkHair(runtime: Runtime, playback: Playback, parts: SkinnedPartSource[]): void {
  const drape = runtime.hairDrape, part = parts.find((item) => item.name === HAIR_MESH_NAMES.cards), triangles = clothFrame(runtime)?.triangles;
  if (!drape || !part || !triangles) return;
  const count = drape.probes.length / 3, skin = playback.hair?.skin ?? probeSkin(runtime, drape, playback.fitted.rig, part.geometry);
  const world = new Float32Array(count * 3), inverse = new Float32Array(count * 9), push = new Float32Array(count * 3), most = new Float32Array(count * 3), outward = new Float32Array(count * 3);
  const cloth = new Float32Array(playback.recording.vertexCount * 3), field = new ClothField();
  for (const time of motionExportTimes(playback.clip)) {
    skinProbes(drape, skin, skinningMatrices(playback.fitted, playback.clip.pose(time)).map((matrix) => matrix.elements), world, inverse, outward);
    recordedClothAt(playback.recording, time, cloth);
    if (!restOnCloth(drape, world, { positions: cloth, triangles }, field, push, outward)) continue;
    pushToRest(push, inverse);
    for (let p = 0; p < count; p++) {
      const x = push[p * 3], y = push[p * 3 + 1], z = push[p * 3 + 2];
      if (x * x + y * y + z * z > most[p * 3] ** 2 + most[p * 3 + 1] ** 2 + most[p * 3 + 2] ** 2) { most[p * 3] = x; most[p * 3 + 1] = y; most[p * 3 + 2] = z; }
    }
  }
  applyHairPush(drape, most, part.geometry.getAttribute('position').array as Float32Array);
  for (const tie of parts) {
    const probe = drape.anchors[tie.geometry.userData.hairPart ?? '']; if (probe === undefined) continue;
    tie.geometry = tie.geometry.clone().translate(most[probe * 3], most[probe * 3 + 1], most[probe * 3 + 2]);
  }
}
function showPlaybackFrame(runtime: Runtime): void {
  const playback = runtime.playback, state = runtime.state; if (!playback || !state) return;
  const time = playback.clip.start + playback.time;
  setSkinnedMannequinGroupPose(playback.body, playback.fitted, playback.clip.pose(time));
  recordedClothAt(playback.recording, time, state.positions); syncCloth(runtime); restPlaybackHair(runtime, time);
  const anchor = playback.clip.anchor(time);
  if (playback.follow) {
    const shift = new THREE.Vector3(anchor.x - playback.anchor.x, 0, anchor.z - playback.anchor.z);
    runtime.camera.position.add(shift); runtime.controls.target.add(shift); playback.cameraShift.add(shift);
  }
  playback.anchor.copy(anchor);
  // The key light's shadow covers a few metres around its target, so it travels with the body.
  const travel = new THREE.Vector3(anchor.x - playback.start.x, 0, anchor.z - playback.start.z);
  runtime.key.position.copy(KEY_LIGHT_HOME).add(travel); runtime.key.target.position.copy(travel);
  runtime.invalidate(true);
}
// NEW (appearance): the mannequin's display meshes with their skin weights, for playback and the walk export.
function mannequinParts(runtime: Runtime, rig: MannequinRig): SkinnedPartSource[] {
  const assets = runtime.assets, renderBody = runtime.renderBody;
  if (!assets || !renderBody) throw new Error('The mannequin is not ready.');
  const parts: SkinnedPartSource[] = [{ name: bodyMeshName(runtime), geometry: renderBody, ...renderBodySkin(rig, assets), material: createBodyMaterial(runtime.look, runtime.skin) }];
  // NEW (appearance step 3): eyeballs ride rigidly on the head; lashes take the skin weights of the lid triangles they sit on.
  const head = Math.max(0, rig.bones.findIndex((bone) => bone.name === 'head'));
  for (const object of runtime.mannequin.children) {
    if (!(object instanceof THREE.Mesh) || !object.userData.eyePart) continue;
    const skin = object.userData.eyePart === 'lashes' && assets.lashes ? boundMeshSkin(assets.lashes, rig) : rigidSkin(object.geometry.getAttribute('position').count, head);
    parts.push({ name: object.name, geometry: object.geometry, ...skin, material: (object.material as THREE.Material).clone() });
  }
  // NEW (appearance step 5): hair rides the head down to the chin line and blends toward the neck and spine below it; the scalp cap takes the body's own weights.
  // UPDATED (step 6): long hair follows the body under it; the cards go in at rest (the push onto the cloth is applied per frame),
  // skinned exactly as the probes that carry the push, and so are the ties.
  const body = runtime.geometry?.getAttribute('position').array ?? null, drape = runtime.hairDrape;
  const cards = runtime.mannequin.children.find((object): object is THREE.Mesh => object instanceof THREE.Mesh && object.userData.hairPart === 'cards');
  const probes = drape && cards ? probeSkin(runtime, drape, rig, cards.geometry) : null;
  for (const object of runtime.mannequin.children) {
    if (!(object instanceof THREE.Mesh) || !object.userData.hairPart) continue;
    const part = object.userData.hairPart as string;
    let geometry = object.geometry;
    if (part === 'cards' && drape) { geometry = geometry.clone(); (geometry.getAttribute('position').array as Float32Array).set(drape.rest); }
    let skin = hairSkin(geometry, rig, geometry.userData.hairChinY ?? 0, body);
    if (drape && probes && part === 'cards') skin = adoptProbeSkin(drape, probes, skin);
    else if (drape && probes && drape.anchors[part] !== undefined) skin = adoptProbeSkin(drape, probes, skin, drape.anchors[part]);
    parts.push({ name: object.name, geometry, ...skin, material: (object.material as THREE.Material).clone() });
  }
  return parts;
}
function addPlaybackBody(runtime: Runtime, fitted: FittedRig): SkinnedMannequinGroup {
  const body = createSkinnedMannequinGroup(mannequinParts(runtime, fitted.rig), fitted);
  // Only the body and the hair cast shadows; eyeballs and lashes are too small for the shadow map.
  for (const mesh of body.meshes) {
    mesh.castShadow = mesh.name === bodyMeshName(runtime) || mesh.name === HAIR_MESH_NAMES.cards; mesh.receiveShadow = true; mesh.frustumCulled = false;
    const original = runtime.mannequin.children.find((object) => object.name === mesh.name && object.userData.hairPart);
    if (original instanceof THREE.Mesh) { mesh.userData.hairPart = original.userData.hairPart; keepCanvasOpaque(mesh); if (original.customDepthMaterial) mesh.customDepthMaterial = original.customDepthMaterial; }
  }
  runtime.motionBody.add(body.group);
  return body;
}
function disposePlaybackBody(runtime: Runtime, body: SkinnedMannequinGroup): void {
  runtime.motionBody.remove(body.group);
  for (const mesh of body.meshes) { mesh.geometry.dispose(); (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((material) => material.dispose()); }
}
/** NEW (appearance step 3): after an eye change during playback, the walking body is rebuilt at the same moment. */
function rebuildPlaybackBody(runtime: Runtime): void {
  const playback = runtime.playback; if (!playback) return;
  const old = playback.body;
  playback.body = addPlaybackBody(runtime, playback.fitted);
  playback.hair = playbackHair(runtime, playback.body, playback.fitted);
  disposePlaybackBody(runtime, old);
  showPlaybackFrame(runtime);
}
/**
 * NEW (appearance step 3): realistic eyes on the static mannequin. The display body hides the helper globes
 * and takes lidded positions; eyeballs and lashes are added as their own meshes. The physics body is untouched.
 */
function applyEyes(runtime: Runtime, settings: AppearanceSettings['eyes']): void {
  const { assets, renderBody, geometry } = runtime; if (!assets || !renderBody || !geometry) return;
  for (const object of [...runtime.mannequin.children]) {
    if (!(object instanceof THREE.Mesh) || !object.userData.eyePart) continue;
    runtime.mannequin.remove(object); object.geometry.dispose(); (object.material as THREE.Material).dispose();
  }
  const realistic = settings.style === 'realistic' && !!assets.eyes && !!assets.render;
  const physics = geometry.getAttribute('position').array as Float32Array, physicsNormals = geometry.getAttribute('normal').array as Float32Array;
  setEyeHelpersDrawn(renderBody, assets, !realistic);
  if (!realistic) { updateRenderBody(renderBody, physics, physicsNormals, assets); return; }
  if (runtime.eyeFit?.geometry !== geometry) runtime.eyeFit = { geometry, fits: fitEyes(physics, assets) };
  const fits = runtime.eyeFit.fits;
  if (!fits.length) return;
  const neutral = settings.openness === NEUTRAL_OPENNESS;
  const lidded = neutral ? physics : liddedPositions(physics, fits, settings.openness);
  updateRenderBody(renderBody, lidded, neutral ? physicsNormals : liddedNormals(lidded, assets), assets);
  runtime.eyeTexture ??= new EyeTexture();
  runtime.eyeTexture.update(settings.iris, upperLidHeight(fits[0], lidded), irisAngle(fits[0]));
  for (const fit of fits) {
    const eye = new THREE.Mesh(createEyeGeometry(fit), createEyeMaterial(runtime.eyeTexture.texture));
    eye.name = EYE_MESH_NAMES[fit.side]; eye.userData.eyePart = 'eye'; eye.receiveShadow = true;
    runtime.mannequin.add(eye);
  }
  if (assets.lashes) {
    runtime.lashTexture ??= createLashTexture();
    const lashes = new THREE.Mesh(createLashGeometry(assets.lashes, lidded), createLashMaterial(runtime.lashTexture));
    lashes.name = LASH_MESH_NAME; lashes.userData.eyePart = 'lashes'; lashes.receiveShadow = true;
    runtime.mannequin.add(lashes);
  }
}
/**
 * NEW (appearance step 5): hair on the static mannequin. It is grown on the physics body (so it follows any
 * body and pose), kept off the neck and shoulders by the collider, and drawn as separate meshes. Changing only
 * the colour recolours the materials; the hair is grown again only when its shape settings or the body change.
 */
function applyHair(runtime: Runtime, settings: AppearanceSettings['hair']): void {
  const { assets, geometry, collider } = runtime; if (!assets || !geometry) return;
  const shape = JSON.stringify({ style: settings.style, length: settings.length, volume: settings.volume, part: settings.part, fringe: settings.fringe, body: geometry.uuid });
  const current = runtime.mannequin.children.filter((object): object is THREE.Mesh => object instanceof THREE.Mesh && !!object.userData.hairPart);
  if (shape === runtime.hairShape && current.length) { recolourHair(current, settings.color); return; }
  for (const object of current) {
    runtime.mannequin.remove(object); object.geometry.dispose(); (object.material as THREE.Material).dispose(); object.customDepthMaterial?.dispose();
  }
  runtime.hairShape = shape; runtime.hairDrape = null; runtime.hairPush = null; runtime.hairPushed = false;
  if (settings.style === 'none') return;
  if (runtime.headFit?.geometry !== geometry) runtime.headFit = { geometry, head: fitHead(geometry.getAttribute('position').array, assets) };
  const head = runtime.headFit.head;
  if (!head) throw new Error('This mannequin has no head data for hair. Restore the models folder from the ZIP.');
  const meshes = createHairMeshes(head, generateHairGuides(head, collider, settings), geometry.getAttribute('position').array, geometry.getAttribute('normal').array, assets);
  runtime.hairTextures ??= { strands: createHairStrandTexture(), scalp: createScalpTexture() };
  const add = (name: string, part: string, mesh: THREE.Mesh, shadow: boolean) => {
    mesh.name = name; mesh.userData.hairPart = part; mesh.castShadow = shadow; mesh.receiveShadow = true;
    mesh.geometry.userData.hairChinY = head.chinY; mesh.geometry.userData.hairPart = part; keepCanvasOpaque(mesh); runtime.mannequin.add(mesh);
    // NEW (step 6): long styles follow the body under them in the walk.
    if (HAIR_FOLLOWS_BODY.has(settings.style)) mesh.geometry.userData.hairFollowsBody = true;
  };
  if (meshes.cap) add(HAIR_MESH_NAMES.cap, 'cap', new THREE.Mesh(meshes.cap, createScalpMaterial(settings.color, runtime.hairTextures.scalp)), false);
  for (const solid of meshes.solids) add(HAIR_MESH_NAMES[solid.kind], solid.kind, new THREE.Mesh(solid.geometry, solid.kind === 'core' ? createHairCoreMaterial(settings.color) : createHairTieMaterial()), true);
  if (meshes.cards) {
    const cards = new THREE.Mesh(meshes.cards, createHairMaterial(settings.color, runtime.hairTextures.strands));
    cards.customDepthMaterial = createHairDepthMaterial(runtime.hairTextures.strands);
    add(HAIR_MESH_NAMES.cards, 'cards', cards, true);
    // NEW (step 6): the cards are moved onto the cloth after every cloth frame.
    if (meshes.drape) { (meshes.cards.getAttribute('position') as THREE.BufferAttribute).setUsage(THREE.DynamicDrawUsage); cards.frustumCulled = false; }
  }
  runtime.hairDrape = meshes.drape;
  restStaticHair(runtime);
}
/** NEW (appearance step 5): a colour change only: the hair materials take the new colour. */
function recolourHair(meshes: readonly THREE.Mesh[], color: string): void {
  for (const mesh of meshes) {
    const material = mesh.material as THREE.MeshStandardMaterial, part = mesh.userData.hairPart;
    if (part === 'tie') continue;
    material.color.set(color);
    if (part === 'core') material.color.multiplyScalar(0.7);
    if (material instanceof THREE.MeshPhysicalMaterial) material.sheenColor.copy(hairSheenColor(color));
  }
}
function beginPlayback(runtime: Runtime, clip: MotionClip, fitted: FittedRig, recording: MotionRecording, showMannequin: boolean): void {
  const state = runtime.state, geometry = runtime.geometry;
  if (!state || !geometry || recording.vertexCount !== state.vertexCount) throw new Error('The recording does not match the current garment. Record the motion again.');
  const body = addPlaybackBody(runtime, fitted);
  runtime.motionBody.visible = showMannequin; runtime.mannequin.visible = false; runtime.guides.visible = false;
  const start = clip.anchor(clip.start);
  runtime.playback = { clip, fitted, body, recording, drape: state.positions.slice(), hair: playbackHair(runtime, body, fitted), time: 0, playing: true, loop: true, follow: true,
    start, anchor: start.clone(), cameraShift: new THREE.Vector3(), live: null };
  showPlaybackFrame(runtime);
}
function endPlayback(runtime: Runtime, showMannequin: boolean): void {
  const playback = runtime.playback; if (!playback) return;
  runtime.playback = null;
  const state = runtime.state;
  if (state && state.positions.length === playback.drape.length) { state.positions.set(playback.drape); syncCloth(runtime); }
  disposePlaybackBody(runtime, playback.body);
  runtime.camera.position.sub(playback.cameraShift); runtime.controls.target.sub(playback.cameraShift); runtime.controls.update();
  runtime.key.position.copy(KEY_LIGHT_HOME); runtime.key.target.position.set(0, 0, 0);
  runtime.mannequin.visible = showMannequin; runtime.guides.visible = true; runtime.invalidate(true);
}

export const Viewport3D = React.forwardRef<Viewport3DHandle, Viewport3DProps>((props, ref) => {
  const containerRef = useRef<HTMLDivElement>(null), runtimeRef = useRef<Runtime | null>(null);
  const callbacks = useRef(props); callbacks.current = props;
  const pendingFocusRef = useRef<string | null>(null);
  const [tool, setTool] = useState<'orbit' | 'pan' | 'grab' | 'pin'>('orbit');
  const toolRef = useRef(tool); toolRef.current = tool;
  const [avatarStatus, setAvatarStatus] = useState<Text>(() => () => t('viewport.loadingMannequin'));
  const [bodyRevision, setBodyRevision] = useState(0), [resetRevision, setResetRevision] = useState(0);
  const [status, setStatus] = useState({ time: 0, speed: 0, pins: 0, settled: false, sewn: false, fps: 0, playback: 0, remembered: false });
  // NEW: motion recording and playback (backend/PROTOCOL.md "Motion").
  const [motionAvailable, setMotionAvailable] = useState(false);
  // NEW (trousers): motion protocol 2 keeps room for the cloth between the thighs (legRelief).
  const [legReliefAvailable, setLegReliefAvailable] = useState(false);
  const [motionUi, setMotionUi] = useState<MotionUi>({ phase: 'idle' });
  // NEW (multi-pattern): the tabs wait while a walk is being recorded.
  // UPDATED (online, Stage 4): also while a walk plays as NeDO still records it.
  const recording = motionUi.phase === 'recording' || (motionUi.phase === 'playback' && motionUi.recording !== null);
  useEffect(() => { callbacks.current.onRecordingChange?.(recording); }, [recording]);
  const [error, setError] = useState<Text | null>(null);
  // NEW: absence of CUDA is visible and never switches back to the previous solver.
  const [engineAvailable, setEngineAvailable] = useState(false);
  const engineReadyRef = useRef(false);
  const bodyKeyRef = useRef('');
  // UPDATED (i18n, M2): the engine's messages and failures are Text: the fitting room's own are written in the page's
  // language each time they are shown; the engine's (nedoClient, health) stay as it writes them.
  const [engineMessage, setEngineMessage] = useState<Text>(() => () => t('viewport.checkingEngine'));
  const [engineFailure, setEngineFailure] = useState<Text | null>(null);
  engineReadyRef.current = engineAvailable && !engineFailure && !error;
  const [engineCheck, setEngineCheck] = useState(0);
  const [preparedPieceCount, setPreparedPieceCount] = useState(0);
  // NEW (body sizes stage 3): the stretch map is a view, not part of the project.
  const [stretchMap, setStretchMap] = useState(false), [stretchMax, setStretchMax] = useState(0);
  // NEW (body sizes stage 3): Compare sizes.
  const [compareUi, setCompareUi] = useState<CompareUi>({ phase: 'off' }), [anchors, setAnchors] = useState<number[]>([]);
  useEffect(() => {
    let cancelled = false;
    setEngineMessage(() => () => t('viewport.checkingEngine'));
    void getNedoHealth().then((health) => {
      if (cancelled) return;
      setEngineAvailable(health.ready); setMotionAvailable(health.ready && (health.motion ?? 0) >= 1); setLegReliefAvailable(health.ready && (health.motion ?? 0) >= 2);
      const device = health.device;
      setEngineMessage(() => !health.ready ? () => t('viewport.engineUnavailable') : device ? () => t('viewport.engineDevice', { device }) : () => t('viewport.engineReady'));
      setEngineFailure(() => health.ready ? null : health.reason || (() => t('viewport.engineNotReady')));
    }).catch((failure: unknown) => {
      if (cancelled) return;
      setEngineAvailable(false); setEngineMessage(() => () => t('viewport.engineUnavailable'));
      setEngineFailure(() => failure instanceof Error ? failure.message : () => t('viewport.engineUnreachable'));
    });
    return () => { cancelled = true; };
  }, [engineCheck]);
  const reset = () => { callbacks.current.onStopSimulation(); setResetRevision((value) => value + 1); };
  // NEW: choosing another fabric (preset or physics) drapes the garment again from its arrangement and starts
  // the simulation, once the cloth has been simulated. Colour, print, weight and stiffness keep the live drape.
  // NEW (body sizes stage 2): the Reset button shows the starting arrangement even when its drape is remembered.
  const skipMemoryRef = useRef(false);
  const resetToArrangement = () => { skipMemoryRef.current = true; reset(); };
  const drapeFromStart = () => {
    skipMemoryRef.current = true; restartAfterReset.current = true; setResetRevision((value) => value + 1);
    callbacks.current.onNotify(() => t('viewport.drapeAgain'));
  };
  const restartAfterReset = useRef(false), fabricType = `${props.fabric.id}:${props.fabric.physics ?? 'classic'}`, lastFabricType = useRef(fabricType), lastDocument = useRef(props.documentKey);
  useEffect(() => {
    // NEW (multi-pattern): another pattern's tab is not a fabric change: nothing drapes again by itself, and an open walk closes.
    if (lastDocument.current !== props.documentKey) {
      lastDocument.current = props.documentKey; lastFabricType.current = fabricType; restartAfterReset.current = false;
      if (runtimeRef.current?.playback) { stopMotion(); callbacks.current.onNotify(() => t('viewport.walkClosed')); }
      return;
    }
    if (lastFabricType.current === fabricType) return;
    lastFabricType.current = fabricType;
    const state = runtimeRef.current?.state;
    if (!state || !(callbacks.current.isSimulating || state.simTime > 0 || runtimeRef.current?.drape?.restart)) return;
    restartAfterReset.current = true; reset();
  }, [fabricType, props.documentKey]);
  // NEW (multi-pattern): sewn drapes that were paused, kept for this page; a tab switched back to (or an Undo) shows them again.
  const pausedDrapes = useMemo(() => createDrapeMemory(mapDrapeBackend(), 24), []), builtDocument = useRef(props.documentKey);
  // NEW: leave playback (the drape comes back) and abandon any recording in progress.
  const stopMotion = () => {
    const runtime = runtimeRef.current;
    if (runtime) { runtime.nedo?.cancelMotion(); endPlayback(runtime, callbacks.current.showMannequin); }
    setMotionUi({ phase: 'idle' });
  };
  const recordMotion = () => {
    const runtime = runtimeRef.current, engine = runtime?.nedo, state = runtime?.state, geometry = runtime?.geometry;
    // UPDATED (body sizes stage 2): a remembered drape has no session yet; the walk opens one.
    if (!runtime || !engine || !state || !geometry || runtime.playback || !(engine.canRecordMotion || engine.canOpen)) return;
    callbacks.current.onStopSimulation();
    let label: Text = () => t('viewport.motionObject');
    setMotionUi({ phase: 'recording', label, progress: 0, cancelling: false });
    void (async () => {
      try {
        if (!engine.canRecordMotion) await engine.open();
        const rig = await loadMannequinRig();
        const fitted = fitMannequinRig(rig, geometry);
        // UPDATED (trousers): a garment round the legs walks with the trousers stance, and NeDO keeps room between the thighs.
        const trousers = garmentOpensLegs(callbacks.current.pieces), legRelief = trousers ? legReliefVertices(geometry) : undefined;
        const clip = createMotionClip(callbacks.current.settings.motion, fitted, { trousers }), { objectKey } = MOTION_NAMES[clip.id]; label = () => t(objectKey);
        const sampled = sampleMotion(fitted, clip);
        const current = () => runtime.nedo === engine && runtimeRef.current === runtime && runtime.state === state && runtime.geometry === geometry;
        // ONLINE: the walk plays while NeDO records it, from the moment the recording reaches the
        // clip's start; near the recorded edge it keeps to the pace of recording.
        const showPart = (part: MotionRecording, progress: number) => {
          if (!current()) return;
          const playback = runtime.playback, now = performance.now() / 1000, recorded = recordedTime(part);
          if (playback?.live && playback.recording === part) {
            playback.live.clock.observe(recorded, now);
            playback.live.progress = progress;
            setMotionUi(playbackUi(playback)); return;
          }
          if (playback || recorded < clip.start) return;
          beginPlayback(runtime, clip, fitted, part, callbacks.current.showMannequin);
          runtime.playback!.live = { progress, clock: livePlaybackClock(recorded, now) };
          setMotionUi(playbackUi(runtime.playback!)); runtime.refresh();
        };
        const recording = await engine.recordMotion({ boneCount: sampled.boneCount, steps: sampled.steps, matrices: encodeBase64(sampled.matrices),
          skinIndices: encodeBase64(rig.skinIndices), skinWeights: encodeBase64(rig.skinWeights), ...(legRelief ? { legRelief } : {}) },
          (progress) => { if (runtime.nedo === engine) setMotionUi((old) => old.phase === 'recording' ? { ...old, label, progress } : old); }, showPart);
        if (!current()) return;
        if (!recording) {
          if (runtime.playback) endPlayback(runtime, callbacks.current.showMannequin);
          setMotionUi({ phase: 'idle' }); callbacks.current.onNotify(() => t('viewport.recordingCancelled')); return;
        }
        if (runtime.playback?.recording === recording) runtime.playback.live = null;
        else { if (runtime.playback) endPlayback(runtime, callbacks.current.showMannequin); beginPlayback(runtime, clip, fitted, recording, callbacks.current.showMannequin); }
        setMotionUi(playbackUi(runtime.playback!)); runtime.refresh();
      } catch (failure: unknown) {
        if (runtime.nedo !== engine || runtimeRef.current !== runtime) return;
        if (runtime.playback) endPlayback(runtime, callbacks.current.showMannequin);
        setMotionUi({ phase: 'idle' });
        if (fromMemory.has(engine) && engine.isDisposed && (failure as { status?: number }).status === 422) { drapeFromStart(); return; }
        const message: Text = failure instanceof Error ? failure.message : () => t('viewport.recordFailed');
        if (engine.isDisposed) { setEngineMessage(() => () => t('viewport.engineStopped')); setEngineFailure(() => message); } else callbacks.current.onNotify(message);
        runtime.invalidate(true);
      }
    })();
  };
  const cancelRecording = () => { runtimeRef.current?.nedo?.cancelMotion(); setMotionUi((old) => old.phase === 'recording' ? { ...old, cancelling: true } : old); };
  // ONLINE (Stage 4): Back to drape while NeDO still records the walk cancels the recording; the Walk button comes back once NeDO has restored the drape.
  const leavePlayback = () => {
    const runtime = runtimeRef.current, playback = runtime?.playback, live = playback?.live;
    if (!runtime || !playback || !live) { stopMotion(); return; }
    runtime.nedo?.cancelMotion(); endPlayback(runtime, callbacks.current.showMannequin);
    const { objectKey } = MOTION_NAMES[playback.clip.id];
    setMotionUi({ phase: 'recording', label: () => t(objectKey), progress: live.progress, cancelling: true });
  };
  const changePlayback = (change: (playback: Playback) => void) => {
    const runtime = runtimeRef.current, playback = runtime?.playback; if (!runtime || !playback) return;
    change(playback); showPlaybackFrame(runtime); setMotionUi(playbackUi(playback)); runtime.refresh();
  };
  const getMotionExport = (): MotionExportSource | null => {
    const runtime = runtimeRef.current, playback = runtime?.playback, state = runtime?.state, geometry = runtime?.geometry;
    // UPDATED (online, Stage 4): a walk NeDO is still recording is not exported.
    if (!runtime || !playback || !state || !geometry || playback.live) return null;
    // NEW (step 6): the hair is lifted to clear the cloth in every frame of the walk.
    const body = mannequinParts(runtime, playback.fitted.rig);
    bakeWalkHair(runtime, playback, body);
    return { clip: playback.clip, fitted: playback.fitted, recording: playback.recording, body,
      pieces: state.pieceMetas.map((meta) => {
        // NEW (prints): the print coordinates as shown, so the walk GLB carries them baked.
        const printUvs = hasPrint(callbacks.current.fabric.print) ? runtime.meshes.find((mesh) => mesh.userData.pieceId === meta.pieceId)?.geometry.getAttribute('uv1')?.array : undefined;
        return { name: meta.pieceName, startVertex: meta.startVertex, vertexCount: meta.vertexCount, indices: meta.indices, uvs: meta.localUvs, ...(printUvs ? { printUvs: Float32Array.from(printUvs) } : {}) };
      }) };
  };
  // NEW: the video is rendered frame by frame at its own size; the viewport's size, camera and playback come back afterwards.
  const renderMotionVideo = async (width: number, height: number, onProgress?: (fraction: number) => void): Promise<Uint8Array> => {
    const runtime = runtimeRef.current, playback = runtime?.playback;
    if (!runtime || !playback) throw new Error('Record a walk and keep it open to export a video.');
    if (playback.live) throw new Error('Wait until NeDO has recorded the whole walk, then export the video.');
    const { renderer, camera: view } = runtime;
    const saved = { time: playback.time, playing: playback.playing, size: renderer.getSize(new THREE.Vector2()), ratio: renderer.getPixelRatio(), aspect: view.aspect, selection: runtime.selection.visible, pins: runtime.pins.visible };
    playback.playing = false; runtime.selection.visible = false; runtime.pins.visible = false;
    renderer.setPixelRatio(1); renderer.setSize(width, height, false); view.aspect = width / height; view.updateProjectionMatrix();
    try {
      return await encodeMp4({ width, height, fps: MOTION_EXPORT_FPS, frameCount: motionExportTimes(playback.clip).length, onProgress, drawFrame: (index) => {
        playback.time = Math.min(index / MOTION_EXPORT_FPS, shownDuration(playback.clip));
        showPlaybackFrame(runtime);
        renderer.shadowMap.needsUpdate = true; renderer.render(runtime.scene, view);
        return renderer.domElement;
      } });
    } finally {
      renderer.setPixelRatio(saved.ratio); renderer.setSize(saved.size.x, saved.size.y); view.aspect = saved.aspect; view.updateProjectionMatrix();
      runtime.selection.visible = saved.selection; runtime.pins.visible = saved.pins;
      if (runtime.playback === playback) { playback.time = saved.time; playback.playing = saved.playing; showPlaybackFrame(runtime); setMotionUi(playbackUi(playback)); }
      runtime.refresh();
    }
  };
  useImperativeHandle(ref, () => ({ resetSimulation: reset, showBodySide: (side) => camera(side), getBodyArrangementContext: () => { const runtime = runtimeRef.current; const active = callbacks.current; const key = bodyGeometryKey(active.body, active.pose, garmentOpensLegs(active.pieces)); return runtime?.bodyShapeKey === key ? runtime.bodyArrangement : null; }, getExportSources: (keepMotion = false) => { if (!keepMotion) stopMotion(); return { garmentMeshes: runtimeRef.current?.state ? runtimeRef.current.meshes : [], mannequinGroup: runtimeRef.current?.mannequin ?? null, meshStats: statistics(runtimeRef.current?.state ?? null), simState: runtimeRef.current?.state ?? null }; }, getMotionExport, renderMotionVideo,
    recallDrape: () => { const state = runtimeRef.current?.state; if (state && state.simTime === 0 && !callbacks.current.isSimulating) setResetRevision((value) => value + 1); } }));

  useEffect(() => {
    const container = containerRef.current; if (!container) return;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' }); }
    catch { setError(() => () => t('viewport.webglFailed')); return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75)); renderer.setSize(container.clientWidth || 500, container.clientHeight || 600);
    renderer.shadowMap.enabled = true; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.25;
    container.appendChild(renderer.domElement);
    const scene = new THREE.Scene(); scene.background = new THREE.Color('#eef1f4'); scene.fog = new THREE.Fog('#eef1f4', 5, 12);
    const camera = new THREE.PerspectiveCamera(36, (container.clientWidth || 500) / (container.clientHeight || 600), 0.02, 30); camera.position.set(0.7, 1.08, 3.2);
    const controls = new OrbitControls(camera, renderer.domElement); controls.target.set(0, 0.91, 0); controls.enableDamping = true; controls.dampingFactor = 0.1; controls.minDistance = 0.35; controls.maxDistance = 7; controls.maxPolarAngle = Math.PI * 0.91; controls.update();
    scene.add(new THREE.HemisphereLight('#ffffff', '#b9c1cc', 2.2));
    const key = new THREE.DirectionalLight('#fff8eb', 3.5); key.position.copy(KEY_LIGHT_HOME); key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.camera.left = -1.5; key.shadow.camera.right = 1.5; key.shadow.camera.top = 2.3; key.shadow.camera.bottom = -0.5; key.shadow.normalBias = 0.012; scene.add(key, key.target);
    const fill = new THREE.DirectionalLight('#d4e4ee', 1.5); fill.position.set(3, 2, -2.5); scene.add(fill);
    const floor = new THREE.Mesh(new THREE.CircleGeometry(7, 64), new THREE.MeshStandardMaterial({ color: '#e3e7ec', roughness: 1 })); floor.rotation.x = -Math.PI / 2; floor.position.y = -0.004; floor.receiveShadow = true; scene.add(floor);
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.58, 0.583, 96), new THREE.MeshBasicMaterial({ color: '#aebbc9', side: THREE.DoubleSide })); ring.rotation.x = -Math.PI / 2; ring.position.y = -0.002; scene.add(ring);
    const mannequin = new THREE.Group(), garment = new THREE.Group(), guides = new THREE.Group(), seams = new THREE.Group(); const motionBody = new THREE.Group(); motionBody.name = 'Mannequin in motion'; scene.add(mannequin, garment, guides, seams, motionBody);
    const pinGeometry = new THREE.BufferGeometry(); pinGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(150000), 3)); pinGeometry.setDrawRange(0, 0);
    const pins = new THREE.Points(pinGeometry, new THREE.PointsMaterial({ color: '#d42b3a', size: 0.012, depthTest: false })); pins.frustumCulled = false; pins.renderOrder = 20; scene.add(pins);
    // NEW: the focus frame stays visible even when two selected cloth layers overlap.
    const selection = new THREE.Box3Helper(new THREE.Box3(), '#e0b400'); selection.visible = false; selection.renderOrder = 30;
    const selectionMaterial = selection.material as THREE.LineBasicMaterial; selectionMaterial.depthTest = false; selectionMaterial.transparent = true; selectionMaterial.opacity = 0.8; scene.add(selection);
    const runtime: Runtime = { scene, renderer, camera, controls, mannequin, garment, guides, seams, meshes: [], state: null, nedo: null, collider: null, startupCloth: 'waiting', geometry: null, bodyArrangement: null, bodyShapeKey: '', seamLines: null, pins, selection, selectedPieceId: callbacks.current.selectedPieceId, focusPending: () => {}, invalidate: () => {}, refresh: () => {}, key, motionBody, playback: null, assets: null, renderBody: null,
      look: { finish: callbacks.current.appearance.skin.finish, color: callbacks.current.body.color, brow: browColor(callbacks.current.appearance) }, skin: null, eyeFit: null, eyeTexture: null, lashTexture: null, printTexture: null, headFit: null, hairShape: '', hairTextures: null, hairDrape: null, hairPush: null, hairPushed: false, hairField: new ClothField(), clothTriangles: null, drape: null, compare: null, stretchOn: false, stretchReport: (maxPercent) => setStretchMax(Math.round(maxPercent * 10) / 10) }; runtimeRef.current = runtime;
    // NEW: consume focus only after a real mesh exists and the pane has its final visible dimensions.
    runtime.focusPending = () => {
      const id = pendingFocusRef.current; if (!id) return;
      const piece = callbacks.current.pieces.find((item) => item.id === id);
      if (!piece) { pendingFocusRef.current = null; return; }
      const mesh = runtime.meshes.find((item) => item.userData.pieceId === id);
      const width = container.clientWidth, height = container.clientHeight;
      if (!mesh?.geometry.boundingBox || width <= 0 || height <= 0) return;
      mesh.updateWorldMatrix(true, false); const box = mesh.geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
      if (box.isEmpty()) return;
      const view = computePieceFocusView(piece, { min: box.min.toArray(), max: box.max.toArray() }, width / height, camera.fov);
      camera.aspect = width / height; camera.far = Math.max(30, view.distance * 3); camera.updateProjectionMatrix();
      if (scene.fog instanceof THREE.Fog) { scene.fog.near = view.fogNear; scene.fog.far = view.fogFar; }
      // Cancel accumulated orbit damping before adopting the explicit view.
      const damping = controls.enableDamping; controls.enableDamping = false; controls.update();
      controls.target.fromArray(view.target); camera.position.fromArray(view.position); controls.maxDistance = Math.max(7, view.distance * 1.5); controls.update(); controls.enableDamping = damping;
      pendingFocusRef.current = null; runtime.invalidate();
    };
    const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2(), plane = new THREE.Plane(), intersection = new THREE.Vector3();
    let grabbing = false, grabbedPointer = -1;
    const point = (event: PointerEvent) => { const rect = renderer.domElement.getBoundingClientRect(); pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2); raycaster.setFromCamera(pointer, camera); };
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || !runtime.state) return; point(event);
      const hit = raycaster.intersectObjects(runtime.meshes, false)[0];
      if (!hit) { if (toolRef.current !== 'pan') callbacks.current.onSelectPiece(null); return; }
      if (toolRef.current === 'pan') return;
      const id: unknown = hit.object.userData.pieceId; if (typeof id === 'string') callbacks.current.onSelectPiece(id);
      if (runtime.playback) return; // recorded cloth is replayed, not simulated
      if (toolRef.current === 'pin') { const result = toggleClothPin(runtime.state, hit.point); if (result) callbacks.current.onNotify(result.pinned ? () => t('viewport.pinned') : () => t('viewport.pinReleased')); syncPins(runtime); runtime.invalidate(); return; }
      if (toolRef.current === 'grab') {
        if (!callbacks.current.isSimulating) { callbacks.current.onNotify(() => t('viewport.grabNeedsSimulation')); return; }
        event.preventDefault(); event.stopImmediatePropagation(); controls.enabled = false; grabbing = true; grabbedPointer = event.pointerId;
        renderer.domElement.setPointerCapture(event.pointerId); beginClothGrab(runtime.state, hit.point); plane.setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()), hit.point); runtime.invalidate();
      }
    };
    const move = (event: PointerEvent) => { if (!grabbing || !runtime.state) return; point(event); if (raycaster.ray.intersectPlane(plane, intersection)) { runtime.state.grabTarget = intersection.clone(); wakeClothSimulation(runtime.state); runtime.invalidate(); } };
    const release = () => { if (!grabbing) return; grabbing = false; controls.enabled = true; if (runtime.state) endClothGrab(runtime.state); if (grabbedPointer >= 0 && renderer.domElement.hasPointerCapture(grabbedPointer)) renderer.domElement.releasePointerCapture(grabbedPointer); grabbedPointer = -1; runtime.invalidate(); };
    const contextLost = (event: Event) => {
      event.preventDefault(); callbacks.current.onStopSimulation(); setError(() => () => t('viewport.contextLost'));
      // ONLINE: the drape's own graphics device may be lost with the context (a crash of the browser's GPU
      // process takes both). Between steps no step would report it, so the engine is asked, and a loss is shown as a step shows it.
      const engine = runtime.nedo;
      void engine?.checkDevice().catch((failure: unknown) => {
        if (runtime.nedo !== engine || runtimeRef.current !== runtime) return;
        setEngineMessage(() => () => t('viewport.engineStopped'));
        setEngineFailure(() => failure instanceof Error ? failure.message : () => t('viewport.simulateFailed'));
        runtime.invalidate();
      });
    };
    renderer.domElement.addEventListener('pointerdown', down, true); renderer.domElement.addEventListener('pointermove', move); renderer.domElement.addEventListener('pointerup', release); renderer.domElement.addEventListener('pointercancel', release); renderer.domElement.addEventListener('lostpointercapture', release); renderer.domElement.addEventListener('webglcontextlost', contextLost);
    // NEW: stop CPU/GPU work when idle, hidden or in the 2D-only workspace.
    let viewportHasSize = container.clientWidth > 0 && container.clientHeight > 0;
    let dirty = true, shadowsDirty = true, reportTime = performance.now(), frames = 0;
    let lastRunning = false, reportSimulationTime = 0;
    let measuredState: ClothSimulationState | null = null, playbackReport = 0;
    const scheduler = createViewportFrameScheduler({
      requestFrame: (callback) => requestAnimationFrame(callback), cancelFrame: (id) => cancelAnimationFrame(id),
      canRun: () => !document.hidden && callbacks.current.isVisible !== false && viewportHasSize,
      onFrame: (elapsed, now) => {
        runtime.focusPending();
        const active = callbacks.current, state = runtime.state;
        if (state !== measuredState) { measuredState = state; reportSimulationTime = state?.simTime ?? 0; }
        // NEW: one bounded request may be in flight; GPU work never blocks camera/editor events.
        const engine = runtime.nedo;
        engine?.setRunning(Boolean(engineReadyRef.current && runtime.bodyShapeKey === bodyKeyRef.current && active.isSimulating && state && !state.settled));
        if (active.isSimulating && state && !state.settled && engine) {
          void engine.advance(elapsed, nedoControls(state, active.fabric, active.pieces)).catch((failure: unknown) => {
            if (runtime.nedo !== engine || runtimeRef.current !== runtime) return;
            active.onStopSimulation();
            // NEW (body sizes stage 2): should NeDO refuse to continue a remembered drape, the dress drapes again from the start.
            if (fromMemory.has(engine) && (failure as { status?: number }).status === 422) { drapeFromStart(); return; }
            setEngineMessage(() => () => t('viewport.engineStopped'));
            setEngineFailure(() => failure instanceof Error ? failure.message : () => t('viewport.simulateFailed'));
            runtime.invalidate();
          });
        }
        const playback = runtime.playback;
        if (playback?.playing) {
          const live = playback.live;
          if (live) {
            playback.time = live.clock.advance(playback.time, playableUntil(playback), Math.min(elapsed, 0.1));
          } else {
            playback.time += Math.min(elapsed, 0.1);
            if (playback.time >= shownDuration(playback.clip)) {
              if (playback.loop) playback.time = 0; else { playback.time = shownDuration(playback.clip); playback.playing = false; }
            }
          }
          showPlaybackFrame(runtime);
          if (now - playbackReport >= 100 || !playback.playing) { playbackReport = now; setMotionUi(playbackUi(playback)); }
        }
        const cameraChanged = controls.update();
        if (dirty || cameraChanged) {
          if (shadowsDirty) renderer.shadowMap.needsUpdate = true;
          const startup = runtime.startupCloth !== 'complete' && !runtime.compare && garment.visible;
          const waitingForFabric = startup && runtime.startupCloth !== 'presented';
          const bodyVisible = mannequin.visible, guidesVisible = guides.visible, motionVisible = motionBody.visible;
          if (waitingForFabric) { mannequin.visible = false; guides.visible = false; motionBody.visible = false; }
          try { renderer.render(scene, camera); } finally {
            mannequin.visible = bodyVisible; guides.visible = guidesVisible; motionBody.visible = motionVisible;
          }
          dirty = false; shadowsDirty = false; frames++;
          // The provisional preview never unlocks the body. Give every fitted panel (including any
          // remembered drape) its own frame before the mannequin is drawn with it.
          if (startup && runtime.startupCloth === 'ready') {
            runtime.startupCloth = 'presented';
            runtime.invalidate(true);
          } else if (startup && runtime.startupCloth === 'presented') runtime.startupCloth = 'complete';
        }
        const running = Boolean(active.isSimulating && state && !state.settled);
        if (now - reportTime >= 500 || running !== lastRunning || !running) {
          const next = { time: state?.simTime ?? 0, speed: (state?.maxVelocity ?? 0) * 1000,
            pins: state?.pinned.reduce((sum, value) => sum + value, 0) ?? 0, settled: state?.settled ?? false, sewn: (state?.sewingFraction ?? 0) >= 0.999,
            fps: running && lastRunning ? Math.round(frames * 1000 / Math.max(1, now - reportTime)) : 0,
            playback: running && lastRunning ? Math.max(0, ((state?.simTime ?? 0) - reportSimulationTime) * 1000 / Math.max(1, now - reportTime)) : 0, remembered: !!runtime.drape?.remembered && !runtime.drape.paused };
          // Status updates cannot keep a sleeping viewport or its expensive signatures alive.
          setStatus((old) => old.time === next.time && old.speed === next.speed && old.pins === next.pins && old.settled === next.settled && old.sewn === next.sewn && old.fps === next.fps && old.playback === next.playback && old.remembered === next.remembered ? old : next);
          reportTime = now; reportSimulationTime = state?.simTime ?? 0; frames = 0; lastRunning = running;
        }
        return running || cameraChanged || Boolean(runtime.playback?.playing);
      },
    });
    runtime.invalidate = (shadows = false) => { dirty = true; shadowsDirty ||= shadows; scheduler.invalidate(); };
    runtime.refresh = () => {
      dirty = true; reportTime = performance.now(); reportSimulationTime = runtime.state?.simTime ?? 0;
      frames = 0; lastRunning = false; scheduler.refresh();
    };
    const changed = () => runtime.invalidate();
    controls.addEventListener('change', changed);
    const visibilityChanged = () => { release(); if (document.hidden) runtime.nedo?.setRunning(false); runtime.refresh(); };
    document.addEventListener('visibilitychange', visibilityChanged);
    // NEW: a closing or reloading tab releases its GPU session; a page kept in the back/forward cache keeps it.
    const pageHidden = (event: PageTransitionEvent) => { if (!event.persisted) { void runtime.nedo?.dispose(true); runtime.nedo = null; } };
    window.addEventListener('pagehide', pageHidden);
    const resize = new ResizeObserver(() => {
      const width = container.clientWidth, height = container.clientHeight;
      viewportHasSize = width > 0 && height > 0;
      // NEW: stop a pending warm-up from starting a step after this pane collapses.
      if (!viewportHasSize) runtime.nedo?.setRunning(false);
      if (viewportHasSize) { camera.aspect = width / height; camera.updateProjectionMatrix(); renderer.setSize(width, height); }
      runtime.refresh();
    });
    resize.observe(container); runtime.invalidate(true);
    return () => {
      scheduler.dispose(); release(); void runtime.nedo?.dispose(); runtime.nedo = null; resize.disconnect(); document.removeEventListener('visibilitychange', visibilityChanged); window.removeEventListener('pagehide', pageHidden); controls.removeEventListener('change', changed); controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', down, true); renderer.domElement.removeEventListener('pointermove', move); renderer.domElement.removeEventListener('pointerup', release); renderer.domElement.removeEventListener('pointercancel', release); renderer.domElement.removeEventListener('lostpointercapture', release); renderer.domElement.removeEventListener('webglcontextlost', contextLost);
      scene.traverse((object) => { if (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) { object.geometry.dispose(); const materials = Array.isArray(object.material) ? object.material : [object.material]; materials.forEach((material) => material.dispose()); } }); runtime.skin?.dispose(); runtime.eyeTexture?.dispose(); runtime.lashTexture?.dispose(); runtime.printTexture?.dispose(); runtime.hairTextures?.strands.dispose(); runtime.hairTextures?.scalp.dispose(); renderer.dispose(); renderer.domElement.remove(); runtimeRef.current = null;
    };
  }, []);
  // NEW (i18n, M2): the canvas's name in the page's language. It is set on the canvas the effect above made, by an effect
  // of its own: a language change runs this one alone, never the one that makes the renderer and the NeDO session.
  const localeCode = currentLocale().code;
  useEffect(() => { runtimeRef.current?.renderer.domElement.setAttribute('aria-label', t('viewport.canvas')); }, [localeCode]);

  // NEW: status and selection renders reuse expensive geometry signatures.
  // UPDATED (trousers): a garment round the legs opens them (garmentOpensLegs); the signature carries it only then.
  const openLegs = garmentOpensLegs(props.pieces);
  const shapeSignature = useMemo(() => bodyGeometryKey(props.body, props.pose, openLegs), [props.body, props.pose, openLegs]);
  bodyKeyRef.current = shapeSignature;
  // NEW (body sizes): choosing another size (or Custom) drapes the dress again on the new body, as a fabric change
  // does, once the cloth has been simulated. Dragging a body slider does not. Declared before the body effect,
  // which closes the session; the cloth rebuild that follows the new body starts the simulation.
  const sizeKey = props.body.model === 'male' ? 'male' : props.body.size ?? 'custom', lastSize = useRef({ size: sizeKey, shape: shapeSignature });
  useEffect(() => {
    const previous = lastSize.current; lastSize.current = { size: sizeKey, shape: shapeSignature };
    if (previous.size === sizeKey || previous.shape === shapeSignature) return;
    const state = runtimeRef.current?.state;
    if (state && (callbacks.current.isSimulating || state.simTime > 0 || runtimeRef.current?.drape?.restart)) restartAfterReset.current = true;
  }, [sizeKey, shapeSignature]);
  useEffect(() => {
    let cancelled = false; const runtime = runtimeRef.current; if (!runtime) return;
    runtime.bodyArrangement = null; runtime.bodyShapeKey = '';
    if (runtime.startupCloth !== 'complete') runtime.startupCloth = 'waiting';
    // NEW: a changed body invalidates the old GPU session before the new mesh finishes loading.
    stopMotion(); callbacks.current.onStopSimulation(); void runtime.nedo?.dispose(); runtime.nedo = null;
    setAvatarStatus(() => () => t('viewport.updatingBody'));
    const timer = window.setTimeout(() => { void loadMannequinAssets().then((assets) => {
      if (cancelled || runtime !== runtimeRef.current) return;
      const geometry = createMannequinGeometry(assets, callbacks.current.body, callbacks.current.pose, { openLegs: garmentOpensLegs(callbacks.current.pieces) });
      const collider = buildBodyCollider(geometry, callbacks.current.body, callbacks.current.pose);
      disposeGroup(runtime.mannequin); runtime.geometry = geometry; runtime.collider = collider;
      // NEW (appearance): the drawn body is the display copy with UVs; the physics geometry is kept for the collider, NeDO and the rig.
      runtime.mannequin.name = callbacks.current.body.model === 'male' ? 'MakeHuman_CC0_male_mannequin' : 'MakeHuman_CC0_female_mannequin';
      const displayAssets = assetsForBody(assets, callbacks.current.body.model);
      const renderBody = createRenderBody(geometry, displayAssets); runtime.assets = displayAssets; runtime.renderBody = renderBody;
      // NEW: cache anatomical placement data once for each completed body geometry.
      runtime.bodyArrangement = createBodyArrangementContext(geometry); runtime.bodyShapeKey = shapeSignature;
      const material = createBodyMaterial(runtime.look, runtime.skin);
      const mesh = new THREE.Mesh(renderBody, material); mesh.name = bodyMeshName(runtime); mesh.castShadow = true; mesh.receiveShadow = true; runtime.mannequin.add(mesh); runtime.mannequin.visible = callbacks.current.showMannequin;
      runtime.invalidate(true); callbacks.current.onStopSimulation(); setAvatarStatus(''); setBodyRevision((value) => value + 1);
      callbacks.current.onBodyArrangementReady?.(runtime.bodyArrangement, shapeSignature);
    }).catch((failure: unknown) => { if (!cancelled) { setAvatarStatus(''); setError(() => failure instanceof Error ? failure.message : () => t('viewport.mannequinFailed')); } }); }, runtime.geometry ? 150 : 0);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [shapeSignature]);

  // NEW: only finished sewing geometry affects draping; outside cutting allowances retain the mesh.
  const patternPhysicsSignature = useMemo(() => JSON.stringify(props.pieces.map(({ layoutOffsetMm: _layout, name: _name, color: _color, seamAllowanceMm: _width, seamAllowanceMode: _mode, seamAllowanceOverridesMm: _overrides, points: _points, holes: _holes, notches: _notches, bodyAlignment: _bodyAlignment, grainDeg: _grain, printOffsetMm: _printOffset, printFace: _printFace, ...physics }, index) => {
    const outlines = getPatternOutlines(props.pieces[index]);
    // NEW (holes): the stitched holes shape the cloth like the stitched outline does.
    return { ...physics, points: outlines.stitch, holes: outlines.stitchHoles, stitchEdges: outlines.stitchEdges };
  })), [props.pieces]);
  useEffect(() => {
    const runtime = runtimeRef.current; if (!runtime) return;
    if (!runtime.collider || !runtime.bodyArrangement || runtime.bodyShapeKey !== shapeSignature) {
      if (runtime.geometry) return;
      // Draw the saved arrangement before downloading and fitting the body. The temporary meshes
      // are display-only: simulation, pins, drape memory and export wait for prepareCloth below.
      disposeGroup(runtime.garment); runtime.meshes = [];
      try {
        const preview = createClothSimulationState(props.pieces, props.seamLinks, props.fabric, CLOTH_GRID_MM.preview,
          { bodyHeightCm: props.body.measurements.heightCm, quality: 'preview' });
        for (const meta of preview.pieceMetas) {
          const mesh = createClothMesh(preview, meta, null, props.fabric);
          mesh.geometry.computeBoundingBox(); runtime.garment.add(mesh); runtime.meshes.push(mesh);
          applyClothShading(runtime, mesh, props.fabric);
        }
        updatePrintUvs(runtime, props.pieces, props.fabric); syncSelection(runtime);
      } catch (failure: unknown) {
        disposeGroup(runtime.garment); runtime.meshes = []; syncSelection(runtime);
        setError(() => failure instanceof Error ? failure.message : () => t('viewport.meshFailed'));
      }
      runtime.invalidate(true);
      return;
    }
    // NEW (multi-pattern): a pending re-drape belongs to the pattern it was asked for, not to the tab switched to.
    const switched = builtDocument.current !== props.documentKey; builtDocument.current = props.documentKey;
    const restartRequested = !switched && (restartAfterReset.current || !!runtime.drape?.restart); restartAfterReset.current = false;
    stopMotion();
    // NEW (multi-pattern): the cloth being replaced is kept if it was draped live from its own scene and is sewn. Continuing it
    // later moves sewn points together (sceneFromDrape), which on an open seam would pull it across its gap.
    { const old = runtime.state, live = runtime.drape;
      if (old && live && old.simTime > 0 && old.sewingFraction >= 0.999 && !live.changed && !live.remembered)
        void pausedDrapes.remember({ key: live.key, positions: old.positions, simTime: old.simTime, settled: old.settled, size: callbacks.current.body.size ?? 'custom' }).catch(() => undefined); }
    callbacks.current.onStopSimulation(); void runtime.nedo?.dispose(); runtime.nedo = null; runtime.drape = null; disposeGroup(runtime.garment); disposeGroup(runtime.seams); runtime.meshes = []; runtime.seamLines = null;
    const skipMemory = skipMemoryRef.current; skipMemoryRef.current = false;
    if (runtime.startupCloth !== 'complete') runtime.startupCloth = 'waiting';
    const finishStartupCloth = () => {
      if (runtime.startupCloth !== 'waiting') return;
      runtime.startupCloth = 'ready';
      runtime.invalidate(true);
    };
    try {
      if (!runtime.geometry) throw new Error('The mannequin is not ready for NeDO.');
      // UPDATED (body sizes stage 2): the cloth and its scene are built by prepareCloth, which Drape sizes… uses too.
      const prepared = prepareCloth({ pieces: props.pieces, seamLinks: props.seamLinks, fabric: props.fabric, settings: props.settings,
        heightCm: props.body.measurements.heightCm, collider: runtime.collider, geometry: runtime.geometry });
      const state = prepared.state;
      runtime.state = state;
      setPreparedPieceCount(prepared.separatedPieceIds.length);
      const drape: LiveDrape = { key: prepared.key, controls: JSON.stringify(nedoControls(state, props.fabric, props.pieces)), changed: false, stored: false, remembered: null, restart: restartRequested, paused: false };
      runtime.drape = drape;
      let assemblyWarningShown = false;
      // UPDATED (body sizes stage 2): one engine drapes from the arrangement; another continues a remembered drape.
      const connect = (scene: NedoScene, remembered: RememberedDrape | null, paused = false): NedoClient => {
        const engine = new NedoClient(scene, {
          onStatus: (message) => { if (runtime.nedo === engine && runtimeRef.current === runtime) setEngineMessage(message); },
          onFrame: (frame, submittedControls) => {
            if (runtime.nedo !== engine || runtimeRef.current !== runtime || runtime.state !== state) return;
            if (submittedControls) {
              const sent = JSON.stringify(submittedControls);
              if (sent !== JSON.stringify(nedoControls(state, callbacks.current.fabric, callbacks.current.pieces))) frame.settled = false;
              if (sent !== drape.controls) drape.changed = true;
            }
            applyNedoFrame(state, frame);
            // The simulated time of a remembered drape carries on.
            if (remembered) state.simTime += remembered.simTime;
            drape.remembered = null;
            syncCloth(runtime); runtime.invalidate(true);
            // ONLINE (Stage 4): the drape restored at the end of a walk that is already playing stays behind the walk shown.
            if (runtime.playback) showPlaybackFrame(runtime);
            if (frame.assemblyTimedOut && !assemblyWarningShown) {
              assemblyWarningShown = true;
              // UPDATED (body sizes): on a chart size, the likeliest reason is a dress too small for that body.
              const size = callbacks.current.body.size, gap = frame.seamGapMm;
              callbacks.current.onNotify(() => t('viewport.seamsOpen', { gap: gap !== undefined ? t('viewport.seamsOpenGap', { gap: gap.toFixed(1) }) : '', size: size ? t('viewport.seamsOpenSize', { size }) : '' }));
            }
            // NEW (body sizes stage 2): a drape that settles sewn, from its own scene, is remembered under that scene's key.
            // UPDATED (multi-pattern): a paused drape of this page that goes on to settle is remembered too.
            if (frame.settled && (!remembered || paused) && !drape.changed && !drape.stored && state.sewingFraction >= 0.999) {
              drape.stored = true;
              void drapeMemory.remember({ key: drape.key, positions: state.positions, simTime: state.simTime, settled: true, size: callbacks.current.body.size ?? 'custom' }).catch(() => undefined);
            }
            if (frame.settled && callbacks.current.settings.autoPause && state.grabVertex < 0) callbacks.current.onStopSimulation();
          },
        });
        if (remembered) fromMemory.add(engine);
        return engine;
      };
      const engine = connect(prepared.scene, null);
      runtime.nedo = engine; if (engineAvailable) setEngineFailure(null);
      runtime.pins.geometry.dispose();
      runtime.pins.geometry = new THREE.BufferGeometry();
      runtime.pins.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(state.vertexCount * 3), 3).setUsage(THREE.DynamicDrawUsage));
      runtime.pins.geometry.setDrawRange(0, 0);
      state.pieceMetas.forEach((meta) => {
        const mesh = createClothMesh(state, meta, runtime.collider, props.fabric); runtime.garment.add(mesh); runtime.meshes.push(mesh);
      });
      setStretchShown(runtime);
      if (state.stitchPairs.length) { const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(state.stitchPairs.length * 6), 3).setUsage(THREE.DynamicDrawUsage)); runtime.seamLines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: '#8e81b6', transparent: true, opacity: 0.5 })); runtime.seamLines.frustumCulled = false; runtime.seams.add(runtime.seamLines); }
      syncCloth(runtime); runtime.invalidate(true); callbacks.current.onStatsUpdate?.(statistics(state)); setStatus((old) => ({ ...old, time: 0, settled: false, sewn: false })); setError(null);
      // NEW: retain selected shading when geometry is explicitly rebuilt.
      runtime.meshes.forEach((mesh) => applyClothShading(runtime, mesh, callbacks.current.fabric));
      // NEW (prints): print coordinates, and which pieces face the body when worn (for the pattern table).
      updatePrintUvs(runtime, callbacks.current.pieces, callbacks.current.fabric);
      callbacks.current.onPrintFacesChange?.(Object.fromEntries(runtime.meshes.map((mesh) => [mesh.userData.pieceId as string, resolvePrintMirror('auto', mesh.userData.printWinding, mesh.userData.printFlipped)])));
      // UPDATED (body sizes stage 2): a remembered drape of this exact scene is shown at once. Otherwise a pending
      // restart (after a size or fabric change) drapes the cloth. A rebuild that is already outdated has handed its restart to the next one.
      const showRemembered = (found: RememberedDrape, paused = false) => {
        state.positions.set(found.positions);
        state.simTime = found.simTime; state.settled = found.settled; state.sewingFraction = 1; state.maxVelocity = 0;
        drape.remembered = found; drape.paused = paused; drape.stored = !paused; drape.restart = false;
        const unused = runtime.nedo; runtime.nedo = connect(sceneFromDrape(prepared.scene, found.positions), found, paused); void unused?.dispose();
        syncCloth(runtime); runtime.invalidate(true); runtime.refresh();
      };
      const current = () => runtime.state === state && runtimeRef.current === runtime && runtime.bodyShapeKey === shapeSignature
        && bodyKeyRef.current === shapeSignature && callbacks.current.documentKey === props.documentKey;
      const restart = () => { if (!drape.restart) return; drape.restart = false; callbacks.current.onStartSimulation?.(); };
      if (skipMemory) { restart(); finishStartupCloth(); }
      // UPDATED (multi-pattern): this page's paused drapes first, then the browser's remembered ones.
      else void pausedDrapes.find(prepared.key).then(async (paused) => paused ? { found: paused, paused: true } : { found: await drapeMemory.find(prepared.key), paused: false }).then(({ found, paused }) => {
        if (!current()) return;
        if (found && found.positions.length === state.positions.length && state.simTime === 0 && !callbacks.current.isSimulating) showRemembered(found, paused);
        else restart();
        finishStartupCloth();
      }, () => { if (current()) { restart(); finishStartupCloth(); } });
    } catch (failure: unknown) { restartAfterReset.current = false; void runtime.nedo?.dispose(); runtime.nedo = null; runtime.state = null; restStaticHair(runtime); setPreparedPieceCount(0); runtime.invalidate(true); setError(() => failure instanceof Error ? failure.message : () => t('viewport.meshFailed')); finishStartupCloth(); }
  }, [patternPhysicsSignature, props.seamLinks, props.settings.quality, bodyRevision, resetRevision, props.documentKey]);

  useEffect(() => {
    const runtime = runtimeRef.current; if (!runtime) return;
    runtime.selectedPieceId = props.selectedPieceId; syncSelection(runtime);
    // NEW: renaming a panel updates exported object metadata without resetting the live drape.
    runtime.state?.pieceMetas.forEach((meta) => { const piece = props.pieces.find((item) => item.id === meta.pieceId); if (piece) meta.pieceName = piece.name; });
    runtime.meshes.forEach((mesh) => { const piece = props.pieces.find((item) => item.id === mesh.userData.pieceId); if (piece) mesh.name = piece.name; const material = mesh.material as THREE.MeshPhysicalMaterial; applyClothShading(runtime, mesh, props.fabric); material.emissive.set(mesh.userData.pieceId === props.selectedPieceId ? '#173a2b' : '#000000'); material.emissiveIntensity = 0.12; applyFabricLook(material, props.fabric); });
    updatePrintUvs(runtime, props.pieces, props.fabric);
    if (runtime.state && runtime.state.materialSignature !== `${props.fabric.weightGsm}:${props.fabric.drapeStiffness}`) {
      runtime.state.materialSignature = `${props.fabric.weightGsm}:${props.fabric.drapeStiffness}`;
      wakeClothSimulation(runtime.state);
    }
    runtime.invalidate();
  }, [props.fabric, props.selectedPieceId, bodyRevision, resetRevision, props.pieces]);
  // NEW (prints): the tile is drawn (or your image loaded) when the print's look changes; repeat, angle and
  // offset only move it (above). Neither touches the cloth, NeDO or the drape.
  const printKey = printTileKey(props.fabric.print), [printImagesRevision, setPrintImagesRevision] = useState(0);
  useEffect(() => { const changed = () => setPrintImagesRevision((value) => value + 1); printImageEvents.addEventListener('change', changed); return () => printImageEvents.removeEventListener('change', changed); }, []);
  useEffect(() => {
    const runtime = runtimeRef.current; if (!runtime) return;
    let cancelled = false;
    const reshade = () => { runtime.meshes.forEach((mesh) => applyClothShading(runtime, mesh, callbacks.current.fabric)); updatePrintUvs(runtime, callbacks.current.pieces, callbacks.current.fabric); runtime.invalidate(); };
    const print = props.fabric.print;
    if (!hasPrint(print)) { runtime.printTexture?.dispose(); runtime.printTexture = null; reshade(); return; }
    void getPrintTile(print).then(({ canvas, missingImage }) => {
      if (cancelled || runtimeRef.current !== runtime) return;
      runtime.printTexture?.dispose(); runtime.printTexture = createPrintTexture(canvas, runtime.renderer.capabilities.getMaxAnisotropy()); reshade();
      if (missingImage) callbacks.current.onNotify(() => t('viewport.printImageMissing'));
    }).catch((failure: unknown) => { if (!cancelled) callbacks.current.onNotify(failure instanceof Error ? failure.message : () => t('viewport.printFailed')); });
    return () => { cancelled = true; };
  }, [printKey, printImagesRevision]);
  useEffect(() => { const runtime = runtimeRef.current; if (runtime?.state) { runtime.state.windStrength = props.settings.windStrength; wakeClothSimulation(runtime.state); runtime.invalidate(); } }, [props.settings.windStrength]);
  useEffect(() => { const runtime = runtimeRef.current; if (!runtime) return; runtime.mannequin.visible = props.showMannequin && !runtime.playback; runtime.motionBody.visible = props.showMannequin; runtime.seams.visible = props.showSeams; syncSeams(runtime); runtime.invalidate(true); }, [props.showMannequin, props.showSeams, bodyRevision]);
  // UPDATED (appearance step 2): Surface colour and the Mannequin/Skin finish replace the body's material
  // live, on the static and the walking body. Geometry, collider and drape are untouched.
  const brow = browColor(props.appearance);
  useEffect(() => {
    const runtime = runtimeRef.current; if (!runtime) return;
    let cancelled = false;
    const look: BodyLook = { finish: props.appearance.skin.finish, color: props.body.color, brow };
    const apply = () => {
      runtime.look = look;
      if (look.finish === 'skin') runtime.skin?.update(look);
      for (const group of [runtime.mannequin, runtime.motionBody]) group.traverse((object) => {
        if (!(object instanceof THREE.Mesh) || object.name !== bodyMeshName(runtime)) return;
        const old = object.material as THREE.Material; object.material = createBodyMaterial(look, runtime.skin); old.dispose();
      });
      runtime.invalidate(true);
    };
    const file = runtime.assets?.masksFile;
    if (look.finish === 'skin' && !runtime.skin && file) {
      void loadBodyMasks(file).then((masks) => { if (cancelled || runtimeRef.current !== runtime) return; runtime.skin ??= new SkinTextures(masks); apply(); })
        .catch((failure: unknown) => { if (!cancelled) callbacks.current.onNotify(failure instanceof Error ? failure.message : () => t('viewport.skinFailed')); });
    } else apply();
    return () => { cancelled = true; };
  }, [props.appearance.skin.finish, props.body.color, brow, bodyRevision]);
  // NEW (appearance step 3): eye style, iris colour and lid opening. Display meshes only: the physics body,
  // NeDO and the drape never see them.
  const eyes = props.appearance.eyes;
  useEffect(() => {
    const runtime = runtimeRef.current; if (!runtime) return;
    try {
      applyEyes(runtime, eyes);
      if (runtime.playback) rebuildPlaybackBody(runtime);
    } catch (failure: unknown) { callbacks.current.onNotify(failure instanceof Error ? failure.message : () => t('viewport.eyesFailed')); }
    runtime.invalidate(true);
  }, [eyes.style, eyes.iris, eyes.openness, bodyRevision]);
  // NEW (appearance step 5): hair. Display meshes only: the physics body, NeDO and the drape never see them.
  const hair = props.appearance.hair;
  useEffect(() => {
    const runtime = runtimeRef.current; if (!runtime) return;
    const shape = runtime.hairShape;
    try {
      applyHair(runtime, hair);
      if (runtime.playback) {
        // A colour change recolours the walking body's hair too; a new shape rebuilds the walking body.
        if (shape === runtime.hairShape) recolourHair(runtime.playback.body.meshes.filter((mesh) => mesh.userData.hairPart), hair.color);
        else rebuildPlaybackBody(runtime);
      }
    } catch (failure: unknown) { callbacks.current.onNotify(failure instanceof Error ? failure.message : () => t('viewport.hairFailed')); }
    runtime.invalidate(true);
  }, [hair.style, hair.color, hair.length, hair.volume, hair.part, hair.fringe, bodyRevision]);
  useEffect(() => {
    const runtime = runtimeRef.current; if (!runtime) return; disposeGroup(runtime.guides);
    runtime.invalidate();
    if (!props.body.showMeasurements || !props.showMannequin || !runtime.geometry) return;
    runtime.guides.visible = !runtime.playback;
    for (const guide of getBodyMeasurementGuides(runtime.geometry)) { const geometry = new THREE.BufferGeometry().setFromPoints(guide.points); const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color: guide.color, depthTest: false, transparent: true, opacity: 0.85 })); line.renderOrder = 5; runtime.guides.add(line); }
  }, [props.body.showMeasurements, props.showMannequin, bodyRevision]);
  useEffect(() => { const controls = runtimeRef.current?.controls; if (controls) controls.mouseButtons.LEFT = tool === 'pan' ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE; }, [tool]);
  useEffect(() => {
    const runtime = runtimeRef.current; if (!runtime) return;
    if (props.isSimulating && (runtime.playback || motionUi.phase === 'recording')) stopMotion();
    const bodyReady = !!runtime.bodyArrangement && runtime.bodyShapeKey === shapeSignature;
    // NEW: keyboard shortcuts obey the same readiness gate as the Simulate button.
    const ready = engineAvailable && !engineFailure && !error && bodyReady && !!runtime.state && !!runtime.nedo;
    runtime.nedo?.setRunning(props.isSimulating && ready && props.isVisible !== false && !document.hidden);
    if (props.isSimulating && !ready) callbacks.current.onStopSimulation();
    if (runtime.state && props.isSimulating && ready) wakeClothSimulation(runtime.state);
    runtime.refresh();
  }, [props.isSimulating, engineAvailable, engineFailure, error, shapeSignature]);
  useEffect(() => { const runtime = runtimeRef.current; if (props.isVisible === false) runtime?.nedo?.setRunning(false); runtime?.refresh(); }, [props.isVisible]);
  // NEW (body sizes stage 3): show or hide the stretch map; it follows the cloth from then on (syncCloth).
  useEffect(() => {
    const runtime = runtimeRef.current; if (!runtime) return;
    runtime.stretchOn = stretchMap; setStretchShown(runtime);
    for (const figure of runtime.compare?.figures ?? []) setStretchShown(runtime, figure.meshes);
    if (stretchMap) syncStretch(runtime);
    runtime.invalidate();
  }, [stretchMap]);
  // NEW (body sizes stage 3): Compare sizes replaces the fitting room's body and cloth with the compared sizes. Nothing is
  // simulated; the fitting room comes back as it was when the comparison is left.
  const compareRequest = props.compare ?? null;
  useEffect(() => {
    const runtime = runtimeRef.current; if (!runtime) return;
    const main = (shown: boolean) => {
      const active = callbacks.current;
      runtime.mannequin.visible = shown && active.showMannequin && !runtime.playback; runtime.motionBody.visible = shown && active.showMannequin;
      runtime.garment.visible = shown; runtime.guides.visible = shown; runtime.seams.visible = shown && active.showSeams;
      runtime.pins.visible = shown && runtime.pins.geometry.drawRange.count > 0; runtime.selection.visible = shown && !!runtime.selectedPieceId;
      // The key light's shadow covers four bodies side by side while comparing.
      const reach = shown ? 1.5 : 2.4; runtime.key.shadow.camera.left = -reach; runtime.key.shadow.camera.right = reach; runtime.key.shadow.camera.updateProjectionMatrix();
    };
    if (!compareRequest) {
      // The shadows are drawn again: the compared bodies' shadows would otherwise stay on the floor.
      if (runtime.compare) { disposeCompare(runtime.compare); runtime.compare = null; main(true); camera('front'); runtime.invalidate(true); }
      setCompareUi({ phase: 'off' }); return;
    }
    if (runtime.playback || motionUi.phase === 'recording') stopMotion();
    runtime.nedo?.setRunning(false); callbacks.current.onStopSimulation();
    setCompareUi({ phase: 'loading', labels: compareRequest.figures.map((figure) => figure.label) });
    const abort = new AbortController();
    // The cards follow their bodies as the camera moves or the view is resized.
    let frame = 0;
    const follow = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => setAnchors(compareAnchors(runtime))); };
    runtime.controls.addEventListener('change', follow); window.addEventListener('resize', follow);
    void (async () => {
      try {
        const sources = await findDrapes(compareRequest.figures, { memory: compareRequest.memory, signal: abort.signal, assets: runtime.assets ?? undefined });
        if (!sources || abort.signal.aborted) return;
        // NEW (multi-pattern): each figure wears its own print: one texture per distinct print; the fitting room's own is reused.
        const textures = new Map<string, THREE.Texture | null>(), made: THREE.Texture[] = [];
        for (const source of sources) {
          const print = source.job.fabric.print, key = printTileKey(print);
          if (!hasPrint(print) || textures.has(key)) continue;
          if (runtime.printTexture && key === printTileKey(callbacks.current.fabric.print)) { textures.set(key, runtime.printTexture); continue; }
          const tile = await getPrintTile(print).catch(() => null);
          const texture = tile ? createPrintTexture(tile.canvas, runtime.renderer.capabilities.getMaxAnisotropy()) : null;
          if (texture) made.push(texture);
          textures.set(key, texture);
        }
        if (abort.signal.aborted) { disposeFigures(sources); for (const texture of made) texture.dispose(); return; }
        // A pattern's card names its fabric, and its quality when the figures were draped at different qualities.
        const qualities = new Set(sources.map((source) => source.job.settings.quality));
        const detail = (source: Figure): Text | undefined => {
          if (compareRequest.kind !== 'patterns') return undefined;
          const fabric = source.job.fabric.name, quality = QUALITY_NAMES[source.job.settings.quality];
          return qualities.size > 1 ? () => t('viewport.cardDetail', { fabric, quality: t(quality) }) : fabric;
        };
        const built = sources.map((source, index) => buildCompareFigure(runtime, source, index, sources.length, textures.get(printTileKey(source.job.fabric.print)) ?? null, detail(source)));
        const turn = runtime.compare?.turn ?? 'front';
        if (runtime.compare) disposeCompare(runtime.compare);
        const group = new THREE.Group(); group.name = compareRequest.kind === 'sizes' ? 'Compare sizes' : 'Fit patterns';
        for (const { figure } of built) group.add(figure.group);
        runtime.scene.add(group); main(false);
        runtime.compare = { group, figures: built.map(({ figure }) => figure), heightCm: Math.max(...sources.map((source) => source.body.measurements.heightCm)), turn, textures: made };
        frameCompare(runtime, turn); setAnchors(compareAnchors(runtime));
        setCompareUi({ phase: 'ready', cards: built.map(({ card }) => card) });
      } catch (failure: unknown) {
        if (!abort.signal.aborted) setCompareUi({ phase: 'failed', message: failure instanceof Error ? failure.message : compareRequest.kind === 'sizes' ? () => t('viewport.sizesFailed') : () => t('viewport.patternsFailed') });
      }
    })();
    return () => { abort.abort(); cancelAnimationFrame(frame); runtime.controls.removeEventListener('change', follow); window.removeEventListener('resize', follow); };
  }, [compareRequest]);
  // Leaving the 3D view's component also takes the compared bodies away.
  useEffect(() => () => { const runtime = runtimeRef.current; if (runtime?.compare) { disposeCompare(runtime.compare); runtime.compare = null; } }, []);
  // NEW: rerunning Find works without changing project data; the next frame uses the rebuilt mesh.
  useEffect(() => { pendingFocusRef.current = props.focusRequest?.pieceId ?? null; runtimeRef.current?.invalidate(); }, [props.focusRequest]);
  useEffect(() => { if (props.settings.autoPause && props.isSimulating && runtimeRef.current?.state?.settled) props.onStopSimulation(); }, [props.settings.autoPause, props.isSimulating]);
  const camera = (preset: 'home' | 'front' | 'side' | 'back') => {
    pendingFocusRef.current = null;
    const runtime = runtimeRef.current; if (!runtime) return; const height = props.body.measurements.heightCm / 100;
    // NEW (body sizes stage 3): while comparing, Front, Side and Back turn every body the same way.
    if (runtime.compare) { frameCompare(runtime, preset === 'home' ? 'front' : preset, preset === 'home'); return; }
    if (runtime.scene.fog instanceof THREE.Fog) { runtime.scene.fog.near = 5; runtime.scene.fog.far = 12; }
    runtime.camera.far = 30; runtime.camera.updateProjectionMatrix(); runtime.controls.maxDistance = 7;
    runtime.controls.target.set(0, height * 0.53, 0); const distance = height * 1.9;
    runtime.camera.position.set(preset === 'side' ? distance : preset === 'home' ? 0.7 : 0, height * 0.64, preset === 'side' ? 0 : preset === 'back' ? -distance : distance);
    // NEW: during playback the view frames the body where it has walked to; leaving playback returns it to the start.
    const playback = runtime.playback;
    if (playback) {
      playback.cameraShift.set(playback.anchor.x - playback.start.x, 0, playback.anchor.z - playback.start.z);
      runtime.camera.position.add(playback.cameraShift); runtime.controls.target.add(playback.cameraShift);
    }
    runtime.controls.update(); runtime.invalidate();
  };
  const selectedPiece = props.pieces.find((piece) => piece.id === props.selectedPieceId);
  const comparing = !!compareRequest;
  const label = motionUi.phase === 'recording' ? (motionUi.cancelling ? t('viewport.cancellingRecording') : t('viewport.recordingProgress', { motion: textOf(motionUi.label), percent: Math.round(motionUi.progress * 100) }))
    : motionUi.phase === 'playback' ? (motionUi.recording !== null ? t('viewport.playbackRecording', { motion: textOf(motionUi.label), percent: Math.round(motionUi.recording * 100) }) : t('viewport.playbackRecorded', { motion: textOf(motionUi.label) }))
    : status.settled ? t(status.remembered ? 'viewport.settledRemembered' : 'viewport.settled') : props.isSimulating ? t('viewport.simulating') : status.time > 0 ? t(status.remembered ? 'viewport.pausedRemembered' : 'viewport.paused') : t('viewport.readyToDrape');
  const drapeState: DrapeState = engineFailure || error ? 'unavailable' : !engineAvailable || avatarStatus ? 'loading' : props.isSimulating ? 'running' : status.settled ? 'settled' : status.time > 0 ? 'paused' : 'ready';
  useEffect(() => { callbacks.current.onDrapeStateChange?.(drapeState); }, [drapeState]);
  useEffect(() => { callbacks.current.onEngineNote?.(engineAvailable && !engineFailure ? engineMessage : ''); }, [engineAvailable, engineFailure, engineMessage]);
  // NEW: why the motion cannot be recorded yet, if it cannot.
  const motionBlocker = !engineAvailable || engineFailure || error || avatarStatus ? t('viewport.walkNeedsEngine')
    : !motionAvailable ? t('viewport.walkEngineOld')
    : !legReliefAvailable && garmentOpensLegs(props.pieces) ? t('viewport.walkEngineOldTrousers')
    : props.isSimulating ? t('viewport.walkWhileSimulating')
    : status.time <= 0 ? t('viewport.walkNeedsDrape')
    : !status.sewn ? t('viewport.walkNeedsSeams')
    : status.pins > 0 ? t('viewport.walkPinned') : null;
  // NEW (i18n, M2/M3, AC-7, R9): the selected piece's caption, where centred it would cover a button of the tool strip (a
  // longer wording, a narrow view), stands in the room right of the strip instead; the piece's name ends in its ellipsis.
  const captionRef = useRef<HTMLDivElement>(null);
  const captionStyle = useAside(captionRef, '.tool-strip button', 'right', false, [comparing, motionUi.phase, selectedPiece?.name, localeCode, !!props.onFocusPiece, !!props.onArrangePiece]);
  return <section className="fitting-view" aria-label={t('viewport.region')}>
    <div ref={containerRef} className="three-canvas-container"/>
    {!comparing && motionUi.phase !== 'playback' && <div className="tool-strip" role="group" aria-label={t('viewport.toolStrip')}>{([{ id: 'orbit', icon: Rotate3d, nameKey: 'viewport.toolOrbit', titleKey: 'viewport.toolOrbitTitle' }, { id: 'pan', icon: Move, nameKey: 'viewport.toolPan', titleKey: 'viewport.toolPanTitle' }, { id: 'grab', icon: Grab, nameKey: 'viewport.toolGrab', titleKey: 'viewport.toolGrabTitle' }, { id: 'pin', icon: Pin, nameKey: 'viewport.toolPin', titleKey: 'viewport.toolPinTitle' }] as const).map(({ id, icon: Icon, nameKey, titleKey }) => <button key={id} type="button" className={tool === id ? 'active' : ''} title={t(titleKey)} aria-label={t(titleKey)} aria-pressed={tool === id} onClick={() => setTool(id)}><Icon size={15}/><span>{t(nameKey)}</span></button>)}</div>}
    <div className="camera-controls"><button className="icon-button" onClick={() => camera('home')} title={t('viewport.resetCamera')}><Home size={16}/></button><button className="camera-word" onClick={() => camera('front')}>{t('viewport.front')}</button><button className="camera-word" onClick={() => camera('side')}>{t('viewport.side')}</button><button className="camera-word" onClick={() => camera('back')}>{t('viewport.back')}</button></div>
    {/* UPDATED (i18n, M2/M3, AC-7, R9): the caption with captionRef and captionStyle (above). */}
    {!comparing && selectedPiece && <div className="selected-piece-caption" ref={captionRef} style={captionStyle} aria-label={t('viewport.selectedPiece')}><span title={selectedPiece.name}>{selectedPiece.name}</span>{props.onFocusPiece && <button type="button" onClick={() => props.onFocusPiece?.(selectedPiece.id)}>{t('viewport.find')}</button>}{props.onArrangePiece && <button type="button" onClick={() => props.onArrangePiece?.(selectedPiece.id)}>{t('viewport.arrange')}</button>}</div>}
    {avatarStatus && <div className={`viewport-message${bodyRevision === 0 ? ' initial-body-message' : ''}`}>{textOf(avatarStatus)}</div>}
    {error && <div className="viewport-error" role="alert">{textOf(error)}</div>}
    {comparing ? <CompareOverlay measurementSystem={props.measurementSystem ?? 'metric'} ui={compareUi} anchors={anchors} kind={compareRequest?.kind ?? 'sizes'} ids={compareRequest?.figures.map((figure) => figure.id) ?? []} lineup={props.lineup ?? null} stretchMap={stretchMap} onStretchMap={() => setStretchMap((value) => !value)}
      onChange={(sizes) => props.onCompareChange?.(sizes)} onDrapeMissing={(ids) => props.onDrapeMissing?.(ids)} onEdit={props.onEditFigure}/> : <>
    {/* The dock: the state of the drape and of the engine above, the actions below. */}
    <div className="room-dock">
      {tool === 'pin' && <div className="cloth-hint">{t('viewport.pinHint')}</div>}{tool === 'grab' && <div className="cloth-hint">{t('viewport.grabHint')}</div>}
      <div className="dock-status">
    <div className="simulation-readout" data-testid="simulation-status"><span className={`status-dot ${props.isSimulating ? 'running' : ''}`}/>{label}{motionUi.phase === 'playback' && motionUi.recording !== null ? <small>{t('viewport.liveNote')}</small>
      : motionUi.phase === 'playback' ? <small title={t('viewport.seamGapTitle')}>{t('viewport.seamGap', { gap: motionUi.seamGapMm.toFixed(1) })}</small>
      : motionUi.phase === 'recording' ? <small>{t('viewport.recordingNote')}</small>
      : props.isSimulating || status.time > 0 ? <small title={t('viewport.speedTitle')}>{t('viewport.readout', { time: status.time.toFixed(1), fps: status.fps,
        speed: props.isSimulating ? t('viewport.readoutSpeed', { speed: status.playback.toFixed(2) }) : '', velocity: props.isSimulating && status.speed >= 0.1 ? t('viewport.readoutVelocity', { velocity: status.speed.toFixed(1) }) : '',
        pins: status.pins ? t('viewport.readoutPins', { count: status.pins }) : '' })}</small> : status.pins ? <small>{t('viewport.pins', { count: status.pins })}</small> : null}</div>
    {/* Once the engine is ready its name is shown in the status strip (onEngineNote); here it speaks only while it is being checked or when it is not available. */}
    {(!engineAvailable || engineFailure || preparedPieceCount > 0) && <div className={`nedo-engine-status ${engineFailure ? 'unavailable' : ''}`} role="status">
      {(!engineAvailable || engineFailure) && <strong>{textOf(engineMessage)}</strong>}
      {preparedPieceCount > 0 && <small>{t('viewport.piecesMoved', { count: preparedPieceCount })}</small>}
      {engineFailure && <p>{textOf(engineFailure)}</p>}
      {(!engineAvailable || engineFailure) && <button className="button secondary compact" type="button" onClick={() => { reset(); setEngineCheck((value) => value + 1); }}>{t('viewport.checkEngine')}</button>}
    </div>}
      </div>
    {motionUi.phase === 'playback' ? <div className="motion-timeline" role="group" aria-label={t('viewport.playback')}>
      <button className="icon-button" onClick={() => changePlayback((playback) => { if (!playback.playing && playback.time >= shownDuration(playback.clip)) playback.time = 0; playback.playing = !playback.playing; })} title={motionUi.playing ? t('shell.pause') : t('viewport.play')} aria-label={motionUi.playing ? t('shell.pause') : t('viewport.play')}>{motionUi.playing ? <Pause size={16}/> : <Play size={16}/>}</button>
      <input type="range" min={0} max={motionUi.duration} step={1 / 30} value={motionUi.time} aria-label={t('viewport.playbackTime')} onChange={(event) => { const time = Number(event.target.value); changePlayback((playback) => { playback.playing = false; playback.time = playback.live ? Math.min(time, playableUntil(playback)) : time; }); }}/>
      <span className="motion-time">{motionUi.time.toFixed(1)} / {motionUi.duration.toFixed(1)} s</span>
      <button className={`motion-toggle ${motionUi.loop ? 'active' : ''}`} aria-pressed={motionUi.loop} onClick={() => changePlayback((playback) => { playback.loop = !playback.loop; })} title={t('viewport.loopTitle')}>{t('viewport.loop')}</button>
      <button className={`motion-toggle ${motionUi.follow ? 'active' : ''}`} aria-pressed={motionUi.follow} onClick={() => changePlayback((playback) => { playback.follow = !playback.follow; })} title={t('viewport.followTitle')}>{t('viewport.follow')}</button>
      <span className="tool-divider"/>
      <button className="button secondary compact" onClick={leavePlayback} title={motionUi.recording !== null ? t('viewport.backToDrapeStop') : t('viewport.backToDrapeTitle')}>{t('viewport.backToDrape')}</button>
    </div> : <div className="simulation-tools">
      <button className={`button primary ${props.isSimulating ? 'running' : ''}`} onClick={props.onToggleSimulation} disabled={!!avatarStatus || !!error || !engineAvailable || !!engineFailure || motionUi.phase === 'recording'} title={t('viewport.simulateTitle')}>{props.isSimulating ? <Pause size={15}/> : <Play size={15}/>} {props.isSimulating ? t('shell.pause') : status.time > 0 ? t('shell.resume') : t('shell.simulate')}</button>
      <button type="button" className="dock-tool" onClick={resetToArrangement} title={t('viewport.resetTitle')}><RotateCcw size={16}/><span>{t('viewport.reset')}</span></button>
      {props.onAutoAlign && <button type="button" className="dock-tool viewport-auto-align" disabled={!!avatarStatus} onClick={props.onAutoAlign} title={t('viewport.alignTitle')} aria-label={t('viewport.alignLabel')}><Magnet size={16}/><span>{t('viewport.align')}</span></button>}
      {motionUi.phase === 'recording'
        ? <button type="button" className="dock-tool active" onClick={cancelRecording} disabled={motionUi.cancelling} title={t('viewport.cancelRecordingTitle')} aria-label={t('viewport.cancelRecording')}><LoaderCircle size={16} className="motion-spinner"/><span>{t('shell.cancel')}</span></button>
        : <button type="button" className="dock-tool" onClick={recordMotion} disabled={!!motionBlocker} title={motionBlocker ?? t('viewport.walkTitle')} aria-label={t('viewport.walkLabel')}><Footprints size={16}/><span>{t('viewport.walk')}</span></button>}
      <span className="tool-divider"/>
      <button type="button" className="dock-tool" onClick={props.onOpenPrints} title={t('viewport.printsTitle')} aria-label={t('viewport.prints')}><Palette size={16}/><span>{t('viewport.prints')}</span></button>
      <button type="button" className={`dock-tool ${stretchMap ? 'active' : ''}`} aria-pressed={stretchMap} onClick={() => setStretchMap((value) => !value)} title={t('fit.stretchTitle')} aria-label={t('fit.stretch')}><Ruler size={16}/><span>{t('viewport.stretchButton')}</span></button>
    </div>}
    </div>
    </>}
    {stretchMap && <div className={`stretch-legend ${comparing ? 'comparing' : ''}`} role="note" aria-label={t('viewport.legend')} data-testid="stretch-legend">
      <strong>{t('viewport.legendTitle')}</strong>
      <div className="stretch-scale" style={{ background: `linear-gradient(to right, ${STRETCH_STOPS.map((stop) => `${stop.css} ${(stop.percent / STRETCH_STOPS[STRETCH_STOPS.length - 1].percent) * 100}%`).join(', ')})` }}/>
      <div className="stretch-ticks">{STRETCH_STOPS.filter((stop, index) => index === 0 || stop.css !== STRETCH_STOPS[index - 1].css).map((stop) => <span key={stop.percent} style={{ left: `${(stop.percent / STRETCH_STOPS[STRETCH_STOPS.length - 1].percent) * 100}%` }}>{stop.percent === STRETCH_STOPS[STRETCH_STOPS.length - 1].percent ? `${stop.percent}%+` : `${stop.percent}%`}</span>)}</div>
      {!comparing && <small>{status.time > 0 || status.remembered ? t('viewport.mostStretched', { percent: stretchMax.toFixed(1) }) : t('viewport.drapeToSee')}</small>}
    </div>}
  </section>;
});
Viewport3D.displayName = 'Viewport3D';

const signed = (value: number) => `${value >= 0 ? '+' : '−'}${Math.abs(value).toFixed(1)}`;
/** NEW (body sizes stage 3): the size chips and the fit readout of Compare sizes, in the order the bodies stand.
 *  UPDATED (multi-pattern): Fit patterns shows its own bar (FitPatterns.tsx) and the same cards, one per pattern, with Edit. */
function CompareOverlay({ ui, anchors, kind, ids, lineup, stretchMap, onStretchMap, onChange, onDrapeMissing, onEdit, measurementSystem }: {
  measurementSystem: MeasurementSystem;
  ui: CompareUi; anchors: number[]; kind: CompareRequest['kind']; ids: string[]; lineup: LineupControls | null; stretchMap: boolean; onStretchMap: () => void;
  onChange: (sizes: SizeId[] | null) => void; onDrapeMissing: (ids: string[]) => void; onEdit?: (id: string) => void;
}) {
  const sizes = ids as SizeId[], patterns = kind === 'patterns';
  const toggle = (size: SizeId) => {
    const next = sizes.includes(size) ? sizes.filter((item) => item !== size) : [...sizes, size];
    if (next.length) onChange(SIZE_IDS.filter((id) => next.includes(id)));
  };
  const missing = ui.phase === 'ready' ? ui.cards.filter((card) => !card.remembered) : [];
  return <>
    {patterns && lineup ? <FitPatternsBar controls={lineup} stretchMap={stretchMap} onStretchMap={onStretchMap}/> : <div className="compare-bar" role="group" aria-label={t('viewport.compareSizes')}>
      <div className="size-chips">{SIZE_IDS.filter((id) => sizes.includes(id)).map((id) => <button type="button" key={id} className="size-chip selected" aria-pressed={true}
        disabled={sizes.length === 1} title={t('viewport.sizeOut', { size: id })} onClick={() => toggle(id)}>{id}</button>)}</div>
      <select className="compare-size-select" value="" aria-label={t('viewport.sizeAdd', { size: '\u2026' })} disabled={sizes.length >= COMPARE_MAX}
        title={sizes.length >= COMPARE_MAX ? t('viewport.sizesAtMost', { max: COMPARE_MAX }) : t('viewport.sizeAdd', { size: '\u2026' })}
        onChange={(event) => { const size = event.target.value; if (isSizeId(size) && !sizes.includes(size) && sizes.length < COMPARE_MAX) toggle(size); }}>
        <option value="" disabled>+</option>
        {SIZE_IDS.filter((id) => !sizes.includes(id)).map((id) => <option key={id} value={id}>{id}</option>)}
      </select>
      <button type="button" className={`icon-button ${stretchMap ? 'active' : ''}`} aria-pressed={stretchMap} onClick={onStretchMap} title={t('fit.stretchTitle')} aria-label={t('fit.stretch')}><Ruler size={16}/></button>
      <button type="button" className="button secondary compact" onClick={() => onChange(null)}>{t('fit.back')}</button>
    </div>}
    {ui.phase === 'loading' && <div className="viewport-message" role="status">{patterns ? t('viewport.findingPatterns', { names: ui.labels.join(', ') }) : t('viewport.findingSizes', { count: ui.labels.length, sizes: ui.labels.join(', ') })}</div>}
    {ui.phase === 'failed' && <div className="viewport-error" role="alert">{textOf(ui.message)}</div>}
    {ui.phase === 'ready' && <div className="compare-readout" data-testid="compare-readout">
      {ui.cards.map((card, index) => <div key={card.id} className={`compare-card ${card.remembered ? '' : 'missing'} ${patterns ? 'pattern-card' : ''}`} aria-label={patterns ? card.title : t('shell.sizeUpper', { size: card.title })} style={anchors[index] === undefined ? undefined : { left: `${anchors[index]}%` }}>
        <div className="compare-card-title"><strong title={card.title}>{card.title}</strong><small>{!card.remembered ? t('viewport.notDrapedYet') : card.settled ? t('viewport.settledAt', { time: card.simTime.toFixed(1) }) : t('viewport.stoppedAt', { time: card.simTime.toFixed(1) })}</small></div>
        {card.detail && <small className="compare-card-detail">{textOf(card.detail)}</small>}
        {card.remembered && <dl>{card.trouser ? card.trouser.map((reading) => <React.Fragment key={reading.id}><dt>{reading.label}</dt><dd title={measurementSystem === 'imperial' ? reading.imperial.title : reading.title}>{measurementSystem === 'imperial' ? reading.imperial.text : reading.text}</dd></React.Fragment>) : card.ease.map((reading) => <React.Fragment key={reading.id}><dt>{ringName(reading.id)}</dt>
          <dd title={reading.garmentCm === null ? t('viewport.noGirth') : t('viewport.easeTitle', { garment: formatBodyLength(reading.garmentCm, measurementSystem), body: formatBodyLength(reading.bodyCm, measurementSystem), unit: measurementUnit(measurementSystem), bridged: reading.bridged > 0 ? t('viewport.easeBridged', { percent: Math.round(reading.bridged * 100) }) : '' })}>{reading.easeCm === null ? '—' : `${signed(fromCentimetres(reading.easeCm, measurementSystem))} ${measurementUnit(measurementSystem)}${reading.bridged > 0 ? '*' : ''}`}</dd></React.Fragment>)}
          <dt>{t('viewport.stretchRow')}</dt><dd title={patterns ? t('viewport.stretchPattern') : t('viewport.stretchSize')}>{card.stretchMax.toFixed(1)} %</dd></dl>}
        {!card.trouser && card.ease.some((reading) => reading.bridged > 0) && <small className="compare-card-note">{t('viewport.acrossArmholes')}</small>}
        {patterns && onEdit && <button type="button" className="compare-card-edit" title={t('viewport.editTitle', { name: card.title })} onClick={() => onEdit(card.id)}>{t('viewport.edit')}</button>}
      </div>)}
      {missing.length > 0 && <button type="button" className="button primary compact compare-drape" onClick={() => onDrapeMissing(missing.map((card) => card.id))}>{patterns
        ? (missing.length === 1 ? t('viewport.drapeThisPattern') : t('viewport.drapePatterns', { count: missing.length })) : missing.length === 1 ? t('viewport.drapeSize', { size: missing[0].id }) : t('viewport.drapeSizes', { count: missing.length })}</button>}
    </div>}
  </>;
}
