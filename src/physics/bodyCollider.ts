/** NEW: Shared, allocation-free contact contract for the visible, adjustable mannequin. */
export interface BodyContact {
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

export interface BodyCollider {
  /** Positions, clearance, and the returned contact are in world-space metres.
   * Return true only when projection is necessary, with an outward unit normal.
   * The caller owns `out`; implementations must not retain it.
   */
  project(x: number, y: number, z: number, margin: number, out: BodyContact): boolean;
}
