// NEW: versioned, validated local project documents. Imported data never executes code.
import type { FabricPreset, LegFrame, LimbFrame, PatternNotch, PatternPiece, PoseType, SeamLink } from '../types/garment';
import { MAX_NOTCHES_PER_PIECE, normalizeNotches } from './notches';
import { BODY_CONTROL_RANGES, DEFAULT_BODY_SETTINGS, DEFAULT_SIMULATION_SETTINGS, sanitizeBodySettings } from '../types/mannequin';
import type { BodyMeasurements, BodySettings, SimulationSettings } from '../types/mannequin';
import { MOTION_IDS } from '../motion/motionIds';
import { DEFAULT_APPEARANCE, sanitizeAppearance } from '../appearance/appearance';
import type { AppearanceSettings } from '../appearance/appearance';
import type { MotionId } from '../motion/motionIds';
import { GARMENT_TEMPLATES } from '../data/templates';
import { sanitizePrint, sanitizePrintFace } from '../fabric/prints';
import { getPatternOutlines } from './seamAllowance';
import { analyzePatternTopology, seamEdgeIndices } from './sewingTopology';
import { validateSewingChain } from './sewingOperations';
import { holeBudgetError, holeCheckCost, loopOf, MAX_HOLE_CHECKS_PER_PROJECT, MAX_HOLE_POINTS, MAX_HOLES_PER_PIECE, MAX_OUTLINE_CHECKS_PER_PROJECT, pieceEdgeCount, pieceLoops } from './pieceLoops';
import type { CheckWork } from './pieceLoops';
import { sanitizeShape } from './bodySizes';
import type { BodyShape } from './bodySizes';

export interface DresserProject {
  schema: 'dresser-project';
  version: 2;
  name: string;
  templateId: string;
  pieces: PatternPiece[];
  seamLinks: SeamLink[];
  fabric: FabricPreset;
  pose: PoseType;
  body: BodySettings;
  simulation: SimulationSettings;
  /** NEW (appearance): skin, eyes, brows and hair. Optional in files; older projects get the defaults (today's look). */
  appearance: AppearanceSettings;
  /** NEW (body sizes): your own body (Custom), kept while the project uses a chart size. Absent until you first switch to a size. */
  customBody?: BodyShape;
}

export const AUTOSAVE_KEY = 'dresser.autosave.v2';
export const MAX_PROJECT_BYTES = 12 * 1024 * 1024;
export const MAX_PIECES = 64;
/**
 * ONLINE (Stage 6 review, F1): opening a project checks each seam side (and once more each seam that sews a piece to
 * itself) against its piece. With the outlines and topology reused, a check costs about the piece's edge count plus the
 * number of seams. The project's total is held to this many steps; the largest file the other limits allow (400 seams
 * on pieces of 12,000 edges) costs about 15 million. Measured figures are in limits/hobby.json.
 */
export const MAX_SEWING_CHECKS_PER_PROJECT = 20_000_000;
export function sewingCheckCost(pieces: PatternPiece[], seamLinks: SeamLink[]): number {
  const edges = new Map(pieces.map((piece) => [piece.id, pieceEdgeCount(piece)]));
  const check = (pieceId: string) => (edges.get(pieceId) ?? 0) + seamLinks.length;
  return seamLinks.reduce((sum, seam) => sum + check(seam.fromPieceId) + check(seam.toPieceId) + (seam.fromPieceId === seam.toPieceId ? check(seam.fromPieceId) : 0), 0);
}

/** NEW (fabric model 2): a fabric as a project stores it, without a preset's textile record. */
export function withoutTextile(fabric: FabricPreset): FabricPreset {
  const { textile: _textile, ...stored } = fabric;
  return stored;
}

export function createProject(templateId = GARMENT_TEMPLATES[0].id): DresserProject {
  const template = GARMENT_TEMPLATES.find((item) => item.id === templateId) ?? GARMENT_TEMPLATES[0];
  return structuredClone({
    schema: 'dresser-project', version: 2, name: template.name.toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase()),
    templateId: template.id, pieces: template.pieces.map((piece, index) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, index)), seamLinks: template.seamLinks.map((seam) => ({ ...seam, reverse: seam.reverse === true })),
    // NEW (fabric model 2): a project's fabric never stores the preset's textile record; it is looked up by ID.
    fabric: { ...withoutTextile(template.fabric), baseColor: template.id.includes('dress') ? '#a7bdb5' : template.fabric.baseColor },
    pose: 'A-pose', body: DEFAULT_BODY_SETTINGS, simulation: DEFAULT_SIMULATION_SETTINGS, appearance: DEFAULT_APPEARANCE,
  });
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function number(value: unknown, min: number, max: number, fallback?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    if (fallback !== undefined) return fallback;
    throw new Error('The project contains an invalid or out-of-range measurement.');
  }
  return value;
}
function text(value: unknown, fallback: string, max = 120): string {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback;
}
function color(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
}
function triple(value: unknown, limit: number): [number, number, number] {
  if (!Array.isArray(value) || value.length !== 3) throw new Error('A panel has an invalid 3D placement.');
  return [number(value[0], -limit, limit), number(value[1], -limit, limit), number(value[2], -limit, limit)];
}

// NEW (sleeves): a stored arm frame; anything malformed is dropped and the piece is placed flat.
// NEW (trousers): a leg frame's rows: [w, y, k, kind, cx, cz, xStart, zFront, zBack, 32 radii], at most 400 rows.
function sanitizeLegFrame(value: unknown): LegFrame | undefined {
  if (!record(value) || (value.side !== 1 && value.side !== -1) || (value.innerSign !== 1 && value.innerSign !== -1)) return undefined;
  const crotch = value.crotchYmm;
  if (typeof crotch !== 'number' || !Number.isFinite(crotch) || crotch < 100 || crotch > 3000 || !Array.isArray(value.rows) || value.rows.length < 2 || value.rows.length > 400) return undefined;
  const rows = value.rows as unknown[];
  const valid = rows.every((row, index) => Array.isArray(row) && row.length === 41 && row.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 5000)
    && row[2] >= 1 && row[2] <= 20 && (row[3] === 0 || row[3] === 1) && row.slice(9).every((r) => r >= 0 && r <= 1000) && row[7] >= row[8]
    && (index === 0 || row[0] > (rows[index - 1] as number[])[0]));
  if (!valid) return undefined;
  return { side: value.side, innerSign: value.innerSign, crotchYmm: crotch, rows: (rows as number[][]).map((row) => [...row]) };
}

function sanitizeLimbFrame(value: unknown): LimbFrame | undefined {
  if (!record(value)) return undefined;
  const vector = (item: unknown, limit: number) => Array.isArray(item) && item.length === 3 && item.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= limit) ? item as [number, number, number] : null;
  const root = vector(value.rootMm, 10000), end = vector(value.endMm, 10000), outward = vector(value.outward, 2);
  const radius = typeof value.radiusMm === 'number' && value.radiusMm >= 10 && value.radiusMm <= 500 ? value.radiusMm : null;
  const bicep = typeof value.bicepMm === 'number' && value.bicepMm >= -500 && value.bicepMm <= 2000 ? value.bicepMm : null;
  if (!root || !end || !outward || radius === null || bicep === null) return undefined;
  const length = Math.hypot(outward[0], outward[1], outward[2]);
  if (length < 0.5 || Math.hypot(end[0] - root[0], end[1] - root[1], end[2] - root[2]) < 50) return undefined;
  const elbow = vector(value.elbowMm, 10000);
  const profile = Array.isArray(value.profileMm) && value.profileMm.length >= 2 && value.profileMm.length <= 64 && value.profileMm.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 10 && v <= 500) ? { profileMm: [...value.profileMm] as number[] } : {};
  const offsets = Array.isArray(value.offsetsMm) && value.offsetsMm.length >= 2 && value.offsetsMm.length <= 64 && value.offsetsMm.every((offset) => vector(offset, 500)) ? { offsetsMm: (value.offsetsMm as number[][]).map((offset) => [...offset]) } : {};
  const sections = Array.isArray(value.sectionMm) && value.sectionMm.length >= 2 && value.sectionMm.length <= 64 && value.sectionMm.every((oval) => Array.isArray(oval) && oval.length === 2 && oval.every((v) => typeof v === 'number' && Number.isFinite(v) && v >= 5 && v <= 500)) ? { sectionMm: (value.sectionMm as number[][]).map((oval) => [...oval]) } : {};
  const handBoost = typeof value.handBoostMm === 'number' && value.handBoostMm > 0 && value.handBoostMm <= 200 && typeof value.handFromMm === 'number' && Number.isFinite(value.handFromMm) && Math.abs(value.handFromMm) <= 3000 ? { handBoostMm: value.handBoostMm, handFromMm: value.handFromMm } : {};
  const handRows = Array.isArray(value.handRowsMm) && value.handRowsMm.length <= 64 && value.handRowsMm.every((row: unknown) => Array.isArray(row) && row.length === 6 && row.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 3000)) ? { handRowsMm: value.handRowsMm.map((row: number[]) => [...row]) } : {};
  return { rootMm: [...root], ...(elbow ? { elbowMm: [...elbow] as [number, number, number] } : {}), endMm: [...end], outward: [outward[0] / length, outward[1] / length, outward[2] / length], radiusMm: radius, bicepMm: bicep, ...profile, ...offsets, ...sections, ...handRows, ...handBoost, frontSign: value.frontSign === -1 ? -1 : 1 };
}

/**
 * ONLINE (Stage 6 final review): one project's outline budget, shared by everything that reads a stranger's pieces
 * (`parseProject` and the import); a piece's checks are paid from it, then it is checked before the next piece.
 */
export function projectOutlineWork(): CheckWork { return { done: 0, limit: MAX_OUTLINE_CHECKS_PER_PROJECT }; }
export function checkProjectOutlineWork(work: CheckWork): void {
  if (work.done > work.limit) throw new Error(`Checking this project's outlines, seam allowances and holes would take more than the ${MAX_OUTLINE_CHECKS_PER_PROJECT.toLocaleString('en')} comparisons allowed for one project. Simplify the pieces, or split the pattern into several files.`);
}
/** ONLINE (F2): `spent`, when given, is charged with the comparisons its outline checks make (see getPatternOutlines). */
export function validatePiece(value: unknown, index: number, spent?: CheckWork): PatternPiece {
  if (!record(value) || !Array.isArray(value.points) || value.points.length < 3 || value.points.length > 2000) {
    throw new Error(`Pattern ${index + 1} must have 3–2,000 outline points.`);
  }
  const points = value.points.map((point) => {
    if (!record(point)) throw new Error('Invalid outline point.');
    return { x: number(point.x, -20000, 20000), y: number(point.y, -20000, 20000) };
  });
  const xs = points.map((point) => point.x), ys = points.map((point) => point.y);
  const width = Math.max(...xs) - Math.min(...xs), height = Math.max(...ys) - Math.min(...ys);
  let area = 0;
  points.forEach((point, i) => { const next = points[(i + 1) % points.length]; area += point.x * next.y - next.x * point.y; });
  if (width < 1 || height < 1 || width > 4000 || height > 4000 || Math.abs(area) < 2) throw new Error(`Pattern ${index + 1} has a degenerate outline or exceeds 4 metres. Check the file units.`);
  // NEW (holes): inner loops in the piece frame. Their geometry is checked by getPatternOutlines below.
  let holes: Array<Array<{ x: number; y: number }>> = [];
  if (value.holes !== undefined) {
    if (!Array.isArray(value.holes) || value.holes.length > MAX_HOLES_PER_PIECE) throw new Error(`Pattern ${index + 1}: holes must be a list of at most ${MAX_HOLES_PER_PIECE} loops.`);
    holes = value.holes.map((hole) => {
      if (!Array.isArray(hole) || hole.length < 3 || hole.length > MAX_HOLE_POINTS) throw new Error(`Pattern ${index + 1}: each hole needs 3–${MAX_HOLE_POINTS} points.`);
      return hole.map((point) => {
        if (!record(point)) throw new Error('Invalid hole point.');
        return { x: number(point.x, -20000, 20000), y: number(point.y, -20000, 20000) };
      });
    });
  }
  const edgeCount = points.length + holes.reduce((sum, hole) => sum + hole.length, 0);
  const placement = record(value.placement3D) ? value.placement3D : null;
  const curve = placement && record(placement.curvature) ? placement.curvature : null;
  const offset = record(value.layoutOffsetMm) ? value.layoutOffsetMm : null;
  // NEW: persist an explicit interpretation; old projects keep their previous boundaries.
  const mode = value.seamAllowanceMode;
  if (mode !== undefined && mode !== 'none' && mode !== 'outside' && mode !== 'inside') throw new Error('Unknown seam allowance mode.');
  let overrides: Array<number | null> | undefined;
  if (value.seamAllowanceOverridesMm !== undefined) {
    if (!Array.isArray(value.seamAllowanceOverridesMm) || value.seamAllowanceOverridesMm.length !== edgeCount) throw new Error('Seam allowance overrides must match the pattern edges.');
    overrides = value.seamAllowanceOverridesMm.map((width) => width === null ? null : number(width, 0, 100));
  }
  // NEW: older projects have no alignment marker; new projects retain anatomical anchors.
  if (value.bodyAlignment !== undefined && !['upper-body', 'waist', 'hips', 'manual', 'left-arm', 'right-arm', 'left-leg', 'right-leg'].includes(String(value.bodyAlignment))) throw new Error('The piece has an invalid body alignment mode.');
  // NEW (sleeves): notches; one that no longer fits the outline is dropped rather than refusing the file.
  let notches: PatternNotch[] = [];
  if (value.notches !== undefined) {
    if (!Array.isArray(value.notches) || value.notches.length > MAX_NOTCHES_PER_PIECE) throw new Error(`Pattern ${index + 1}: notches must be a list of at most ${MAX_NOTCHES_PER_PIECE}.`);
    notches = value.notches.flatMap((notch) => record(notch) && typeof notch.edge === 'number' && Number.isInteger(notch.edge) && notch.edge >= 0 && notch.edge < edgeCount
      && typeof notch.t === 'number' && Number.isFinite(notch.t) ? [{ edge: notch.edge, t: Math.max(0, Math.min(1, notch.t)), count: (notch.count === 2 || notch.count === 3 ? notch.count : 1) as 1 | 2 | 3 }] : []);
  }
  const limbFrame = sanitizeLimbFrame(value.limbFrame), legFrame = sanitizeLegFrame(value.legFrame);
  // NEW (prints): grain, print offset and facing are display only; absent in older files.
  const printOffset = record(value.printOffsetMm) ? value.printOffsetMm : null, printFace = sanitizePrintFace(value.printFace);
  const piece: PatternPiece = {
    id: text(value.id, `piece-${index}`), name: text(value.name, `Piece ${index + 1}`),
    side: value.side === 'back' ? 'back' : 'front', points, ...(holes.length ? { holes } : {}),
    seamAllowanceMm: value.seamAllowanceMm === undefined ? 10 : number(value.seamAllowanceMm, 0, 100),
    seamAllowanceMode: mode === 'outside' || mode === 'inside' ? mode : 'none', seamAllowanceOverridesMm: overrides, color: color(value.color, '#a7bdb5'),
    symmetry: value.symmetry === true, arrangement: value.arrangement === 'flat' ? 'flat' : value.arrangement === 'wrapped' ? 'wrapped' : value.arrangement === 'limb' ? 'limb' : value.arrangement === 'leg' ? 'leg' : undefined,
    pinTop: value.pinTop === true,
    bodyAlignment: value.bodyAlignment === 'upper-body' || value.bodyAlignment === 'waist' || value.bodyAlignment === 'hips' || value.bodyAlignment === 'manual'
      || value.bodyAlignment === 'left-arm' || value.bodyAlignment === 'right-arm' || value.bodyAlignment === 'left-leg' || value.bodyAlignment === 'right-leg' ? value.bodyAlignment : undefined,
    ...(value.limbFlip === true ? { limbFlip: true } : {}),
    ...(limbFrame ? { limbFrame } : {}),
    ...(value.legFlip === true ? { legFlip: true } : {}),
    ...(legFrame ? { legFrame } : {}),
    // NEW: layout is a drawing-table coordinate, independent of bounded physical cut dimensions.
    layoutOffsetMm: offset ? { x: number(offset.x, -1000000, 1000000), y: number(offset.y, -1000000, 1000000) } : undefined,
    placement3D: {
      positionMm: placement ? triple(placement.positionMm, 10000) : [0, 1150, value.side === 'back' ? -250 : 250],
      rotationDeg: placement ? triple(placement.rotationDeg, 3600) : [0, 0, 0],
      curvature: { axis: curve?.axis === 'y' ? 'y' : curve?.axis === 'z' ? 'z' : 'x', amount: number(curve?.amount, -3, 3, 0) },
    },
    ...(value.grainDeg !== undefined ? { grainDeg: number(value.grainDeg, -360, 360) } : {}),
    ...(printOffset ? { printOffsetMm: { x: number(printOffset.x, -10000, 10000), y: number(printOffset.y, -10000, 10000) } } : {}),
    ...(printFace ? { printFace } : {}),
  };
  const outlines = getPatternOutlines(piece, spent);
  if (outlines.error) throw new Error(`${piece.name}: ${outlines.error}`);
  const merged = normalizeNotches(piece, notches);
  if (merged.length) piece.notches = merged;
  // NEW (sleeves): a limb piece needs its arm frame; without one it falls back to a flat panel.
  if (piece.arrangement === 'limb' && !piece.limbFrame) piece.arrangement = 'flat';
  if (piece.arrangement === 'leg' && !piece.legFrame) piece.arrangement = 'flat';
  return piece;
}

/**
 * ONLINE (opened-file bound 4): the work of checking every piece's holes, counted from the raw
 * file before any piece is checked. A piece over its own budget is named; then the project's total is checked.
 * Malformed pieces count nothing here: validatePiece refuses them with its own message.
 */
function checkHoleBudgets(rawPieces: unknown[]): void {
  const loop = (value: unknown): Array<{ x: number; y: number }> | null => Array.isArray(value) && value.length <= MAX_HOLE_POINTS
    ? value.map((point) => record(point) ? { x: Number(point.x), y: Number(point.y) } : { x: NaN, y: NaN }) : null;
  let total = 0;
  rawPieces.forEach((raw, index) => {
    if (!record(raw) || !Array.isArray(raw.holes) || !raw.holes.length || raw.holes.length > MAX_HOLES_PER_PIECE || !Array.isArray(raw.points) || raw.points.length > 2000) return;
    const outline = loop(raw.points), holes = raw.holes.map(loop);
    if (!outline || holes.some((hole) => !hole)) return;
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 60) : `Pattern ${index + 1}`;
    const error = holeBudgetError(outline, holes as Array<Array<{ x: number; y: number }>>);
    if (error) throw new Error(`${name}: ${error}`);
    total += holeCheckCost(outline, holes as Array<Array<{ x: number; y: number }>>);
  });
  if (total > MAX_HOLE_CHECKS_PER_PROJECT) throw new Error(`Checking this project's holes would take ${Math.round(total).toLocaleString('en')} comparisons; the limit is ${MAX_HOLE_CHECKS_PER_PROJECT.toLocaleString('en')} for one project. Simplify the holes, or split the pattern into several files.`);
}

export function parseProject(source: string): DresserProject {
  if (source.length > MAX_PROJECT_BYTES) throw new Error('This project is too large (maximum 12 MB).');
  const data: unknown = JSON.parse(source);
  if (!record(data) || !Array.isArray(data.pieces)) throw new Error('This is not a Dresser project or pattern JSON.');
  if (data.version !== undefined && data.version !== 2 && data.version !== 1) throw new Error('This project uses an unsupported format version.');
  if (data.pieces.length < 1 || data.pieces.length > MAX_PIECES) throw new Error('A project must contain 1–64 pattern pieces.');
  const base = createProject(typeof data.templateId === 'string' ? data.templateId : undefined);
  checkHoleBudgets(data.pieces);
  // ONLINE (Stage 6 review, F2): each piece's outline checks are paid from its own budget; the project's sum is
  // checked after every piece, so a project over its budget is refused before the next piece is checked.
  const outlineWork = projectOutlineWork();
  const pieces = data.pieces.map((raw, index) => {
    const piece = validatePiece(raw, index, outlineWork);
    checkProjectOutlineWork(outlineWork);
    return piece;
  });
  if (new Set(pieces.map((piece) => piece.id)).size !== pieces.length) throw new Error('The project contains duplicate piece identifiers.');
  const byId = new Map(pieces.map((piece) => [piece.id, piece]));
  const seamLinks: SeamLink[] = [];
  if (Array.isArray(data.seamLinks) && data.seamLinks.length > 400) throw new Error('A project can contain at most 400 sewing connections.');
  if (Array.isArray(data.seamLinks)) for (const seam of data.seamLinks) {
    if (!record(seam) || typeof seam.fromPieceId !== 'string' || typeof seam.toPieceId !== 'string') throw new Error('Invalid seam definition.');
    const from = byId.get(seam.fromPieceId), to = byId.get(seam.toPieceId);
    if (!from || !to) throw new Error('A seam points to a missing piece.');
    const edge = (value: unknown, count: number) => value === undefined ? undefined : number(value, 0, count - 1);
    // NEW: retain compound sewing boundaries in backups and reject ambiguous chains.
    const chain = (value: unknown, piece: PatternPiece): number[] | undefined => {
      if (value === undefined) return undefined;
      const count = pieceEdgeCount(piece);
      if (!Array.isArray(value) || !value.length || value.length > count) throw new Error('A sewing edge chain must contain valid outline segments.');
      const indices = value.map((index) => {
        if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= count) throw new Error('A sewing edge chain references an invalid outline segment.');
        return index;
      });
      if (new Set(indices).size !== indices.length) throw new Error('A sewing edge chain contains repeated edges.');
      // NEW (holes): a chain stays on one loop (the outline or one hole) and goes round it once at most.
      // ONLINE (F1): the loops are consecutive index ranges, so staying on one is a range test, not a search per index.
      const loops = pieceLoops(piece), loop = loopOf(loops, indices[0])!;
      if (indices.some((index) => index < loop.start || index >= loop.start + loop.count)) throw new Error('A sewing edge chain must stay on one outline or hole.');
      let travelled = 0;
      for (let i = 1; i < indices.length; i++) travelled += (indices[i] - indices[i - 1] + loop.count) % loop.count;
      if (travelled >= loop.count) throw new Error('A sewing edge chain must follow the outline in order.');
      return indices;
    };
    const fromEdges = chain(seam.fromEdges, from), toEdges = chain(seam.toEdges, to);
    const fromEdge = edge(seam.fromEdge, pieceEdgeCount(from)) ?? fromEdges?.[0], toEdge = edge(seam.toEdge, pieceEdgeCount(to)) ?? toEdges?.[0];
    if ((fromEdge !== undefined && !Number.isInteger(fromEdge)) || (toEdge !== undefined && !Number.isInteger(toEdge)) || (fromEdge === undefined) !== (toEdge === undefined)) throw new Error('A seam must reference two valid polygon edges.');
    if ((fromEdges && fromEdges[0] !== fromEdge) || (toEdges && toEdges[0] !== toEdge)) throw new Error('A sewing edge must start at the first segment in its chain.');
    const sourceEdges = fromEdges ?? (fromEdge === undefined ? [] : [fromEdge]);
    const targetEdges = toEdges ?? (toEdge === undefined ? [] : [toEdge]);
    const targetSet = new Set(targetEdges); // ONLINE (F1): a set, not a search of the other chain for every segment
    if (from.id === to.id && (!sourceEdges.length || sourceEdges.some((index) => targetSet.has(index)))) throw new Error('Sewing within one piece requires two different edges with no shared segments.');
    if (seam.kind !== undefined && seam.kind !== 'seam' && seam.kind !== 'dart') throw new Error('Unknown sewing connection kind.');
    if (seam.kind === 'dart' && from.id !== to.id) throw new Error('A dart must sew two edges of the same piece.');
    // NEW (sleeves): part-edge spans, match points, group and detail. Absent in older files.
    const span = (value: unknown, name: string): [number, number] | undefined => {
      if (value === undefined) return undefined;
      if (!Array.isArray(value) || value.length !== 2) throw new Error(`A seam's ${name} must be two fractions.`);
      const a = number(value[0], 0, 1), b = number(value[1], 0, 1);
      if (!(b - a >= 0.001)) throw new Error(`A seam's ${name} must run forwards along its edge.`);
      return a <= 1e-9 && b >= 1 - 1e-9 ? undefined : [a, b];
    };
    const fromSpan = span(seam.fromSpan, 'start span'), toSpan = span(seam.toSpan, 'end span');
    let matches: Array<[number, number]> | undefined;
    if (seam.matches !== undefined) {
      if (!Array.isArray(seam.matches) || seam.matches.length > 64) throw new Error('A seam can carry at most 64 match points.');
      matches = seam.matches.map((match) => {
        if (!Array.isArray(match) || match.length !== 2) throw new Error('A seam match point must be two fractions.');
        return [number(match[0], 0, 1), number(match[1], 0, 1)] as [number, number];
      });
      if (!matches.length) matches = undefined;
    }
    if (seam.detail !== undefined && seam.detail !== 'auto' && seam.detail !== 'fine') throw new Error('Unknown seam detail.');
    seamLinks.push({
      id: text(seam.id, `seam-${seamLinks.length}`), fromPieceId: from.id, toPieceId: to.id,
      color: color(seam.color, '#6366f1'), fromEdge, toEdge, reverse: seam.reverse === true,
      ...(fromEdges ? { fromEdges } : {}), ...(toEdges ? { toEdges } : {}),
      ...(seam.kind === 'dart' || seam.kind === 'seam' ? { kind: seam.kind } : {}),
      ...(fromSpan ? { fromSpan } : {}), ...(toSpan ? { toSpan } : {}), ...(matches ? { matches } : {}),
      ...(typeof seam.group === 'string' && seam.group.trim() ? { group: seam.group.trim().slice(0, 120) } : {}),
      ...(seam.detail === 'fine' ? { detail: 'fine' as const } : {}),
    });
  }
  const sewingCost = sewingCheckCost(pieces, seamLinks);
  if (sewingCost > MAX_SEWING_CHECKS_PER_PROJECT) throw new Error(`Checking this project's sewing would take ${sewingCost.toLocaleString('en')} steps; the limit is ${MAX_SEWING_CHECKS_PER_PROJECT.toLocaleString('en')} for one project. Use fewer or shorter sewing connections, or split the pattern into several files.`);
  // NEW: migrate exact V-dart leg pairs from the old manual endpoint default.
  // Sewing a recognized dart means mouth-to-mouth and tip-to-tip; no cut geometry is changed.
  // ONLINE (F1): the same test as before, answered from a set rather than by searching `b` for every segment of `a`.
  const sameEdges = (a: number[], b: number[]) => { if (a.length !== b.length) return false; const set = new Set(b); return a.every((edge) => set.has(edge)); };
  for (const seam of seamLinks) {
    if (seam.fromPieceId !== seam.toPieceId) continue;
    const piece = byId.get(seam.fromPieceId)!;
    const from = seamEdgeIndices(seam, 'from'), to = seamEdgeIndices(seam, 'to');
    const recognized = analyzePatternTopology(piece, []).darts.some((dart) =>
      (sameEdges(dart.legA, from) && sameEdges(dart.legB, to)) || (sameEdges(dart.legA, to) && sameEdges(dart.legB, from)));
    if (recognized) { seam.kind = 'dart'; seam.reverse = true; }
    else if (seam.kind === 'dart') throw new Error('A saved dart must reference its two complete recognized legs.');
  }
  if (new Set(seamLinks.map((seam) => seam.id)).size !== seamLinks.length) throw new Error('The project contains duplicate sewing identifiers.');
  // NEW: a saved joined shoulder/side may skip only the legs of a closed dart.
  for (const seam of seamLinks) for (const side of ['from', 'to'] as const) {
    const indices = seamEdgeIndices(seam, side); if (!indices.length) continue;
    const piece = byId.get(side === 'from' ? seam.fromPieceId : seam.toPieceId)!;
    const validation = validateSewingChain(piece, seamLinks, indices);
    if (!validation.valid) throw new Error(`${piece.name}: ${validation.error}`);
  }
  const f = record(data.fabric) ? data.fabric : {};
  const fabric: FabricPreset = {
    id: text(f.id, base.fabric.id), name: text(f.name, base.fabric.name), baseColor: color(f.baseColor, base.fabric.baseColor),
    roughness: number(f.roughness, 0, 1, base.fabric.roughness), metallic: number(f.metallic, 0, 1, base.fabric.metallic),
    weightGsm: number(f.weightGsm, 20, 1200, base.fabric.weightGsm), drapeStiffness: number(f.drapeStiffness, 0, 1, base.fabric.drapeStiffness),
  };
  // NEW (prints): an unknown or missing print means plain fabric, as before.
  const print = sanitizePrint(f.print, fabric.baseColor); if (print) fabric.print = print;
  // NEW (fabric model 2): older projects keep classic physics. Textile constants are not stored: a
  // preset's come from FABRIC_PRESETS by ID (src/physics/fabricPhysics.ts).
  if (f.physics === 'textile') fabric.physics = 'textile';
  const bodyData = record(data.body) ? data.body : {};
  const bodyMeasurements = record(bodyData.measurements) ? bodyData.measurements : {};
  const measurements = { ...base.body.measurements };
  for (const key of Object.keys(BODY_CONTROL_RANGES) as (keyof BodyMeasurements)[]) if (typeof bodyMeasurements[key] === 'number') measurements[key] = bodyMeasurements[key] as number;
  const breasts = { ...base.body.breasts };
  if (record(bodyData.breasts)) for (const key of Object.keys(breasts) as (keyof typeof breasts)[]) if (typeof bodyData.breasts[key] === 'number') breasts[key] = bodyData.breasts[key] as number;
  // NEW (body sizes): the size the body is; an unknown size opens as Custom with the same measurements.
  const body = sanitizeBodySettings({ measurements, breasts, color: color(bodyData.color, base.body.color), showMeasurements: bodyData.showMeasurements === true, size: bodyData.size as BodySettings['size'] });
  const settings = record(data.simulation) ? data.simulation : {};
  return {
    schema: 'dresser-project', version: 2, name: text(data.name, base.name), templateId: text(data.templateId, 'custom'),
    pieces, seamLinks, fabric, body,
    pose: data.pose === 'T-pose' || data.pose === 'Relaxed' ? data.pose : 'A-pose',
    simulation: { quality: settings.quality === 'preview' || settings.quality === 'precise' ? settings.quality : 'balanced', windStrength: number(settings.windStrength, 0, 2, 0), autoPause: settings.autoPause !== false,
      // NEW: older projects have no motion; walk is the only one so far.
      motion: MOTION_IDS.includes(settings.motion as MotionId) ? settings.motion as MotionId : 'walk' },
    appearance: sanitizeAppearance(data.appearance),
    ...(record(data.customBody) ? { customBody: sanitizeShape(data.customBody) } : {}),
  };
}

export function getAutosavedProject(): DresserProject | null {
  try { const data = localStorage.getItem(AUTOSAVE_KEY); return data ? parseProject(data) : null; }
  catch { return null; }
}
