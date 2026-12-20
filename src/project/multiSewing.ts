// NEW (sleeves): sew one edge to several (a sleeve cap to an armhole made of any number of pieces), and
// in general a path of edges to another path (M:N). Each side is a "path": logical edges joined end to
// end through seams already sewn (front armhole → shoulder seam → back armhole). The two paths are laid
// side by side in arc length; notches with the same count are matched in order; everything between
// matches is split in proportion. One SeamLink is made for every stretch where a part of one path meets
// a part of the other, with spans, match points and a shared group, so the engine still gets one-to-one
// seams and the mesher puts one station at every junction.
import type { PatternPiece, Point2D, SeamLink } from '../types/garment';
import { analyzePatternTopology, seamEdgeIndices } from './sewingTopology';
import { chainGeometry, chainNotches, chainPoint, seamSpan } from './notches';
import { getPatternOutlines } from './seamAllowance';
import { mapPatternPointToInitial3D } from '../physics/clothMesh';
import { validateSewingChain } from './sewingOperations';
import type { PatternEdgeSelection } from './sewingOperations';

/** One logical edge of a path, travelled forwards (chain order) or backwards. */
export interface PathPart { pieceId: string; edges: number[]; backwards: boolean; lengthMm: number }
export interface SewingPath { parts: PathPart[]; closed: boolean }
export interface PathNotch { at: number; count: 1 | 2 | 3 }
export interface SeamSection { fromMm: number; toMm: number; easeMm: number; ratio: number; kind: 'matched' | 'eased' | 'gathered' | 'stretched'; label: string }
export interface MultiSewingPlan {
  links: Array<Omit<SeamLink, 'id' | 'group'>>;
  sections: SeamSection[];
  /** Matched notch pairs, in path millimetres. */
  matches: Array<[number, number]>;
  /** Where each junction of the other path falls on the source path, in mm from its start. */
  splitsMm: number[];
  fromLengthMm: number; toLengthMm: number;
  warnings: string[];
}
export interface MultiSewingOptions {
  /** Travel the target path the other way round. */
  swap?: boolean;
  /** For a closed target path (an armhole sewn all round): start at this junction instead. */
  start?: number;
  /** Per target junction, mm to move its split on the source; sliding a split along the edge. */
  splitOffsetsMm?: number[];
  /** Use the target exactly as given (direction and start), e.g. when swapping a sewn group. */
  fixed?: boolean;
}

/** Gathering above this ratio is refused. The stage 5 bench (2026-12-09) ran NeDO up to it: a 1.6:1 puff cap and 2:1 and 2.49:1 gathered skirts drape and walk stably. */
export const MAX_GATHER_RATIO = 2.5;
/** At or above this ratio a section is gathered: its seam gets fine stations. */
export const GATHER_RATIO = 1.15;
const JOIN_MM = 0.5;

const pieceOf = (pieces: PatternPiece[], id: string) => {
  const piece = pieces.find((candidate) => candidate.id === id);
  if (!piece) throw new Error('A selected sewing edge belongs to a missing piece.');
  return piece;
};
const chainEnds = (piece: PatternPiece, edges: number[]) => {
  const stitch = getPatternOutlines(piece).stitchEdges;
  return { start: stitch[edges[0]]?.a, end: stitch[edges[edges.length - 1]]?.b };
};
const near = (a: Point2D | undefined, b: Point2D | undefined) => !!a && !!b && Math.hypot(a.x - b.x, a.y - b.y) < JOIN_MM;
const overlaps = (a: number[], b: number[]) => a.some((edge) => b.includes(edge));

/** The physical end points of each side of an existing seam, span included, paired as sewn. */
function seamEndPairs(pieces: PatternPiece[], seam: SeamLink): Array<[{ pieceId: string; point: Point2D }, { pieceId: string; point: Point2D }]> {
  const from = pieces.find((piece) => piece.id === seam.fromPieceId), to = pieces.find((piece) => piece.id === seam.toPieceId);
  if (!from || !to) return [];
  const fromRun = chainGeometry(from, seamEdgeIndices(seam, 'from')), toRun = chainGeometry(to, seamEdgeIndices(seam, 'to'));
  if (fromRun.length <= 0 || toRun.length <= 0) return [];
  const [f0, f1] = seamSpan(seam, 'from'), [g0, g1] = seamSpan(seam, 'to');
  const a0 = chainPoint(fromRun, f0), a1 = chainPoint(fromRun, f1), b0 = chainPoint(toRun, g0), b1 = chainPoint(toRun, g1);
  const [toStart, toEnd] = seam.reverse ? [b1, b0] : [b0, b1];
  return [[{ pieceId: from.id, point: a0 }, { pieceId: to.id, point: toStart }], [{ pieceId: from.id, point: a1 }, { pieceId: to.id, point: toEnd }]];
}

/** Logical boundary edges of a piece that no seam uses yet. */
function freeEdges(piece: PatternPiece, seams: SeamLink[]) {
  const used = new Set<number>();
  for (const seam of seams) for (const side of ['from', 'to'] as const) {
    if ((side === 'from' ? seam.fromPieceId : seam.toPieceId) === piece.id) for (const edge of seamEdgeIndices(seam, side)) used.add(edge);
  }
  return analyzePatternTopology(piece, seams).edges.filter((edge) => edge.kind === 'boundary' && !edge.edgeIndices.some((index) => used.has(index)));
}

/**
 * NEW (sleeves): "Follow the opening": from one clicked edge, walk through the junctions of seams already
 * sewn to the next free edge, both ways, until an end that is not sewn or back to the start (a closed
 * armhole). The same walk finds a waistline, a neckline or a sleeve hem.
 */
export function followOpening(pieces: PatternPiece[], seams: SeamLink[], start: PatternEdgeSelection): SewingPath {
  const first = pieceOf(pieces, start.pieceId), edges = start.edgeIndices ?? [start.edgeIndex];
  const parts: PathPart[] = [{ pieceId: first.id, edges: [...edges], backwards: false, lengthMm: chainGeometry(first, edges).length }];
  const pairs = seams.flatMap((seam) => seamEndPairs(pieces, seam));
  const partEnd = (part: PathPart, end: 'head' | 'tail') => {
    const ends = chainEnds(pieceOf(pieces, part.pieceId), part.edges);
    // The tail is where the path leaves the part.
    return end === 'tail' ? (part.backwards ? ends.start : ends.end) : (part.backwards ? ends.end : ends.start);
  };
  const step = (part: PathPart, end: 'head' | 'tail'): PathPart | null => {
    const point = partEnd(part, end);
    for (const [a, b] of pairs) for (const [here, there] of [[a, b], [b, a]] as const) {
      if (here.pieceId !== part.pieceId || !near(here.point, point)) continue;
      const piece = pieceOf(pieces, there.pieceId);
      for (const edge of freeEdges(piece, seams)) {
        if (parts.some((existing) => existing.pieceId === piece.id && overlaps(existing.edges, edge.edgeIndices))) continue;
        const ends = chainEnds(piece, edge.edgeIndices);
        // Leaving the junction forwards along the path: from its start when going on, from its end when going back.
        if (near(ends.start, there.point)) return { pieceId: piece.id, edges: [...edge.edgeIndices], backwards: end === 'head', lengthMm: edge.lengthMm };
        if (near(ends.end, there.point)) return { pieceId: piece.id, edges: [...edge.edgeIndices], backwards: end === 'tail', lengthMm: edge.lengthMm };
      }
    }
    return null;
  };
  let closed = false;
  for (let guard = 0; guard < 64; guard++) {
    const next = step(parts[parts.length - 1], 'tail');
    if (!next) break;
    if (next.pieceId === parts[0].pieceId && overlaps(next.edges, parts[0].edges)) { closed = true; break; }
    parts.push(next);
  }
  if (!closed) {
    for (let guard = 0; guard < 64; guard++) {
      const previous = step(parts[0], 'head');
      if (!previous || parts.some((part) => part.pieceId === previous.pieceId && overlaps(part.edges, previous.edges))) break;
      parts.unshift(previous);
    }
    // A closed loop found from the other side is caught when the tail walk reaches the head.
    const last = parts[parts.length - 1], head = parts[0];
    closed = parts.length > 1 && seams.flatMap((seam) => seamEndPairs(pieces, seam)).some(([a, b]) =>
      [[a, b], [b, a]].some(([here, there]) => here.pieceId === last.pieceId && near(here.point, partEnd(last, 'tail')) && there.pieceId === head.pieceId && near(there.point, partEnd(head, 'head'))));
  }
  return { parts, closed };
}

/**
 * Orders explicitly chosen edges into a path: each part's end must be sewn to the next part's start.
 * Otherwise the open junction is named, e.g. "Sew the shoulder first".
 */
export function pathFromSelections(pieces: PatternPiece[], seams: SeamLink[], selections: PatternEdgeSelection[]): SewingPath {
  if (!selections.length) throw new Error('Choose at least one edge to sew to.');
  if (selections.length === 1) return { parts: [{ pieceId: selections[0].pieceId, edges: [...(selections[0].edgeIndices ?? [selections[0].edgeIndex])], backwards: false, lengthMm: chainGeometry(pieceOf(pieces, selections[0].pieceId), selections[0].edgeIndices ?? [selections[0].edgeIndex]).length }], closed: false };
  const walked = followOpening(pieces, seams, selections[0]);
  const missing = selections.filter((selection) => !walked.parts.some((part) => part.pieceId === selection.pieceId && overlaps(part.edges, selection.edgeIndices ?? [selection.edgeIndex])));
  if (missing.length) {
    const names = missing.map((selection) => pieceOf(pieces, selection.pieceId).name).join(', ');
    throw new Error(`The chosen edges do not join up through sewn seams (${names}). Sew the seams between them first, for example the shoulder.`);
  }
  // Keep only the chosen parts, in path order; they must follow each other (round the start, on a loop).
  const chosen = walked.parts.map((part) => selections.some((selection) => selection.pieceId === part.pieceId && overlaps(part.edges, selection.edgeIndices ?? [selection.edgeIndex])));
  const count = walked.parts.length;
  for (let start = 0; start < count; start++) {
    if (!chosen[start] || (walked.closed ? chosen[(start - 1 + count) % count] && chosen.some((value) => !value) : start > 0 && chosen[start - 1])) continue;
    const parts: PathPart[] = [];
    for (let step = 0; step < count; step++) {
      const index = walked.closed ? (start + step) % count : start + step;
      if (index >= count || !chosen[index]) break;
      parts.push(walked.parts[index]);
    }
    if (parts.length === selections.length) return { parts, closed: walked.closed && parts.length === count };
  }
  throw new Error('The chosen edges must follow each other along the opening. Leave out the gap or sew it first.');
}

/** A path's notches in mm from its start, in path order. */
export function pathNotches(pieces: PatternPiece[], path: SewingPath): PathNotch[] {
  const out: PathNotch[] = [];
  let offset = 0;
  for (const part of path.parts) {
    for (const notch of chainNotches(pieceOf(pieces, part.pieceId), part.edges)) {
      const local = part.backwards ? 1 - notch.fraction : notch.fraction;
      // A notch exactly on a junction belongs to the junction, not to a match.
      if (local * part.lengthMm > 1 && (1 - local) * part.lengthMm > 1) out.push({ at: offset + local * part.lengthMm, count: notch.count });
    }
    offset += part.lengthMm;
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * Notches with the same count are matched in order, each to the nearest at a similar proportional
 * position (within 15 % of the length). Unmatched notches are left alone.
 */
export function matchPathNotches(a: PathNotch[], lengthA: number, b: PathNotch[], lengthB: number): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  let from = 0;
  for (const notch of a) {
    let best = -1, score = Infinity;
    for (let index = from; index < b.length; index++) {
      if (b[index].count !== notch.count) continue;
      const difference = Math.abs(notch.at / lengthA - b[index].at / lengthB);
      if (difference <= 0.15 && difference < score) { score = difference; best = index; }
    }
    if (best >= 0) { pairs.push([notch.at, b[best].at]); from = best + 1; }
  }
  return pairs;
}

export const reversePath = (path: SewingPath): SewingPath => ({ closed: path.closed, parts: [...path.parts].reverse().map((part) => ({ ...part, backwards: !part.backwards })) });
const rotatePath = (path: SewingPath, start: number): SewingPath => {
  const at = ((start % path.parts.length) + path.parts.length) % path.parts.length;
  return { closed: path.closed, parts: [...path.parts.slice(at), ...path.parts.slice(0, at)] };
};

/**
 * Initial 3D points of a path at its ends and at quarters of its length, as the fitting room places it
 * (used only to break ties). The quarters tell the two ways round a closed loop apart, whose ends meet.
 */
const TIE_FRACTIONS = [0, 0.25, 0.5, 0.75, 1];
function pathPoints3D(pieces: PatternPiece[], path: SewingPath): Array<[number, number, number]> | null {
  try {
    const total = path.parts.reduce((sum, part) => sum + part.lengthMm, 0);
    return TIE_FRACTIONS.map((fraction) => {
      let at = fraction * total;
      for (const [index, part] of path.parts.entries()) {
        if (at > part.lengthMm + 1e-9 && index < path.parts.length - 1) { at -= part.lengthMm; continue; }
        const piece = pieceOf(pieces, part.pieceId), outline = getPatternOutlines(piece);
        if (outline.error) throw new Error('no outline');
        const local = Math.max(0, Math.min(1, at / Math.max(1e-9, part.lengthMm)));
        const point = chainPoint(chainGeometry(piece, part.edges), part.backwards ? 1 - local : local);
        return mapPatternPointToInitial3D({ ...piece, points: outline.stitch, holes: outline.stitchHoles }, point);
      }
      throw new Error('empty path');
    });
  } catch { return null; }
}

/** Chooses the target's direction (and start, when it is a closed loop): notches first, then 3D distance. */
export function orientTarget(pieces: PatternPiece[], source: SewingPath, target: SewingPath, options: MultiSewingOptions = {}): SewingPath {
  const length = (path: SewingPath) => path.parts.reduce((sum, part) => sum + part.lengthMm, 0);
  const sourceNotches = pathNotches(pieces, source), sourceLength = length(source), sourcePoints = pathPoints3D(pieces, source);
  const candidates: SewingPath[] = [];
  const starts = target.closed ? target.parts.length : 1;
  for (let start = 0; start < starts; start++) for (const swap of [false, true]) {
    const rotated = rotatePath(target, start);
    candidates.push(swap ? reversePath(rotated) : rotated);
  }
  if (options.start !== undefined || options.swap !== undefined) {
    // An explicit choice from the user: rotate and swap relative to the automatic best.
    const best = orientTarget(pieces, source, target, {});
    let index = candidates.findIndex((candidate) => JSON.stringify(candidate) === JSON.stringify(best));
    if (options.start) index = (index + 2 * options.start) % candidates.length;
    if (options.swap) index = index % 2 ? index - 1 : index + 1;
    return candidates[(index + candidates.length) % candidates.length];
  }
  const squared = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  let best = candidates[0], bestScore = -Infinity, bestDistance = Infinity;
  for (const candidate of candidates) {
    const score = matchPathNotches(sourceNotches, sourceLength, pathNotches(pieces, candidate), length(candidate)).length;
    const points = pathPoints3D(pieces, candidate);
    const distance = sourcePoints && points ? sourcePoints.reduce((sum, point, index) => sum + squared(point, points[index]), 0) : 0;
    if (score > bestScore || (score === bestScore && distance < bestDistance - 1e-12)) { best = candidate; bestScore = score; bestDistance = distance; }
  }
  return best;
}

/** The plan for sewing two paths together; nothing is changed until createMultiSewing. */
export function planMultiSewing(pieces: PatternPiece[], seams: SeamLink[], source: SewingPath, targetInput: SewingPath, options: MultiSewingOptions = {}): MultiSewingPlan {
  if (!source.parts.length || !targetInput.parts.length) throw new Error('Choose the edge to sew and the edges to sew it to.');
  for (const part of [...source.parts, ...targetInput.parts]) {
    const piece = pieceOf(pieces, part.pieceId), validation = validateSewingChain(piece, seams, part.edges);
    if (!validation.valid) throw new Error(validation.error ?? 'Choose a continuous sewing edge.');
    if (part.lengthMm <= 1) throw new Error('A chosen sewing edge has no length.');
  }
  for (const a of source.parts) for (const b of targetInput.parts) {
    if (a.pieceId === b.pieceId && overlaps(a.edges, b.edges)) throw new Error('An edge cannot be sewn to itself.');
  }
  const target = options.fixed ? targetInput : orientTarget(pieces, source, targetInput, options);
  const lengthOf = (path: SewingPath) => path.parts.reduce((sum, part) => sum + part.lengthMm, 0);
  const fromLength = lengthOf(source), toLength = lengthOf(target);
  const matches = matchPathNotches(pathNotches(pieces, source), fromLength, pathNotches(pieces, target), toLength);
  // Monotone map source mm ↔ target mm through the matches.
  const knots: Array<[number, number]> = [[0, 0], ...matches, [fromLength, toLength]];
  const interpolate = (value: number, from: 0 | 1) => {
    const to = from === 0 ? 1 : 0;
    for (let index = 1; index < knots.length; index++) {
      const a = knots[index - 1], b = knots[index];
      if (value <= b[from] + 1e-9 || index === knots.length - 1) return b[from] - a[from] <= 1e-9 ? a[to] : a[to] + (b[to] - a[to]) * (value - a[from]) / (b[from] - a[from]);
    }
    return value;
  };
  const cumulative = (path: SewingPath) => path.parts.reduce<number[]>((list, part) => [...list, list[list.length - 1] + part.lengthMm], [0]);
  const fromJoins = cumulative(source), toJoins = cumulative(target);
  // Target junctions placed on the source, optionally slid by the user.
  const splitsMm = toJoins.slice(1, -1).map((at, index) => {
    const slid = interpolate(at, 1) + (options.splitOffsetsMm?.[index] ?? 0);
    return Math.max(1, Math.min(fromLength - 1, slid));
  });
  for (let index = 1; index < splitsMm.length; index++) if (splitsMm[index] <= splitsMm[index - 1] + 1) throw new Error('Two splits overlap. Move them apart.');
  // Breakpoints in source mm with their target mm: ends, source junctions, target junctions (slid), matches.
  const breaks = new Map<number, number>();
  const add = (fromMm: number, toMm: number) => { const key = Math.round(fromMm * 1e6) / 1e6; if (!breaks.has(key)) breaks.set(key, toMm); };
  add(0, 0); add(fromLength, toLength);
  toJoins.slice(1, -1).forEach((at, index) => add(splitsMm[index], at));
  for (const at of fromJoins.slice(1, -1)) add(at, interpolate(at, 0));
  const points = [...breaks.entries()].sort((a, b) => a[0] - b[0]);
  for (let index = 1; index < points.length; index++) if (points[index][1] <= points[index - 1][1] + 1e-6) throw new Error('A split would sew part of the edge backwards. Move it back between its neighbours.');
  const matchInside = (lowFrom: number, highFrom: number) => matches.filter(([a]) => a > lowFrom + 1e-6 && a < highFrom - 1e-6);
  const partAt = (joins: number[], value: number) => { for (let index = 0; index < joins.length - 1; index++) if (value < joins[index + 1] - 1e-6) return index; return joins.length - 2; };
  // A target position, honouring a slid split: inside a stretch the map runs straight between its breaks.
  const links: MultiSewingPlan['links'] = [];
  const sections: SeamSection[] = [];
  const warnings: string[] = [];
  for (let index = 1; index < points.length; index++) {
    const [a0, b0] = points[index - 1], [a1, b1] = points[index];
    const fromPart = source.parts[partAt(fromJoins, (a0 + a1) / 2)], toPart = target.parts[partAt(toJoins, (b0 + b1) / 2)];
    const fromStart = fromJoins[source.parts.indexOf(fromPart)], toStart = toJoins[target.parts.indexOf(toPart)];
    const chainFraction = (part: PathPart, start: number, value: number) => { const local = (value - start) / part.lengthMm; return Math.max(0, Math.min(1, part.backwards ? 1 - local : local)); };
    const fa = [chainFraction(fromPart, fromStart, a0), chainFraction(fromPart, fromStart, a1)], fb = [chainFraction(toPart, toStart, b0), chainFraction(toPart, toStart, b1)];
    const inside = matchInside(a0, a1).map(([a, b]) => [chainFraction(fromPart, fromStart, a), chainFraction(toPart, toStart, b)] as [number, number]);
    const snap = (value: number) => value < 1e-7 ? 0 : value > 1 - 1e-7 ? 1 : value;
    const span = (pair: number[]): [number, number] => [snap(Math.min(pair[0], pair[1])), snap(Math.max(pair[0], pair[1]))];
    const fromSpan = span(fa), toSpan = span(fb);
    const whole = (value: [number, number]) => value[0] <= 1e-9 && value[1] >= 1 - 1e-9;
    links.push({
      fromPieceId: fromPart.pieceId, toPieceId: toPart.pieceId, color: '#8e81b6', kind: 'seam',
      fromEdge: fromPart.edges[0], toEdge: toPart.edges[0], fromEdges: [...fromPart.edges], toEdges: [...toPart.edges],
      reverse: fromPart.backwards !== toPart.backwards,
      ...(whole(fromSpan) ? {} : { fromSpan }), ...(whole(toSpan) ? {} : { toSpan }),
      ...(inside.length ? { matches: inside } : {}),
    });
  }
  // Sections between every break and every match, for the readout and the gather decision.
  const sectionBreaks = [...new Set([...points.map(([a]) => a), ...matches.map(([a]) => a)])].sort((a, b) => a - b);
  const targetAt = (value: number) => {
    for (let index = 1; index < points.length; index++) if (value <= points[index][0] + 1e-9) {
      // Within a stretch, matches bend the map; between them it is straight.
      const [a0, b0] = points[index - 1], [a1, b1] = points[index];
      const inner: Array<[number, number]> = [[a0, b0], ...matches.filter(([a]) => a > a0 && a < a1), [a1, b1]];
      for (let k = 1; k < inner.length; k++) if (value <= inner[k][0] + 1e-9) return inner[k - 1][1] + (inner[k][1] - inner[k - 1][1]) * (value - inner[k - 1][0]) / Math.max(1e-9, inner[k][0] - inner[k - 1][0]);
    }
    return toLength;
  };
  for (let index = 1; index < sectionBreaks.length; index++) {
    const fromMm = sectionBreaks[index] - sectionBreaks[index - 1], toMm = targetAt(sectionBreaks[index]) - targetAt(sectionBreaks[index - 1]);
    const ratio = Math.max(fromMm, toMm) / Math.max(1e-6, Math.min(fromMm, toMm)), easeMm = fromMm - toMm;
    const kind: SeamSection['kind'] = ratio >= GATHER_RATIO ? (fromMm > toMm ? 'gathered' : 'stretched') : Math.abs(easeMm) < 0.5 ? 'matched' : 'eased';
    const label = `${sectionBreaks[index - 1].toFixed(0)}–${sectionBreaks[index].toFixed(0)} mm: ${fromMm.toFixed(1)} → ${toMm.toFixed(1)} mm, ${easeMm >= 0 ? '+' : ''}${easeMm.toFixed(1)} mm (${((ratio - 1) * 100).toFixed(1)} %) ${kind}`;
    sections.push({ fromMm, toMm, easeMm, ratio, kind, label });
    if (ratio > MAX_GATHER_RATIO) throw new Error(`One section would gather ${ratio.toFixed(2)}:1. Gathers are tested up to ${MAX_GATHER_RATIO}:1; add notches or shorten the longer edge.`);
  }
  // Gathered sections get fine stations on the links that carry them.
  for (const [index, link] of links.entries()) {
    const [a0, a1] = [points[index][0], points[index + 1][0]];
    const gathered = sections.some((section, k) => section.kind === 'gathered' || section.kind === 'stretched' ? sectionBreaks[k] < a1 - 1e-6 && sectionBreaks[k + 1] > a0 + 1e-6 : false);
    if (gathered) link.detail = 'fine';
  }
  if (!matches.length && pathNotches(pieces, source).length && pathNotches(pieces, target).length) warnings.push('The notches on the two sides do not correspond; the edge is split in proportion instead.');
  return { links, sections, matches, splitsMm, fromLengthMm: fromLength, toLengthMm: toLength, warnings };
}

/** Creates the grouped links of a plan. Swap, Remove and Undo act on the group as a whole. */
export function createMultiSewing(seams: SeamLink[], plan: MultiSewingPlan, group: string, ids: () => string): SeamLink[] {
  if (seams.length + plan.links.length > 400) throw new Error('This project would exceed the maximum of 400 sewing connections.');
  for (const link of plan.links) {
    const duplicate = seams.some((seam) => !seam.fromSpan && !seam.toSpan && !link.fromSpan && !link.toSpan
      && ((seam.fromPieceId === link.fromPieceId && seam.toPieceId === link.toPieceId && overlaps(seamEdgeIndices(seam, 'from'), link.fromEdges ?? []) && overlaps(seamEdgeIndices(seam, 'to'), link.toEdges ?? []))));
    if (duplicate) throw new Error('Those sewing edges are already connected.');
  }
  return plan.links.map((link) => ({ ...link, id: ids(), group }));
}

/** The links of a seam's group (just the seam when it has none). */
export function seamGroup(seams: SeamLink[], id: string): SeamLink[] {
  const seam = seams.find((item) => item.id === id);
  if (!seam) return [];
  return seam.group ? seams.filter((item) => item.group === seam.group) : [seam];
}

/**
 * NEW (sleeves): the two paths of a sewn group, rebuilt from its links (kept in path order when created).
 * A source part with two or more links reads its direction from its spans; a single-link part is taken
 * forwards, and the target's direction follows from each link's reverse flag. Used to swap a group.
 */
export function groupPaths(pieces: PatternPiece[], links: SeamLink[]): { source: SewingPath; target: SewingPath } {
  const key = (pieceId: string, edges: number[]) => `${pieceId}:${edges.join(',')}`;
  const source: PathPart[] = [], target: PathPart[] = [];
  const fromKey = (link: SeamLink) => key(link.fromPieceId, seamEdgeIndices(link, 'from'));
  for (const link of links) {
    const fromEdges = seamEdgeIndices(link, 'from'), toEdges = seamEdgeIndices(link, 'to');
    const siblings = links.filter((other) => fromKey(other) === fromKey(link));
    const fromBackwards = siblings.length > 1 && seamSpan(siblings[0], 'from')[0] > seamSpan(siblings[siblings.length - 1], 'from')[0];
    if (!source.some((part) => key(part.pieceId, part.edges) === fromKey(link))) source.push({ pieceId: link.fromPieceId, edges: fromEdges, backwards: fromBackwards, lengthMm: chainGeometry(pieceOf(pieces, link.fromPieceId), fromEdges).length });
    if (!target.some((part) => key(part.pieceId, part.edges) === key(link.toPieceId, toEdges))) target.push({ pieceId: link.toPieceId, edges: toEdges, backwards: fromBackwards !== !!link.reverse, lengthMm: chainGeometry(pieceOf(pieces, link.toPieceId), toEdges).length });
  }
  return { source: { parts: source, closed: false }, target: { parts: target, closed: false } };
}

/** NEW (sleeves): a group sewn the other way round: the same paths, the target travelled backwards. */
export function swapGroup(pieces: PatternPiece[], seams: SeamLink[], group: string): SeamLink[] {
  const members = seams.filter((seam) => seam.group === group);
  if (!members.length) return seams;
  const others = seams.filter((seam) => seam.group !== group);
  const { source, target } = groupPaths(pieces, members);
  const plan = planMultiSewing(pieces, others, source, reversePath(target), { fixed: true });
  const ids = members.map((member) => member.id);
  let next = 0;
  const created = createMultiSewing(others, plan, group, () => ids[next++] ?? `${group}-${next}`);
  return [...others, ...created];
}

/**
 * NEW (sleeves): the ordinary one-to-one "Sew edges" also matches notches when both edges carry them. A
 * match is kept only where it moves the ease by at least 1 mm; otherwise the seam stays as it was.
 */
export function withNotchMatches(pieces: PatternPiece[], seam: SeamLink): SeamLink {
  if (seam.kind === 'dart' || seam.matches?.length) return seam;
  const from = pieces.find((piece) => piece.id === seam.fromPieceId), to = pieces.find((piece) => piece.id === seam.toPieceId);
  if (!from || !to) return seam;
  const fromEdges = seamEdgeIndices(seam, 'from'), toEdges = seamEdgeIndices(seam, 'to');
  const a: SewingPath = { parts: [{ pieceId: from.id, edges: fromEdges, backwards: false, lengthMm: chainGeometry(from, fromEdges).length }], closed: false };
  const b: SewingPath = { parts: [{ pieceId: to.id, edges: toEdges, backwards: !!seam.reverse, lengthMm: chainGeometry(to, toEdges).length }], closed: false };
  const lengthA = a.parts[0].lengthMm, lengthB = b.parts[0].lengthMm;
  if (lengthA <= 1 || lengthB <= 1) return seam;
  const pairs = matchPathNotches(pathNotches(pieces, a), lengthA, pathNotches(pieces, b), lengthB);
  if (!pairs.some(([x, y]) => Math.abs(y - x * lengthB / lengthA) >= 1 || Math.abs(x - y * lengthA / lengthB) >= 1)) return seam;
  return { ...seam, matches: pairs.map(([x, y]) => [x / lengthA, seam.reverse ? 1 - y / lengthB : y / lengthB] as [number, number]) };
}
