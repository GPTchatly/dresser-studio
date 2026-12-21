// NEW (body sizes): the size memory and switching between sizes.
// - A chart size's body is its chart values (src/data/sizeChart.ts), unless you adjusted it.
// - Your adjustments are remembered in this browser (localStorage), for every project, like My prints.
// - Custom is your own body: the project keeps it in customBody when you switch to a size.
import { CHART_BREASTS, chartSize, isSizeId, SIZE_CHART, SIZE_IDS } from '../data/sizeChart';
import type { SizeId } from '../data/sizeChart';
import { BODY_CONTROL_RANGES, sanitizeBodySettings } from '../types/mannequin';
import type { BodyMeasurements, BodySettings, BreastShape } from '../types/mannequin';
// NEW (i18n, M2/M3): the words of a size's changes, in the page's language.
import { t } from '../i18n/index';
import { formatBodyLength, type MeasurementSystem } from '../data/measurementUnits';
import type { MessageKey } from '../i18n/index';

export const SIZE_MEMORY_KEY = 'dresser.sizes.v1';

/** The shape of one body: what a size, or Custom, sets. Colour and display settings are not part of it. */
export interface BodyShape { measurements: BodyMeasurements; breasts: BreastShape }
/** Your adjusted sizes. A size that is not here uses its chart values. */
export type SizeMemory = Partial<Record<SizeId, BodyShape>>;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const defaultStore = (): Store | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

/** A shape within the mannequin's ranges, as the body sliders would make it. */
export function sanitizeShape(value: unknown): BodyShape {
  const candidate = (typeof value === 'object' && value !== null ? value : {}) as Partial<BodyShape>;
  const body = sanitizeBodySettings({ measurements: candidate.measurements, breasts: candidate.breasts });
  return { measurements: body.measurements, breasts: body.breasts };
}
export const shapeOf = (body: Pick<BodySettings, 'measurements' | 'breasts'>): BodyShape => ({ measurements: { ...body.measurements }, breasts: { ...body.breasts } });
export const chartShape = (id: SizeId): BodyShape => ({ measurements: { ...chartSize(id).measurements }, breasts: { ...CHART_BREASTS } });

const close = (a: number, b: number) => Math.abs(a - b) < 0.005;
export function sameShape(a: BodyShape, b: BodyShape): boolean {
  return (Object.keys(BODY_CONTROL_RANGES) as (keyof BodyMeasurements)[]).every((key) => close(a.measurements[key], b.measurements[key]))
    && (Object.keys(CHART_BREASTS) as (keyof BreastShape)[]).every((key) => close(a.breasts[key], b.breasts[key]));
}
/** True when a size's body differs from its chart values. */
export const isAdjusted = (id: SizeId, shape: BodyShape): boolean => !sameShape(shape, chartShape(id));

export function loadSizeMemory(store: Store | null = defaultStore()): SizeMemory {
  try {
    const data: unknown = JSON.parse(store?.getItem(SIZE_MEMORY_KEY) ?? 'null');
    const sizes = typeof data === 'object' && data !== null ? (data as { sizes?: unknown }).sizes : null;
    if (typeof sizes !== 'object' || sizes === null) return {};
    const memory: SizeMemory = {};
    for (const [id, shape] of Object.entries(sizes)) if (isSizeId(id)) {
      const clean = sanitizeShape(shape);
      if (isAdjusted(id, clean)) memory[id] = clean;
    }
    return memory;
  } catch { return {}; }
}
export function storeSizeMemory(memory: SizeMemory, store: Store | null = defaultStore()): boolean {
  try {
    if (!store) return false;
    if (Object.keys(memory).length) store.setItem(SIZE_MEMORY_KEY, JSON.stringify({ version: 1, sizes: memory }));
    else store.removeItem(SIZE_MEMORY_KEY);
    return true;
  } catch { return false; }
}
/** The memory with this size set to the given shape; a shape equal to the chart forgets the size. */
export function rememberSize(memory: SizeMemory, id: SizeId, shape: BodyShape): SizeMemory {
  const { [id]: _previous, ...rest } = memory;
  return isAdjusted(id, shape) ? { ...rest, [id]: shapeOf(shape) } : rest;
}
/** NEW: the memory without these sizes, so they use their chart values again. */
export function forgetSizes(memory: SizeMemory, ids: readonly SizeId[]): SizeMemory {
  const next = { ...memory };
  for (const id of ids) delete next[id];
  return next;
}
// UPDATED (i18n, M2/M3): each measurement's word is a catalog key.
const CHANGE_LABELS: [keyof BodyMeasurements, MessageKey][] = [['heightCm', 'body.changeHeight'], ['bustCm', 'body.changeBust'], ['underbustCm', 'body.changeUnderbust'], ['waistCm', 'body.changeWaist'],
  ['hipsCm', 'body.changeHips'], ['shoulderWidthCm', 'body.changeShoulders'], ['inseamCm', 'body.changeInseam'], ['upperArmCm', 'body.changeUpperArm'], ['thighCm', 'body.changeThigh']];
/** NEW: what an adjusted size changes from its chart, e.g. "bust 90 (chart 88)", in the page's language (i18n, M2/M3).
 *  It is display text only: the size memory keeps numbers. */
export function sizeChanges(id: SizeId, shape: BodyShape, system: MeasurementSystem = 'metric'): string[] {
  const chart = chartShape(id), changes: string[] = [];
  for (const [key, label] of CHANGE_LABELS) if (!close(shape.measurements[key], chart.measurements[key])) changes.push(t('body.sizeChange', { label: t(label), value: formatBodyLength(shape.measurements[key], system, 2), chart: formatBodyLength(chart.measurements[key], system, 2) }));
  if ((Object.keys(chart.breasts) as (keyof BreastShape)[]).some((key) => !close(shape.breasts[key], chart.breasts[key]))) changes.push(t('body.breastShapeChanged'));
  return changes;
}
/** A size's body: your adjusted version, or its chart values. */
export const sizeShape = (id: SizeId, memory: SizeMemory): BodyShape => memory[id] ? shapeOf(memory[id]!) : chartShape(id);

/** The body set to a size (or to Custom with its shape), keeping colour and display settings. */
export function bodyWithShape(body: BodySettings, size: SizeId | undefined, shape: BodyShape): BodySettings {
  const { size: _old, ...rest } = body;
  return sanitizeBodySettings({ ...rest, measurements: { ...shape.measurements }, breasts: { ...shape.breasts }, ...(size ? { size } : {}) });
}

/** The chart size nearest to a body, by bust, waist and hips: where ◀ ▶ go from Custom. */
export function nearestSize(measurements: BodyMeasurements): SizeId {
  let best: SizeId = SIZE_IDS[0], distance = Infinity;
  for (const { id, measurements: chart } of SIZE_CHART) {
    const d = Math.abs(chart.bustCm - measurements.bustCm) + Math.abs(chart.waistCm - measurements.waistCm) + Math.abs(chart.hipsCm - measurements.hipsCm);
    if (d < distance) { best = id; distance = d; }
  }
  return best;
}
/** The next smaller (-1) or larger (+1) size, or undefined at the end of the chart. From Custom: the nearest size. */
export function stepSize(current: SizeId | undefined, direction: -1 | 1, measurements: BodyMeasurements): SizeId | undefined {
  if (!current) return nearestSize(measurements);
  return SIZE_IDS[SIZE_IDS.indexOf(current) + direction];
}
