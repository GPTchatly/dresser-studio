// NEW: shared, undoable sewing commands preserve logical edges, dart intent and portable source IDs.
import type { PatternPiece, SeamLink } from '../types/garment';
import { analyzePatternTopology, seamEdgeIndices } from './sewingTopology';
import { getPatternOutlines } from './seamAllowance';
import { mapPatternPointToInitial3D } from '../physics/clothMesh';
import { loopOf, nextInLoop, pieceEdgeCount, pieceLoops } from './pieceLoops';

export interface PatternEdgeSelection {
  pieceId: string;
  edgeIndex: number;
  edgeIndices?: number[];
  label?: string;
  dartId?: string;
}
const sameEdges = (a: number[], b: number[]) => a.length === b.length && a.every((edge) => b.includes(edge));
export interface SewingChainValidation { valid: boolean; error: string | null; dependsOnSeamIds: string[] }
function selectionIndices(selection: PatternEdgeSelection, piece: PatternPiece): number[] {
  const indices = selection.edgeIndices ?? [selection.edgeIndex];
  if (!indices.length || indices[0] !== selection.edgeIndex || new Set(indices).size !== indices.length
    || indices.some((index) => !Number.isInteger(index) || index < 0 || index >= pieceEdgeCount(piece))) {
    throw new Error('Choose a valid sewing edge on the current pattern.');
  }
  return [...indices];
}


/**
 * NEW: A compound boundary may skip only closed dart legs and zero-length source segments.
 * Returning the closure IDs makes saved-project checks and undoable dart reopening use the same rule.
 */
export function validateSewingChain(piece: PatternPiece, seams: SeamLink[], indices: number[]): SewingChainValidation {
  const dependencies = new Set<string>();
  const invalid = (error: string): SewingChainValidation => ({ valid: false, error, dependsOnSeamIds: [...dependencies] });
  const edgeCount = pieceEdgeCount(piece);
  if (!indices.length || new Set(indices).size !== indices.length
    || indices.some((index) => !Number.isInteger(index) || index < 0 || index >= edgeCount)) {
    return invalid('A sewing edge must contain valid, distinct outline segments.');
  }
  // NEW (holes): a chain runs along one loop, the outline or a single hole.
  // ONLINE (Stage 6 review, F1): the loops are consecutive index ranges, so this is a range test, and an edge's ends are
  // read from its loop directly; the piece's topology is reused (analyzePatternTopology keeps it).
  const loops = pieceLoops(piece), loop = loopOf(loops, indices[0])!;
  if (indices.some((index) => index < loop.start || index >= loop.start + loop.count)) return invalid('A sewing edge must stay on one outline or one hole.');
  const closed = new Map<number, string>();
  for (const dart of analyzePatternTopology(piece, seams).darts) {
    if (dart.closed && dart.seamId) for (const index of [...dart.legA, ...dart.legB]) closed.set(index, dart.seamId);
  }
  for (let at = 1; at < indices.length; at++) {
    const previous = indices[at - 1], current = indices[at];
    for (let index = nextInLoop(loop, previous); index !== current; index = nextInLoop(loop, index)) {
      const local = index - loop.start, a = loop.points[local], b = loop.points[(local + 1) % loop.count];
      if (Math.hypot(b.x - a.x, b.y - a.y) <= 1e-6) continue;
      const closure = closed.get(index);
      if (!closure) return invalid('A sewing chain must follow the outline in order. Close the intervening dart before sewing its joined edge.');
      dependencies.add(closure);
    }
  }
  return { valid: true, error: null, dependsOnSeamIds: [...dependencies] };
}

/**
 * NEW: Choose the endpoint pairing with the shorter total squared distance in the initial fitting scene.
 * Reuse the solver's exact arrangement mapping so back rotation, mirrored winding and curvature agree.
 * Users can explicitly swap the suggested ends when their intended sewing order differs.
 */
export function suggestSeamReversal(pieces: PatternPiece[], from: PatternEdgeSelection, to: PatternEdgeSelection): boolean {
  const endpoints = (selection: PatternEdgeSelection): [[number, number, number], [number, number, number]] => {
    const piece = pieces.find((candidate) => candidate.id === selection.pieceId);
    if (!piece) throw new Error('A selected sewing edge belongs to a missing piece.');
    const indices = selectionIndices(selection, piece), outline = getPatternOutlines(piece);
    if (outline.error) throw new Error(outline.error);
    const sewingPiece = { ...piece, points: outline.stitch, holes: outline.stitchHoles };
    return [mapPatternPointToInitial3D(sewingPiece, outline.stitchEdges[indices[0]].a),
      mapPatternPointToInitial3D(sewingPiece, outline.stitchEdges[indices[indices.length - 1]].b)];
  };
  const [a0, a1] = endpoints(from), [b0, b1] = endpoints(to);
  const squaredDistance = (a: [number, number, number], b: [number, number, number]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const forward = squaredDistance(a0, b0) + squaredDistance(a1, b1);
  const reversed = squaredDistance(a0, b1) + squaredDistance(a1, b0);
  return reversed + 1e-12 < forward;
}

/** NEW: selecting both legs of a recognized V always joins mouth to mouth and tip to tip. */
export function createSewingConnection(
  pieces: PatternPiece[], seams: SeamLink[], from: PatternEdgeSelection, to: PatternEdgeSelection, reverse: boolean | undefined, id: string,
): SeamLink {
  // NEW: never create more links than the portable project format can restore.
  if (seams.length >= 400) throw new Error('This project already contains the maximum of 400 sewing connections.');
  const source = pieces.find((piece) => piece.id === from.pieceId), target = pieces.find((piece) => piece.id === to.pieceId);
  if (!source || !target) throw new Error('A selected sewing edge belongs to a missing piece.');
  const fromEdges = selectionIndices(from, source), toEdges = selectionIndices(to, target);
  for (const validation of [validateSewingChain(source, seams, fromEdges), validateSewingChain(target, seams, toEdges)]) {
    if (!validation.valid) throw new Error(validation.error ?? 'Choose a continuous sewing edge.');
  }
  if (source.id === target.id && fromEdges.some((edge) => toEdges.includes(edge))) throw new Error('Choose two different sewing edges with no overlapping segments.');
  const duplicate = seams.some((seam) => {
    const a = seamEdgeIndices(seam, 'from'), b = seamEdgeIndices(seam, 'to');
    return (seam.fromPieceId === source.id && seam.toPieceId === target.id && sameEdges(a, fromEdges) && sameEdges(b, toEdges))
      || (seam.fromPieceId === target.id && seam.toPieceId === source.id && sameEdges(a, toEdges) && sameEdges(b, fromEdges));
  });
  if (duplicate) throw new Error('Those sewing edges are already connected.');
  const dart = source.id === target.id ? analyzePatternTopology(source, seams).darts.find((candidate) =>
    (sameEdges(candidate.legA, fromEdges) && sameEdges(candidate.legB, toEdges))
    || (sameEdges(candidate.legB, fromEdges) && sameEdges(candidate.legA, toEdges))) : undefined;
  if (!id.trim() || seams.some((seam) => seam.id === id)) throw new Error('A sewing connection needs a unique identifier.');
  return {
    id, fromPieceId: source.id, toPieceId: target.id, fromEdge: fromEdges[0], toEdge: toEdges[0],
    fromEdges, toEdges, reverse: dart ? true : reverse ?? suggestSeamReversal(pieces, from, to), kind: dart ? 'dart' : 'seam', color: dart ? '#c08a47' : '#8e81b6',
  };
}

/** NEW: the one-click dart action uses the same validated connection as manual edge selection. */
export function createDartConnection(pieces: PatternPiece[], seams: SeamLink[], pieceId: string, dartId: string, id: string): SeamLink {
  const piece = pieces.find((candidate) => candidate.id === pieceId);
  if (!piece) throw new Error('Choose a pattern piece before closing its dart.');
  const dart = analyzePatternTopology(piece, seams).darts.find((candidate) => candidate.id === dartId);
  if (!dart) throw new Error('That dart is no longer present in the current outline.');
  if (dart.closed) throw new Error('That dart is already closed.');
  return createSewingConnection(pieces, seams,
    { pieceId, edgeIndex: dart.legA[0], edgeIndices: dart.legA },
    { pieceId, edgeIndex: dart.legB[0], edgeIndices: dart.legB }, true, id);
}

/**
 * NEW: reopening a dart invalidates any compound boundary that crosses its mouth.
 * Remove those dependent sewing links in the same history entry, so Undo restores the whole assembly.
 */
export function removeSewingConnection(pieces: PatternPiece[], seams: SeamLink[], id: string): { seams: SeamLink[]; removedCount: number } {
  const removed = new Set([id]);
  const dependencies = new Map<string, Set<string>>();
  for (const seam of seams) {
    const closures = new Set<string>();
    for (const side of ['from', 'to'] as const) {
      const piece = pieces.find((candidate) => candidate.id === (side === 'from' ? seam.fromPieceId : seam.toPieceId));
      const indices = seamEdgeIndices(seam, side);
      if (!piece || !indices.length) continue;
      for (const closure of validateSewingChain(piece, seams, indices).dependsOnSeamIds) closures.add(closure);
    }
    dependencies.set(seam.id, closures);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const [seamId, closures] of dependencies) {
      if (!removed.has(seamId) && [...closures].some((closure) => removed.has(closure))) {
        removed.add(seamId); changed = true;
      }
    }
  }
  const remaining = seams.filter((seam) => !removed.has(seam.id));
  return { seams: remaining, removedCount: seams.length - remaining.length };
}
