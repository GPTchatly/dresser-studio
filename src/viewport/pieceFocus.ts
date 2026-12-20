// NEW: frame a selected piece from its outward face using the actual current cloth bounds.
// This helper changes the camera only; it never edits pattern data or advances simulation.
import type { PatternPiece } from '../types/garment';

export type FocusVector = [number, number, number];
export interface PieceFocusBounds { min: FocusVector; max: FocusVector }
export interface PieceFocusView { target: FocusVector; position: FocusVector; distance: number; fogNear: number; fogFar: number }

export function computePieceFocusView(piece: PatternPiece, bounds: PieceFocusBounds, aspect: number, verticalFovDeg = 36): PieceFocusView {
  if (!Number.isFinite(aspect) || aspect <= 0 || !Number.isFinite(verticalFovDeg) || verticalFovDeg < 1 || verticalFovDeg > 170
    || bounds.min.some((value, axis) => !Number.isFinite(value) || !Number.isFinite(bounds.max[axis]) || bounds.max[axis] < value)
    || piece.placement3D.rotationDeg.some((value) => !Number.isFinite(value))) throw new Error('The selected piece has no valid camera bounds.');
  const target: FocusVector = bounds.min.map((value, axis) => (value + bounds.max[axis]) * 0.5) as FocusVector;
  const [rx, ry, rz] = piece.placement3D.rotationDeg.map((degrees) => degrees * Math.PI / 180);
  const sx = Math.sin(rx), cx = Math.cos(rx), sy = Math.sin(ry), cy = Math.cos(ry), sz = Math.sin(rz), cz = Math.cos(rz);
  // NEW: the cloth mapper applies rotations X, then Y, then Z; use the same normal basis.
  const direction: FocusVector = [cx * sy * cz + sx * sz, cx * sy * sz - sx * cz, cx * cy];
  const outward = direction[0] * target[0] + direction[2] * target[2];
  if (outward < -1e-8 || (Math.abs(outward) <= 1e-8 && direction[1] < -0.5)) {
    for (let axis = 0; axis < 3; axis++) direction[axis] *= -1;
  }
  // A tiny tilt keeps camera up well-defined when a panel lies horizontally.
  if (Math.hypot(direction[0], direction[2]) < 0.02) direction[2] = piece.side === 'back' ? -0.02 : 0.02;
  const length = Math.hypot(...direction);
  const halfVertical = verticalFovDeg * Math.PI / 360, halfHorizontal = Math.atan(Math.tan(halfVertical) * aspect);
  const radius = Math.max(0.06, Math.hypot(...bounds.min.map((value, axis) => bounds.max[axis] - value)) * 0.5);
  // Sphere fitting stays valid for arbitrary rotation, draped geometry and narrow split panes.
  const distance = Math.max(0.4, radius / Math.sin(Math.min(halfVertical, halfHorizontal)) * 1.12, (0.08 - target[1]) / 0.98);
  const unit: FocusVector = direction.map((value) => value / length) as FocusVector;
  // NEW: a downward-facing tilted panel must not place the camera beneath the opaque floor.
  const lowestDirectionY = (0.08 - target[1]) / distance;
  if (unit[1] < lowestDirectionY) {
    const scale = Math.sqrt(Math.max(0, 1 - lowestDirectionY * lowestDirectionY)) / Math.hypot(unit[0], unit[2]);
    unit[0] *= scale; unit[2] *= scale; unit[1] = lowestDirectionY;
  }
  // NEW: a large or narrow-pane focus must not disappear into the room’s distant fog.
  const fogNear = Math.max(5, distance + radius * 1.2 + 0.5);
  return { target, position: target.map((value, axis) => value + unit[axis] * distance) as FocusVector, distance, fogNear, fogFar: Math.max(12, fogNear + 7) };
}
