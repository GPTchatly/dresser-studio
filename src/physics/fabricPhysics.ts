// NEW (fabric model 2): what a fabric sends to the NeDO engine (backend/PROTOCOL.md "Fabric").
//
// "Classic" sends weight and Stiffness only; the engine turns them into one rubber-like,
// same-in-every-direction sheet (the physics every project used before). "Woven / knit" sends the
// fabric's own constants: bending rigidity, shear modulus, thread stiffness along and across the
// grainline, and friction, with each piece's grainline, so the cloth is stiff along its threads and
// soft on the bias, and a knit stretches across. docs/PHYSICS.md "Fabric model 2" has the values.
import { FABRIC_PRESETS } from '../data/templates';
import type { FabricPreset, PatternPiece, TextileProperties } from '../types/garment';
import type { NedoFabric } from './nedoProtocol';

/** The bending rigidity the Stiffness slider gives in classic physics, N·m (backend material_parameters). */
export function classicBendingRigidity(stiffness: number): number {
  return 3.77e-7 * 250 ** stiffness;
}

/**
 * A woven fabric's constants when it has no record of its own (a fabric from an older project or
 * another file): bending and shear as classic physics gives them, threads as stiff as the
 * engine keeps calm, average friction.
 */
export function genericTextile(fabric: Pick<FabricPreset, 'weightGsm' | 'drapeStiffness'>): TextileProperties {
  const shear = 10 + 30 * fabric.drapeStiffness, threads = Math.max(0, Math.round(GENERIC_THREAD_STRETCH * fabric.weightGsm / 1000 - 2.2 * shear));
  return { kind: 'woven', referenceStiffness: fabric.drapeStiffness, bendingRigidity: classicBendingRigidity(fabric.drapeStiffness),
    shearModulus: shear, warpStiffness: threads, weftStiffness: Math.round(threads * 0.85), compression: 0.5, friction: 0.5, clothFriction: 0.5 };
}
/** In-plane stiffness ÷ density (m²/s²) of a generic woven: below the engine's limit at every quality. */
const GENERIC_THREAD_STRETCH = 1200;

/** The fabric's textile record: its own, its preset's (by ID), or a generic woven. */
export function textileProperties(fabric: FabricPreset): TextileProperties {
  return fabric.textile ?? FABRIC_PRESETS.find((preset) => preset.id === fabric.id)?.textile ?? genericTextile(fabric);
}

/**
 * The engine's fabric controls. In "Woven / knit" physics the Stiffness slider still sets how stiffly
 * the cloth bends: it scales the preset's bending rigidity as the classic mapping would
 * (×250 over the full slider), around the Stiffness the preset was measured at.
 */
export function nedoFabric(fabric: FabricPreset, pieces: ReadonlyArray<Pick<PatternPiece, 'id' | 'grainDeg'>> = []): NedoFabric {
  const textile = textileProperties(fabric);
  // NEW (classic friction, 12-09): classic physics also sends the fabric's own frictions. The engine
  // used 0.6 for every fabric, which held satin and silk against the body in sticky seam folds.
  const base = { weightGsm: fabric.weightGsm, drapeStiffness: fabric.drapeStiffness, friction: textile.friction, clothFriction: textile.clothFriction };
  if (fabric.physics !== 'textile') return base;
  const bending = textile.bendingRigidity * 250 ** (fabric.drapeStiffness - textile.referenceStiffness);
  const grain: Record<string, number> = {};
  for (const piece of pieces) if (piece.grainDeg) grain[piece.id] = piece.grainDeg;
  return { ...base, model: 2,
    bendingRigidity: Math.min(1e-3, Math.max(1e-8, bending)), shearModulus: textile.shearModulus,
    warpStiffness: textile.warpStiffness, weftStiffness: textile.weftStiffness, compression: textile.compression,
    friction: textile.friction, clothFriction: textile.clothFriction, grain };
}
