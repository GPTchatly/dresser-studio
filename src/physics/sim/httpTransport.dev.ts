// ONLINE: DEVELOPMENT ONLY. The local Dresser's HTTP calls to its CUDA NeDO service, kept
// so the same screen can drive the CUDA engine for side-by-side comparison (`npm run dev`, then `?engine=local`).
// Nothing in the production bundle imports this module; scripts/check-build.mjs fails a build that contains
// `/api/nedo`. The request logic is the local client's (src/physics/nedoClient.ts before Stage 2), unchanged.
import type { NedoScene } from '../nedoProtocol';
import type { MotionAction, SimTransport } from './transport';

type Fetcher = typeof fetch;
export const RUN_HELP = 'Start Dresser with START-WINDOWS.bat or npm start after NeDO setup. The NeDO engine requires Linux/WSL2 and an NVIDIA CUDA GPU.';

async function request(fetcher: Fetcher, url: string, init?: RequestInit): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), url.endsWith('/health') ? 15000 : 180000);
  try {
    const response = await fetcher(url, { ...init, signal: controller.signal, credentials: 'same-origin' });
    let value: unknown;
    try { value = await response.json(); } catch { throw new Error(`The local NeDO API is unavailable. ${RUN_HELP}`); }
    if (!response.ok) {
      const details = value && typeof value === 'object' ? value as Record<string, unknown> : {};
      const message = typeof details.message === 'string' ? details.message : details.error;
      // The status tells a refused motion (422, session intact) from a failed one.
      throw Object.assign(new Error(typeof message === 'string' ? message : `NeDO request failed (${response.status}).`), { status: response.status });
    }
    return value;
  } catch (error: unknown) {
    if (controller.signal.aborted) throw new Error('NeDO did not respond before the timeout. Check its local terminal for GPU errors, then reset the simulation.');
    if (error instanceof TypeError) throw new Error(`Cannot connect to the local NeDO engine. ${RUN_HELP}`);
    throw error;
  } finally { clearTimeout(timeout); }
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

/** The local CUDA engine's HTTP API through `fetcher` (the browser's fetch unless a test gives its own). */
export function httpTransport(fetcher: Fetcher = fetch): SimTransport {
  const session = (sessionId: string) => `/api/nedo/sessions/${encodeURIComponent(sessionId)}`;
  return {
    help: RUN_HELP,
    health: () => request(fetcher, '/api/nedo/health'),
    open: (scene: NedoScene) => request(fetcher, '/api/nedo/sessions', { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(scene) }),
    step: (sessionId: string, body: unknown) => request(fetcher, `${session(sessionId)}/step`, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) }),
    // The local CUDA engine does not share the page's graphics device; its own steps report its failures.
    check: async () => undefined,
    motion: (sessionId: string, action: MotionAction, payload?: unknown) => {
      const url = `${session(sessionId)}/motion`;
      if (action === 'begin') return request(fetcher, url, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(payload) });
      if (action === 'step') return request(fetcher, `${url}/step`, { method: 'POST', headers: JSON_HEADERS, body: '{}' });
      return request(fetcher, url, { method: 'DELETE' });
    },
    close: async (sessionId: string, options = {}) => {
      // Called as a plain function: the browser's fetch throws "Illegal invocation" when `this` is another object.
      const send = fetcher;
      await send(session(sessionId), { method: 'DELETE', credentials: 'same-origin', signal: options.signal, keepalive: options.keepalive ?? false });
    },
  };
}
