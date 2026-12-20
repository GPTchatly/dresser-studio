// NEW (i18n): the part of the messages that the start-up code shares with the app: which
// language the page is in, and how a message becomes text. It holds no catalog, so it stays small: vite.config.ts puts it
// (with the locale table) in the start-up chunk, where src/boot/messages.ts uses it before the app has loaded.
import { LOCALES } from './locales';
import type { Locale } from './locales';

/** A message's forms by plural category (Intl.PluralRules); `other` is the one every language has. */
export interface Plural { zero?: string; one?: string; two?: string; few?: string; many?: string; other: string }
/** A text with `{name}` placeholders, or its plural forms, chosen by the `count` parameter. */
export type Message = string | Plural;
export type Params = Readonly<Record<string, string | number>>;
/** A catalog shaped like `Source` (the English one): the same keys, a text where it has a text, plural forms where it has them. */
export type CatalogOf<Source extends Record<string, Message>> = { [Key in keyof Source]: Source[Key] extends string ? string : Plural };

const ENGLISH = LOCALES[0];

/** The page's language: its <html lang>, which the build writes (scripts/site-pages.mjs), looked up in the fixed table.
 *  English when the value is not in the table and where there is no page (Node tests, workers). Never the address or
 *  anything stored. */
export function currentLocale(): Locale {
  const lang = typeof document === 'undefined' ? undefined : document.documentElement?.lang;
  return LOCALES.find((locale) => locale.htmlLang === lang) ?? ENGLISH;
}

/** The message as plain text: the plural form for `params.count` in `htmlLang`, then each `{name}` replaced by its
 *  parameter as written. Nothing here reads markup, so a parameter holding `<b>` stays those three characters. */
export function formatMessage(key: string, message: Message, htmlLang: string, params: Params = {}): string {
  let text: string;
  if (typeof message === 'string') text = message;
  else {
    if (typeof params.count !== 'number') throw new Error(`The message ${key} needs a count.`);
    // A browser whose plural rules know a category this catalog has no form for uses `other`, as the rules intend.
    text = message[new Intl.PluralRules(htmlLang).select(params.count)] ?? message.other;
  }
  return text.replace(/\{(\w+)\}/g, (_, name: string) => {
    if (!Object.hasOwn(params, name)) throw new Error(`The message ${key} needs {${name}}.`);
    return String(params[name]);
  });
}

/** NEW (i18n): the failures of catalogs the language list loaded (src/i18n/index.ts, switchLanguage). The App says so
 *  itself (shell.languageLoadFailed, for the latest choice only), so the start-up code's reload banner leaves them out. */
const switcherFailures = new WeakSet<object>();
export function markSwitcherFailure(error: unknown): void {
  if (typeof error === 'object' && error !== null) switcherFailures.add(error);
}

/**
 * For src/boot/boot.ts. Vite's preload helper fires `vite:preloadError` for every chunk that fails to load, with the
 * error as `payload`, before the importer sees the failure; then it rejects the import with that same error. So this
 * waits one task, by when the language list has marked its own catalog's failure, and calls `report` for any other.
 */
export function reportUnlessSwitcherFailure(payload: unknown, report: () => void): void {
  setTimeout(() => { if (!(typeof payload === 'object' && payload !== null && switcherFailures.has(payload))) report(); }, 0);
}
