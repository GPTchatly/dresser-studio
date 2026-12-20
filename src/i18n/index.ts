// NEW (i18n): the app's words in the page's language. The language is the page's <html lang>
// (currentLocale, src/i18n/core.ts): the build writes it into each language's page, and switchLanguage() changes it in
// place when the visitor chooses another. English is bundled; every other catalog is a chunk of its own (vite.config.ts),
// fetched by loadMessages() before the app renders (src/main.tsx) or before a switch, so only the catalogs the visitor
// uses are downloaded. t() returns plain text: render it as React text or textContent, never as HTML.
import en from './messages/en';
import type { MessageKey, Messages } from './messages/en';
import { currentLocale, formatMessage, markSwitcherFailure } from './core';
import type { Params } from './core';
import { LOCALES } from './locales';
import type { LocaleCode } from './locales';

export { currentLocale } from './core';
export type { Params } from './core';
export type { MessageKey } from './messages/en';

/** The other catalogs, one fixed import each: the address of a catalog never comes from the page. */
const CATALOGS: Record<Exclude<LocaleCode, 'en'>, () => Promise<{ default: Messages }>> = {
  es: () => import('./messages/es'),
  pt: () => import('./messages/pt'),
  de: () => import('./messages/de'),
  it: () => import('./messages/it'),
  pl: () => import('./messages/pl'),
  ru: () => import('./messages/ru'),
  ko: () => import('./messages/ko'),
  ja: () => import('./messages/ja'),
  zh: () => import('./messages/zh'),
  fi: () => import('./messages/fi'),
};
const loaded: Partial<Record<LocaleCode, Messages>> = { en };

/** Fetches a language's catalog, the page's by default (nothing for English or one already here). A failure rejects:
 *  at start-up the start-up code then shows its load-failure page; for a switch nothing changes. */
export async function loadMessages(code: LocaleCode = currentLocale().code): Promise<void> {
  if (code === 'en' || loaded[code]) return;
  loaded[code] = (await CATALOGS[code]()).default;
}

/** Each language page's title, from the build's head table (scripts/site-pages.mjs, PAGES), which src/main.tsx passes
 *  here: the Node test build carries src/ only, so this module cannot import the table itself. */
let pageTitles: ReadonlyMap<string, string> = new Map();
export function setPageTitles(pages: readonly { code: string; title: string }[]): void {
  pageTitles = new Map(pages.map((page) => [page.code, page.title]));
}

/** The number of the latest choice switchLanguage accepted: only that choice may change the page. */
let latestChoice = 0;

/**
 * Switches the page to the language `code` in place: loads its catalog, then sets <html lang>, the document title and
 * the address (that language's path from the fixed table, by history.replaceState, the query and hash kept), and
 * resolves true; the caller then renders again. Each call is a new choice, English too: a choice made while this
 * catalog loads supersedes it, and it then resolves false with nothing changed, whether the catalog loaded or failed.
 * A catalog that cannot load for the latest choice, or a language without a known title, rejects with nothing changed.
 */
export async function switchLanguage(code: LocaleCode): Promise<boolean> {
  const locale = LOCALES.find((item) => item.code === code), title = pageTitles.get(code);
  if (!locale) throw new Error(`${code} is not one of the site's languages.`);
  if (title === undefined) throw new Error(`The ${code} page has no title: src/main.tsx passes the head table (setPageTitles).`);
  const choice = ++latestChoice;
  try { await loadMessages(code); } catch (error: unknown) {
    // NEW (i18n, R11): the App alone speaks of this failure, so the start-up code's reload banner leaves it out (core.ts).
    markSwitcherFailure(error);
    if (choice !== latestChoice) return false;
    throw error;
  }
  if (choice !== latestChoice) return false;
  document.documentElement.lang = locale.htmlLang;
  document.title = title;
  history.replaceState(history.state, '', locale.path + location.search + location.hash);
  return true;
}

/** The message `key` in the page's language, its plural form chosen by `params.count`, each `{name}` replaced as text. */
export function t(key: MessageKey, params?: Params): string {
  const locale = currentLocale(), messages = loaded[locale.code];
  if (!messages) throw new Error(`The ${locale.code} messages are not loaded: src/main.tsx loads them before the app starts.`);
  return formatMessage(key, messages[key], locale.htmlLang, params);
}

/** A number as the page's language writes it (decimal mark and grouping). */
export function formatNumber(value: number): string {
  return new Intl.NumberFormat(currentLocale().htmlLang).format(value);
}

/** NEW (i18n, M2/M3): a text kept in state or handed on (a notice, a status): text as it is (an engine or file message, a
 *  name typed), or a function that writes it from the catalog each time it is shown, so a text written before the
 *  language changes reads in the language chosen. Its parameters stay those it was written with. A React state setter
 *  stores a function only through the updater form, `set(() => text)`. */
export type Text = string | (() => string);
/** The text as it reads now. */
export function textOf(text: Text): string {
  return typeof text === 'function' ? text() : text;
}
