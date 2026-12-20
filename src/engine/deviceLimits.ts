// ONLINE: the largest garment this device may simulate, never above the site's own
// 60,000 cloth points. Every WebGPU device gets the same buffer limits here (the library asks for no more than the
// defaults), so what differs between devices is memory. Measured on 2026-12-15 (RTX 3070 Ti, Chrome, four scenes of
// 2,265 to 4,630 cloth points stepped 1.6 s): the engine's GPU buffers peak at about 4.4 MB plus 3.7 to 4.4 KB per
// cloth point, so 60,000 points need about 270 MB. The figures below double both, for garments with more contacts,
// and allow the engine an eighth of the memory the browser reports (navigator.deviceMemory: Chrome and Edge only,
// rounded and capped by the browser; this PC's Chrome reported 32 on 2026-12-15). Integrated graphics share that memory.
import { MAX_CLOTH_VERTICES } from './validation';

export const DEVICE_FIXED_BYTES = 9 * 1024 * 1024;
export const DEVICE_BYTES_PER_CLOTH_POINT = 9 * 1024;
export const DEVICE_MEMORY_SHARE = 1 / 8;
/** Never below this, whatever the device reports: the small examples must still drape. */
export const DEVICE_MIN_CLOTH_POINTS = 2_500;

/** The cloth points this device may simulate, from the memory the browser reports (GB), or the site's cap without one. */
export function deviceClothLimit(memoryGB: number | null | undefined): number {
  if (typeof memoryGB !== 'number' || !Number.isFinite(memoryGB) || memoryGB <= 0) return MAX_CLOTH_VERTICES;
  const budget = memoryGB * 1024 ** 3 * DEVICE_MEMORY_SHARE - DEVICE_FIXED_BYTES;
  return Math.max(DEVICE_MIN_CLOTH_POINTS, Math.min(MAX_CLOTH_VERTICES, Math.floor(budget / DEVICE_BYTES_PER_CLOTH_POINT)));
}
