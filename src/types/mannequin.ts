// NEW: physical body measurements and authored breast-shape controls shared across the app.
import type { MotionId } from '../motion/motionIds';
import { isSizeId } from '../data/sizeChart';
import type { SizeId } from '../data/sizeChart';
import type { MessageKey } from '../i18n/index';
export interface BodyMeasurements {
  heightCm: number;
  bustCm: number;
  underbustCm: number;
  waistCm: number;
  hipsCm: number;
  shoulderWidthCm: number;
  inseamCm: number;
  upperArmCm: number;
  thighCm: number;
}

export interface BreastShape {
  fullness: number;
  projection: number;
  lift: number;
  spacing: number;
  firmness: number;
}

export interface BodySettings {
  measurements: BodyMeasurements;
  breasts: BreastShape;
  color: string;
  showMeasurements: boolean;
  /** NEW (body sizes): the clothing size this body is ("38"); absent means Custom, your own measurements. */
  size?: SizeId;
}

export type SimulationQuality = 'preview' | 'balanced' | 'precise';
export interface SimulationSettings {
  quality: SimulationQuality;
  windStrength: number;
  autoPause: boolean;
  /** NEW: the body motion the fitting room records; the recorded frames are not saved. */
  motion: MotionId;
}

export const DEFAULT_BODY_SETTINGS: BodySettings = {
  measurements: {
    heightCm: 170, bustCm: 92, underbustCm: 78, waistCm: 72,
    hipsCm: 98, shoulderWidthCm: 38, inseamCm: 78, upperArmCm: 29, thighCm: 56,
  },
  breasts: { fullness: 0, projection: 0, lift: 0, spacing: 0, firmness: 0.5 },
  color: '#b8aaa0',
  showMeasurements: false,
};

// NEW (i18n, M2/M3): `labelKey` is the control's name in the catalog, shown in the page's language; `label` stays the
// English name.
export const BODY_CONTROL_RANGES: Record<keyof BodyMeasurements, { min: number; max: number; label: string; labelKey: MessageKey }> = {
  heightCm: { min: 145, max: 195, label: 'Height', labelKey: 'body.height' },
  bustCm: { min: 70, max: 140, label: 'Bust circumference', labelKey: 'body.bust' },
  underbustCm: { min: 60, max: 120, label: 'Underbust circumference', labelKey: 'body.underbust' },
  waistCm: { min: 55, max: 135, label: 'Waist circumference', labelKey: 'body.waist' },
  hipsCm: { min: 75, max: 150, label: 'Hip circumference', labelKey: 'body.hips' },
  shoulderWidthCm: { min: 30, max: 48, label: 'Shoulder width', labelKey: 'body.shoulders' },
  inseamCm: { min: 62, max: 94, label: 'Inseam', labelKey: 'body.inseam' },
  upperArmCm: { min: 20, max: 48, label: 'Upper arm circumference', labelKey: 'body.upperArm' },
  thighCm: { min: 38, max: 85, label: 'Thigh circumference', labelKey: 'body.thigh' },
};

export const DEFAULT_SIMULATION_SETTINGS: SimulationSettings = {
  quality: 'balanced', windStrength: 0, autoPause: true, motion: 'walk',
};

export function sanitizeBodySettings(candidate: Partial<BodySettings>): BodySettings {
  const measurements = { ...DEFAULT_BODY_SETTINGS.measurements };
  for (const key of Object.keys(BODY_CONTROL_RANGES) as (keyof BodyMeasurements)[]) {
    const value = candidate.measurements?.[key];
    const { min, max } = BODY_CONTROL_RANGES[key];
    if (typeof value === 'number' && Number.isFinite(value)) measurements[key] = Math.max(min, Math.min(max, value));
  }
  measurements.bustCm = Math.max(measurements.bustCm, measurements.underbustCm + 2);
  measurements.inseamCm = Math.min(measurements.inseamCm, measurements.heightCm * 0.53);
  const breasts = { ...DEFAULT_BODY_SETTINGS.breasts };
  for (const key of Object.keys(breasts) as (keyof BreastShape)[]) {
    const value = candidate.breasts?.[key];
    if (typeof value === 'number' && Number.isFinite(value)) breasts[key] = Math.max(key === 'firmness' ? 0 : -1, Math.min(1, value));
  }
  return {
    measurements, breasts,
    color: typeof candidate.color === 'string' && /^#[a-fA-F0-9]{6}$/.test(candidate.color) ? candidate.color : DEFAULT_BODY_SETTINGS.color,
    showMeasurements: candidate.showMeasurements === true,
    ...(isSizeId(candidate.size) ? { size: candidate.size } : {}),
  };
}
