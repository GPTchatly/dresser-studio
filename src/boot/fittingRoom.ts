// ONLINE: when the fitting room (the solver and its weights) is saved on this device in the background.
import type { AllowanceState } from './allowance';

export interface FittingRoomDeps {
  /** Whether the fitting room is saved already, or null without a worker. */
  fittingSaved: () => Promise<boolean | null>;
  canDrape: () => Promise<boolean>;
  /** Reads the snapshot (a saved copy starts without it). */
  refresh: () => Promise<{ state: AllowanceState }>;
  save: (group: 'fitting') => Promise<boolean>;
}

/**
 * 5.2: "When the editor is ready and the state is Normal, the service worker fetches the fitting-room files in the
 * background." Unavailable loads as Normal; in Saver and above they wait for the first drape. Only on a device that can
 * drape: without WebGPU the solver is never used. A saved copy starts without reading the snapshot, so it reads it only
 * when its fitting room is not yet saved (an earlier visit ended before the save did), and then resumes the save in
 * Normal. Resolves to whether a save was asked for and done.
 */
export async function saveFittingRoom(state: AllowanceState, deps: FittingRoomDeps): Promise<boolean> {
  const unchecked = state === 'unchecked';
  if (unchecked) {
    if ((await deps.fittingSaved()) !== false) return false;
  } else if (state !== 'normal' && state !== 'unavailable') return false;
  if (!(await deps.canDrape())) return false;
  if (unchecked) {
    const now = (await deps.refresh()).state;
    if (now !== 'normal' && now !== 'unavailable') return false;
  }
  return deps.save('fitting');
}

/** Whether this device can drape at all: WebGPU with an adapter. */
export async function canDrape(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try { return Boolean(await gpu.requestAdapter()); } catch { return false; }
}
