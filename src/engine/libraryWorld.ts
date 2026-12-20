// ONLINE: the sim worker's connection to the vendored nedo-web-sim. The library loads only
// when the first garment session opens, so the start-up health check costs a few kilobytes. The solver's weights
// are fetched from this site and checked against their SHA-256 before the library may use them.
import { PRECISION, WEIGHTS_SHA256 } from './identity';
import { fetchRetrying } from '../boot/rateLimit';
import type { PortCloth, PortWorldOptions, WorldPort } from './session';
import type { ClothBody } from '../../vendor/nedo-web-sim/src/core/types.ts';

const WEIGHTS_URL = new URL('../../vendor/nedo-web-sim/assets/weights/nedo-2026-12-05.fp32.nedw', import.meta.url);

/**
 * ONLINE (Stage 5): `shaderF16` (half floats; Dresser drapes in fp32 either way) and `memoryGB` (navigator.deviceMemory,
 * Chrome and Edge only) feed the usage panel and the device's garment limit (deviceLimits.ts).
 */
export interface WebGpuProbe { webgpu: boolean; device?: string; shaderF16?: boolean; memoryGB?: number | null }

/** Whether this browser offers a WebGPU adapter here (in the worker), and what it is called. Never throws. */
export async function probeWebGpu(): Promise<WebGpuProbe> {
  const gpu = (globalThis.navigator as (Navigator & { gpu?: GPU }) | undefined)?.gpu;
  const reported = (globalThis.navigator as (Navigator & { deviceMemory?: unknown }) | undefined)?.deviceMemory;
  const memoryGB = typeof reported === 'number' && Number.isFinite(reported) && reported > 0 ? reported : null;
  if (!gpu) return { webgpu: false, memoryGB };
  try {
    const adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) return { webgpu: false, memoryGB };
    const info = adapter.info;
    return { webgpu: true, device: info.description || [info.vendor, info.architecture].filter(Boolean).join(' ') || 'WebGPU', shaderF16: adapter.features.has('shader-f16'), memoryGB };
  } catch {
    return { webgpu: false, memoryGB };
  }
}

let weights: Promise<Uint8Array> | null = null;

/** The solver's weights, fetched once and verified; a failed fetch may be retried by the next session. */
export function verifiedWeights(): Promise<Uint8Array> {
  weights ??= (async () => {
    // ONLINE (Stage 5): the per-network request limit (429) is waited out and tried again.
    const response = await fetchRetrying(WEIGHTS_URL);
    if (!response.ok) throw new Error(`the solver's weights could not be loaded (HTTP ${response.status})`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    if (digest !== WEIGHTS_SHA256) throw new Error('the solver\'s weights failed their integrity check; reload the page');
    return bytes;
  })();
  weights.catch(() => { weights = null; });
  return weights;
}

/** A World of the vendored library, fp32, with the verified weights, behind the session's WorldPort. */
export async function createLibraryWorld(options: PortWorldOptions): Promise<WorldPort> {
  const [{ createWorld }, bytes] = await Promise.all([import('../../vendor/nedo-web-sim/src/core/World.ts'), verifiedWeights()]);
  const world = await createWorld({ ...options, precision: PRECISION, weights: bytes, preloadPipelines: ['cloth', 'selfContact', 'trimesh'] });
  // The session sews only cloth this World made: each cloth it names is looked up as the library's own body.
  const bodies = new WeakMap<PortCloth, ClothBody>();
  const own = (cloth: PortCloth): ClothBody => {
    const body = bodies.get(cloth);
    if (!body) throw new Error('a seam names a cloth that is not in this World');
    return body;
  };
  const lost = world.device
    ? world.device.lost.then((info) => ({ reason: info.reason ?? 'unknown', message: info.message || 'WebGPU device lost.' }))
    : new Promise<never>(() => undefined);
  return {
    precision: world.precision,
    lost,
    addCloth: (descriptor) => { const body = world.addCloth(descriptor); bodies.set(body, body); return body; },
    addCollider: (descriptor) => {
      // Stage 4: the body's mesh moves with a recorded motion (updateMeshPositions; moveMesh is patch P8).
      const collider = world.addCollider(descriptor);
      if (!collider.updateMeshPositions || !collider.moveMesh) throw new Error('the body collider cannot move its mesh');
      return {
        updateMeshPositions: (positions) => collider.updateMeshPositions!(positions),
        moveMesh: (positions, previous) => collider.moveMesh!(positions, previous),
      };
    },
    addStitch: (descriptor) => world.addStitch({ ...descriptor, bodyA: own(descriptor.bodyA), bodyB: own(descriptor.bodyB) }),
    addSpring: (descriptor) => world.addSpring({ ...descriptor, body: own(descriptor.body) }),
    step: (count) => world.step(count),
    setSpeedLimit: (maxSpeed, frameVelocity) => world.setSpeedLimit(maxSpeed, frameVelocity),
    setStallGuard: (steps, floorLogScale) => world.setStallGuard(steps, floorLogScale),
    readStallRescues: () => world.readStallRescues(),
    setBendingDamping: (seconds) => world.setBendingDamping(seconds),
    setSolverIterations: (iterations) => world.setSolverIterations(iterations),
    setFrictionSlip: (frictionEps) => world.setFrictionSlip(frictionEps),
    on: world.on.bind(world),
    dispose: () => world.dispose(),
  };
}
