// NEW (trousers, stage 3): "Sew trousers". A pair of trousers is two legs of a front and a back each. Each piece's
// outline is read for its four corners and its crotch tip, which give its outseam, crotch and inseam; the helper then
// sews, per leg, the outseam and the inseam front to back, and across the legs the centre front (front crotch to front
// crotch) and the centre back (back crotch to back crotch), each plain from end to end. Open darts on the leg pieces are
// closed first; earlier seams between the four pieces are replaced. Seams to other pieces (a waistband) are kept.
import type { PatternPiece, Point2D, SeamLink } from '../types/garment';
import { getPatternOutlines } from './seamAllowance';
import { analyzePatternTopology, seamEdgeIndices, sewingEdgeLength } from './sewingTopology';
import { createDartConnection, createSewingConnection } from './sewingOperations';
import { withNotchMatches } from './multiSewing';
import { chainGeometry } from './notches';
import { assignLegs, legInnerSign, legPatternShape, looksLikeLegPiece } from './legArrangement';

type ChainKind = 'outseam' | 'crotch' | 'inseam' | 'waist' | 'hem';
export interface TrouserPieceChains {
  piece: PatternPiece;
  /** Edge indices in outline order (dart legs left out), and whether that order starts at the chain's upper end (waist or crotch tip). */
  chains: Record<ChainKind, { edges: number[]; startsAtTop: boolean }>;
  /** Heights along the grain from the crotch line (mm): the outer waist corner, and the lower of the hem corners. */
  waistOuterW: number; hemW: number;
  innerSign: 1 | -1;
  /** The crotch tip on the stitch line (pattern mm). */
  tip: Point2D;
}
export interface TrouserLegs { frontL: PatternPiece; frontR: PatternPiece; backL: PatternPiece; backR: PatternPiece; chains: Map<string, TrouserPieceChains> }
export interface TrouserSeamReport { name: string; fromLengthMm: number; toLengthMm: number }
export interface TrouserSewingPlan {
  seams: SeamLink[];
  sewn: TrouserSeamReport[];
  dartsClosed: number;
  replaced: number;
  legs: { left: string[]; right: string[] };
}

const CORNER_LABELS = 'the waist corners, the crotch tip and the hem corners';

/** The leg pieces of a garment: placed round a leg, or shaped like a trouser leg. */
export function trouserLegPieces(pieces: readonly PatternPiece[]): PatternPiece[] {
  return pieces.filter((piece) => piece.arrangement === 'leg' || looksLikeLegPiece(piece));
}

/** Reads a leg piece's outseam, crotch, inseam, waist and hem from its outline, in the frame the leg wrap uses. */
export function trouserPieceChains(piece: PatternPiece, innerSign: 1 | -1, seams: SeamLink[]): TrouserPieceChains {
  const outline = getPatternOutlines(piece);
  if (outline.error) throw new Error(outline.error);
  const points = outline.stitch, n = points.length;
  const shape = legPatternShape(points, piece.grainDeg ?? 0, innerSign);
  const local = points.map((p: Point2D) => ({ w: p.x * shape.grain.x + p.y * shape.grain.y - shape.crotchAlong, a: innerSign * (p.x * shape.across.x + p.y * shape.across.y) }));
  const best = (score: (p: { w: number; a: number }) => number, keep: (p: { w: number; a: number }) => boolean = () => true) => {
    let index = -1, value = -Infinity;
    local.forEach((p, i) => { if (keep(p) && score(p) > value) { value = score(p); index = i; } });
    return index;
  };
  const tip = best((p) => p.a, (p) => Math.abs(p.w) < 150);
  const waistInner = best((p) => p.w + p.a), waistOuter = best((p) => p.w - p.a);
  const hemInner = best((p) => -p.w + p.a), hemOuter = best((p) => -p.w - p.a);
  const corners = [hemOuter, waistOuter, waistInner, tip, hemInner];
  const name = piece.name || 'A trouser piece';
  if (corners.some((i) => i < 0) || new Set(corners).size !== corners.length) throw new Error(`${name}: ${CORNER_LABELS} could not be told apart on its outline.`);
  const from = (i: number) => (i - hemOuter + n) % n;
  const forward = from(waistOuter) < from(waistInner) && from(waistInner) < from(tip) && from(tip) < from(hemInner);
  const backward = from(hemInner) < from(tip) && from(tip) < from(waistInner) && from(waistInner) < from(waistOuter);
  if (!forward && !backward) throw new Error(`${name}: ${CORNER_LABELS} do not follow each other round its outline as a trouser leg's do.`);
  // Darts on the outline are left out of the chains (sewing skips a closed dart's legs).
  const dartLegs = new Set(analyzePatternTopology(piece, seams).darts.flatMap((dart) => [...dart.legA, ...dart.legB]));
  const run = (a: number, b: number) => {
    const edges: number[] = [];
    for (let i = a; i !== b; i = (i + 1) % n) if (!dartLegs.has(i)) edges.push(i);
    if (!edges.length) throw new Error(`${name}: one of its trouser seams has no length.`);
    return edges;
  };
  // Forward the outline runs hem → outseam → waist → crotch → inseam → hem; backward the other way round.
  const chains: TrouserPieceChains['chains'] = forward
    ? { outseam: { edges: run(hemOuter, waistOuter), startsAtTop: false }, crotch: { edges: run(waistInner, tip), startsAtTop: true }, inseam: { edges: run(tip, hemInner), startsAtTop: true },
      waist: { edges: run(waistOuter, waistInner), startsAtTop: true }, hem: { edges: run(hemInner, hemOuter), startsAtTop: false } }
    : { outseam: { edges: run(waistOuter, hemOuter), startsAtTop: true }, crotch: { edges: run(tip, waistInner), startsAtTop: false }, inseam: { edges: run(hemInner, tip), startsAtTop: false },
      waist: { edges: run(waistInner, waistOuter), startsAtTop: true }, hem: { edges: run(hemOuter, hemInner), startsAtTop: false } };
  return { piece, chains, waistOuterW: local[waistOuter].w, hemW: Math.min(local[hemInner].w, local[hemOuter].w), innerSign, tip: { ...points[tip] } };
}

/**
 * The four leg pieces on their legs, with their chains. `seams` are the pattern's own (they mark the crotch side and
 * the legs), `chainSeams` those the chains are read with (closed darts). Throws with a message for the user when the
 * garment is not two fronts and two backs of trouser legs.
 */
export function trouserLegs(pieces: PatternPiece[], seams: SeamLink[], chainSeams: SeamLink[] = seams, action = 'Sew trousers'): TrouserLegs {
  const legPieces = trouserLegPieces(pieces);
  const fronts = legPieces.filter((piece) => piece.side === 'front'), backs = legPieces.filter((piece) => piece.side === 'back');
  if (fronts.length !== 2 || backs.length !== 2 || legPieces.length !== 4) {
    throw new Error(`${action} needs two front and two back trouser-leg pieces (Front / Back in the piece's side); found ${fronts.length} front and ${backs.length} back${legPieces.length > fronts.length + backs.length ? ' and others' : ''}. Mirror a leg piece to make its pair.`);
  }
  // Each piece's leg: as placed round the body, otherwise from how the pieces are drawn, sewn and mirrored.
  const placed = legPieces.every((piece) => piece.bodyAlignment === 'left-leg' || piece.bodyAlignment === 'right-leg');
  const assignments = placed ? [] : assignLegs(legPieces, seams, pieces);
  const sideOf = new Map(legPieces.map((piece) => [piece.id, placed ? (piece.bodyAlignment === 'left-leg' ? 1 : -1) : assignments.find((item) => item.pieceId === piece.id)!.side]));
  const front = (side: 1 | -1) => fronts.find((piece) => sideOf.get(piece.id) === side);
  const back = (side: 1 | -1) => backs.find((piece) => sideOf.get(piece.id) === side);
  const [frontL, frontR, backL, backR] = [front(1), front(-1), back(1), back(-1)];
  if (!frontL || !frontR || !backL || !backR) throw new Error(`${action} could not put one front and one back on each leg. Check each piece’s side (Front / Back), or place the trousers with Align at: Legs first.`);
  // The inner side as placed, otherwise as the pattern's own seams (front to front, back to back) or its shape mark it.
  const chains = new Map(legPieces.map((piece) => [piece.id, trouserPieceChains(piece, piece.legFrame?.innerSign ?? legInnerSign(piece, seams, pieces), chainSeams)]));
  return { frontL, frontR, backL, backR, chains };
}

/**
 * Plans the trousers' sewing: the seams that replace those between the leg pieces, with the darts closed. Throws with
 * a message for the user when the garment is not two fronts and two backs of trouser legs.
 */
export function planTrouserSewing(pieces: PatternPiece[], seams: SeamLink[], newId: () => string): TrouserSewingPlan {
  trouserLegs(pieces, seams);
  const legPieces = trouserLegPieces(pieces);
  const legIds = new Set(legPieces.map((piece) => piece.id));
  // Darts first: a chain may run across a closed dart only.
  let next = [...seams], dartsClosed = 0;
  for (const piece of legPieces) for (const dart of analyzePatternTopology(piece, next).darts) {
    if (!dart.closed) { next.push(createDartConnection(pieces, next, piece.id, dart.id, newId())); dartsClosed++; }
  }
  const before = next.length;
  next = next.filter((seam) => seam.kind === 'dart' || !(legIds.has(seam.fromPieceId) && legIds.has(seam.toPieceId)));
  const replaced = before - next.length;
  const { frontL, frontR, backL, backR, chains } = trouserLegs(pieces, seams, next);
  const sewn: TrouserSeamReport[] = [];
  const sew = (label: string, a: PatternPiece, b: PatternPiece, kind: ChainKind) => {
    const from = chains.get(a.id)!.chains[kind], to = chains.get(b.id)!.chains[kind];
    const link = createSewingConnection(pieces, next, { pieceId: a.id, edgeIndex: from.edges[0], edgeIndices: from.edges }, { pieceId: b.id, edgeIndex: to.edges[0], edgeIndices: to.edges }, from.startsAtTop !== to.startsAtTop, newId());
    next.push(withNotchMatches(pieces, link));
    sewn.push({ name: label, fromLengthMm: chainGeometry(a, seamEdgeIndices(link, 'from')).length, toLengthMm: chainGeometry(b, seamEdgeIndices(link, 'to')).length });
  };
  sew('Left outseam', frontL, backL, 'outseam');
  sew('Left inseam', frontL, backL, 'inseam');
  sew('Right outseam', frontR, backR, 'outseam');
  sew('Right inseam', frontR, backR, 'inseam');
  sew('Centre front', frontL, frontR, 'crotch');
  sew('Centre back', backL, backR, 'crotch');
  return { seams: next, sewn, dartsClosed, replaced, legs: { left: [frontL.name, backL.name], right: [frontR.name, backR.name] } };
}

/** A trouser seam counts as sewn when seams along it cover this share of both its sides. */
const SEWN_SHARE = 0.8;
const CHAIN_WORDS: Record<ChainKind, string> = { outseam: 'outseam', crotch: 'crotch', inseam: 'inseam', waist: 'waist', hem: 'hem' };

/**
 * NEW (12-11): what keeps four leg pieces from being sewn as trousers, in words for the user: an outseam, inseam,
 * centre front or centre back left open or only partly sewn, a seam joining leg pieces anywhere else (a back crotch
 * sewn to a front), and open darts. Empty when they are sewn as trousers, or when the garment is not two fronts and
 * two backs of trouser legs. Simulating such sewing opens the front or back and lets the trousers fall.
 */
export function trouserSewingProblems(pieces: PatternPiece[], seams: SeamLink[]): string[] {
  let legs: TrouserLegs;
  try { legs = trouserLegs(pieces, seams); } catch { return []; }
  const { frontL, frontR, backL, backR, chains } = legs;
  const legPieces = [frontL, frontR, backL, backR], legIds = new Set(legPieces.map((piece) => piece.id));
  const nameOf = (piece: PatternPiece) => piece.name || 'A trouser piece';
  const between = seams.filter((seam) => seam.kind !== 'dart' && legIds.has(seam.fromPieceId) && legIds.has(seam.toPieceId));
  // The share of a chain a seam side covers (a group member covers its span of its edges).
  const share = (seam: SeamLink, side: 'from' | 'to', piece: PatternPiece, kind: ChainKind) => {
    const chain = chains.get(piece.id)!.chains[kind].edges, on = seamEdgeIndices(seam, side).filter((edge) => chain.includes(edge));
    const span = (side === 'from' ? seam.fromSpan : seam.toSpan) ?? [0, 1];
    return on.length ? sewingEdgeLength(piece, on) * (span[1] - span[0]) / sewingEdgeLength(piece, chain) : 0;
  };
  const kindOf = (seam: SeamLink, side: 'from' | 'to', piece: PatternPiece) => {
    const edges = seamEdgeIndices(seam, side), { chains: own } = chains.get(piece.id)!;
    const [kind, count] = (Object.keys(own) as ChainKind[]).map((key) => [key, edges.filter((edge) => own[key].edges.includes(edge)).length] as const).sort((a, b) => b[1] - a[1])[0];
    return count * 2 > edges.length ? kind : undefined;
  };
  const expected: Array<[string, PatternPiece, PatternPiece, ChainKind]> = [
    ['the left outseam', frontL, backL, 'outseam'], ['the left inseam', frontL, backL, 'inseam'],
    ['the right outseam', frontR, backR, 'outseam'], ['the right inseam', frontR, backR, 'inseam'],
    ['the centre front', frontL, frontR, 'crotch'], ['the centre back', backL, backR, 'crotch'],
  ];
  const problems: string[] = [], along = new Set<SeamLink>();
  for (const [label, a, b, kind] of expected) {
    let onA = 0, onB = 0;
    for (const seam of between) {
      const sideA = seam.fromPieceId === a.id && seam.toPieceId === b.id ? 'from' : seam.fromPieceId === b.id && seam.toPieceId === a.id ? 'to' : undefined;
      const sideB = sideA === 'from' ? 'to' : 'from';
      if (!sideA || kindOf(seam, sideA, a) !== kind || kindOf(seam, sideB, b) !== kind) continue;
      along.add(seam); onA += share(seam, sideA, a, kind); onB += share(seam, sideB, b, kind);
    }
    if (onA >= SEWN_SHARE && onB >= SEWN_SHARE) continue;
    problems.push(onA > 0 || onB > 0 ? `${label} is only partly sewn` : `${label} is open`);
  }
  if (!between.length) problems.splice(0, problems.length, 'the leg pieces are not sewn together');
  for (const seam of between) {
    if (along.has(seam)) continue;
    const from = legPieces.find((piece) => piece.id === seam.fromPieceId)!, to = legPieces.find((piece) => piece.id === seam.toPieceId)!;
    const fromKind = kindOf(seam, 'from', from), toKind = kindOf(seam, 'to', to);
    problems.push(`${nameOf(from)}’s ${fromKind ? CHAIN_WORDS[fromKind] : 'edge'} is sewn to ${nameOf(to)}’s ${toKind ? CHAIN_WORDS[toKind] : 'edge'}`);
  }
  const darts = legPieces.filter((piece) => analyzePatternTopology(piece, seams).darts.some((dart) => !dart.closed)).map(nameOf);
  if (darts.length) problems.push(`the dart${darts.length === 1 ? '' : 's'} on ${darts.join(' and ')} ${darts.length === 1 ? 'is' : 'are'} open`);
  return problems;
}

/**
 * Leg pieces whose crotch is sewn as a gathered group to two or more pieces (the other back and the other leg's front),
 * which pulls the crotch tip into a point. A crotch is normally sewn plain to the other leg's crotch.
 */
export function gatheredCrotchPieces(pieces: PatternPiece[], seams: SeamLink[]): string[] {
  const legIds = new Set(trouserLegPieces(pieces).map((piece) => piece.id));
  const partners = new Map<string, Set<string>>();
  for (const seam of seams) {
    if (!seam.group || seam.kind === 'dart' || !legIds.has(seam.fromPieceId) || !legIds.has(seam.toPieceId)) continue;
    const key = `${seam.group}|${seam.fromPieceId}`;
    partners.set(key, (partners.get(key) ?? new Set()).add(seam.toPieceId));
  }
  const ids = [...partners].filter(([, to]) => to.size >= 2).map(([key]) => key.split('|')[1]);
  return [...new Set(ids)].map((id) => pieces.find((piece) => piece.id === id)?.name ?? id);
}
