// ONLINE: stands in for vendor/nedo-web-sim/src/weights/index.ts in the Vite build
// (vite.config.ts, plugin dresser-online-explicit-weights; vendor/nedo-web-sim/PATCHES.md). The library module
// addresses all six upstream weight files, which would publish files that are not vendored. Dresser always passes
// its own verified weights to createWorld (libraryWorld.ts), so these loaders are never reached; they refuse.
import type { ParsedNedoWeights } from '../../vendor/nedo-web-sim/src/core/weights.ts';

const refuse = async (): Promise<ParsedNedoWeights> => {
  throw new Error('Dresser passes the NeDO weights to the library itself; the library\'s own weight files are not published.');
};
export function loadDefaultWeights(_dtype: 'fp32' | 'fp16' = 'fp32'): Promise<ParsedNedoWeights> { return refuse(); }
export function loadRigidWeights(_dtype: 'fp32' | 'fp16' = 'fp32'): Promise<ParsedNedoWeights> { return refuse(); }
export function loadLocalDeformableWeights(_dtype: 'fp32' | 'fp16' = 'fp32'): Promise<ParsedNedoWeights> { return refuse(); }
