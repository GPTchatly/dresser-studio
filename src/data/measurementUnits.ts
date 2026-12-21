/** Display preference only: project measurements always remain in centimetres. */
export type MeasurementSystem = 'metric' | 'imperial';
export const MEASUREMENT_SYSTEM_KEY = 'dresser.measurement-system.v1';
export const CM_PER_INCH = 2.54;
export const measurementUnit = (system: MeasurementSystem): 'cm' | 'in' => system === 'imperial' ? 'in' : 'cm';
export const fromCentimetres = (value: number, system: MeasurementSystem): number => system === 'imperial' ? value / CM_PER_INCH : value;
export const toCentimetres = (value: number, system: MeasurementSystem): number => system === 'imperial' ? value * CM_PER_INCH : value;
export const formatBodyLength = (value: number, system: MeasurementSystem, metricDigits = 1): string => String(Number(fromCentimetres(value, system).toFixed(system === 'imperial' ? 2 : metricDigits)));

type PreferenceStore = Pick<Storage, 'getItem' | 'setItem'>;
export function loadMeasurementSystem(store?: PreferenceStore): MeasurementSystem {
  try { return (store ?? globalThis.localStorage)?.getItem(MEASUREMENT_SYSTEM_KEY) === 'imperial' ? 'imperial' : 'metric'; }
  catch { return 'metric'; }
}
export function storeMeasurementSystem(system: MeasurementSystem, store?: PreferenceStore): void {
  try { (store ?? globalThis.localStorage)?.setItem(MEASUREMENT_SYSTEM_KEY, system); }
  catch { /* Measurement controls still work if storage is unavailable. */ }
}
