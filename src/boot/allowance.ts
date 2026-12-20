// ONLINE: the allowance state the page works with, decided once at start-up and refreshed when the
// usage panel opens. A visitor with a saved copy makes no snapshot request at start-up ("unchecked" until needed).
import { SNAPSHOT_URL } from './siteConfig';
import { loadSnapshot } from './snapshot';
import type { LoadOptions, PublishedState, ReasonText, Snapshot, SnapshotResult } from './snapshot';
// NEW (i18n, S3): the reason is in the page's language (src/boot/messages.ts).
import { bootText } from './messages';

export type AllowanceState = PublishedState | 'unavailable' | 'unchecked';
export interface AllowanceView {
  state: AllowanceState;
  snapshot: Snapshot | null;
  /** Why the figures are unavailable, in words for the usage panel. */
  reason: string | null;
  /** NEW (i18n): the message the reason was written from, when there is one (shownReason). */
  reasonText?: ReasonText;
  checkedAtMs: number | null;
}
export interface StartDecision { load: 'app' | 'closed'; view: AllowanceView }

/** What a snapshot reading means for the page. */
export function viewOf(result: SnapshotResult | null, snapshotUrl: string | null, nowMs: number): AllowanceView {
  if (!snapshotUrl) return { state: 'unavailable', snapshot: null, reason: bootText('noUsageFile'), reasonText: { key: 'noUsageFile' }, checkedAtMs: nowMs };
  if (!result) return { state: 'unchecked', snapshot: null, reason: null, checkedAtMs: null };
  if (!result.ok) return { state: 'unavailable', snapshot: null, reason: result.reason, ...(result.reasonText ? { reasonText: result.reasonText } : {}), checkedAtMs: nowMs };
  return { state: result.snapshot.state, snapshot: result.snapshot, reason: null, checkedAtMs: nowMs };
}

/** NEW (i18n): the reason in the page's language as it is now: written again from its message when it has one, so a
 *  language chosen after start-up shows it too. */
export function shownReason(view: AllowanceView): string | null {
  return view.reasonText ? bootText(view.reasonText.key, view.reasonText.params) : view.reason;
}

/**
 * The start-up gate (5.3, "States and banners"): a visitor with a saved copy always gets the app; otherwise Closed and
 * Paused show the closed page instead of downloading the app, and everything else (Normal, Saver, Unavailable) loads it.
 */
export function decideStart(input: { saved: boolean; snapshotUrl: string | null; result: SnapshotResult | null; nowMs: number }): StartDecision {
  if (input.saved) return { load: 'app', view: viewOf(null, input.snapshotUrl, input.nowMs) };
  const view = viewOf(input.result, input.snapshotUrl, input.nowMs);
  return { load: view.state === 'closed' || view.state === 'paused' ? 'closed' : 'app', view };
}

let current: AllowanceView = { state: 'unchecked', snapshot: null, reason: null, checkedAtMs: null };
const listeners = new Set<() => void>();

export function getAllowance(): AllowanceView { return current; }
export function setAllowance(view: AllowanceView): void { current = view; for (const listener of listeners) listener(); }
export function subscribeAllowance(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; }

/** Reads the snapshot again (the usage panel, or a download that needs the state); never throws. */
export async function refreshAllowance(options: LoadOptions = {}, snapshotUrl: string | null = SNAPSHOT_URL): Promise<AllowanceView> {
  const now = options.nowMs ?? Date.now;
  const view = viewOf(snapshotUrl ? await loadSnapshot(snapshotUrl, options) : null, snapshotUrl, now());
  setAllowance(view);
  return view;
}

/** Whether downloads that are not yet on this device should wait for the visitor's word (Saver, and above it). */
export function savingAllowance(state: AllowanceState): boolean {
  return state === 'saver' || state === 'closed' || state === 'paused';
}
