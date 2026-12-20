// ONLINE: the per-network request limit answers 429. A running app waits and tries again, and says
// so ("Too many downloads from your network. Trying again in N seconds."). The service worker does the same for the
// files it serves (src/sw/serviceWorker.js keeps an equal copy of these rules).

/** Cloudflare's rule blocks for 10 seconds; a 429 without a usable Retry-After waits that long. */
export const RATE_LIMIT_DEFAULT_WAIT_S = 10;
export const RATE_LIMIT_MAX_WAIT_S = 60;
export const RATE_LIMIT_MAX_ATTEMPTS = 6;

/** An HTTP date as senders must write it (RFC 9110, IMF-fixdate); Date.parse alone would also take "-5" as a year. */
export const HTTP_DATE = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

/** Seconds to wait after a 429: Retry-After as seconds or as an HTTP date, else the default; 1 to 60. */
export function retryAfterSeconds(header: string | null, nowMs: number): number {
  let seconds = RATE_LIMIT_DEFAULT_WAIT_S;
  const value = header?.trim() ?? '';
  if (/^\d{1,6}$/.test(value)) seconds = Number(value);
  else if (HTTP_DATE.test(value)) {
    const at = Date.parse(value);
    if (Number.isFinite(at)) seconds = Math.ceil((at - nowMs) / 1000);
  }
  return Math.max(1, Math.min(RATE_LIMIT_MAX_WAIT_S, seconds));
}

export interface RetryOptions {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  nowMs?: () => number;
  /** Called before each wait, with its length in seconds. */
  onWait?: (seconds: number) => void;
  /** Called once a request is answered with anything but 429. */
  onDone?: () => void;
}

/** Set by the service worker on a 429 it has already waited out RATE_LIMIT_MAX_ATTEMPTS times. */
export const RETRIED_HEADER = 'X-Dresser-Retried';

/** fetch, waiting and trying again while the site answers 429, at most RATE_LIMIT_MAX_ATTEMPTS times in all. A 429 the
 *  service worker has already waited out is returned at once, so one file is never tried 6 x 6 times. */
export async function fetchRetrying(input: RequestInfo | URL, init?: RequestInit, options: RetryOptions = {}): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = options.nowMs ?? Date.now;
  for (let attempt = 1; ; attempt++) {
    const response = await fetchImpl(input, init);
    if (response.status !== 429) { options.onDone?.(); return response; }
    if (attempt >= RATE_LIMIT_MAX_ATTEMPTS || response.headers.has(RETRIED_HEADER)) return response;
    const seconds = retryAfterSeconds(response.headers.get('Retry-After'), now());
    await response.body?.cancel().catch(() => undefined);
    options.onWait?.(seconds);
    await sleep(seconds * 1000);
  }
}
