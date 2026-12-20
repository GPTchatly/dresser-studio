// ONLINE: the sim worker's own message loop (src/engine/worker.ts), run in
// Node on a stand-in for the worker's `self`. Node offers no WebGPU, so the worker answers as in a browser without
// it. Also the weights' integrity check (src/engine/libraryWorld.ts, threat T6).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The worker's global scope: its message listener, what it posts, and its sweep timer (kept from running here).
const posted = [];
let listener = null, sweep = null, sweepEvery = 0, failNextPost = false;
globalThis.self = {
  addEventListener(type, handler) { if (type === 'message') listener = handler; },
  postMessage(message, options) {
    if (failNextPost) { failNextPost = false; throw new DOMException('could not clone', 'DataCloneError'); }
    posted.push({ message, options });
  },
};
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = (callback, ms) => { sweep = callback; sweepEvery = ms; return 0; };
const { transfers } = await import('../.test-build/src/engine/worker.js');
globalThis.setInterval = realSetInterval;
const { NO_WEBGPU } = await import('../.test-build/src/engine/service.js');
const { ENGINE_IDENTITY, WEIGHTS_FILE } = await import('../.test-build/src/engine/identity.js');
const { verifiedWeights } = await import('../.test-build/src/engine/libraryWorld.js');

/** Sends one message and waits for the reply with its id (or for nothing, briefly). */
async function send(data, wait = 2000) {
  const before = posted.length;
  listener({ data });
  const started = Date.now();
  while (Date.now() - started < wait) {
    const reply = posted.slice(before).find((entry) => entry.message.id === data?.id);
    if (reply) return reply.message;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  return null;
}

test('the worker answers each request once, with the local server\'s statuses, in a browser without WebGPU', async () => {
  const health = await send({ id: 1, method: 'health' });
  assert.equal(health.ok, true);
  assert.equal(health.value.ready, false); assert.equal(health.value.reason, NO_WEBGPU); assert.equal(health.value.engineIdentity, ENGINE_IDENTITY);
  const open = await send({ id: 2, method: 'open', payload: {} });
  assert.deepEqual({ ...open, message: undefined }, { id: 2, ok: false, status: 503, code: 'nedo_unavailable', message: undefined });
  const step = await send({ id: 3, method: 'step', sessionId: 'nothing_here_0000', payload: { steps: 1 } });
  assert.equal(step.status, 404); assert.equal(step.code, 'session_missing');
  const check = await send({ id: 9, method: 'check', sessionId: 'nothing_here_0000' });
  assert.equal(check.status, 404); assert.equal(check.code, 'session_missing', 'a device check reaches the service');
  const motion = await send({ id: 4, method: 'motion', sessionId: 'nothing_here_0000', action: 'begin', payload: {} });
  assert.equal(motion.status, 404);
  const close = await send({ id: 5, method: 'close', sessionId: 'nothing_here_0000' });
  assert.deepEqual(close, { id: 5, ok: true, value: undefined });
  assert.equal(posted.filter((entry) => entry.message.id === 1).length, 1, 'one reply per request');
});

test('a request the worker cannot read is refused when it has an id, so the page never waits it out', async () => {
  const refused = await send({ id: 6, method: 'explode' });
  assert.deepEqual(refused, { id: 6, ok: false, status: 400, code: 'invalid_request', message: 'The cloth engine received a request it could not read.' });
  assert.equal((await send({ id: 7, method: 'step', sessionId: 42 })).code, 'invalid_request');
  assert.equal(await send({ method: 'health' }, 100), null, 'no id, nothing to answer');
  assert.equal(await send(null, 100), null);
});

test('a reply that cannot be posted is answered with the failure instead', async () => {
  failNextPost = true;
  const reply = await send({ id: 8, method: 'health' });
  assert.equal(reply.ok, false); assert.equal(reply.status, 500); assert.equal(reply.code, 'nedo_worker_failed');
  assert.match(reply.message, /could not clone/);
});

// ONLINE (review of Stage 4): a walk's frames move to the page; nothing else is handed over.
test('a frame\'s positions, a walk part\'s frames and a walk\'s restored frame move to the page instead of being copied', () => {
  const positions = new Float32Array(9), frames = new Float32Array(18);
  assert.deepEqual(transfers({ time: 0.1, positions }), [positions.buffer], 'a step\'s or a restored drape\'s frame');
  assert.deepEqual(transfers({ steps: 300, step: 30, frameSteps: [10, 20, 30], frames }), [frames.buffer], 'a walk part');
  assert.deepEqual(transfers({ sessionId: 'x', frame: { positions } }), [positions.buffer], 'an opened session\'s first frame');
  for (const value of [undefined, null, 42, { ready: true }, { frames: 'AAAA' }, { positions: [0, 1, 2] }]) assert.deepEqual(transfers(value), [], 'nothing else');
});

test('the worker sweeps idle sessions every minute', async () => {
  assert.equal(sweepEvery, 60_000);
  assert.equal(typeof sweep, 'function');
  sweep();
});

test('the weights are used only when their SHA-256 is the identity\'s, and a failed load can be retried', async () => {
  const real = new Uint8Array(fs.readFileSync(new URL(`../vendor/nedo-web-sim/assets/weights/${WEIGHTS_FILE}`, import.meta.url)));
  const tampered = real.slice(); tampered[1000] ^= 1;
  const realFetch = globalThis.fetch;
  const requested = [];
  let answer;
  globalThis.fetch = async (url) => { requested.push(String(url)); return answer(); };
  try {
    answer = () => new Response('missing', { status: 404 });
    await assert.rejects(verifiedWeights(), /could not be loaded \(HTTP 404\)/);
    answer = () => new Response(tampered);
    await assert.rejects(verifiedWeights(), /failed their integrity check/);
    answer = () => new Response(real);
    const bytes = await verifiedWeights();
    assert.equal(bytes.length, real.length); assert.deepEqual(bytes.subarray(0, 64), real.subarray(0, 64));
    await verifiedWeights();
    assert.equal(requested.length, 3, 'each failure is fetched again; the verified weights are kept');
    assert.ok(requested.every((url) => url.endsWith(`/assets/weights/${WEIGHTS_FILE}`)));
  } finally {
    globalThis.fetch = realFetch;
  }
});
