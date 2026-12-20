// NEW: shared seam inspection maps raw outline segments to saved sewing connections.
// This state is independent of the two edges being prepared for a new connection.
import type { SeamLink } from '../types/garment';
import type { PatternEdgeSelection } from './sewingOperations';
import { seamEdgeIndices } from './sewingTopology';

export type SewnEdgeIndex = Map<string, Map<number, string[]>>;

/** NEW: build once per seam edit, so pointer hits never re-analyze every sewn chain. */
export function indexSewnEdges(seams: SeamLink[]): SewnEdgeIndex {
  const result: SewnEdgeIndex = new Map();
  for (const seam of seams) {
    for (const side of ['from', 'to'] as const) {
      const pieceId = side === 'from' ? seam.fromPieceId : seam.toPieceId;
      let piece = result.get(pieceId);
      if (!piece) { piece = new Map(); result.set(pieceId, piece); }
      for (const edge of seamEdgeIndices(seam, side)) {
        const ids = piece.get(edge) ?? [];
        if (!ids.includes(seam.id)) ids.push(seam.id);
        piece.set(edge, ids);
      }
    }
  }
  return result;
}

/** NEW: the exact clicked segment decides the row, including later segments in joined edges. */
export function sewnSeamAtEdge(index: SewnEdgeIndex, pieceId: string, edgeIndex: number, preferredId: string | null = null): string | null {
  const ids = index.get(pieceId)?.get(edgeIndex);
  return ids?.find((id) => id === preferredId) ?? ids?.[0] ?? null;
}

/** NEW: row inspection highlights both original material chains, including same-piece darts. */
export function selectedSeamEdges(seam: SeamLink | undefined): PatternEdgeSelection[] {
  if (!seam) return [];
  return (['from', 'to'] as const).flatMap((side) => {
    const edges = seamEdgeIndices(seam, side);
    if (!edges.length) return [];
    return [{ pieceId: side === 'from' ? seam.fromPieceId : seam.toPieceId, edgeIndex: edges[0], edgeIndices: edges }];
  });
}
