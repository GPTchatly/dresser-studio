// NEW: anatomy-based initial arrangement for imported, copied and reflected garment panels.
// This changes only placement: cutting geometry, logical seam indices and table positions stay intact.
import type * as THREE from 'three';
import type { BodyAlignmentAnchor, LegAnchor, LimbAnchor, PatternPiece, PlacementAnchor, Point2D, SeamLink } from '../types/garment';
import { arrangeLimbPiece, measureArms } from './limbArrangement';
import { arrangeLegPieces, assignLegs, looksLikeLegPiece, measureLegs } from './legArrangement';
import type { LegsGeometry } from './legArrangement';
import type { ArmGeometry, ArmPair } from './limbArrangement';
import { getMannequinMetadata } from '../mannequin/geometry';
import { getPatternOutlines } from './seamAllowance';
import { isHorizontalMirroredPair } from './patternArrangement';
import { chainGeometry, chainPoint, seamParameterMap, seamSpan, toChainFraction } from './notches';
import { seamEdgeIndices } from './sewingTopology';
import { mapPatternPointToInitial3D } from '../physics/clothMesh';
import { measureTrouserBody } from './trouserFit';
import type { TrouserBodyMeasures } from './trouserFit';

export interface BodyArrangementContext {
  readonly heightMm: number;
  readonly neckYmm: number;
  readonly shoulderYmm: number;
  readonly shoulderWidthMm: number;
  readonly waistYmm: number;
  readonly hipsYmm: number;
  readonly bodyCenterXmm: number;
  /** Actual non-arm torso surface samples, in world millimetres. Cached once per mannequin geometry. */
  readonly surfacePositionsMm: Float32Array;
  /** NEW (sleeves): the arms, for pieces placed round a limb. */
  readonly arms?: ArmPair;
  /** NEW (trousers): the legs and lower torso, measured the first time a trouser piece is placed. */
  readonly legs?: () => LegsGeometry | undefined;
  /** NEW (trousers): how far each leg of this body was opened at the hip for trousers, in degrees (0: not opened). */
  readonly legsOpenedDeg?: number;
  /** NEW (trousers): the body's trouser measures (waist to ankle), measured the first time they are asked for. */
  readonly trouserBody?: () => TrouserBodyMeasures;
}
export interface BodyPatternAnalysis {
  kind: 'half' | 'panel';
  symmetric: boolean;
  centerEdges: number[];
  centerXmm: number | null;
  minX: number; maxX: number; minY: number; maxY: number;
  widthMm: number; heightMm: number;
}
export interface BodyArrangementOptions {
  anchor?: PlacementAnchor;
  /**
   * NEW (trousers): Align garment to body: targets shaped like trouser legs (a front and a back at least) are wrapped
   * round the legs instead of being placed as panels at the anchor.
   */
  recogniseLegs?: boolean;
  /** NEW (trousers): refuse, with a message, a panel that would start through the floor. */
  checkFloor?: boolean;
  /** NEW (sleeves): seams and all pieces, so a sleeve can tell its front from what it is sewn to. */
  seams?: SeamLink[];
  /** Explicit targets include manually positioned or wrapped pieces; absent targets preserve those pieces. */
  targetIds?: readonly string[];
  /** A just-created source/copy pair takes precedence over older matching copies. */
  preferredPair?: readonly [string, string];
  clearanceMm?: number;
  centreGapMm?: number;
  layerSpacingMm?: number;
}
export interface BodyArrangementAssignment {
  pieceId: string;
  role: 'left-half' | 'right-half' | 'full-panel';
  anchor: BodyAlignmentAnchor;
  centerEdges: number[];
  pairId?: string;
  layer: number;
  turnedOver: boolean;
  topYmm: number;
  planeZmm: number;
}
export interface BodyArrangementResult { pieces: PatternPiece[]; assignments: BodyArrangementAssignment[] }

const cache = new WeakMap<THREE.BufferGeometry, BodyArrangementContext>();
const WRAPPED_IDS = new Set(['dress-front', 'left-strap', 'right-strap', 'back-bodice', 'left-back-skirt', 'right-back-skirt', 'ts-front', 'ts-back']);
const ANCHORS = new Set<BodyAlignmentAnchor>(['upper-body', 'waist', 'hips']);
const isWrapped = (piece: PatternPiece) => piece.arrangement === 'wrapped' || (piece.arrangement !== 'flat' && WRAPPED_IDS.has(piece.id));
const finite = (value: number, name: string) => { if (!Number.isFinite(value)) throw new Error(`The mannequin has no valid ${name}.`); return value; };
const bounded = (value: number, name: string, maximum = 100) => {
  if (!Number.isFinite(value) || value < 0 || value > maximum) throw new Error(`${name} must be between 0 and ${maximum} mm.`);
  return value;
};

/** NEW: derive attachment levels from the current authored/morphed body, never its hands or fixed import coordinates. */
export function createBodyArrangementContext(geometry: THREE.BufferGeometry): BodyArrangementContext {
  const existing = cache.get(geometry); if (existing) return existing;
  const metadata = getMannequinMetadata(geometry), positions = geometry.getAttribute('position');
  const neck = metadata.landmarks.neck, left = metadata.landmarks['shoulder.L'], right = metadata.landmarks['shoulder.R'];
  if (!neck || !left || !right || !positions) throw new Error('The mannequin is still loading. Try automatic alignment when it is ready.');
  const waistYmm = finite((metadata.rings.get('waistCm')?.y ?? NaN) * 1000, 'waist level');
  const hipsYmm = finite((metadata.rings.get('hipsCm')?.y ?? NaN) * 1000, 'hip level');
  const neckYmm = finite(neck.y * 1000, 'neck level');
  const lowerTorsoYmm = Math.min(metadata.crotch * 1000 - 80, hipsYmm - 100);
  const surface: number[] = [];
  for (let index = 0; index < positions.count; index++) {
    if (metadata.armWeights[index] > 0.45) continue;
    const x = positions.getX(index) * 1000, y = positions.getY(index) * 1000, z = positions.getZ(index) * 1000;
    // Hands, head and feet must not push an ordinary dress panel far away from its torso attachment.
    if (y < lowerTorsoYmm || y > neckYmm + 12 || !Number.isFinite(x + y + z)) continue;
    surface.push(x, y, z);
  }
  if (surface.length < 30) throw new Error('The mannequin torso is not ready for automatic alignment.');
  const context: BodyArrangementContext = {
    heightMm: finite(metadata.height * 1000, 'height'), neckYmm,
    shoulderYmm: finite((left.y + right.y) * 500, 'shoulder level'),
    shoulderWidthMm: finite(metadata.measurements.shoulderWidthCm * 10, 'shoulder width'),
    waistYmm, hipsYmm, bodyCenterXmm: finite((left.x + right.x) * 500, 'body centre'),
    surfacePositionsMm: new Float32Array(surface),
    arms: measureArms(geometry),
    legs: (() => { let legs: LegsGeometry | undefined | null = null; return () => { if (legs === null) legs = measureLegs(geometry); return legs; }; })(),
    legsOpenedDeg: Math.round((metadata.legsOpened ?? 0) * 180 / Math.PI * 10) / 10,
    trouserBody: () => measureTrouserBody(geometry),
  };
  cache.set(geometry, context); return context;
}

function pointBounds(points: Point2D[]) {
  if (points.length < 3 || points.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) throw new Error('Automatic alignment needs a valid pattern outline.');
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const point of points) { minX = Math.min(minX, point.x); maxX = Math.max(maxX, point.x); minY = Math.min(minY, point.y); maxY = Math.max(maxY, point.y); }
  if (maxX - minX < 0.01 || maxY - minY < 0.01) throw new Error('Automatic alignment needs a pattern with a nonzero width and height.');
  return { minX, maxX, minY, maxY, widthMm: maxX - minX, heightMm: maxY - minY };
}
function reflectedContourIsSymmetric(points: Point2D[], minX: number, maxX: number): boolean {
  const stride = Math.max(1, Math.ceil(points.length / 128));
  let squaredSum = 0, greatest = 0, count = 0;
  for (let index = 0; index < points.length; index += stride) {
    const point = { x: minX + maxX - points[index].x, y: points[index].y }; let nearest = Infinity;
    for (let edge = 0; edge < points.length; edge++) {
      const a = points[edge], b = points[(edge + 1) % points.length], dx = b.x - a.x, dy = b.y - a.y;
      const square = dx * dx + dy * dy, t = square > 0 ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / square)) : 0;
      nearest = Math.min(nearest, Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy));
    }
    squaredSum += nearest * nearest; greatest = Math.max(greatest, nearest); count++;
  }
  return Math.sqrt(squaredSum / count) <= Math.max(2, (maxX - minX) * 0.012) && greatest <= Math.max(4, (maxX - minX) * 0.03);
}

/** NEW: distinguish a half back from a complete front using a dominant centre boundary, not the name or copy count. */
export function analyseBodyPattern(piece: PatternPiece): BodyPatternAnalysis {
  const outlines = getPatternOutlines(piece); if (outlines.error) throw new Error(outlines.error);
  const bounds = pointBounds(outlines.stitch), symmetric = reflectedContourIsSymmetric(outlines.stitch, bounds.minX, bounds.maxX);
  const panel: BodyPatternAnalysis = { ...bounds, kind: 'panel', symmetric, centerEdges: [], centerXmm: null };
  if (symmetric) return panel;
  const edges = outlines.stitchEdges, tolerance = Math.max(0.5, bounds.widthMm * 0.002);
  const vertical = (index: number) => { const { a, b } = edges[index]; return Math.abs(b.y - a.y) > 0.01 && Math.abs(b.x - a.x) <= Math.abs(b.y - a.y) * 0.08; };
  const compatible = (group: number[], index: number) => {
    const { a, b } = edges[group[0]], length = Math.hypot(b.x - a.x, b.y - a.y);
    return [edges[index].a, edges[index].b].every((point) => Math.abs((b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x)) / length <= tolerance);
  };
  const groups: number[][] = [];
  for (let index = 0; index < edges.length; index++) {
    if (!vertical(index)) continue;
    const previous = groups.at(-1);
    if (previous && previous.at(-1) === index - 1 && compatible(previous, index)) previous.push(index);
    else groups.push([index]);
  }
  if (groups.length > 1 && groups[0][0] === 0 && groups.at(-1)?.at(-1) === edges.length - 1) {
    const last = groups.at(-1)!;
    if (groups[0].every((index) => compatible(last, index))) { groups[0] = [...last, ...groups[0]]; groups.pop(); }
  }
  const candidates = groups.map((group) => {
    let total = 0, weightedX = 0, low = Infinity, high = -Infinity;
    for (const index of group) {
      const { a, b } = edges[index], length = Math.hypot(b.x - a.x, b.y - a.y);
      total += length; weightedX += (a.x + b.x) * 0.5 * length; low = Math.min(low, a.y, b.y); high = Math.max(high, a.y, b.y);
    }
    return { edges: group, x: weightedX / total, span: high - low };
  }).filter((candidate) => Math.min(Math.abs(candidate.x - bounds.minX), Math.abs(candidate.x - bounds.maxX)) <= bounds.widthMm * 0.12);
  candidates.sort((a, b) => b.span - a.span);
  const reference = candidates[0]; if (!reference || reference.span < bounds.heightMm * 0.5) return panel;
  const middle = (bounds.minX + bounds.maxX) * 0.5;
  const opposite = candidates.filter((candidate) => (candidate.x - middle) * (reference.x - middle) < 0).reduce((length, candidate) => Math.max(length, candidate.span), 0);
  if (opposite > reference.span * 0.8) return panel;
  return { ...panel, kind: 'half', centerEdges: [...reference.edges], centerXmm: reference.x };
}

function anchorOf(piece: PatternPiece, options: BodyArrangementOptions): BodyAlignmentAnchor {
  const own = piece.bodyAlignment && piece.bodyAlignment !== 'manual' && ANCHORS.has(piece.bodyAlignment as BodyAlignmentAnchor) ? piece.bodyAlignment : 'upper-body';
  // UPDATED (trousers): a leg anchor asked for a piece that is not shaped as a trouser leg leaves it at its own body anchor.
  const anchor = options.anchor && !ANCHORS.has(options.anchor as BodyAlignmentAnchor) && (options.anchor.endsWith('-leg') || options.anchor === 'legs') ? own : options.anchor ?? own;
  if (!ANCHORS.has(anchor as BodyAlignmentAnchor)) throw new Error('Choose an upper-body, waist or hips alignment.');
  return anchor as BodyAlignmentAnchor;
}
// NEW: an automatically turned-over duplicate retains its body half on later body reflow.
// A new copy can clear bodyAlignment before preferred-pair allocation; manual rotations are not inferred as automatic state.
function savedOrientation(piece: PatternPiece): 1 | -1 {
  const normal = piece.side === 'front' ? 1 : -1;
  if (!piece.bodyAlignment || piece.bodyAlignment === 'manual') return normal;
  const [rx, ry, rz] = piece.placement3D.rotationDeg.map((degrees) => degrees * Math.PI / 180);
  if (Math.abs(Math.sin(rx)) > 1e-6 || Math.abs(Math.sin(rz)) > 1e-6 || Math.abs(Math.sin(ry)) > 1e-6) return normal;
  return Math.cos(ry) >= 0 ? 1 : -1;
}
function halfSide(piece: PatternPiece, shape: BodyPatternAnalysis): number {
  return shape.centerXmm === null ? 0 : Math.sign(((shape.minX + shape.maxX) * 0.5 - shape.centerXmm) * savedOrientation(piece));
}
function identicalPattern(a: PatternPiece, b: PatternPiece): boolean {
  return a.id !== b.id && a.side === b.side && a.points.length === b.points.length
    && a.points.every((point, index) => Math.abs(point.x - b.points[index].x) < 0.01 && Math.abs(point.y - b.points[index].y) < 0.01);
}
function topAt(context: BodyArrangementContext, anchor: BodyAlignmentAnchor): number {
  return anchor === 'upper-body' ? context.neckYmm + 10 : anchor === 'waist' ? context.waistYmm : context.hipsYmm;
}
function torsoDepth(context: BodyArrangementContext, lowY: number, highY: number, side: PatternPiece['side']): number {
  let front = -Infinity, back = Infinity;
  const samples = context.surfacePositionsMm;
  for (let index = 0; index < samples.length; index += 3) {
    const y = samples[index + 1]; if (y < lowY - 5 || y > highY + 5) continue;
    const z = samples[index + 2]; front = Math.max(front, z); back = Math.min(back, z);
  }
  // Very short accessories can fall between sampled rows. Retain a safe torso plane rather than inventing a zero-depth body.
  if (!Number.isFinite(front)) for (let index = 2; index < samples.length; index += 3) { front = Math.max(front, samples[index]); back = Math.min(back, samples[index]); }
  return side === 'front' ? front : back;
}

/** World position (mm) of a pattern point, as the solver places the stitch outline. */
function worldMm(piece: PatternPiece, point: Point2D): [number, number, number] {
  const outline = getPatternOutlines(piece);
  const [x, y, z] = mapPatternPointToInitial3D({ ...piece, points: outline.stitch, holes: outline.stitchHoles }, point);
  return [x * 1000, y * 1000, z * 1000];
}
/** Points matched along a seam, fifths of its span: [this piece's point, the partner's point]. */
const SEAM_SAMPLES = [0, 0.25, 0.5, 0.75, 1];
/** A full panel moves off the centre only when its seams pull it further than this (mm, or 5 % of its width). */
const SEAM_SHIFT_DEAD_BAND_MM = 15;
/** It is turned over only when that halves the misfit and the misfit is more than this (mm, RMS). */
const SEAM_TURN_MISFIT_MM = 15;
/** Pieces whose outlines overlap by no more than this (mm) share a layer. */
const LAYER_TOUCH_MM = 2;
/** An armhole point further than this (mm) from a sleeve's arm axis is not that arm's. */
const ARMHOLE_REACH_MM = 300;

interface SeamSample { local: Point2D; partnerId: string; partnerLocal: Point2D; weight: number }
/** Each seam stretch from `piece` to another flat piece, sampled at matching fractions of both chains. */
function seamSamples(piece: PatternPiece, seams: SeamLink[], placed: (id: string) => PatternPiece | undefined): SeamSample[] {
  const samples: SeamSample[] = [];
  for (const seam of seams) {
    if (seam.kind === 'dart' || seam.fromPieceId === seam.toPieceId) continue;
    const side = seam.fromPieceId === piece.id ? 'from' : seam.toPieceId === piece.id ? 'to' : null; if (!side) continue;
    const partner = placed(side === 'from' ? seam.toPieceId : seam.fromPieceId);
    // A sleeve is placed from its arm, not the other way round.
    if (!partner || partner.arrangement === 'limb') continue;
    const own = chainGeometry(piece, seamEdgeIndices(seam, side)), other = chainGeometry(partner, seamEdgeIndices(seam, side === 'from' ? 'to' : 'from'));
    if (own.length <= 0 || other.length <= 0) continue;
    const map = seamParameterMap(seam), [f0, f1] = seamSpan(seam, 'from');
    const sewnMm = own.length * Math.abs(side === 'from' ? f1 - f0 : seamSpan(seam, 'to')[1] - seamSpan(seam, 'to')[0]);
    for (const u of SEAM_SAMPLES) {
      const fromFraction = f0 + (f1 - f0) * u, toFraction = toChainFraction(seam, map, u);
      const [ownFraction, otherFraction] = side === 'from' ? [fromFraction, toFraction] : [toFraction, fromFraction];
      samples.push({ local: chainPoint(own, ownFraction), partnerId: partner.id, partnerLocal: chainPoint(other, otherFraction), weight: sewnMm / SEAM_SAMPLES.length });
    }
  }
  return samples;
}

/**
 * NEW (12-09 follow-up): how far down the arm's axis (mm from the shoulder joint) the armhole a sleeve cap
 * is sewn to reaches: its deepest seam point on the body panels, as they are placed. Undefined when no
 * body-placed piece is sewn to the sleeve (not sewn yet, or only to other sleeves).
 */
function armscyeDropMm(piece: PatternPiece, arm: ArmGeometry, seams: SeamLink[], placed: (id: string) => PatternPiece | undefined): number | undefined {
  const axis = [arm.elbowMm[0] - arm.shoulderMm[0], arm.elbowMm[1] - arm.shoulderMm[1], arm.elbowMm[2] - arm.shoulderMm[2]];
  const length = Math.hypot(axis[0], axis[1], axis[2]); if (!(length > 0)) return undefined;
  let deepest: number | undefined;
  for (const seam of seams) {
    if (seam.kind === 'dart' || seam.fromPieceId === seam.toPieceId) continue;
    const side = seam.fromPieceId === piece.id ? 'from' : seam.toPieceId === piece.id ? 'to' : null; if (!side) continue;
    const partner = placed(side === 'from' ? seam.toPieceId : seam.fromPieceId);
    if (!partner || partner.arrangement === 'limb' || !partner.bodyAlignment || partner.bodyAlignment === 'manual') continue;
    const outline = getPatternOutlines(partner); if (outline.error) continue;
    for (const index of seamEdgeIndices(seam, side === 'from' ? 'to' : 'from')) {
      const edge = outline.stitchEdges[index]; if (!edge) continue;
      for (const point of [edge.a, edge.b]) {
        const world = worldMm(partner, point);
        const offset = [world[0] - arm.shoulderMm[0], world[1] - arm.shoulderMm[1], world[2] - arm.shoulderMm[2]];
        const along = (offset[0] * axis[0] + offset[1] * axis[1] + offset[2] * axis[2]) / length;
        // Only this arm's armhole: flat panels hold it 130–200 mm off the arm's axis, the other side's is far further.
        const across = Math.hypot(offset[0] - along * axis[0] / length, offset[1] - along * axis[1] / length, offset[2] - along * axis[2] / length);
        if (Number.isFinite(along) && across < ARMHOLE_REACH_MM) deepest = Math.max(deepest ?? -Infinity, along);
      }
    }
  }
  return deepest;
}

/**
 * NEW: automatically anchor panels to the current mannequin. Mirrored half pairs
 * face normally; identical half duplicates turn one over in 3D without altering
 * their cutting outline. Repeated copies occupy shallow body layers, never a row
 * displaced away from the torso. Explicit manual placements remain opt-in targets.
 */
export function arrangePiecesOnBody(pieces: PatternPiece[], context: BodyArrangementContext, options: BodyArrangementOptions = {}): BodyArrangementResult {
  const clearance = bounded(options.clearanceMm ?? 20, 'Body clearance');
  const centreGap = bounded(options.centreGapMm ?? 4, 'Centre seam gap');
  const layerSpacing = bounded(options.layerSpacingMm ?? 6, 'Layer spacing', 50);
  for (const [name, value] of Object.entries(context)) if (name !== 'surfacePositionsMm' && typeof value === 'number') finite(value, name);
  if (!context.surfacePositionsMm.length) throw new Error('The mannequin torso is not ready for automatic alignment.');
  const ids = new Set(pieces.map((piece) => piece.id));
  if (ids.size !== pieces.length) throw new Error('Automatic alignment needs unique piece identifiers.');
  if (options.targetIds?.some((id) => !ids.has(id))) throw new Error('A piece selected for automatic alignment no longer exists.');
  if (options.preferredPair && (options.preferredPair[0] === options.preferredPair[1] || options.preferredPair.some((id) => !ids.has(id)))) throw new Error('Choose two different existing pieces for the automatic pair.');
  const explicit = options.targetIds ? new Set(options.targetIds) : null;
  const preferred = new Set(options.preferredPair ?? []);
  const allTargets = pieces.filter((piece) => preferred.has(piece.id) || (explicit ? explicit.has(piece.id) : piece.bodyAlignment !== 'manual' && !isWrapped(piece)));
  // NEW (sleeves): pieces for an arm are wrapped round it; the rest are arranged as panels below.
  const limbAnchor = (piece: PatternPiece): LimbAnchor | null => {
    const anchor = options.anchor ?? piece.bodyAlignment;
    return anchor === 'left-arm' || anchor === 'right-arm' ? anchor : null;
  };
  // UPDATED (12-09 follow-up): sleeves are placed after the panels, from the armholes as just placed.
  const limbTargets = allTargets.filter((piece) => limbAnchor(piece));
  if (limbTargets.length && !context.arms) throw new Error('The mannequin arms are not ready for placing a sleeve. Try again when the mannequin has loaded.');
  const limbIds = new Set(limbTargets.map((piece) => piece.id));
  const limbUpdates = new Map<string, PatternPiece>();
  const placeLimbs = (placed: (id: string) => PatternPiece | undefined) => {
    for (const piece of limbTargets) {
      const anchor = limbAnchor(piece)!, arm = anchor === 'left-arm' ? context.arms!.left : context.arms!.right;
      const armholeDepth = armscyeDropMm(piece, arm, options.seams ?? [], placed);
      limbUpdates.set(piece.id, arrangeLimbPiece(piece, context.arms!, anchor, options.seams ?? [], pieces, { armscyeDropMm: armholeDepth }));
    }
  };
  // NEW (trousers): trouser legs are wrapped round the legs, all pieces of a garment's legs at once (a leg's front and
  // back share its outline), before the panels; nothing is sewn from a panel to a leg piece's placement.
  const legUpdates = new Map<string, PatternPiece>();
  const legTargets = trouserTargets(allTargets.filter((piece) => !limbIds.has(piece.id)), options);
  if (legTargets.length) {
    const legs = context.legs?.();
    if (!legs) throw new Error('The mannequin legs are not ready for placing trousers. Try again when the mannequin has loaded.');
    // Every leg piece of the garment is placed again, so a pair keeps one outline; a forced anchor moves its sewn group.
    const all = pieces.filter((piece) => piece.arrangement === 'leg' || legTargets.some((target) => target.id === piece.id));
    const forced = new Map<string, LegAnchor>();
    for (const piece of all) {
      const anchor = legTargets.some((target) => target.id === piece.id) ? options.anchor ?? piece.bodyAlignment : piece.bodyAlignment;
      if (anchor === 'left-leg' || anchor === 'right-leg') forced.set(piece.id, anchor);
    }
    // An anchor the user picks for some pieces decides those; the rest keep the leg they were on only if nothing says otherwise.
    if (options.anchor === 'left-leg' || options.anchor === 'right-leg') for (const piece of all) if (!legTargets.some((target) => target.id === piece.id)) forced.delete(piece.id);
    if (options.anchor === 'legs') forced.clear();
    for (const piece of arrangeLegPieces(all, assignLegs(all, options.seams ?? [], pieces, forced), legs)) legUpdates.set(piece.id, piece);
  }
  const legIds = new Set(legTargets.map((piece) => piece.id));
  const targets = allTargets.filter((piece) => !limbIds.has(piece.id) && !legIds.has(piece.id));
  if (!targets.length) {
    placeLimbs((id) => limbIds.has(id) ? undefined : legUpdates.get(id) ?? pieces.find((piece) => piece.id === id));
    return { pieces: pieces.map((piece) => limbUpdates.get(piece.id) ?? legUpdates.get(piece.id) ?? piece), assignments: [] };
  }
  const analysis = new Map(targets.map((piece) => [piece.id, analyseBodyPattern(piece)]));
  const anchors = new Map(targets.map((piece) => [piece.id, anchorOf(piece, options)]));
  const unused = new Set(targets.map((piece) => piece.id));
  const ordered = options.preferredPair ? [...options.preferredPair.map((id) => targets.find((piece) => piece.id === id)!), ...targets.filter((piece) => !preferred.has(piece.id))] : targets;
  const updated = new Map<string, PatternPiece>(), assignments: BodyArrangementAssignment[] = [];
  // NEW (12-09 follow-up): layers are given after placement, once it is known which pieces overlap.
  const units: Array<{ key: string; ids: string[]; baseZmm: number; sign: number }> = [];
  const matches = (a: PatternPiece, b: PatternPiece) => unused.has(b.id) && a.id !== b.id && a.side === b.side && anchors.get(a.id) === anchors.get(b.id)
    && analysis.get(b.id)?.kind === 'half' && (isHorizontalMirroredPair(a, b) || identicalPattern(a, b));
  for (const source of ordered) {
    if (!unused.has(source.id)) continue;
    const sourceAnalysis = analysis.get(source.id)!, anchor = anchors.get(source.id)!;
    const explicitPartner = options.preferredPair?.[0] === source.id ? ordered.find((candidate) => candidate.id === options.preferredPair?.[1] && matches(source, candidate)) : undefined;
    const matching = sourceAnalysis.kind === 'half' ? ordered.filter((candidate) => matches(source, candidate)) : [];
    const partner = explicitPartner ?? matching.find((candidate) => candidate.bodyAlignment && candidate.bodyAlignment !== 'manual' && halfSide(candidate, analysis.get(candidate.id)!) === -halfSide(source, sourceAnalysis)) ?? matching[0];
    const members = partner ? [source, partner] : [source];
    const key = `${source.side}:${anchor}`, layer = 0;
    const topYmm = topAt(context, anchor), lowYmm = topYmm - Math.max(...members.map((piece) => analysis.get(piece.id)!.heightMm));
    // NEW (trousers, §6.9): a panel that would start through the floor is refused with what to choose instead.
    if (options.checkFloor && lowYmm < 0) {
      const tall = members.reduce((a, b) => analysis.get(a.id)!.heightMm >= analysis.get(b.id)!.heightMm ? a : b);
      const label = anchor === 'upper-body' ? 'Shoulders' : anchor === 'waist' ? 'Waist' : 'Hips';
      const lower = anchor === 'upper-body' ? 'Waist or Hips' : anchor === 'hips' ? 'Waist' : 'a lower start';
      throw new Error(`Aligned at ${label}, “${tall.name}” (${Math.round(analysis.get(tall.id)!.heightMm).toLocaleString('en')} mm long) would end ${Math.round(-lowYmm)} mm under the floor: choose ${looksLikeLegPiece(tall) ? 'Legs (trousers)' : lower}${looksLikeLegPiece(tall) ? ', which wraps trouser legs round the legs' : ''}.`);
    }
    const sign = source.side === 'front' ? 1 : -1;
    const baseZmm = torsoDepth(context, lowYmm, topYmm, source.side) + sign * clearance, planeZmm = baseZmm;
    units.push({ key, ids: members.map((piece) => piece.id), baseZmm, sign });
    for (const [memberIndex, piece] of members.entries()) {
      const shape = analysis.get(piece.id)!;
      const sourceOrientation = shape.kind === 'half' ? savedOrientation(source) : sign;
      const orientation = sourceOrientation * (memberIndex === 1 && !isHorizontalMirroredPair(source, piece) ? -1 : 1);
      const turnedOver = orientation !== sign;
      const localReferenceX = shape.centerXmm === null ? 0 : shape.centerXmm - (shape.minX + shape.maxX) * 0.5;
      const worldSide = shape.kind === 'half' ? Math.sign(-localReferenceX * orientation) : 0;
      const positionX = context.bodyCenterXmm + worldSide * centreGap * 0.5 - orientation * localReferenceX;
      const result = structuredClone(piece);
      result.arrangement = 'flat'; result.bodyAlignment = anchor;
      result.placement3D = { positionMm: [positionX, topYmm - shape.heightMm * 0.5, planeZmm], rotationDeg: [0, orientation === 1 ? 0 : 180, 0], curvature: { axis: 'x', amount: 0 } };
      if (result.placement3D.positionMm.some((value) => !Number.isFinite(value) || Math.abs(value) > 10000)) throw new Error('The automatically arranged piece exceeds the supported position range.');
      updated.set(piece.id, result); unused.delete(piece.id);
      assignments.push({ pieceId: piece.id, role: shape.kind === 'panel' ? 'full-panel' : worldSide > 0 ? 'left-half' : 'right-half', anchor,
        centerEdges: [...shape.centerEdges], pairId: partner ? members[memberIndex === 0 ? 1 : 0].id : undefined, layer, turnedOver, topYmm, planeZmm });
    }
  }
  const assignmentOf = (id: string) => assignments.find((item) => item.pieceId === id)!;
  // NEW (12-09 follow-up): a full panel with no pair goes beside the pieces it is sewn to, turned over when its
  // seams run the other way: two identical back skirt halves, a side panel. With no seams, or seams
  // that pull evenly both ways, it stays centred as before.
  const movable = assignments.filter((item) => item.role === 'full-panel' && !item.pairId).map((item) => item.pieceId);
  if (options.seams?.length && movable.length) {
    // Sleeves are placed from their arm afterwards, so they never pull a panel.
    const current = (id: string) => limbIds.has(id) ? undefined : updated.get(id) ?? pieces.find((piece) => piece.id === id);
    const samples = new Map(movable.map((id) => [id, seamSamples(current(id)!, options.seams!, current)]));
    // Panels sewn to each other settle together: a few rounds, each against the others' latest places.
    for (let round = 0; round < 6; round++) for (const id of movable) {
      const list = samples.get(id)!; if (!list.length) continue;
      const piece = updated.get(id)!, width = analysis.get(id)!.widthMm, sign = piece.side === 'front' ? 1 : -1;
      const targets = list.map((sample) => worldMm(current(sample.partnerId)!, sample.partnerLocal)[0]);
      const fit = (orientation: number) => {
        const [, y, z] = piece.placement3D.positionMm;
        const trial: PatternPiece = { ...piece, placement3D: { ...piece.placement3D, positionMm: [0, y, z], rotationDeg: [0, orientation === 1 ? 0 : 180, 0] } };
        const offsets = list.map((sample, index) => targets[index] - worldMm(trial, sample.local)[0]);
        const weight = list.reduce((sum, sample) => sum + sample.weight, 0);
        const x = list.reduce((sum, sample, index) => sum + sample.weight * offsets[index], 0) / weight;
        return { x, meanSquare: list.reduce((sum, sample, index) => sum + sample.weight * (offsets[index] - x) ** 2, 0) / weight };
      };
      const normal = fit(sign), turned = fit(-sign);
      // Turned over only when that at least halves the RMS misfit (a quarter of the mean square).
      const turn = normal.meanSquare > SEAM_TURN_MISFIT_MM ** 2 && turned.meanSquare < normal.meanSquare * 0.25;
      const best = turn ? turned : normal, centre = context.bodyCenterXmm;
      piece.placement3D.positionMm[0] = Math.abs(best.x - centre) > Math.max(SEAM_SHIFT_DEAD_BAND_MM, width * 0.05) ? best.x : centre;
      piece.placement3D.rotationDeg = [0, (turn ? -sign : sign) === 1 ? 0 : 180, 0];
      assignmentOf(id).turnedOver = turn;
    }
  }
  // A unit takes the first layer in which it overlaps no earlier unit of its side and level, so copies
  // stack as before while pieces side by side share one plane.
  const taken = new Map<string, Array<{ layer: number; low: number; high: number }>>();
  for (const unit of units) {
    let low = Infinity, high = -Infinity;
    for (const id of unit.ids) {
      const x = updated.get(id)!.placement3D.positionMm[0], half = analysis.get(id)!.widthMm * 0.5;
      low = Math.min(low, x - half); high = Math.max(high, x + half);
    }
    const occupied = taken.get(unit.key) ?? []; taken.set(unit.key, occupied);
    let layer = 0;
    while (occupied.some((other) => other.layer === layer && other.low < high - LAYER_TOUCH_MM && low < other.high - LAYER_TOUCH_MM)) layer++;
    occupied.push({ layer, low, high });
    const planeZmm = unit.baseZmm + unit.sign * layer * layerSpacing;
    for (const id of unit.ids) {
      const piece = updated.get(id)!; piece.placement3D.positionMm[2] = planeZmm;
      if (piece.placement3D.positionMm.some((value) => !Number.isFinite(value) || Math.abs(value) > 10000)) throw new Error('The automatically arranged piece exceeds the supported position range.');
      const assignment = assignmentOf(id); assignment.layer = layer; assignment.planeZmm = planeZmm;
    }
  }
  placeLimbs((id) => limbIds.has(id) ? undefined : updated.get(id) ?? legUpdates.get(id) ?? pieces.find((piece) => piece.id === id));
  return { pieces: pieces.map((piece) => limbUpdates.get(piece.id) ?? legUpdates.get(piece.id) ?? updated.get(piece.id) ?? piece), assignments };
}

/**
 * NEW (trousers): which targets go round the legs. A leg anchor (on the piece, or asked for) places that piece round a
 * leg if it is shaped as a trouser leg. Align garment to body (recogniseLegs) also takes every target shaped as a
 * trouser leg, provided there is at least one front and one back among them.
 */
export function trouserTargets(targets: PatternPiece[], options: Pick<BodyArrangementOptions, 'anchor' | 'recogniseLegs'>): PatternPiece[] {
  const isLegAnchor = (anchor: unknown) => anchor === 'left-leg' || anchor === 'right-leg' || anchor === 'legs';
  const chosen = targets.filter((piece) => isLegAnchor(options.anchor ?? piece.bodyAlignment) && (piece.arrangement === 'leg' || looksLikeLegPiece(piece)));
  const asked = isLegAnchor(options.anchor);
  if (asked && !chosen.length) {
    throw new Error(options.anchor === 'legs' ? 'No piece here is shaped like a trouser leg: a long piece whose widest row (the crotch line) juts out on one side, below the top.'
      : 'Select a trouser leg piece to wrap round the leg: a long piece whose widest row (the crotch line) juts out on one side, below the top.');
  }
  if (!options.recogniseLegs || chosen.length) return chosen;
  const shaped = targets.filter((piece) => looksLikeLegPiece(piece));
  return shaped.some((piece) => piece.side === 'front') && shaped.some((piece) => piece.side === 'back') ? shaped : [];
}
