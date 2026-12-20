// Starting arrangement with a slope-limited row width for the built-in oval wrap (dress front, back skirts): the oval
// wrap of clothMesh.ts, but a row's half width is never less than a neighbouring row's minus `k` mm per mm of
// height. A width that already changes no faster than k (the old default dress) maps exactly as before.
export function hwAt(points, yMm) {
  let hw = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[(i + 1) % points.length];
    if (yMm < Math.min(a.y, b.y) - 0.001 || yMm > Math.max(a.y, b.y) + 0.001) continue;
    if (Math.abs(b.y - a.y) <= 0.2 * Math.abs(b.x - a.x)) hw = Math.max(hw, Math.abs(a.x), Math.abs(b.x));
    else hw = Math.max(hw, Math.abs(a.x + (b.x - a.x) * (yMm - a.y) / (b.y - a.y)));
  }
  return hw;
}
const K = () => +(process.env.SS_K ?? 1.5);
export function envelope(points, yMm, k = K()) {
  let minY = Infinity, maxY = -Infinity; for (const p of points) { minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  let hw = hwAt(points, yMm);
  for (let y = Math.ceil(minY); y <= maxY; y += 1) hw = Math.max(hw, hwAt(points, y) - k * Math.abs(y - yMm));
  for (const p of points) hw = Math.max(hw, hwAt(points, p.y) - k * Math.abs(p.y - yMm));
  return hw;
}
export function mapSmooth(points, pt, side) {
  const hwMm = envelope(points, pt.y);
  const xM = pt.x / 1000, yM = pt.y / 1000, halfWidth = Math.max(0.06, hwMm / 1000);
  const topBlend = Math.max(0, Math.min(1, (yM - 1.25) / 0.12)), halfAngle = Math.PI / 2 - topBlend * 0.57;
  const theta = Math.max(-1, Math.min(1, xM / halfWidth)) * halfAngle;
  const rx = Math.max(0.135, halfWidth * 0.73, 0.175 * topBlend), rz = rx * 0.77;
  return [Math.sin(theta) * rx, yM, (side === 'front' ? 1 : -1) * Math.cos(theta) * rz];
}
export function prepareSmooth(mods, input, ids = ['dress-front', 'left-back-skirt', 'right-back-skirt']) {
  const { createClothSimulationState, buildNedoScene, CLOTH_GRID_MM } = mods;
  const state = createClothSimulationState(input.pieces, input.seamLinks, input.fabric, CLOTH_GRID_MM[input.settings.quality],
    { bodyCollider: input.collider, bodyHeightCm: input.heightCm, windStrength: input.settings.windStrength, quality: input.settings.quality });
  const cache = new Map();
  for (const m of state.pieceMetas) {
    if (!ids.includes(m.pieceId)) continue;
    const piece = input.pieces.find((p) => p.id === m.pieceId);
    for (let l = 0; l < m.vertexCount; l++) {
      const pt = { x: m.localUvs[2 * l] * 420, y: m.localUvs[2 * l + 1] * 420 };
      state.positions.set(mapSmooth(piece.points, pt, piece.side), 3 * (m.startVertex + l));
    }
  }
  const prepared = buildNedoScene(state, input.geometry, input.fabric, input.pieces);
  state.positions.set(prepared.scene.positions); state.pinPositions.set(prepared.scene.positions);
  return { state, scene: prepared.scene, separatedPieceIds: prepared.separatedPieceIds };
}
