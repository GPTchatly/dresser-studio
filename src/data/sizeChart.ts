// NEW (body sizes): mannequins by clothing size. Each size's body comes from one published chart, so a dress
// can be tried on size 36, 38, 40 … with one click. The dress itself is not graded.
import type { BodyMeasurements, BreastShape } from '../types/mannequin';

/**
 * Source: "DOB Größentabelle 1994 + Internationale", Europa-Lehrmittel: German women's clothing sizes from
 * the 1994 body survey, height group 168 cm. Values are the sheet's, in cm, except:
 * - inseamCm is the sheet's Schritthöhe (crotch height from the floor), which is what the app's inseam sets;
 * - shoulderWidthCm is derived, since the sheet has no across-the-shoulders value:
 *   2 × (Halslochbreite ½ + Schulterbreite × cos 20°).
 * Sizes 28–30 and 60–68 extend the table using the adjacent size increments.
 * These are approximate avatar presets, not published garment-size standards.
 */
export const SIZE_CHART_SOURCE = 'DOB size table 1994 (Europa-Lehrmittel), height 168 cm';
export const SIZE_IDS = ['28', '30', '32', '34', '36', '38', '40', '42', '44', '46', '48', '50', '52', '54', '56', '58', '60', '62', '64', '66', '68'] as const;
export type SizeId = typeof SIZE_IDS[number];

export interface ChartSize {
  id: SizeId;
  /** The sheet's letter size. */
  letter: string;
  measurements: BodyMeasurements;
}

const row = (id: SizeId, letter: string, bustCm: number, underbustCm: number, waistCm: number, hipsCm: number, upperArmCm: number, thighCm: number, inseamCm: number, shoulderWidthCm: number): ChartSize =>
  ({ id, letter, measurements: { heightCm: 168, bustCm, underbustCm, waistCm, hipsCm, shoulderWidthCm, inseamCm, upperArmCm, thighCm } });

export const SIZE_CHART: readonly ChartSize[] = [
  //   size  letter  bust underbust waist  hips  upper arm thigh inseam shoulder
  row('28', '',      68,  62,  56,    78,  24.4, 46.6, 81.9, 33.6),
  row('30', '',      72,  65,  59,    82,  25.0, 48.4, 81.5, 34.1),
  row('32', '',      76,  68,  62,    86,  25.6, 50.2, 81.1, 34.8),
  row('34', 'S',     80,  71,  65,    90,  26.2, 52.0, 80.7, 35.2),
  row('36', 'M',     84,  74,  68,    94,  26.8, 53.8, 80.3, 35.5),
  row('38', 'M/L',   88,  77,  72,    97,  28.0, 55.6, 79.9, 35.9),
  row('40', 'L',     92,  80,  76,   100,  29.2, 57.4, 79.5, 36.5),
  row('42', 'XL',    96,  84,  80,   103,  30.4, 59.2, 79.1, 37.1),
  row('44', 'XXL',  100,  88,  84,   106,  31.6, 61.0, 78.7, 37.7),
  row('46', 'XXL',  104,  92,  88,   109,  32.8, 62.8, 78.3, 38.2),
  row('48', 'XXXL', 110,  98,  94.5, 114,  34.6, 65.0, 77.7, 39.0),
  row('50', 'XXXL', 116, 104, 101,   119,  36.4, 67.2, 77.1, 39.8),
  row('52', 'XXXL', 122, 110, 107.5, 124,  38.2, 69.4, 76.5, 40.6),
  row('54', 'XXXL', 128, 116, 114,   129,  40.0, 71.6, 75.9, 41.3),
  row('56', '',     134, 122, 120.5, 134,  41.8, 73.8, 75.3, 42.1),
  row('58', '',     140, 128, 127,   139,  43.6, 76.0, 74.7, 42.9),
  row('60', '',     146, 134, 133.5, 144,  45.4, 78.2, 74.1, 43.7),
  row('62', '',     152, 140, 140,   149,  47.2, 80.4, 73.5, 44.5),
  row('64', '',     158, 146, 146.5, 154,  49.0, 82.6, 72.9, 45.3),
  row('66', '',     164, 152, 153,   159,  50.8, 84.8, 72.3, 46.1),
  row('68', '',     170, 158, 159.5, 164,  52.6, 87.0, 71.7, 46.9),
];

/** Chart sizes keep a neutral breast shape; the chart's bust and underbust set the breast size. */
export const CHART_BREASTS: Readonly<BreastShape> = { fullness: 0, projection: 0, lift: 0, spacing: 0, firmness: 0.5 };

export const isSizeId = (value: unknown): value is SizeId => typeof value === 'string' && (SIZE_IDS as readonly string[]).includes(value);
export const isExtendedSize = (id: SizeId): boolean => Number(id) < 32 || Number(id) > 58;
export const chartSize = (id: SizeId): ChartSize => SIZE_CHART.find((size) => size.id === id)!;
/**
 * The sheet's international equivalents, where it gives them. French sizes are shown for 34–44 only: from 46 the
 * sheet's French row jumps by four (46 → 50), which no other chart does.
 */
const EQUIVALENTS: Partial<Record<SizeId, { fr?: number; it?: number; uk?: number }>> = {
  34: { fr: 36, it: 42, uk: 8 }, 36: { fr: 38, it: 44, uk: 10 }, 38: { fr: 40, it: 46, uk: 12 },
  40: { fr: 42, it: 48, uk: 14 }, 42: { fr: 44, it: 50, uk: 16 }, 44: { fr: 46, it: 52, uk: 18 }, 46: { it: 54, uk: 20 },
  48: { it: 56, uk: 22 }, 50: { it: 58, uk: 24 }, 52: { it: 60, uk: 26 }, 54: { uk: 28 },
};
/** "FR 40 · IT 46 · UK 12", from the sheet; empty where it gives none. */
export function sizeEquivalents(id: SizeId): string {
  const { fr, it, uk } = EQUIVALENTS[id] ?? {};
  return [fr && `FR ${fr}`, it && `IT ${it}`, uk && `UK ${uk}`].filter(Boolean).join(' · ');
}
/** "38 · M/L". */
export const sizeLabel = (id: SizeId): string => chartSize(id).letter ? `${id} · ${chartSize(id).letter}` : id;
