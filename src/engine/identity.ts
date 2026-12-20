// ONLINE: which engine drapes in this build. A remembered drape is kept under a key that
// includes ENGINE_IDENTITY (src/physics/drapeMemory.ts), so a drape made by one engine build is never shown by
// another (threat T11): any change to the vendored library's source or its patches, to Dresser's engine layer
// (src/engine), to the weights or to the precision gives another identity.
// tests/engine-vendor.test.mjs holds these values to vendor/nedo-web-sim and the source hash to the files.
import { ENGINE_SOURCE_SHA256 } from './engineSource';

export const LIBRARY = 'nedo-web-sim 0.6.1';
export const LIBRARY_COMMIT = '574f9d99c3f1283480f7e383a054dbe2345ba957';
/** Patches applied to the vendored library, by name (vendor/nedo-web-sim/PATCHES.md). */
export const PATCHES: readonly string[] = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'];
export const WEIGHTS_FILE = 'nedo-2026-12-05.fp32.nedw';
export const WEIGHTS_SHA256 = '3e6d141a712e698187c412a0b49b60dcc3007f7c4baed737f2a97cc9f780df56';
/** The solver's arithmetic: fp32 runs on every WebGPU device and matches the local CUDA engine's float32. */
export const PRECISION = 'fp32' as const;
export { ENGINE_SOURCE_SHA256 };

export const ENGINE_IDENTITY = [
  `nedo-web-sim@${LIBRARY_COMMIT}`, `source:sha256:${ENGINE_SOURCE_SHA256}`, `patches:${PATCHES.join(',') || 'none'}`,
  `weights:sha256:${WEIGHTS_SHA256}`, `precision:${PRECISION}`,
].join(';');
