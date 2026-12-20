// ONLINE: what the page tells the visitor about its own downloads: the request limit, a new
// release, a file that would not load, and downloads that wait for the visitor's word in Saver. A small store the
// start-up code and the app share; the app's banners (src/limits/LimitsBanners.tsx) show it.

export type DownloadGroup = 'fitting' | 'pdf' | 'examples';
export interface DownloadRequest { group: DownloadGroup; label: string; bytes: number | null }
export interface NoticeView {
  /** While set, "Too many downloads from your network. Trying again in N seconds." */
  rateLimitedUntilMs: number | null;
  updateReady: boolean;
  loadFailed: boolean;
  download: DownloadRequest | null;
}

let current: NoticeView = { rateLimitedUntilMs: null, updateReady: false, loadFailed: false, download: null };
const listeners = new Set<() => void>();
const set = (change: Partial<NoticeView>): void => { current = { ...current, ...change }; for (const listener of listeners) listener(); };

export function getNotices(): NoticeView { return current; }
export function subscribeNotices(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; }

/** The site answered 429: the next try is in `seconds`. */
export function noticeRateLimited(seconds: number, nowMs = Date.now()): void {
  const until = nowMs + Math.max(1, Math.min(60, Math.round(seconds))) * 1000;
  set({ rateLimitedUntilMs: Math.max(until, current.rateLimitedUntilMs ?? 0) });
}
export function clearRateLimited(): void { if (current.rateLimitedUntilMs !== null) set({ rateLimitedUntilMs: null }); }
export function noticeUpdateReady(): void { if (!current.updateReady) set({ updateReady: true }); }
export function noticeLoadFailed(): void { if (!current.loadFailed) set({ loadFailed: true }); }
export function dismissLoadFailed(): void { if (current.loadFailed) set({ loadFailed: false }); }

const waiting = new Map<DownloadGroup, { request: DownloadRequest; answers: ((ok: boolean) => void)[] }>();
/** Shows the download button for a group and resolves with the visitor's answer; asks once for concurrent callers. */
export function askDownload(request: DownloadRequest): Promise<boolean> {
  return new Promise((resolve) => {
    const entry = waiting.get(request.group);
    if (entry) { entry.answers.push(resolve); return; }
    waiting.set(request.group, { request, answers: [resolve] });
    if (!current.download) set({ download: request });
  });
}
/** The visitor's answer to the shown download request. */
export function answerDownload(ok: boolean): void {
  const shown = current.download;
  if (!shown) return;
  const entry = waiting.get(shown.group);
  waiting.delete(shown.group);
  const next = waiting.values().next().value;
  set({ download: next ? next.request : null });
  for (const answer of entry?.answers ?? []) answer(ok);
}
