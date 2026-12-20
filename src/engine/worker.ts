// ONLINE: the sim worker. It owns every garment session of this tab and runs the cloth
// solver on the visitor's GPU, off the page's main thread. The page talks to it through workerTransport.ts.
import { readWorkerRequest } from './messages';
import type { WorkerReply, WorkerRequest } from './messages';
import { createLibraryWorld, probeWebGpu } from './libraryWorld';
import { EngineService, ServiceError } from './service';

const service = new EngineService({ createWorld: createLibraryWorld, probe: probeWebGpu });

function dispatch(request: WorkerRequest): Promise<unknown> {
  const id = request.sessionId ?? '';
  switch (request.method) {
    case 'health': return service.health();
    case 'open': return service.open(request.payload);
    case 'step': return service.step(id, request.payload);
    case 'check': return service.check(id);
    case 'motion': return service.motion(id, request.action, request.payload);
    case 'close': return service.close(id);
  }
}

/** The frame positions, or a motion part's frames, of a reply, so their buffers move to the page instead of being copied. */
export function transfers(value: unknown): Transferable[] {
  if (!value || typeof value !== 'object') return [];
  const record = value as { positions?: unknown; frames?: unknown; frame?: { positions?: unknown } };
  const floats = record.positions ?? record.frames ?? record.frame?.positions;
  return floats instanceof Float32Array ? [floats.buffer] : [];
}

const failed = (id: number, error: unknown): WorkerReply => {
  const failure = error instanceof ServiceError ? error : new ServiceError(500, 'nedo_worker_failed', `The cloth engine failed: ${error instanceof Error ? error.message : String(error)}`);
  return { id, ok: false, status: failure.status, code: failure.code, message: failure.message };
};

// Every request the page can wait for gets exactly one reply, so a waiting page never has to time the worker out.
self.addEventListener('message', (event: MessageEvent) => {
  const request = readWorkerRequest(event.data);
  if (!request) {
    const id = (event.data as { id?: unknown } | null)?.id;
    if (Number.isSafeInteger(id)) self.postMessage(failed(id as number, new ServiceError(400, 'invalid_request', 'The cloth engine received a request it could not read.')));
    return;
  }
  void dispatch(request).then((value) => {
    try {
      self.postMessage({ id: request.id, ok: true, value } satisfies WorkerReply, { transfer: transfers(value) });
    } catch (error) {
      self.postMessage(failed(request.id, error));
    }
  }, (error: unknown) => self.postMessage(failed(request.id, error)));
});

// The local server's idle sweep: sessions unstepped for the TTL close even when the page sends nothing.
setInterval(() => { void service.sweep(); }, 60_000);
