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

export type BodyModel = 'female' | 'male';

interface BodyFit {
  measurements: BodyMeasurements;
  breasts: BreastShape;
  /** NEW (body sizes): the clothing size this body is ("38"); absent means Custom, your own measurements. */
  size?: SizeId;
}

export interface BodySettings extends BodyFit {
  /** Older projects omit the model and use the original female mannequin. */
  model?: BodyModel;
  /** Keep the other mannequin's measurements when swapping bodies. */
  otherFit?: BodyFit;
  color: string;
  showMeasurements: boolean;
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

export const DEFAULT_MALE_BODY_SETTINGS: BodySettings = {
  ...DEFAULT_BODY_SETTINGS, model: 'male',
  measurements: {
    heightCm: 178, bustCm: 98, underbustCm: 90, waistCm: 82,
    hipsCm: 98, shoulderWidthCm: 43, inseamCm: 84, upperArmCm: 32, thighCm: 55,
  },
};

export function switchBodyModel(body: BodySettings, model: BodyModel): BodySettings {
  if ((body.model ?? 'female') === model) return body;
  const { measurements, breasts, size, color, showMeasurements } = body;
  const fit = body.otherFit ?? (model === 'male' ? DEFAULT_MALE_BODY_SETTINGS : DEFAULT_BODY_SETTINGS);
  return sanitizeBodySettings({ ...fit, model, color, showMeasurements, otherFit: { measurements, breasts, size } });
}

export function resetBody(body: BodySettings): BodySettings {
  const defaults = body.model === 'male' ? DEFAULT_MALE_BODY_SETTINGS : DEFAULT_BODY_SETTINGS;
  return sanitizeBodySettings({ ...defaults, otherFit: body.otherFit });
}

/** Only settings that affect the fitted mesh participate in arrangement and drape reuse. */
export function bodyGeometryKey(body: BodySettings, pose: string, openLegs = false): string {
  const { model, measurements, breasts } = body;
  return JSON.stringify({ measurements, breasts, pose, ...(model === 'male' ? { model } : {}), ...(openLegs ? { openLegs: true } : {}) });
}

// NEW (i18n, M2/M3): `labelKey` is the control's name in the catalog, shown in the page's language; `label` stays the
// English name.
export const BODY_CONTROL_RANGES: Record<keyof BodyMeasurements, { min: number; max: number; label: string; labelKey: MessageKey }> = {
  heightCm: { min: 120, max: 220, label: 'Height', labelKey: 'body.height' },
  bustCm: { min: 55, max: 220, label: 'Bust circumference', labelKey: 'body.bust' },
  underbustCm: { min: 48, max: 210, label: 'Underbust circumference', labelKey: 'body.underbust' },
  waistCm: { min: 40, max: 220, label: 'Waist circumference', labelKey: 'body.waist' },
  hipsCm: { min: 60, max: 240, label: 'Hip circumference', labelKey: 'body.hips' },
  shoulderWidthCm: { min: 24, max: 65, label: 'Shoulder width', labelKey: 'body.shoulders' },
  inseamCm: { min: 45, max: 116, label: 'Inseam', labelKey: 'body.inseam' },
  upperArmCm: { min: 14, max: 80, label: 'Upper arm circumference', labelKey: 'body.upperArm' },
  thighCm: { min: 28, max: 125, label: 'Thigh circumference', labelKey: 'body.thigh' },
};

export const DEFAULT_SIMULATION_SETTINGS: SimulationSettings = {
  quality: 'balanced', windStrength: 0, autoPause: true, motion: 'walk',
};

function sanitizeFit(candidate: Partial<BodyFit>, male: boolean): BodyFit {
  const measurements = { ...(male ? DEFAULT_MALE_BODY_SETTINGS : DEFAULT_BODY_SETTINGS).measurements };
  for (const key of Object.keys(BODY_CONTROL_RANGES) as (keyof BodyMeasurements)[]) {
    const value = candidate.measurements?.[key];
    const { min, max } = BODY_CONTROL_RANGES[key];
    if (typeof value === 'number' && Number.isFinite(value)) measurements[key] = Math.max(min, Math.min(max, value));
  }
  measurements.bustCm = Math.max(measurements.bustCm, measurements.underbustCm + 2);
  measurements.inseamCm = Math.min(measurements.inseamCm, measurements.heightCm * 0.53);
  const breasts = { ...DEFAULT_BODY_SETTINGS.breasts };
  for (const key of Object.keys(breasts) as (keyof BreastShape)[]) {
    const value = male ? undefined : candidate.breasts?.[key];
    if (typeof value === 'number' && Number.isFinite(value)) breasts[key] = Math.max(key === 'firmness' ? 0 : -1, Math.min(1, value));
  }
  return { measurements, breasts, ...(!male && isSizeId(candidate.size) ? { size: candidate.size } : {}) };
}

export function sanitizeBodySettings(candidate: Partial<BodySettings>): BodySettings {
  const male = candidate.model === 'male';
  const other = candidate.otherFit;
  return {
    ...sanitizeFit(candidate, male),
    ...(male ? { model: 'male' } : {}),
    ...(other && typeof other === 'object' && !Array.isArray(other) ? { otherFit: sanitizeFit(other, !male) } : {}),
    color: typeof candidate.color === 'string' && /^#[a-fA-F0-9]{6}$/.test(candidate.color) ? candidate.color : DEFAULT_BODY_SETTINGS.color,
    showMeasurements: candidate.showMeasurements === true,
  };
}
