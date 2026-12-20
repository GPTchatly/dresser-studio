// ONLINE: the page's side of the service worker (src/sw/serviceWorker.js). It is
// registered once the app has loaded, so the files it saves come from the browser's cache, not the network. A new
// release's worker waits until the next start, or until the visitor accepts "Update ready".
import { REGISTER_WORKER } from './workerMode';
import { noticeRateLimited, noticeUpdateReady } from './notices';
import type { LocaleCode } from '../i18n/locales';

export type SavedGroup = 'editor' | 'fitting' | 'pdf' | 'examples';
/** `savedFiles`: how many of the group's files are saved (the examples are saved one by one, as each is opened). */
export interface GroupStatus { saved: boolean; bytes: number; files: number; savedFiles: number }
export interface WorkerStatus { release: string; groups: Record<SavedGroup, GroupStatus> }
const GROUPS: readonly SavedGroup[] = ['editor', 'fitting', 'pdf', 'examples'];

const supported = (): boolean => typeof navigator !== 'undefined' && 'serviceWorker' in navigator;
/** Whether this device has a saved copy: a worker of this site controls the page, or is active and was bypassed (a
 *  hard reload, Shift+Reload, starts the page without it). */
export async function startedFromSavedCopy(): Promise<boolean> {
  if (!supported()) return false;
  if (navigator.serviceWorker.controller) return true;
  const found = await navigator.serviceWorker.getRegistration().catch(() => undefined);
  return Boolean(found?.active);
}

/** Start-up page loads within this time of each other take a waiting release over only once. */
const TAKE_OVER_GUARD_MS = 30_000;
const TAKE_OVER_KEY = 'dresser-took-update';

/**
 * T7: a release waits while a page of the old one is open, and a reload does not end that wait (the old page is still
 * the worker's client while the new one loads). So at start-up, before the app loads, a waiting release takes over
 * and the page reloads once under it: a withdrawn or broken release gives way at the next start, a reload included.
 * Resolves to true when the page is reloading.
 */
export async function takeWaitingUpdate(): Promise<boolean> {
  if (!supported() || !REGISTER_WORKER || !navigator.serviceWorker.controller) return false;
  const waiting = (await navigator.serviceWorker.getRegistration().catch(() => undefined))?.waiting;
  if (!waiting) return false;
  try {
    if (Date.now() - Number(sessionStorage.getItem(TAKE_OVER_KEY) ?? 0) < TAKE_OVER_GUARD_MS) return false;
    sessionStorage.setItem(TAKE_OVER_KEY, String(Date.now()));
  } catch { return false; }
  const changed = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), 5000);
    navigator.serviceWorker.addEventListener('controllerchange', () => { clearTimeout(timer); resolve(true); }, { once: true });
  });
  waiting.postMessage({ type: 'skipWaiting' });
  if (!(await changed)) return false;
  location.reload();
  return true;
}

let registration: Promise<ServiceWorkerRegistration | null> | null = null;

/** Registers the worker after the page has loaded. Development and the unregistering release register nothing. */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (registration) return registration;
  if (!supported() || !REGISTER_WORKER || import.meta.env?.DEV) return (registration = Promise.resolve(null));
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const data: unknown = event.data;
    if (!data || typeof data !== 'object') return;
    const message = data as { type?: unknown; seconds?: unknown };
    if (message.type === 'rate-limited' && typeof message.seconds === 'number' && Number.isFinite(message.seconds)) noticeRateLimited(message.seconds);
  });
  registration = new Promise<void>((resolve) => {
    if (document.readyState === 'complete') resolve();
    else window.addEventListener('load', () => resolve(), { once: true });
  }).then(() => navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })).then((found) => {
    const watch = (worker: ServiceWorker | null) => {
      if (!worker) return;
      const check = () => { if (worker.state === 'installed' && navigator.serviceWorker.controller) noticeUpdateReady(); };
      check();
      worker.addEventListener('statechange', check);
    };
    watch(found.waiting);
    found.addEventListener('updatefound', () => watch(found.installing));
    return found;
  }).catch(() => null);
  return registration;
}

/** "Update ready": the waiting worker takes over now, and the page reloads under it. */
export async function applyUpdate(): Promise<void> {
  const found = await registration;
  const waiting = found?.waiting;
  if (!waiting) { location.reload(); return; }
  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  waiting.postMessage({ type: 'skipWaiting' });
}

async function activeWorker(): Promise<ServiceWorker | null> {
  const found = await registration;
  if (!found) return null;
  return found.active ?? (await Promise.race([navigator.serviceWorker.ready.then((ready) => ready.active), new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000))]));
}

function ask<T>(worker: ServiceWorker, message: unknown, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    const channel = new MessageChannel(), timer = setTimeout(() => { channel.port1.close(); resolve(null); }, timeoutMs);
    channel.port1.onmessage = (event: MessageEvent) => { clearTimeout(timer); channel.port1.close(); resolve(event.data as T); };
    worker.postMessage(message, [channel.port2]);
  });
}

/** What this device has saved, by group, or null without a worker. */
export async function workerStatus(): Promise<WorkerStatus | null> {
  const worker = await activeWorker();
  if (!worker) return null;
  const reply = await ask<unknown>(worker, { type: 'status' }, 2000);
  if (!reply || typeof reply !== 'object') return null;
  const { release, groups } = reply as { release?: unknown; groups?: unknown };
  if (typeof release !== 'string' || !groups || typeof groups !== 'object') return null;
  const result = {} as Record<SavedGroup, GroupStatus>;
  for (const group of GROUPS) {
    const entry = (groups as Record<string, unknown>)[group] as Partial<GroupStatus> | undefined;
    if (!entry || typeof entry.saved !== 'boolean' || typeof entry.bytes !== 'number' || typeof entry.files !== 'number') return null;
    // A worker of the previous release (an update waiting) may not count saved files: whole groups only.
    const savedFiles = typeof entry.savedFiles === 'number' ? entry.savedFiles : entry.saved ? entry.files : 0;
    result[group] = { saved: entry.saved, bytes: entry.bytes, files: entry.files, savedFiles };
  }
  return { release, groups: result };
}

/** Asks the worker to save a group in the background (the fitting room, in Normal, once the editor is ready; (i18n) a
 *  language page's own group). On a first visit the worker is still saving the editor: this waits for it, however long
 *  that takes. */
export async function saveGroup(group: Exclude<SavedGroup, 'editor'> | `lang-${Exclude<LocaleCode, 'en'>}`): Promise<boolean> {
  if (!(await registration)) return false;
  const worker = (await navigator.serviceWorker.ready).active;
  if (!worker) return false;
  const reply = await ask<{ ok?: unknown }>(worker, { type: 'save', group }, 10 * 60 * 1000);
  return reply?.ok === true;
}
