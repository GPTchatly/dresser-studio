// NEW: asynchronous browser/API contract regressions. Mock transport is explicit; these do not run CUDA.
// ONLINE: every behaviour test runs twice, against the HTTP transport of the local service
// and against the worker transport of the browser engine. The scripted service below answers both: a fake sim
// worker turns each message into the route the local service has, so one script and one set of assertions hold
// the client to the same behaviour over either transport.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NedoClient, getNedoHealth } from '../.test-build/src/physics/nedoClient.js';
import { NEDO_DT, readNedoFrame } from '../.test-build/src/physics/nedoProtocol.js';
import { httpTransport } from '../.test-build/src/physics/sim/httpTransport.dev.js';
import { workerTransport, HEALTH_TIMEOUT_MS, REQUEST_TIMEOUT_MS } from '../.test-build/src/physics/sim/workerTransport.js';

const sessionId = 'test_session_1234567890';
const controls = () => ({ pins: [0], pinTargets: [0, 1, .3], grab: null, fabric: { weightGsm: 180, drapeStiffness: .4 }, windStrength: 0 });
const scene = () => ({ protocol: 1, rest: [0, 0, 0, .1, 0, 0, 0, .1, 0], positions: [0, 1, .3, .1, 1, .3, 0, 1.1, .3], triangles: [0, 1, 2],
  stitches: [], stitchRatios: [], ...controls(), assemblyAnchors: [], assemblyHold: [], body: { positions: [], triangles: [] }, quality: 'balanced', pieces: [{ id: 'panel', startVertex: 0, vertexCount: 3 }] });
const frame = (steps = 0, overrides = {}) => ({ positions: scene().positions, time: steps * NEDO_DT, fixedSteps: steps,
  maxVelocity: .1, rmsVelocity: .05, settled: false, sewingFraction: 1, ...overrides });
const deferred = () => { let resolve, reject; const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; }); return { promise, resolve, reject }; };
const flush = async () => { for (let turn = 0; turn < 100; turn++) await Promise.resolve(); };
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });

function harness(options = {}) {
  const requests = [], frames = [], statuses = [];
  let fixedSteps = 0;
  const fetcher = async (url, init = {}) => {
    const request = { url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : undefined, signal: init.signal, keepalive: init.keepalive };
    requests.push(request);
    if (request.method === 'DELETE') {
      if (options.deleteResponse) return options.deleteResponse(request);
      return new Response(null, { status: 204 });
    }
    if (url.endsWith('/sessions')) {
      if (options.createGate) await options.createGate.promise;
      if (options.createResponse) return options.createResponse(request);
      return json({ engine: 'NeDO', protocol: 1, sessionId, vertexCount: 3, frame: frame(), preflight: { valid: true } });
    }
    if (url.endsWith('/check')) return options.checkResponse ? options.checkResponse(request) : json({ ok: true });
    assert.ok(url.endsWith('/step'), `unexpected route ${url}`);
    if (options.stepGate) await options.stepGate.promise;
    fixedSteps += request.body.steps;
    if (options.stepResponse) return options.stepResponse(request, fixedSteps);
    return json(frame(fixedSteps));
  };
  // NEW: the browser's fetch throws "Illegal invocation" when called as another object's method.
  const browserFetch = options.browserFetch ? function (url, init) { if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation'); return fetcher(url, init); } : fetcher;
  const worker = options.kind === 'worker' ? fakeWorker(fetcher) : null;
  const transport = worker ? workerTransport(() => worker) : httpTransport(browserFetch);
  const client = new NedoClient(scene(), { onFrame: (value, submitted) => frames.push({ value, submitted }), onStatus: (value) => statuses.push(value) }, transport);
  client.setRunning(true);
  return { client, worker, requests, frames, statuses, creates: () => requests.filter((r) => r.url.endsWith('/sessions')), steps: () => requests.filter((r) => r.url.endsWith('/step')), deletes: () => requests.filter((r) => r.method === 'DELETE') };
}

/**
 * A sim worker that answers as the scripted service does: each message becomes the local service's route, and a
 * success sends frame positions as a Float32Array, as the real worker transfers them.
 */
function fakeWorker(fetcher) {
  const worker = { onmessage: null, onerror: null, terminated: false, posted: [], terminate() { this.terminated = true; },
    postMessage(message) { worker.posted.push(message); void route(message).then((reply) => { if (!worker.terminated && reply) worker.onmessage?.({ data: reply }); }); } };
  const floats = (value) => {
    if (!value || typeof value !== 'object') return value;
    const convert = (frame) => (frame && Array.isArray(frame.positions) && frame.positions.every((v) => typeof v === 'number') ? { ...frame, positions: Float32Array.from(frame.positions) } : frame);
    return value.frame ? { ...value, frame: convert(value.frame) } : convert(value);
  };
  async function route({ id, method, sessionId, action, payload }) {
    const session = `/api/nedo/sessions/${encodeURIComponent(sessionId ?? '')}`;
    const [url, init] = method === 'health' ? ['/api/nedo/health', {}]
      : method === 'open' ? ['/api/nedo/sessions', { method: 'POST', body: JSON.stringify(payload) }]
        : method === 'step' ? [`${session}/step`, { method: 'POST', body: JSON.stringify(payload) }]
          : method === 'check' ? [`${session}/check`, { method: 'POST' }]
          : method === 'close' ? [session, { method: 'DELETE' }]
            : action === 'begin' ? [`${session}/motion`, { method: 'POST', body: JSON.stringify(payload) }]
              : action === 'step' ? [`${session}/motion/step`, { method: 'POST', body: '{}' }] : [`${session}/motion`, { method: 'DELETE' }];
    try {
      const response = await fetcher(url, init);
      if (response.status === 204) return { id, ok: true, value: undefined };
      const value = await response.json();
      if (response.ok) return { id, ok: true, value: floats(value) };
      return { id, ok: false, status: response.status, code: value.error ?? 'failed', message: value.message ?? `failed (${response.status})` };
    } catch (error) {
      return { id, ok: false, status: 500, code: 'nedo_worker_failed', message: error.message };
    }
  }
  return worker;
}

/** Runs one behaviour test over both transports. */
const both = (name, body) => {
  test(`${name} (HTTP)`, (t) => body('http', t));
  test(`${name} (worker)`, (t) => body('worker', t));
};

both('NeDO client admits only one step request and caps accumulated work at eight fixed steps', async (kind) => {
  const stepGate = deferred(), h = harness({ kind, stepGate });
  const pending = h.client.advance(10, controls());
  await flush();
  assert.equal(h.creates().length, 1); assert.equal(h.steps().length, 1); assert.equal(h.steps()[0].body.steps, 8);
  await Promise.all(Array.from({ length: 60 }, () => h.client.advance(1, controls())));
  assert.equal(h.steps().length, 1, 'render frames must not queue concurrent GPU requests');
  stepGate.resolve(); await pending;
  await h.client.advance(0, controls());
  assert.equal(h.steps().length, 2); assert.equal(h.steps()[1].body.steps, 8, 'a long stall must not create unbounded catch-up');
  assert.equal(h.frames.at(-1).value.fixedSteps, 16); assert.equal(h.frames.at(-1).value.time, 16 / 300);
  await h.client.dispose();
});

both('NeDO warm-up samples the newest controls and pause suppresses the first step', async (kind) => {
  const createGate = deferred(), h = harness({ kind, createGate });
  const pending = h.client.advance(.02, controls()); await flush();
  const changed = { ...controls(), windStrength: 1, grab: { vertex: 2, target: [0, 1.2, .4] } };
  await h.client.advance(.02, changed);
  h.client.setRunning(false); createGate.resolve(); await pending;
  assert.equal(h.steps().length, 0); assert.equal(h.frames.length, 1, 'initial prepared frame is safe to show while paused');
  h.client.setRunning(true); await h.client.advance(NEDO_DT, changed);
  assert.equal(h.steps()[0].body.steps, 1, 'pause discards accumulated wall-clock debt');
  assert.deepEqual(h.steps()[0].body.grab, changed.grab); assert.equal(h.steps()[0].body.windStrength, 1);
  await h.client.dispose();
});

both('controls edited during GPU warm-up are sent on the first step', async (kind) => {
  const createGate = deferred(), h = harness({ kind, createGate });
  const pending = h.client.advance(.02, controls()); await flush();
  const changed = { ...controls(), fabric: { weightGsm: 320, drapeStiffness: .75 } };
  await h.client.advance(.01, changed); createGate.resolve(); await pending;
  assert.deepEqual(h.steps()[0].body.fabric, changed.fabric);
  await h.client.dispose();
});

both('reset during creation deletes the late GPU session without publishing its mesh', async (kind) => {
  const createGate = deferred(), h = harness({ kind, createGate });
  const pending = h.client.advance(.02, controls()); await flush();
  await h.client.dispose(); createGate.resolve(); await pending;
  assert.equal(h.frames.length, 0); assert.equal(h.steps().length, 0); assert.equal(h.deletes().length, 1);
  assert.equal(h.deletes()[0].url, `/api/nedo/sessions/${sessionId}`);
  h.client.setRunning(true); await h.client.advance(1, controls());
  assert.equal(h.creates().length, 1, 'disposed clients cannot restart');
});

both('a step completed after reset cannot replace the current visible mesh', async (kind) => {
  const stepGate = deferred(), h = harness({ kind, stepGate });
  const pending = h.client.advance(.02, controls()); await flush();
  assert.equal(h.frames.length, 1);
  await h.client.dispose(); stepGate.resolve(); await pending;
  assert.equal(h.frames.length, 1); assert.equal(h.deletes().length, 1);
});

both('changed controls prevent an obsolete quiet frame from auto-pausing the garment', async (kind) => {
  const stepGate = deferred(), h = harness({ kind, stepGate, stepResponse: (_request, steps) => json(frame(steps, { settled: true })) });
  const pending = h.client.advance(.02, controls()); await flush();
  await h.client.advance(.02, { ...controls(), windStrength: .5 }); stepGate.resolve(); await pending;
  assert.equal(h.frames.at(-1).value.settled, false);
  assert.equal(h.frames.at(-1).submitted.windStrength, 0, 'callback identifies the exact controls the GPU used');
  await h.client.dispose();
});

both('API errors preserve actionable server guidance and do not silently create another solver', async (kind) => {
  const h = harness({ kind, stepResponse: () => json({ error: 'invalid_initial_scene', message: 'Move the back panel outside the body before starting NeDO.' }, 422) });
  // ONLINE: the status reaches the editor, which restarts a refused remembered drape on 422 (Viewport3D).
  await assert.rejects(h.client.advance(.02, controls()), (error) => /Move the back panel outside the body/.test(error.message) && error.status === 422);
  assert.equal(h.frames.length, 1); assert.equal(h.deletes().length, 1);
  await h.client.advance(.02, controls()); assert.equal(h.creates().length, 1);
});

both('a corrupt returned frame leaves the last validated mesh untouched and closes its session', async (kind) => {
  const h = harness({ kind, stepResponse: (_request, steps) => json(frame(steps, { positions: [null, 1, 2] })) });
  await assert.rejects(h.client.advance(.02, controls()), /invalid cloth coordinates/);
  assert.equal(h.frames.length, 1); assert.equal(h.frames[0].value.fixedSteps, 0); assert.equal(h.deletes().length, 1);
});

both('unexpected fixed-step counts stop the client rather than inventing simulation time', async (kind) => {
  const h = harness({ kind, stepResponse: (_request, steps) => json(frame(steps + 1)) });
  await assert.rejects(h.client.advance(.02, controls()), /unexpected step count/);
  assert.equal(h.frames.length, 1); assert.equal(h.deletes().length, 1);
});

both('incompatible session metadata still releases a valid returned session token', async (kind) => {
  const h = harness({ kind, createResponse: () => json({ engine: 'NeDO', protocol: 1, sessionId, vertexCount: 99, frame: frame() }) });
  await assert.rejects(h.client.advance(.02, controls()), /incompatible session/);
  assert.equal(h.frames.length, 0); assert.equal(h.steps().length, 0); assert.equal(h.deletes().length, 1);
});

both('invalid session tokens cannot become arbitrary cleanup URLs', async (kind) => {
  const h = harness({ kind, createResponse: () => json({ engine: 'NeDO', protocol: 1, sessionId: '../../other', vertexCount: 3, frame: frame() }) });
  await assert.rejects(h.client.advance(.02, controls()), /incompatible session/);
  assert.equal(h.deletes().length, 0); assert.equal(h.frames.length, 0);
});

test('a device check asks the worker after the step in flight, holds steps back, and a lost device releases the client with its message', async () => {
  const lost = { error: 'device_lost', message: 'The graphics card stopped the simulation: the browser lost its WebGPU device. Your pattern and its autosave are unchanged.' };
  const stepGate = deferred(), checkGate = deferred();
  const h = harness({ kind: 'worker', stepGate, checkResponse: async () => { await checkGate.promise; return json(lost, 500); } });
  const checks = () => h.worker.posted.filter((message) => message.method === 'check');
  const steps = () => h.worker.posted.filter((message) => message.method === 'step');
  await h.client.checkDevice();
  assert.equal(checks().length, 0, 'no session yet: nothing to ask');
  const pending = h.client.advance(1, controls());
  await flush();
  assert.equal(steps().length, 1);
  // The loss may come after the step in flight was computed: the check waits for that step instead of being skipped.
  const checked = assert.rejects(h.client.checkDevice(), (error) => error.status === 500 && error.code === 'device_lost' && error.message === lost.message);
  await flush();
  assert.equal(checks().length, 0, 'not while the step is in flight');
  stepGate.resolve(); await pending;
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(checks().length, 1, 'asked once the step has its answer');
  assert.equal(checks()[0].sessionId, sessionId);
  // While the check waits for its answer, no step is sent behind it (its failure would hide the loss).
  await h.client.advance(1, controls());
  await h.client.checkDevice();
  assert.equal(steps().length, 1, 'no step behind the check');
  assert.equal(checks().length, 1, 'nor a second check');
  checkGate.resolve(); await checked;
  assert.equal(h.client.isDisposed, true, 'the client is released, as after a failed step');
  await flush();
  assert.equal(h.deletes().length, 1, 'and its session closed');
  assert.equal(steps().length, 1);
});

test('the local engine\'s HTTP transport answers a device check without a request', async () => {
  const h = harness({ kind: 'http' });
  await h.client.advance(1, controls());
  const before = h.requests.length;
  await h.client.checkDevice();
  assert.equal(h.requests.length, before);
  assert.equal(h.client.isDisposed, false);
});

// HTTP only: the release's fetch details (the browser's fetch, keepalive, abort) do not exist for a worker.
test('a reset releases its session through the browser fetch, which rejects a foreign this', async () => {
  const h = harness({ browserFetch: true });
  await h.client.advance(NEDO_DT, controls());
  await h.client.dispose();
  assert.deepEqual(h.deletes().map((request) => request.url), [`/api/nedo/sessions/${sessionId}`]);
});

test('a closing page releases its session with a request that outlives the page', async () => {
  const h = harness();
  await h.client.advance(NEDO_DT, controls());
  await h.client.dispose(true);
  assert.equal(h.deletes().length, 1);
  assert.equal(h.deletes()[0].url, `/api/nedo/sessions/${sessionId}`);
  assert.equal(h.deletes()[0].keepalive, true);
});

test('a hung DELETE is bounded and cannot delay the original simulation error', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let cleanupAborted = false;
  const h = harness({ stepResponse: () => json({ message: 'The GPU step failed.' }, 500), deleteResponse: ({ signal }) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => { cleanupAborted = true; reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
  }) });
  await assert.rejects(h.client.advance(.02, controls()), /The GPU step failed/);
  assert.equal(cleanupAborted, false, 'the original error is reported before cleanup times out');
  t.mock.timers.tick(5000); await flush(); assert.equal(cleanupAborted, true);
});

test('NeDO health distinguishes unavailable CUDA from a mismatched or static server', async () => {
  const health = (fetcher) => getNedoHealth(httpTransport(fetcher));
  const unavailable = await health(async () => json({ engine: 'NeDO', protocol: 1, ready: false, reason: 'CUDA is unavailable.' }));
  assert.equal(unavailable.ready, false); assert.equal(unavailable.reason, 'CUDA is unavailable.');
  await assert.rejects(health(async () => json({ engine: 'XPBD', protocol: 1, ready: true })), /required NeDO protocol/);
  await assert.rejects(health(async () => new Response('<html>editor only</html>')), /local NeDO API is unavailable/);
  await assert.rejects(health(async () => { throw new TypeError('fetch failed'); }), /Cannot connect to the local NeDO engine/);
});

// --- The worker transport ---------------------------------------------------------------------------------------------
/** A worker that answers only when the test says so. */
function quietWorker() {
  const worker = { onmessage: null, onerror: null, onmessageerror: null, terminated: false, posted: [], terminate() { this.terminated = true; },
    postMessage(message) { this.posted.push(message); },
    reply(data) { this.onmessage?.({ data }); } };
  return worker;
}

test('the worker reports a browser without WebGPU as not ready, with the reason, and a wrong engine as a mismatch', async () => {
  const reason = 'This browser does not offer WebGPU, which the cloth engine needs.';
  const unavailable = await getNedoHealth(workerTransport(() => fakeWorker(async () => json({ engine: 'NeDO', protocol: 1, ready: false, reason }))));
  assert.equal(unavailable.ready, false); assert.equal(unavailable.reason, reason);
  await assert.rejects(getNedoHealth(workerTransport(() => fakeWorker(async () => json({ engine: 'XPBD', protocol: 1, ready: true })))), /required NeDO protocol/);
});

test('a refusal from the worker keeps its message, status and code', async () => {
  const transport = workerTransport(() => fakeWorker(async () => json({ error: 'session_limit', message: 'Two NeDO sessions are already open in this tab. Reset another drape, then retry.' }, 409)));
  await assert.rejects(transport.open(scene()), (error) => error.status === 409 && error.code === 'session_limit' && /Two NeDO sessions are already open/.test(error.message));
});

test('a worker that does not answer in time is ended with its sessions, and the next request starts a new one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const started = [];
  const transport = workerTransport(() => { const worker = quietWorker(); started.push(worker); return worker; });
  const health = transport.health(), step = transport.step(sessionId, { steps: 1 });
  const healthRejected = assert.rejects(health, (error) => error.code === 'timeout' && error.status === 500 && /did not respond before the timeout/.test(error.message));
  const stepRejected = assert.rejects(step, /did not respond before the timeout/);
  t.mock.timers.tick(HEALTH_TIMEOUT_MS);
  await healthRejected; await stepRejected;
  assert.equal(started.length, 1); assert.equal(started[0].terminated, true, 'the stuck worker is ended');
  const opened = transport.open(scene());
  assert.equal(started.length, 2, 'the next request starts a fresh worker');
  const [message] = started[1].posted;
  assert.equal(message.method, 'open');
  started[1].reply({ id: message.id, ok: true, value: { engine: 'NeDO' } });
  assert.deepEqual(await opened, { engine: 'NeDO' });
  const late = transport.step(sessionId, { steps: 1 });
  const lateRejected = assert.rejects(late, /did not respond before the timeout/);
  t.mock.timers.tick(REQUEST_TIMEOUT_MS - 1); await flush();
  assert.equal(started[1].terminated, false, 'a request has the full request time');
  t.mock.timers.tick(1); await lateRejected;
});

test('a worker that fails rejects every waiting request, and its late replies are ignored', async () => {
  const started = [];
  const transport = workerTransport(() => { const worker = quietWorker(); started.push(worker); return worker; });
  const first = transport.open(scene()), second = transport.step(sessionId, { steps: 1 });
  const [worker] = started;
  let prevented = false;
  worker.onerror({ message: 'out of memory', preventDefault: () => { prevented = true; } });
  await assert.rejects(first, (error) => error.code === 'worker_failed' && /The cloth engine stopped: out of memory/.test(error.message));
  await assert.rejects(second, /The cloth engine stopped/);
  assert.equal(prevented, true); assert.equal(worker.terminated, true);
  assert.equal(worker.onmessage, null, 'a failed worker can no longer answer');
  await transport.close(sessionId);
  assert.equal(started.length, 1, 'closing a session does not start a worker just to close it');
});

test('a worker that cannot start is reported as unavailable', async () => {
  const transport = workerTransport(() => { throw new Error('Module workers are not supported'); });
  await assert.rejects(transport.health(), (error) => error.status === 503 && error.code === 'worker_unavailable' && /could not start in this browser: Module workers are not supported/.test(error.message));
});

test('a frame the worker transfers as a Float32Array is read like the HTTP frame', () => {
  const sent = frame(2);
  const read = readNedoFrame({ ...sent, positions: Float32Array.from(sent.positions) }, 3, 2);
  assert.ok(read.positions instanceof Float32Array);
  assert.deepEqual(Array.from(read.positions), Array.from(Float32Array.from(sent.positions)));
  assert.throws(() => readNedoFrame({ ...sent, positions: Float32Array.of(0, 1, NaN, 0, 0, 0, 0, 0, 0) }, 3, 2), /invalid cloth coordinates/);
});

test('frame parsing rejects nonfinite geometry, inconsistent time and invalid physical diagnostics', () => {
  const invalid = [frame(2, { positions: [Infinity, ...scene().positions.slice(1)] }), frame(2, { time: 12 }),
    frame(2, { maxVelocity: -1 }), frame(2, { sewingFraction: 1.1 }), frame(2, { seamGapMm: NaN }), frame(2, { maxSeamGapMm: -1 }), frame(2, { assemblyTimedOut: 1 }), frame(2, { settled: 'yes' })];
  for (const value of invalid) assert.throws(() => readNedoFrame(value, 3));
  assert.throws(() => readNedoFrame(frame(2), 3, 3));
  assert.deepEqual(readNedoFrame(frame(2), 3, 1), frame(2));
});
