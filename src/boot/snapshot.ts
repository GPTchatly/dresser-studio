// ONLINE: the usage snapshot the reader publishes, and how the app reads it. The
// snapshot only decides banners and the start-up gate; the hard stop never depends on it. Anything this code does not
// accept makes the allowance "unavailable", and the app then loads as in Normal: a fault in the snapshot's host must
// not take the site down.
// NEW (i18n, S3): the reasons are in the page's language (src/boot/messages.ts); English reads as before.
import { bootText } from './messages';
import type { BootKey } from './messages';
import type { Params } from '../i18n/core';

export type PublishedState = 'normal' | 'saver' | 'closed' | 'paused';
export type MetricId = 'transfer' | 'requests' | 'other';
export interface Snapshot {
  v: 1;
  state: PublishedState;
  updatedAt: string;
  /** updatedAt, in milliseconds since 1970. */
  updatedMs: number;
  metrics: { id: MetricId; usedPct: number }[];
}
/** NEW (i18n): the message a reason was written from, so the usage panel can write it again in a language chosen later. */
export interface ReasonText { key: BootKey; params?: Params }
export type SnapshotResult = { ok: true; snapshot: Snapshot } | { ok: false; reason: string; reasonText?: ReasonText };

export const PUBLISHED_STATES: readonly PublishedState[] = ['normal', 'saver', 'closed', 'paused'];
export const METRIC_IDS: readonly MetricId[] = ['transfer', 'requests', 'other'];
/** The published file is under 1 KB; anything larger is not the reader's. */
export const SNAPSHOT_MAX_BYTES = 1024;
/** A slow answer is no answer: the start-up check waits at most this long. */
export const SNAPSHOT_TIMEOUT_MS = 2000;
/** The reader runs hourly; a snapshot older than this means it has stopped. */
export const SNAPSHOT_MAX_AGE_MS = 48 * 3600 * 1000;
/** Clocks differ: a snapshot dated up to this far ahead of the visitor's clock still counts. */
export const SNAPSHOT_CLOCK_SKEW_MS = 5 * 60 * 1000;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

const plain = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const exactKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
};
const refuse = (key: BootKey, params?: Params): SnapshotResult => ({ ok: false, reason: bootText(key, params), reasonText: params ? { key, params } : { key } });

/** Reads a snapshot's text. `nowMs` is the visitor's clock. */
export function parseSnapshot(text: string, nowMs: number): SnapshotResult {
  if (new TextEncoder().encode(text).length > SNAPSHOT_MAX_BYTES) return refuse('usageTooLarge');
  let value: unknown;
  try { value = JSON.parse(text); } catch { return refuse('usageNotJson'); }
  if (!plain(value) || !exactKeys(value, ['v', 'state', 'updatedAt', 'metrics'])) return refuse('usageFields');
  if (value.v !== 1) return refuse('usageVersion');
  if (typeof value.state !== 'string' || !PUBLISHED_STATES.includes(value.state as PublishedState)) return refuse('usageState');
  if (typeof value.updatedAt !== 'string' || !TIME.test(value.updatedAt)) return refuse('usageTime');
  const updatedMs = Date.parse(value.updatedAt);
  if (!Number.isFinite(updatedMs)) return refuse('usageTime');
  if (updatedMs > nowMs + SNAPSHOT_CLOCK_SKEW_MS) return refuse('usageFuture');
  if (nowMs - updatedMs > SNAPSHOT_MAX_AGE_MS) return refuse('usageOld');
  if (!Array.isArray(value.metrics) || value.metrics.length !== METRIC_IDS.length) return refuse('usageFigures');
  const metrics: Snapshot['metrics'] = [], seen = new Set<string>();
  for (const metric of value.metrics) {
    if (!plain(metric) || !exactKeys(metric, ['id', 'usedPct'])) return refuse('usageFigures');
    if (typeof metric.id !== 'string' || !METRIC_IDS.includes(metric.id as MetricId) || seen.has(metric.id)) return refuse('usageFigures');
    if (typeof metric.usedPct !== 'number' || !Number.isInteger(metric.usedPct) || metric.usedPct < 0 || metric.usedPct > 100) return refuse('usageRange');
    seen.add(metric.id);
    metrics.push({ id: metric.id as MetricId, usedPct: metric.usedPct });
  }
  return { ok: true, snapshot: { v: 1, state: value.state as PublishedState, updatedAt: value.updatedAt, updatedMs, metrics } };
}

export interface LoadOptions {
  fetchImpl?: typeof fetch;
  nowMs?: () => number;
  timeoutMs?: number;
}

/**
 * Fetches and reads the snapshot within the time limit, reading at most SNAPSHOT_MAX_BYTES + 1 bytes of it. Never
 * throws: every failure is a refusal with a reason the usage panel can show.
 */
export async function loadSnapshot(url: string, options: LoadOptions = {}): Promise<SnapshotResult> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis), clock = options.nowMs ?? Date.now;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? SNAPSHOT_TIMEOUT_MS);
  try {
    // No cookies, no referrer, no redirect to anywhere else: the address is one full file address (plan section 6).
    const response = await fetchImpl(url, { signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-cache', mode: 'cors' });
    if (!response.ok) { await response.body?.cancel().catch(() => undefined); return refuse('usageHttp', { status: response.status }); }
    const bytes = new Uint8Array(SNAPSHOT_MAX_BYTES + 1);
    let length = 0;
    const reader = response.body?.getReader();
    if (!reader) return refuse('usageEmpty');
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.length > SNAPSHOT_MAX_BYTES) { await reader.cancel().catch(() => undefined); return refuse('usageTooLarge'); }
      bytes.set(value, length);
      length += value.length;
    }
    let text: string;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)); } catch { return refuse('usageText'); }
    return parseSnapshot(text, clock());
  } catch {
    return controller.signal.aborted ? refuse('usageSlow', { seconds: Math.round((options.timeoutMs ?? SNAPSHOT_TIMEOUT_MS) / 1000) }) : refuse('usageFetch');
  } finally {
    clearTimeout(timer);
  }
}

/** The highest of the published percentages, which is the one the state follows. */
export function highestPct(snapshot: Snapshot): number {
  return Math.max(...snapshot.metrics.map((metric) => metric.usedPct));
}
