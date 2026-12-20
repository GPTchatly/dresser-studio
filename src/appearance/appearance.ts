// NEW (appearance step 1): how the mannequin looks, separate from its body (PLAN-appearance-and-prints.md §1.1).
// It lives at the project's top level, so the body panel's Reset and a measurement import, which
// replace `body`, never touch it. None of it reaches the cloth simulation.
import type { MessageKey } from '../i18n/index';

export const HAIR_STYLE_IDS = [
  'none', 'pixie', 'bob', 'top-bun', 'high-ponytail',
  'long-straight', 'long-waves', 'low-ponytail', 'braid', 'curly',
] as const;
export type HairStyleId = typeof HAIR_STYLE_IDS[number];

export interface AppearanceSettings {
  /**
   * The colour is always `body.color` (Surface colour). 'mannequin' paints it plainly; 'skin' adds lips,
   * a cheek flush, nails and brows in tones taken from it, on a softer, skin-like surface.
   */
  skin: { finish: 'mannequin' | 'skin' };
  /** 'blank' is the statue look. Openness 0 closed … 0.6 the neutral lid … 1 wide. */
  eyes: { style: 'realistic' | 'blank'; iris: string; openness: number };
  brows: { show: boolean; color: string | 'match-hair' };
  hair: { style: HairStyleId; color: string; length: number; volume: number; part: 'left' | 'centre' | 'right'; fringe: boolean };
}

/** Projects without appearance settings keep today's look: mannequin finish, blank eyes, no hair. */
export const DEFAULT_APPEARANCE: AppearanceSettings = Object.freeze({
  skin: Object.freeze({ finish: 'mannequin' }),
  eyes: Object.freeze({ style: 'blank', iris: '#5b3a24', openness: 0.6 }),
  brows: Object.freeze({ show: true, color: 'match-hair' }),
  hair: Object.freeze({ style: 'none', color: '#3b2a20', length: 0.5, volume: 0.5, part: 'left', fringe: false }),
}) as AppearanceSettings;

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const color = (value: unknown, fallback: string) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;
const fraction = (value: unknown, min: number, max: number, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

/** A complete, valid copy of any value: unknown or invalid fields take their defaults. */
export function sanitizeAppearance(value: unknown): AppearanceSettings {
  const data = record(value) ? value : {};
  const skin = record(data.skin) ? data.skin : {}, eyes = record(data.eyes) ? data.eyes : {};
  const brows = record(data.brows) ? data.brows : {}, hair = record(data.hair) ? data.hair : {};
  const base = DEFAULT_APPEARANCE;
  return {
    skin: { finish: skin.finish === 'skin' ? 'skin' : 'mannequin' },
    eyes: { style: eyes.style === 'realistic' ? 'realistic' : 'blank', iris: color(eyes.iris, base.eyes.iris), openness: fraction(eyes.openness, 0, 1, base.eyes.openness) },
    brows: { show: brows.show !== false, color: brows.color === 'match-hair' ? 'match-hair' : color(brows.color, base.brows.color) },
    hair: {
      style: HAIR_STYLE_IDS.includes(hair.style as HairStyleId) ? hair.style as HairStyleId : base.hair.style,
      color: color(hair.color, base.hair.color), length: fraction(hair.length, 0, 1, base.hair.length), volume: fraction(hair.volume, 0, 1, base.hair.volume),
      part: hair.part === 'centre' || hair.part === 'right' ? hair.part : 'left', fringe: hair.fringe === true,
    },
  };
}

/** Quick picks for Surface colour, light to deep. Any other colour works the same way. */
export const SKIN_SHADES: readonly string[] = Object.freeze([
  '#e6c2a6', '#dcb091', '#cf9f7f', '#c18c6b', '#ae7958', '#966448', '#7c513a', '#623f2d', '#4a2e21', '#331f17',
]);

/** NEW (appearance step 3): iris quick picks. Any other colour works the same way. NEW (i18n, M2/M3): `nameKey` is the
 *  name in the catalog, shown in the page's language; `name` stays the English name. */
export const IRIS_PRESETS: ReadonlyArray<{ name: string; nameKey: MessageKey; color: string }> = Object.freeze([
  { name: 'Dark brown', nameKey: 'look.irisDarkBrown', color: '#4a2c1a' }, { name: 'Brown', nameKey: 'look.irisBrown', color: '#5b3a24' }, { name: 'Amber', nameKey: 'look.irisAmber', color: '#a0742a' },
  { name: 'Hazel', nameKey: 'look.irisHazel', color: '#6d6534' }, { name: 'Green', nameKey: 'look.irisGreen', color: '#4d6c3f' }, { name: 'Blue', nameKey: 'look.irisBlue', color: '#5a7389' }, { name: 'Grey', nameKey: 'look.irisGrey', color: '#78838b' },
]);

/** NEW (i18n, M2/M3): the names eyeOpeningLabel gives, and each one's catalog key for the page's language. */
export type EyeOpening = 'Closed' | 'Half closed' | 'Relaxed' | 'Open' | 'Wide';
export const EYE_OPENING_KEYS: Readonly<Record<EyeOpening, MessageKey>> = Object.freeze({
  Closed: 'look.eyeClosed', 'Half closed': 'look.eyeHalfClosed', Relaxed: 'look.eyeRelaxed', Open: 'look.eyeOpen', Wide: 'look.eyeWide',
});

/** NEW (appearance step 3): the name shown for a lid opening (0 closed … 0.6 the mesh's own lid … 1 wide). */
export function eyeOpeningLabel(openness: number): EyeOpening {
  return openness < 0.1 ? 'Closed' : openness < 0.5 ? 'Half closed' : openness <= 0.7 ? 'Relaxed' : openness < 0.9 ? 'Open' : 'Wide';
}

/** The brow colour actually drawn: the hair colour unless the brows have their own. */
export function browColor(appearance: AppearanceSettings): string {
  return appearance.brows.color === 'match-hair' ? appearance.hair.color : appearance.brows.color;
}
