// NEW (sleeves): placement around a limb. A sleeve starts wrapped round its arm, not as a flat panel in
// front of or behind the body, because NeDO refuses any piece that starts inside the body. The pattern's
// grainline runs down the arm on its outer side; across the grain, the 2D coordinate becomes an angle
// round the arm (arc length kept), so the two long edges meet under the arm. Rows above the bicep line
// (the cap) flare onto a cone round the shoulder joint, so the cap starts outside the shoulder.
import type * as THREE from 'three';
import type { LimbAnchor, LimbFrame, PatternPiece, Point2D, SeamLink } from '../types/garment';
import { getMannequinMetadata } from '../mannequin/geometry';
import { getPatternOutlines } from './seamAllowance';
import { seamSpan, chainGeometry, chainPoint } from './notches';
import { seamEdgeIndices } from './sewingTopology';

type Vec3 = [number, number, number];
export interface ArmGeometry {
  shoulderMm: Vec3; elbowMm: Vec3; wristMm: Vec3;
  /** Largest radius of the arm round its axis, in 12 bands from the shoulder joint to the wrist. */
  radiiMm: number[];
  /** Each band's centre, as an offset across the arm from the bent axis, and its half-extents outward and forward. */
  centersMm: Vec3[];
  sectionsMm: Array<[number, number]>;
  /** Vertices of the hand, beyond the wrist (kept in memory only). */
  handMm: Vec3[];
  /**
   * NEW (sleeves): the wrist and hand in the row planes from HAND_ROWS_FROM_MM before the wrist on, every
   * HAND_ROW_STEP_MM: [along, centre offset x, y, z, half-extent outward, forward]. A sleeve longer than
   * the arm wraps on these, round the hand as it would hang, instead of flaring past it.
   */
  handRowsMm: number[][];
}
export interface ArmPair { left: ArmGeometry; right: ArmGeometry }

/** Body contact radius (5 mm at precise) plus the 6 mm initial clearance. */
export const LIMB_CLEARANCE_MM = 11;
/**
 * NEW (sleeves): the start clearance of the oval wrap. A fitted sleeve has only a few centimetres of ease
 * round the arm; at 11 mm all round it could not close under the arm. The body check in
 * clothMesh.ts keeps LIMB_CONTACT_MM from the collider.
 */
export const LIMB_OVAL_CLEARANCE_MM = 4;
export const LIMB_CONTACT_MM = 3;
/** NEW (sleeves): the hand starts this far past the wrist landmark; the wrap widens over it, ramping in over HAND_RAMP_MM. */
const HAND_FROM_WRIST_MM = 15, HAND_RAMP_MM = 30;
const HAND_ROWS_FROM_MM = 80, HAND_ROWS_TO_MM = 260, HAND_ROW_STEP_MM = 20, HAND_ROW_CLEARANCE_MM = 8;
const handWiden = (frame: LimbFrame, along: number) => frame.handBoostMm && frame.handFromMm !== undefined ? frame.handBoostMm * Math.max(0, Math.min(1, (along - frame.handFromMm) / HAND_RAMP_MM)) : 0;
/** Cone slope of the cap above the bicep line. */
export const CAP_FLARE = 0.25;
const BANDS = 12;
const cache = new WeakMap<THREE.BufferGeometry, ArmPair>();

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const add = (...list: Vec3[]): Vec3 => list.reduce((sum, v) => [sum[0] + v[0], sum[1] + v[1], sum[2] + v[2]], [0, 0, 0]);
const norm = (a: Vec3): Vec3 => { const length = Math.hypot(a[0], a[1], a[2]); return length > 1e-12 ? scale(a, 1 / length) : [0, 0, 0]; };
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/**
 * The sleeve's axis: down the upper arm, bending smoothly at the elbow onto the forearm, at unit speed.
 * Rows lie in planes square to the axis, turning with it at the elbow (`turn` carries a vector from the
 * upper arm's cross-section into the row's), so past the elbow they cut the forearm and hand straight
 * across, not obliquely. Positions are millimetres from the shoulder joint.
 */
export interface LimbAxis { center: (s: number) => Vec3; upper: Vec3; lengthMm: number; turn: (s: number, v: Vec3, inverse?: boolean) => Vec3; angle: (s: number) => number }
const axisCache = new WeakMap<object, LimbAxis>();
const BEND_MM = 90;
export function limbAxis(root: Vec3, elbow: Vec3 | undefined, end: Vec3): LimbAxis {
  const upper = norm(sub(elbow ?? end, root)), lower = norm(sub(end, elbow ?? root));
  const upperLength = elbow ? Math.hypot(...sub(elbow, root)) : Math.hypot(...sub(end, root));
  const lowerLength = elbow ? Math.hypot(...sub(end, elbow)) : 0;
  const total = upperLength + lowerLength, step = 2;
  // Directions blend across the elbow (smoothstep), integrated at 2 mm steps.
  const table: Vec3[] = [[0, 0, 0]];
  const directionAt = (s: number): Vec3 => {
    if (!elbow) return upper;
    const t = Math.max(0, Math.min(1, (s - (upperLength - BEND_MM)) / (2 * BEND_MM))), blend = t * t * (3 - 2 * t);
    return norm(add(scale(upper, 1 - blend), scale(lower, blend)));
  };
  for (let s = step; s <= total + 400; s += step) table.push(add(table[table.length - 1], scale(directionAt(s - step / 2), step)));
  // The turn at s: about the bend's axis, by the angle between the upper arm and the axis there.
  const hinge = norm(cross(upper, lower)), bends = Boolean(elbow) && Math.hypot(...cross(upper, lower)) > 1e-6;
  const angle = (s: number) => bends ? Math.acos(Math.max(-1, Math.min(1, dot(upper, directionAt(s))))) : 0;
  const turn = (s: number, v: Vec3, inverse = false): Vec3 => {
    const theta = angle(s) * (inverse ? -1 : 1);
    if (!theta) return v;
    const c = Math.cos(theta), sn = Math.sin(theta);
    return add(scale(v, c), scale(cross(hinge, v), sn), scale(hinge, dot(hinge, v) * (1 - c)));
  };
  const center = (s: number): Vec3 => {
    if (s <= 0) return add(root, scale(upper, s));
    const at = s / step, index = Math.floor(at);
    if (index >= table.length - 1) return add(root, table[table.length - 1], scale(lower, s - (table.length - 1) * step));
    const a = table[index], b = table[index + 1], f = at - index;
    return add(root, scale(a, 1 - f), scale(b, f));
  };
  return { center, upper, lengthMm: total, turn, angle };
}

/** The arms of the current (posed, morphed) mannequin, in millimetres. */
export function measureArms(geometry: THREE.BufferGeometry): ArmPair | undefined {
  const existing = cache.get(geometry); if (existing) return existing;
  const metadata = getMannequinMetadata(geometry), positions = geometry.getAttribute('position');
  const measure = (side: 'L' | 'R'): ArmGeometry | undefined => {
    const shoulder = metadata.landmarks[`shoulder.${side}`], elbow = metadata.landmarks[`elbow.${side}`], wrist = metadata.landmarks[`wrist.${side}`];
    const weights = metadata.limbWeights.get(`arm.${side}`);
    if (!shoulder || !elbow || !wrist || !weights || !positions) return undefined;
    const s: Vec3 = [shoulder.x * 1000, shoulder.y * 1000, shoulder.z * 1000], e: Vec3 = [elbow.x * 1000, elbow.y * 1000, elbow.z * 1000], w: Vec3 = [wrist.x * 1000, wrist.y * 1000, wrist.z * 1000];
    const axis = limbAxis(s, e, w);
    // Each arm vertex lies in the row plane of its nearest point on the axis; its offset there, turned
    // back into the upper arm's cross-section, is measured in one frame all the way down.
    const stations: number[] = [];
    for (let at = -40; at <= axis.lengthMm + HAND_ROWS_TO_MM; at += 4) stations.push(at);
    const points = stations.map((at) => axis.center(at));
    const located: Array<{ along: number; offset: Vec3; p: Vec3 }> = [];
    for (let index = 0; index < positions.count; index++) {
      if (weights[index] < 0.5) continue;
      const p: Vec3 = [positions.getX(index) * 1000, positions.getY(index) * 1000, positions.getZ(index) * 1000];
      let best = 0, bestDistance = Infinity;
      for (let k = 0; k < points.length; k++) { const d = (p[0] - points[k][0]) ** 2 + (p[1] - points[k][1]) ** 2 + (p[2] - points[k][2]) ** 2; if (d < bestDistance) { bestDistance = d; best = k; } }
      if (best === 0) continue;
      const along = stations[best], offset = axis.turn(along, sub(p, points[best]), true);
      located.push({ along, offset: sub(offset, scale(axis.upper, dot(offset, axis.upper))), p });
    }
    // Each band's own centre (the joint line runs off-centre in the arm), then the radius round it.
    const samples: Array<{ band: number; offset: Vec3 }> = [];
    const lower = norm(sub(w, e));
    for (const { along, offset, p } of located) {
      if (along > axis.lengthMm || dot(sub(p, w), lower) > 0) continue;
      samples.push({ band: Math.max(0, Math.min(BANDS - 1, Math.floor(along / axis.lengthMm * BANDS))), offset });
    }
    // A band's centre is the middle of its extent (its bounding box in the row plane), not the vertex mean,
    // which leans towards the denser side of the mesh.
    const centers = Array.from({ length: BANDS }, () => [0, 0, 0] as Vec3);
    // Measured in the sleeve's own frame across the arm (outward: up; forward), so each band's
    // half-extents there give the oval the sleeve wraps on.
    const { outward: frameU, forward: frameV } = limbCrossFrame(axis.upper);
    const sections = Array.from({ length: BANDS }, () => [30, 30] as [number, number]);
    for (let band = 0; band < BANDS; band++) {
      const own = samples.filter((sample) => sample.band === band);
      if (!own.length) continue;
      const us = own.map((sample) => dot(sample.offset, frameU)), vs = own.map((sample) => dot(sample.offset, frameV));
      centers[band] = add(scale(frameU, (Math.min(...us) + Math.max(...us)) / 2), scale(frameV, (Math.min(...vs) + Math.max(...vs)) / 2));
      sections[band] = [(Math.max(...us) - Math.min(...us)) / 2, (Math.max(...vs) - Math.min(...vs)) / 2];
    }
    const radii = new Array<number>(BANDS).fill(0);
    for (const { band, offset } of samples) radii[band] = Math.max(radii[band], Math.hypot(...sub(offset, centers[band])));
    // The hand (the body collider stops at the wrist): its vertices beyond the wrist, for the clearance check.
    const hand: Vec3[] = [];
    for (let index = 0; index < positions.count; index++) {
      if (weights[index] < 0.5) continue;
      const p: Vec3 = [positions.getX(index) * 1000, positions.getY(index) * 1000, positions.getZ(index) * 1000];
      if (dot(sub(p, w), lower) > HAND_FROM_WRIST_MM) hand.push(p);
    }
    // The wrist and hand in the row planes (every arm vertex, the hand included), from before the wrist on.
    const handRows: number[][] = [];
    const byRow = new Map<number, Vec3[]>();
    for (const { along, offset } of located) {
      const slot = Math.round((along - (axis.lengthMm - HAND_ROWS_FROM_MM)) / HAND_ROW_STEP_MM);
      if (slot < 0 || slot * HAND_ROW_STEP_MM > HAND_ROWS_FROM_MM + HAND_ROWS_TO_MM) continue;
      (byRow.get(slot) ?? byRow.set(slot, []).get(slot)!).push(offset);
    }
    for (const [slot, offsets] of [...byRow].sort((a, b) => a[0] - b[0])) {
      if (offsets.length < 8) continue;
      const us = offsets.map((o) => dot(o, frameU)), vs = offsets.map((o) => dot(o, frameV));
      const centre = add(scale(frameU, (Math.min(...us) + Math.max(...us)) / 2), scale(frameV, (Math.min(...vs) + Math.max(...vs)) / 2));
      handRows.push([axis.lengthMm - HAND_ROWS_FROM_MM + slot * HAND_ROW_STEP_MM, ...centre, (Math.max(...us) - Math.min(...us)) / 2, (Math.max(...vs) - Math.min(...vs)) / 2]);
    }
    return { shoulderMm: s, elbowMm: e, wristMm: w, radiiMm: radii.map((r) => r || 30), centersMm: centers, sectionsMm: sections, handMm: hand, handRowsMm: handRows };
  };
  const left = measure('L'), right = measure('R');
  if (!left || !right) return undefined;
  const result = { left, right };
  cache.set(geometry, result);
  return result;
}

/** A limb piece's own 2D frame: the grain runs along `along`; the bicep line is its widest row. */
export interface LimbPatternFrame {
  centerAcross: number; bicepAlong: number; capHeight: number; length: number; bicepWidth: number; grain: Point2D; across: Point2D;
  /** The row's span across (outermost crossings) at a position along the grain. */
  widthAt: (w: number) => number;
}
const frameCache = new WeakMap<Point2D[], { key: string; frame: LimbPatternFrame }>();
export function limbPatternFrame(points: Point2D[], grainDeg = 0): LimbPatternFrame {
  const key = String(grainDeg), cached = frameCache.get(points);
  if (cached?.key === key) return cached.frame;
  const g = grainDeg * Math.PI / 180, grain = { x: -Math.sin(g), y: Math.cos(g) }, across = { x: Math.cos(g), y: Math.sin(g) };
  const local = points.map((p) => ({ u: p.x * across.x + p.y * across.y, w: p.x * grain.x + p.y * grain.y }));
  const ws = local.map((p) => p.w), us = local.map((p) => p.u);
  const minW = Math.min(...ws), maxW = Math.max(...ws);
  let best = { w: minW, width: -1 };
  const spans: number[] = [];
  for (let row = 0; row <= 400; row++) {
    const w = minW + (maxW - minW) * row / 400, crossings: number[] = [];
    for (let i = 0; i < local.length; i++) {
      const a = local[i], b = local[(i + 1) % local.length];
      if ((a.w > w) !== (b.w > w)) crossings.push(a.u + (b.u - a.u) * (w - a.w) / (b.w - a.w));
    }
    if (crossings.length < 2) { spans.push(0); continue; }
    const width = Math.max(...crossings) - Math.min(...crossings);
    spans.push(width);
    // The highest of the widest rows: a sleeve's underarm corners.
    if (width > best.width + 0.5 || (width >= best.width - 0.5 && w > best.w)) best = { w, width: Math.max(width, best.width) };
  }
  const frame = { centerAcross: (Math.min(...us) + Math.max(...us)) / 2, bicepAlong: best.w, capHeight: maxW - best.w, length: best.w - minW, bicepWidth: Math.max(1, best.width), grain, across,
    widthAt: (w: number) => { const at = (w - minW) / Math.max(1e-9, maxW - minW) * 400; if (at <= 0) return spans[0]; if (at >= 400) return spans[400]; const k = Math.floor(at), f = at - k; return spans[k] * (1 - f) + spans[k + 1] * f; } };
  frameCache.set(points, { key, frame });
  return frame;
}

/**
 * Which way round the arm the sleeve goes: by its notches (a single notch marks the front of the cap,
 * a double the back), otherwise by the pieces its cap is sewn to; +1 when the pattern's +across side is
 * the front. `limbFlip` turns it round.
 */
export function limbFrontSign(piece: PatternPiece, seams: SeamLink[] = [], pieces: PatternPiece[] = []): 1 | -1 {
  const outline = getPatternOutlines(piece), frame = limbPatternFrame(outline.stitch, piece.grainDeg ?? 0);
  const acrossOf = (p: Point2D) => p.x * frame.across.x + p.y * frame.across.y - frame.centerAcross;
  const alongOf = (p: Point2D) => p.x * frame.grain.x + p.y * frame.grain.y - frame.bicepAlong;
  let score = 0;
  for (const notch of piece.notches ?? []) {
    const edge = outline.stitchEdges[notch.edge]; if (!edge) continue;
    const p = { x: edge.a.x + (edge.b.x - edge.a.x) * notch.t, y: edge.a.y + (edge.b.y - edge.a.y) * notch.t };
    if (alongOf(p) < -5) continue;
    score += (notch.count === 1 ? 1 : -1) * Math.sign(acrossOf(p));
  }
  if (!score) {
    for (const seam of seams) for (const side of ['from', 'to'] as const) {
      if ((side === 'from' ? seam.fromPieceId : seam.toPieceId) !== piece.id) continue;
      const partner = pieces.find((item) => item.id === (side === 'from' ? seam.toPieceId : seam.fromPieceId));
      if (!partner || partner.id === piece.id) continue;
      const span = seamSpan(seam, side), chain = chainGeometry(piece, seamEdgeIndices(seam, side));
      if (chain.length <= 0) continue;
      const middle = chainPoint(chain, (span[0] + span[1]) / 2);
      if (alongOf(middle) < -5) continue;
      score += (partner.side === 'front' ? 1 : -1) * Math.sign(acrossOf(middle));
    }
  }
  const sign: 1 | -1 = score < 0 ? -1 : 1;
  return piece.limbFlip ? (sign === 1 ? -1 : 1) : sign;
}

/**
 * Wraps a piece round the chosen arm of the current mannequin. UPDATED (12-09 follow-up): `armscyeDropMm`,
 * how far down the arm's axis the armhole the cap is sewn to reaches (see bodyArrangement.ts), keeps a
 * tall cap's bicep row from sitting below the armpit.
 */
export function arrangeLimbPiece(piece: PatternPiece, arms: ArmPair, anchor: LimbAnchor, seams: SeamLink[] = [], pieces: PatternPiece[] = [], options: { armscyeDropMm?: number } = {}): PatternPiece {
  const arm = anchor === 'left-arm' ? arms.left : arms.right;
  const outline = getPatternOutlines(piece);
  if (outline.error) throw new Error(outline.error);
  const frame = limbPatternFrame(outline.stitch, piece.grainDeg ?? 0);
  const direction = norm(sub(arm.elbowMm, arm.shoulderMm));
  // The outer side of the arm: world up, made perpendicular to the arm.
  const { outward } = limbCrossFrame(direction);
  // The bands at the shoulder joint (where the arm merges into the torso; the cap's flare clears it) and at
  // the wrist (the hand) take their neighbours' radii; the hand is checked below and the body collider
  // check in clothMesh.ts widens the wrap if needed. Each band wraps at the arm's own radius there plus the clearance (the larger of it and its lower
  // neighbour, so the wrap never pinches), the sleeve tapering with the arm: a wrap as wide as the bicep
  // all the way down left the narrow lower sleeve a wide gap underneath, and the arm slipped out of it
  // while the cap was pulled to the armhole.
  const clampBand = (index: number) => Math.max(1, Math.min(BANDS - 3, index));
  const inner = arm.radiiMm.map((_, index) => arm.radiiMm[clampBand(index)]);
  const offsetsMm = arm.centersMm.map((_, index) => arm.centersMm[clampBand(index)].map((v) => Math.round(v * 10) / 10));
  // The oval each band wraps on: the arm's half-extents plus the clearance, never narrower than the band below.
  const ovals = arm.sectionsMm.map((_, index) => arm.sectionsMm[clampBand(index)]);
  const sectionMm = ovals.map((oval, index) => { const next = ovals[Math.min(BANDS - 1, index + 1)]; return [Math.max(oval[0], next[0]) + LIMB_OVAL_CLEARANCE_MM, Math.max(oval[1], next[1]) + LIMB_OVAL_CLEARANCE_MM].map((v) => Math.round(v * 10) / 10); });
  const profileMm = inner.map((radius, index) => Math.max(radius, inner[Math.min(BANDS - 1, index + 1)]) + LIMB_CLEARANCE_MM);
  // The cap's top sits level with the shoulder joint; its flare carries it over the shoulder. A cap taller
  // than the armhole is deep (a puff, gathered into the armhole) would put the bicep row, and so the whole
  // sleeve, below the armpit by the extra height; the sleeve's underarm corners meet the armhole's
  // underarm, so the bicep row goes no deeper than that and the extra height rises above the shoulder.
  const capDepth = frame.capHeight / Math.sqrt(1 + CAP_FLARE * CAP_FLARE), armhole = options.armscyeDropMm;
  const axisLength = limbAxis(arm.shoulderMm, arm.elbowMm, arm.wristMm).lengthMm;
  const bicepAlong = armhole !== undefined && Number.isFinite(armhole) && armhole > 0 ? Math.min(capDepth, armhole) : capDepth;
  // The bicep never wraps tighter than its row allows (its edges would cross); the bands above it follow.
  const radiusMm = Math.max(profileAt(profileMm, bicepAlong, axisLength), frame.bicepWidth / (2 * Math.PI * 0.95));
  for (let index = 0; index <= bandOf(bicepAlong, axisLength); index++) profileMm[index] = Math.max(profileMm[index], radiusMm);
  const bicepMm = bicepAlong;
  const handRowsMm = arm.handRowsMm.map(([along, x, y, z, a, b]) => [along, x, y, z, a + HAND_ROW_CLEARANCE_MM, b + HAND_ROW_CLEARANCE_MM].map((v) => Math.round(v * 10) / 10));
  const limbFrame: LimbFrame = { rootMm: [...arm.shoulderMm], elbowMm: [...arm.elbowMm], endMm: [...arm.wristMm], outward, radiusMm, bicepMm, profileMm, offsetsMm, sectionMm, ...(handRowsMm.length ? { handRowsMm } : {}), frontSign: limbFrontSign(piece, seams, pieces) };
  // A long sleeve reaches the hand, which the body collider leaves out: widen the wrap until points on
  // the piece (its outline and a 10 mm grid inside) clear the hand's vertices by the clearance.
  const placed: PatternPiece = { ...structuredClone(piece), arrangement: 'limb', bodyAlignment: anchor, limbFrame };
  if (arm.handMm.length) {
    const cell = 30, grid = new Map<string, Vec3[]>();
    for (const p of arm.handMm) { const key = p.map((v) => Math.floor(v / cell)).join(','); (grid.get(key) ?? grid.set(key, []).get(key)!).push(p); }
    const xs = piece.points.map((p) => p.x), ys = piece.points.map((p) => p.y), samples: Point2D[] = [...piece.points];
    for (let x = Math.min(...xs); x <= Math.max(...xs); x += 10) for (let y = Math.min(...ys); y <= Math.max(...ys); y += 10) if (pointInPolygon({ x, y }, piece.points)) samples.push({ x, y });
    // Only the part past the wrist widens (see handWiden), and only if the hand rows left it touching,
    // so the forearm keeps its closed, snug wrap and a wrist dart or vent there can close.
    const widen = (boost: number) => { if (boost > 0) { limbFrame.handBoostMm = boost; limbFrame.handFromMm = axisLength + HAND_FROM_WRIST_MM - HAND_RAMP_MM; } else { delete limbFrame.handBoostMm; delete limbFrame.handFromMm; } };
    const touches = (boost: number) => { widen(boost); return samples.some((sample) => {
      const q = mapLimbPoint(placed, sample).map((v) => v * 1000) as Vec3, key = q.map((v) => Math.floor(v / cell));
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        for (const p of grid.get(`${key[0] + dx},${key[1] + dy},${key[2] + dz}`) ?? []) if (Math.hypot(...sub(p, q)) < LIMB_CLEARANCE_MM) return true;
      }
      return false;
    }); };
    let boost = 0;
    while (boost < 80 && touches(boost)) boost += 2;
    widen(boost);
  }
  return placed;
}

/** The initial 3D position (metres) of a pattern point on a limb piece. `boostMm` widens the wrap. */
export function mapLimbPoint(piece: PatternPiece, point: Point2D, boostMm = 0): Vec3 {
  const frame = piece.limbFrame!;
  const shape = limbPatternFrame(piece.points, piece.grainDeg ?? 0);
  const u = point.x * shape.across.x + point.y * shape.across.y - shape.centerAcross;
  const w = point.x * shape.grain.x + point.y * shape.grain.y - shape.bicepAlong;
  let axis = axisCache.get(frame);
  if (!axis) { axis = limbAxis(frame.rootMm, frame.elbowMm, frame.endMm); axisCache.set(frame, axis); }
  let forward = norm(cross(axis.upper, frame.outward));
  if (forward[2] < 0) forward = scale(forward, -1);
  const along = axisPosition(frame, axis, w > 0 ? frame.bicepMm - w / Math.sqrt(1 + CAP_FLARE * CAP_FLARE) : frame.bicepMm - w);
  let offset = frame.offsetsMm ? offsetAt(frame.offsetsMm, along, axis.lengthMm) : [0, 0, 0] as Vec3;
  if (frame.sectionMm) {
    // NEW (sleeves): each row wraps on an oval like the arm's cross-section, scaled up until the row's
    // width goes exactly round it: the sleeve starts as a closed tube, its underarm seam already shut,
    // so the arm cannot slip out while the cap is pulled to the armhole. The cap flares from the bicep's oval.
    const at = w > 0 ? frame.bicepMm : along;
    const extra = boostMm + handWiden(frame, at);
    let a = profileAt(frame.sectionMm.map((oval) => oval[0]), at, axis.lengthMm) + extra;
    let b = profileAt(frame.sectionMm.map((oval) => oval[1]), at, axis.lengthMm) + extra;
    // Near and past the wrist the row also has to clear the hand: wrap on the box round both.
    const hand = w > 0 ? undefined : handRowAt(frame, along);
    if (hand) {
      const ou = dot(offset, frame.outward), ov = dot(offset, forward), hu = dot(hand.offset, frame.outward), hv = dot(hand.offset, forward);
      const lowU = Math.min(ou - a, hu - hand.a - extra), highU = Math.max(ou + a, hu + hand.a + extra);
      const lowV = Math.min(ov - b, hv - hand.b - extra), highV = Math.max(ov + b, hv + hand.b + extra);
      offset = add(scale(frame.outward, (lowU + highU) / 2), scale(forward, (lowV + highV) / 2));
      a = (highU - lowU) / 2; b = (highV - lowV) / 2;
    }
    const fit = Math.max(1, shape.widthAt(Math.min(0, w) + shape.bicepAlong) / ovalPerimeter(a, b));
    a *= fit; b *= fit;
    if (w > 0) { a += CAP_FLARE * w; b += CAP_FLARE * w; }
    const [ca, sb] = ovalAt(a, b, u);
    const p = add(axis.center(along), axis.turn(along, add(offset, scale(frame.outward, ca), scale(forward, sb * frame.frontSign))));
    return [p[0] * 0.001, p[1] * 0.001, p[2] * 0.001];
  }
  // Older files: a circle of the profile's (or one) radius.
  const body = frame.profileMm ? profileAt(frame.profileMm, w > 0 ? frame.bicepMm : along, axis.lengthMm) : frame.radiusMm;
  const base = body + boostMm + handWiden(frame, w > 0 ? frame.bicepMm : along);
  const radius = w > 0 ? base + CAP_FLARE * w : base;
  const theta = u / radius;
  const around = add(scale(frame.outward, Math.cos(theta)), scale(forward, Math.sin(theta) * frame.frontSign));
  const p = add(axis.center(along), axis.turn(along, add(offset, scale(around, radius))));
  return [p[0] * 0.001, p[1] * 0.001, p[2] * 0.001];
}

function pointInPolygon(point: Point2D, polygon: Point2D[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i], b = polygon[j];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** The band an axis position falls in, and the profile there (linear between band centres). */
function bandOf(alongMm: number, lengthMm: number): number {
  return Math.max(0, Math.min(BANDS - 1, Math.floor(alongMm / Math.max(1, lengthMm) * BANDS)));
}
/**
 * Where a row (at `cutAlong` down the cut sleeve) sits on the axis. Turning the rows at the elbow would
 * stretch the sleeve's outer side by (its distance from the axis × the turn); instead the rows close up
 * there so the outer side keeps its cut length and the inner elbow starts gathered, as a sleeve on a
 * bent arm does.
 */
const positionCache = new WeakMap<object, { s: number[]; cut: number[] }>();
function axisPosition(frame: LimbFrame, axis: LimbAxis, cutAlong: number): number {
  if (cutAlong <= 0) return cutAlong;
  let table = positionCache.get(frame);
  if (!table) {
    const elbowAlong = frame.elbowMm ? Math.hypot(...sub(frame.elbowMm, frame.rootMm)) : axis.lengthMm;
    const outer = frame.sectionMm ? Math.max(...[0, 1].map((k) => profileAt(frame.sectionMm!.map((oval) => oval[k]), elbowAlong, axis.lengthMm))) + Math.hypot(...offsetAt(frame.offsetsMm ?? [[0, 0, 0]], elbowAlong, axis.lengthMm)) : frame.radiusMm;
    const s: number[] = [], cut: number[] = [];
    for (let at = 0; at <= axis.lengthMm + 600; at += 2) { s.push(at); cut.push(at + outer * axis.angle(at)); }
    table = { s, cut }; positionCache.set(frame, table);
  }
  const { s, cut } = table;
  if (cutAlong >= cut[cut.length - 1]) return s[s.length - 1] + cutAlong - cut[cut.length - 1];
  let low = 0, high = cut.length - 1;
  while (high - low > 1) { const mid = (low + high) >> 1; if (cut[mid] <= cutAlong) low = mid; else high = mid; }
  return s[low] + (s[high] - s[low]) * (cutAlong - cut[low]) / Math.max(1e-9, cut[high] - cut[low]);
}

/** The hand row (offset and half-extents, clearance included) at a point along the arm, interpolated. */
function handRowAt(frame: LimbFrame, along: number): { offset: Vec3; a: number; b: number } | undefined {
  const rows = frame.handRowsMm;
  if (!rows?.length || along < rows[0][0]) return undefined;
  let index = 0; while (index < rows.length - 1 && rows[index + 1][0] <= along) index++;
  const row = rows[index], next = rows[Math.min(rows.length - 1, index + 1)];
  const f = next[0] > row[0] ? Math.max(0, Math.min(1, (along - row[0]) / (next[0] - row[0]))) : 0;
  const mix = (k: number) => row[k] + (next[k] - row[k]) * f;
  return { offset: [mix(1), mix(2), mix(3)], a: mix(4), b: mix(5) };
}

function profileAt(profile: number[], alongMm: number, lengthMm: number): number {
  const at = alongMm / Math.max(1, lengthMm) * profile.length - 0.5;
  if (at <= 0) return profile[0];
  if (at >= profile.length - 1) return profile[profile.length - 1];
  const index = Math.floor(at), f = at - index;
  return profile[index] * (1 - f) + profile[index + 1] * f;
}
function offsetAt(offsets: number[][], alongMm: number, lengthMm: number): Vec3 {
  return [0, 1, 2].map((k) => profileAt(offsets.map((offset) => offset[k] ?? 0), alongMm, lengthMm)) as Vec3;
}

/** The sleeve's frame across the arm: outward is world up made perpendicular to the arm; forward faces +z. */
export function limbCrossFrame(direction: Vec3): { outward: Vec3; forward: Vec3 } {
  const up: Vec3 = [0, 1, 0];
  let outward = norm(sub(up, scale(direction, dot(up, direction))));
  if (Math.hypot(...outward) < 0.5) outward = norm(cross(direction, [0, 0, 1]));
  let forward = norm(cross(direction, outward));
  if (forward[2] < 0) forward = scale(forward, -1);
  return { outward, forward };
}
/** An oval's perimeter (Ramanujan) and the point at arc length s from its outward end, as (outward, forward). */
function ovalPerimeter(a: number, b: number): number {
  const h = ((a - b) / (a + b)) ** 2;
  return Math.PI * (a + b) * (1 + 3 * h / (10 + Math.sqrt(4 - 3 * h)));
}
function ovalAt(a: number, b: number, s: number): [number, number] {
  const steps = 128, table = [0];
  for (let k = 1; k <= steps; k++) {
    const p = 2 * Math.PI * (k - 1) / steps, q = 2 * Math.PI * k / steps;
    table.push(table[k - 1] + Math.hypot(a * (Math.cos(q) - Math.cos(p)), b * (Math.sin(q) - Math.sin(p))));
  }
  const total = table[steps], t = ((s % total) + total) % total;
  let k = 1; while (k < steps && table[k] < t) k++;
  const f = (t - table[k - 1]) / Math.max(1e-12, table[k] - table[k - 1]), phi = 2 * Math.PI * (k - 1 + f) / steps;
  return [a * Math.cos(phi), b * Math.sin(phi)];
}
