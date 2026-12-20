// UPDATED: copies align to the current mannequin by default; manual directions remain explicit overrides.
import type { PlacementAnchor } from '../types/garment';
export type { BodyAlignmentAnchor, PlacementAnchor } from '../types/garment';
// Positive X is the mannequin's left, positive Y is up, and positive Z is its front.
export type PlacementDirection =
  | 'x-positive' | 'x-negative'
  | 'y-positive' | 'y-negative'
  | 'z-positive' | 'z-negative';

export type TableCopyDirection = 'right' | 'left' | 'above' | 'below';
export type CopyPlacementMode = PlacementDirection | 'auto-body' | 'mirror-body' | 'same' | 'paired';

export interface CopyPlacementOptions {
  placement: CopyPlacementMode;
  bodyAnchor?: PlacementAnchor;
  gapMm: number;
  tableDirection: TableCopyDirection;
  tableGapMm: number;
}

// UPDATED: body placement follows the mannequin; the 40 mm gap applies only to manual spacing and the table.
export const DEFAULT_COPY_PLACEMENT: Readonly<CopyPlacementOptions> = {
  placement: 'auto-body',
  bodyAnchor: 'upper-body',
  gapMm: 40,
  tableDirection: 'right',
  tableGapMm: 40,
};
