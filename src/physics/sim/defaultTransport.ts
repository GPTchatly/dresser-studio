// ONLINE: the transport of this page. Production uses the sim worker; development can drive
// the local CUDA engine over HTTP with `?engine=local` (httpTransport.dev.ts), which never reaches the production bundle.
import { ENGINE_IDENTITY } from '../../engine/identity';
import { transportError } from './transport';
import type { SimTransport } from './transport';
import { allowDownload, DownloadDeclined } from '../../limits/downloads';
import { workerTransport } from './workerTransport';

let shared: SimTransport | null = null;

const localEngineRequested = (): boolean =>
  Boolean(import.meta.env?.DEV) && new URLSearchParams(globalThis.location?.search ?? '').get('engine') === 'local';

/**
 * The engine whose drapes this page remembers (threat T11): drapes made by the local CUDA engine in development are
 * kept apart from the browser engine's.
 */
export function pageEngineIdentity(): string {
  return localEngineRequested() ? 'local CUDA NeDO (development, ?engine=local)' : ENGINE_IDENTITY;
}

/** The transport of this page: the sim worker, or in development with `?engine=local` the local CUDA engine. */
export function defaultTransport(): SimTransport {
  if (shared) return shared;
  if (import.meta.env.DEV && new URLSearchParams(globalThis.location?.search ?? '').get('engine') === 'local') {
    shared = lazyLocalEngine();
    return shared;
  }
  shared = askingBeforeDownload(workerTransport(() => new Worker(new URL('../../engine/worker.ts', import.meta.url), { type: 'module', name: 'dresser-sim' })));
  return shared;
}

/**
 * ONLINE (Stage 5, Saver): a garment session loads the fitting room (the solver's library, shaders and weights) on
 * first use, so opening one waits for the visitor's word while the site saves its allowance. A no is a refusal of
 * the scene's kind (422): the drape stops and may be started again.
 */
export function askingBeforeDownload(transport: SimTransport, allow: typeof allowDownload = allowDownload): SimTransport {
  return {
    ...transport,
    open: async (scene) => {
      if (!(await allow('fitting'))) throw transportError(new DownloadDeclined('fitting').message, 422, 'download_declined');
      return transport.open(scene);
    },
  };
}

/** Development only: loads the HTTP transport on first use, so its module stays out of production builds. */
function lazyLocalEngine(): SimTransport {
  const load = import('./httpTransport.dev').then(({ httpTransport }) => httpTransport());
  return {
    help: 'Start the local NeDO service (npm start in dresser-studio), or open the page without ?engine=local.',
    health: () => load.then((transport) => transport.health()),
    open: (scene) => load.then((transport) => transport.open(scene)),
    step: (sessionId, request) => load.then((transport) => transport.step(sessionId, request)),
    check: (sessionId) => load.then((transport) => transport.check(sessionId)),
    motion: (sessionId, action, payload) => load.then((transport) => transport.motion(sessionId, action, payload)),
    close: (sessionId, options) => load.then((transport) => transport.close(sessionId, options)),
  };
}
