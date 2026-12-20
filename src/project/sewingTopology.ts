// NEW: Keep dense imported contour segments addressable while exposing complete sewing edges.
// Closing a boundary dart changes only this logical perimeter; editable cutting geometry stays intact.
import type { PatternPiece, Point2D, SeamLink } from '../types/garment';
import { getPatternOutlines } from './seamAllowance';
import type { PatternOutlines, PatternStitchEdge } from './seamAllowance';
import { pieceLoops } from './pieceLoops';

export interface SewingEdge {
  id: string;
  edgeIndices: number[];
  lengthMm: number;
  kind: 'boundary' | 'dart-leg';
  dartId?: string;
  label: string;
}
export interface PatternDart {
  id: string;
  tipIndex: number;
  legA: number[];
  legB: number[];
  mouthA: Point2D;
  mouthB: Point2D;
  depthMm: number;
  intakeMm: number;
  closed: boolean;
  seamId?: string;
  /** NEW (holes): 'v' = an inward V on the outline; 'fisheye' = a diamond hole, sewn side to side. */
  shape: 'v' | 'fisheye';
  /** NEW (holes): tip positions on the stitch line (one for a V, two for a fisheye). */
  tips: Point2D[];
}
export interface PatternTopology { edges: SewingEdge[]; darts: PatternDart[] }
interface Direction { x: number; y: number; length: number }
const EPS = 1e-6;
const CORNER_ANGLE = 35 * Math.PI / 180;
const DART_OPENING = 65 * Math.PI / 180;
const DART_LEG_BEND = 12 * Math.PI / 180;

/** NEW: Explicit chains retain their source traversal order; old one-edge projects remain readable. */
export function seamEdgeIndices(seam: SeamLink, side: 'from' | 'to'): number[] {
  const chain = side === 'from' ? seam.fromEdges : seam.toEdges;
  const edge = side === 'from' ? seam.fromEdge : seam.toEdge;
  return chain?.length ? [...chain] : edge === undefined ? [] : [edge];
}

/** NEW: Sum sewn material lengths, excluding the gap across a closed dart's flat-pattern intake. */
export function sewingEdgeLength(piece: PatternPiece, indices: number[]): number {
  return edgesLength(getPatternOutlines(piece).stitchEdges, indices);
}
/** ONLINE (Stage 6 review, F1): the same sum from stitch edges already at hand; topology fetches them once per piece. */
function edgesLength(edges: PatternStitchEdge[], indices: number[]): number {
  return indices.reduce((sum, index) => {
    const edge = edges[index];
    return sum + (edge ? Math.hypot(edge.b.x - edge.a.x, edge.b.y - edge.a.y) : 0);
  }, 0);
}
function signedArea(points: Point2D[]): number {
  return points.reduce((sum, point, index) => {
    const next = points[(index + 1) % points.length];
    return sum + point.x * next.y - next.x * point.y;
  }, 0) / 2;
}
function direction(a: Point2D, b: Point2D): Direction {
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  return { x: length > EPS ? (b.x - a.x) / length : 0, y: length > EPS ? (b.y - a.y) / length : 0, length };
}
function angle(a: Direction, b: Direction): number {
  return Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
}
function sameEdges(a: number[], b: number[]): boolean {
  if (a.length !== b.length || !a.length) return false;
  const values = new Set(a);
  return values.size === a.length && b.every((value) => values.has(value));
}

/**
 * NEW: Detect narrow inward V candidates, not ordinary convex corners or smooth curved boundaries.
 * This is a geometric suggestion; a deep V-neck can have the same silhouette and still needs review.
 * Mirroring reverses the winding and signed turn together, so recognition is reflection-invariant.
 */
function recognizeDarts(piece: PatternPiece, closing: ClosingSeam[], directions: Direction[], usable: number[], stitchEdges: PatternStitchEdge[]): PatternDart[] {
  const points = piece.points, count = points.length, winding = Math.sign(signedArea(points));
  if (!winding || usable.length < 5) return [];
  const positionByEdge = new Map(usable.map((edge, index) => [edge, index]));
  const nextUsable = (edge: number, step: number) => {
    const at = positionByEdge.get(edge)!;
    return usable[(at + step + usable.length) % usable.length];
  };
  const darts: PatternDart[] = [], occupied = new Set<number>();
  for (const outgoing of usable) {
    const incoming = nextUsable(outgoing, -1), turn = angle(directions[incoming], directions[outgoing]);
    if (turn * winding >= 0 || Math.PI - Math.abs(turn) > DART_OPENING) continue;
    // Walk any collinear/resampled segments to the material corner at each dart mouth.
    // ONLINE (F1): leg A is walked backwards into a list reversed once, and looked up in a set, not unshifted and searched.
    const walkedA: number[] = [], legB = [outgoing];
    let cursor = incoming;
    for (let step = 1; step < usable.length - 2; step++) {
      const previous = nextUsable(cursor, -1);
      if (previous === outgoing || Math.abs(angle(directions[previous], directions[cursor])) > DART_LEG_BEND
        || Math.abs(angle(directions[previous], directions[incoming])) > DART_LEG_BEND) break;
      walkedA.push(previous); cursor = previous;
    }
    const legA = [...walkedA.reverse(), incoming], inLegA = new Set(legA);
    cursor = outgoing;
    for (let step = 1; step < usable.length - legA.length - 1; step++) {
      const following = nextUsable(cursor, 1);
      if (inLegA.has(following) || Math.abs(angle(directions[cursor], directions[following])) > DART_LEG_BEND
        || Math.abs(angle(directions[outgoing], directions[following])) > DART_LEG_BEND) break;
      legB.push(following); cursor = following;
    }
    const mouthA = points[legA[0]], mouthB = points[(legB[legB.length - 1] + 1) % count];
    const tip = points[outgoing];
    const lengthA = legA.reduce((sum, index) => sum + directions[index].length, 0);
    const lengthB = legB.reduce((sum, index) => sum + directions[index].length, 0);
    const intakeMm = Math.hypot(mouthB.x - mouthA.x, mouthB.y - mouthA.y);
    const mouth = direction(mouthA, mouthB);
    const depthMm = Math.abs((tip.x - mouthA.x) * mouth.y - (tip.y - mouthA.y) * mouth.x);
    if (Math.min(lengthA, lengthB) < 8 || Math.min(lengthA, lengthB) / Math.max(lengthA, lengthB) < 0.65
      || depthMm < 8 || intakeMm < 1 || intakeMm > depthMm * 1.4
      || [...legA, ...legB].some((index) => occupied.has(index))) continue;
    // NEW: opposite traversal joins mouth to mouth; a legacy mouth-to-tip seam is not a closed dart.
    // ONLINE (F1): `closing` holds only this piece's reversed self-seams, with their edge lists read once per pass.
    const closedBy = closing.find(({ from, to }) =>
      (sameEdges(from, legA) && sameEdges(to, legB)) || (sameEdges(from, legB) && sameEdges(to, legA)))?.seam;
    darts.push({ id: `${piece.id}:dart:${outgoing}`, tipIndex: outgoing, legA, legB,
      mouthA: { ...stitchEdges[legA[0]].a }, mouthB: { ...stitchEdges[legB[legB.length - 1]].b },
      depthMm, intakeMm, closed: Boolean(closedBy), seamId: closedBy?.id, shape: 'v', tips: [{ ...stitchEdges[outgoing].a }] });
    for (const index of [...legA, ...legB]) occupied.add(index);
  }
  return darts;
}

/**
 * NEW: Ordinary sampled curves are a single edge between material corners. Dart mouths and tips
 * remain explicit until sewn. After closure, the surviving runs on each side of the mouth are
 * traversed as one edge, preserving original segment IDs and excluding both sewn dart legs.
 */
export function analyzePatternTopology(piece: PatternPiece, seams: SeamLink[]): PatternTopology {
  // ONLINE (F1): reused while the piece's outlines and the seams that can close its darts are unchanged.
  const outlines = getPatternOutlines(piece), closers = dartClosers(piece, seams), cached = TOPOLOGY.get(piece);
  if (cached && cached.outlines === outlines && cached.id === piece.id && sameClosers(cached.closers, closers)) return cached.value;
  const closing = closers.map(({ seam }) => ({ seam, from: seamEdgeIndices(seam, 'from'), to: seamEdgeIndices(seam, 'to') }));
  const outline = outlineTopology(piece, closing, outlines.stitchEdges);
  let value = outline;
  if (piece.holes?.length) {
    const holes = holeTopology(piece, closing, outline.darts.length, outlines.stitchEdges);
    value = { edges: [...outline.edges, ...holes.edges], darts: [...outline.darts, ...holes.darts] };
  }
  TOPOLOGY.set(piece, { outlines, id: piece.id, closers, value });
  return value;
}

/**
 * ONLINE (Stage 6 review, F1): a piece's topology, kept until its outlines (getPatternOutlines returns the same object
 * while the geometry and allowances are unchanged) or the seams that can close its darts change. Opening a project
 * checks every seam side against its piece's topology, and the editor asks for every piece's topology after each
 * change; both reuse it, so it is worked out once per piece. Callers treat the result as read-only.
 * Only seams that sew the piece to itself in reverse can close a dart; they are compared by object, id, single edges
 * and edge lists (by list and length: seam lists are replaced, not edited, when a seam changes).
 */
interface DartCloser { seam: SeamLink; id: string; fromEdge?: number; toEdge?: number; fromEdges?: number[]; toEdges?: number[]; fromCount: number; toCount: number }
interface ClosingSeam { seam: SeamLink; from: number[]; to: number[] }
interface CachedTopology { outlines: PatternOutlines; id: string; closers: DartCloser[]; value: PatternTopology }
const TOPOLOGY = new WeakMap<PatternPiece, CachedTopology>();
function dartClosers(piece: PatternPiece, seams: SeamLink[]): DartCloser[] {
  return seams.flatMap((seam) => seam.fromPieceId === piece.id && seam.toPieceId === piece.id && seam.reverse === true
    ? [{ seam, id: seam.id, fromEdge: seam.fromEdge, toEdge: seam.toEdge, fromEdges: seam.fromEdges?.slice(), toEdges: seam.toEdges?.slice(), fromCount: seam.fromEdges?.length ?? 0, toCount: seam.toEdges?.length ?? 0 }] : []);
}
// ONLINE (Stage 6 final review): edge lists are kept as copies and compared value by value, so a list edited in place
// is seen as a change.
function sameList(a: number[] | undefined, b: number[] | undefined): boolean {
  return a === b || (a !== undefined && b !== undefined && a.length === b.length && a.every((value, index) => Object.is(value, b[index])));
}
function sameClosers(a: DartCloser[], b: DartCloser[]): boolean {
  return a.length === b.length && a.every((closer, index) => {
    const other = b[index];
    return closer.seam === other.seam && closer.id === other.id && closer.fromEdge === other.fromEdge && closer.toEdge === other.toEdge
      && sameList(closer.fromEdges, other.fromEdges) && sameList(closer.toEdges, other.toEdges) && closer.fromCount === other.fromCount && closer.toCount === other.toCount;
  });
}

function sewnAsDart(closing: ClosingSeam[], legA: number[], legB: number[]): SeamLink | undefined {
  return closing.find(({ from, to }) => (sameEdges(from, legA) && sameEdges(to, legB)) || (sameEdges(from, legB) && sameEdges(to, legA)))?.seam;
}

/**
 * NEW (holes): each hole's edges, split at its corners like the outline's. A hole with exactly two
 * sharp tips and two similar sides, much narrower than long, is a fisheye dart: its sides sew tip
 * to tip. Like a V dart this is a suggestion that the user closes; a closed dart's sides leave the
 * sewing edges. Any other hole stays a cut-out whose edges can be sewn by hand (a gusset or facing).
 */
function holeTopology(piece: PatternPiece, closing: ClosingSeam[], dartsBefore: number, stitchEdges: PatternStitchEdge[]): PatternTopology {
  const edges: SewingEdge[] = [], darts: PatternDart[] = [];
  for (const loop of pieceLoops(piece).slice(1)) {
    const points = loop.points, count = loop.count;
    const directions = points.map((point, index) => direction(point, points[(index + 1) % count]));
    const usable = directions.flatMap((edge, index) => edge.length > EPS ? [index] : []);
    if (usable.length < 2) continue;
    const turnAt = (position: number) => angle(directions[usable[(position + usable.length - 1) % usable.length]], directions[usable[position]]);
    const cornerPositions = usable.flatMap((_, position) => Math.abs(turnAt(position)) >= CORNER_ANGLE ? [position] : []);
    const isCorner = new Set(cornerPositions); // ONLINE (F1): looked up for every position; a list search made it n²
    const groups: number[][] = [];
    const first = cornerPositions[0] ?? 0;
    for (let step = 0; step < usable.length; step++) {
      const position = (first + step) % usable.length;
      if (!groups.length || isCorner.has(position)) groups.push([]);
      groups[groups.length - 1].push(usable[position]);
    }
    const global = (local: number) => loop.start + local;
    let dart: PatternDart | undefined;
    if (groups.length === 2 && cornerPositions.length === 2 && cornerPositions.every((position) => Math.PI - Math.abs(turnAt(position)) <= DART_OPENING)) {
      const [sideA, sideB] = groups;
      const length = (group: number[]) => group.reduce((sum, index) => sum + directions[index].length, 0);
      const lengthA = length(sideA), lengthB = length(sideB);
      const tipA = points[sideA[0]], tipB = points[sideB[0]], axis = direction(tipA, tipB);
      const offAxis = (index: number) => Math.abs((points[index].x - tipA.x) * axis.y - (points[index].y - tipA.y) * axis.x);
      const widest = (group: number[]) => group.reduce((best, index) => offAxis(index) > offAxis(best) ? index : best, group[0]);
      const wideA = widest(sideA), wideB = widest(sideB), intakeMm = offAxis(wideA) + offAxis(wideB);
      if (Math.min(lengthA, lengthB) >= 8 && Math.min(lengthA, lengthB) / Math.max(lengthA, lengthB) >= 0.65
        && axis.length >= 8 && intakeMm >= 0.5 && intakeMm <= axis.length * 0.7) {
        const legA = sideA.map(global), legB = sideB.map(global), closedBy = sewnAsDart(closing, legA, legB);
        dart = { id: `${piece.id}:dart:${global(sideA[0])}`, tipIndex: global(sideA[0]), legA, legB,
          mouthA: { ...stitchEdges[global(wideA)].a }, mouthB: { ...stitchEdges[global(wideB)].a },
          depthMm: axis.length, intakeMm, closed: Boolean(closedBy), seamId: closedBy?.id, shape: 'fisheye',
          tips: [{ ...stitchEdges[legA[0]].a }, { ...stitchEdges[legB[0]].a }] };
        darts.push(dart);
      }
    }
    groups.forEach((group, side) => {
      if (dart?.closed) return;
      const edgeIndices = group.map(global);
      edges.push({ id: `${piece.id}:edge:${edgeIndices.join(',')}`, edgeIndices, lengthMm: edgesLength(stitchEdges, edgeIndices),
        kind: dart ? 'dart-leg' : 'boundary', dartId: dart?.id,
        label: dart ? `Dart ${dartsBefore + darts.length} · leg ${side ? 'B' : 'A'}` : `H${loop.hole + 1}·E${group[0] + 1}` });
    });
  }
  return { edges, darts };
}

function outlineTopology(piece: PatternPiece, closing: ClosingSeam[], stitchEdges: PatternStitchEdge[]): PatternTopology {
  const points = piece.points;
  if (points.length < 3) return { edges: [], darts: [] };
  const count = points.length;
  const directions = points.map((point, index) => direction(point, points[(index + 1) % count]));
  const usable = directions.flatMap((edge, index) => edge.length > EPS ? [index] : []);
  if (!usable.length) return { edges: [], darts: [] };
  const darts = recognizeDarts(piece, closing, directions, usable, stitchEdges);
  const starts = new Set<number>();
  usable.forEach((current, position) => {
    const previous = usable[(position + usable.length - 1) % usable.length];
    if (Math.abs(angle(directions[previous], directions[current])) >= CORNER_ANGLE) starts.add(current);
  });
  // ONLINE (F1): positions and dart numbers from maps, not a search of the lists for every dart and every edge.
  const positionOf = new Map(usable.map((edge, position) => [edge, position])), dartNumber = new Map(darts.map((dart, index) => [dart, index + 1]));
  const removed = new Set<number>(), legOwner = new Map<number, { dart: PatternDart; leg: 'A' | 'B' }>();
  for (const dart of darts) {
    starts.add(dart.legA[0]); starts.add(dart.legB[0]);
    const last = dart.legB[dart.legB.length - 1], after = usable[((positionOf.get(last) ?? -1) + 1) % usable.length];
    starts.add(after);
    for (const index of dart.legA) { if (dart.closed) removed.add(index); else legOwner.set(index, { dart, leg: 'A' }); }
    for (const index of dart.legB) { if (dart.closed) removed.add(index); else legOwner.set(index, { dart, leg: 'B' }); }
  }
  const active = usable.filter((index) => !removed.has(index));
  if (!active.length) return { edges: [], darts };
  // An edge reached across a removed dart starts a continuation, even though its unsewn mouth was a corner.
  const breaks = active.map((current, position) => {
    const previous = active[(position + active.length - 1) % active.length];
    let crossesDart = false;
    for (let index = (previous + 1) % count; index !== current; index = (index + 1) % count) {
      if (removed.has(index)) crossesDart = true;
    }
    return starts.has(current) && !crossesDart;
  });
  let first = breaks.findIndex(Boolean);
  if (first < 0) first = 0;
  const groups: number[][] = [];
  for (let step = 0; step < active.length; step++) {
    const position = (first + step) % active.length;
    if (!groups.length || breaks[position]) groups.push([]);
    groups[groups.length - 1].push(active[position]);
  }
  const edges = groups.map((edgeIndices): SewingEdge => {
    const owner = legOwner.get(edgeIndices[0]);
    const isLeg = Boolean(owner && edgeIndices.every((edge) => legOwner.get(edge)?.dart.id === owner.dart.id && legOwner.get(edge)?.leg === owner.leg));
    return { id: `${piece.id}:edge:${edgeIndices.join(',')}`, edgeIndices, lengthMm: edgesLength(stitchEdges, edgeIndices),
      kind: isLeg ? 'dart-leg' : 'boundary', dartId: isLeg ? owner?.dart.id : undefined,
      label: isLeg ? `Dart ${dartNumber.get(owner!.dart) ?? 0} · leg ${owner!.leg}` : `E${edgeIndices[0] + 1}` };
  });
  return { edges, darts };
}
