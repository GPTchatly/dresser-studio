// ONLINE: fetch for the app's own files on the page: waits out the per-network request limit (429)
// and tells the visitor so (src/boot/notices.ts). The sim worker uses fetchRetrying alone: it has no banner.
import { clearRateLimited, noticeRateLimited } from './notices';
import { fetchRetrying } from './rateLimit';

export function appFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return fetchRetrying(input, init, { onWait: (seconds) => noticeRateLimited(seconds), onDone: clearRateLimited });
}
