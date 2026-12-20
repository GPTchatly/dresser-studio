// NEW (i18n): the site's languages, one row each, in the order the language list shows
// them. `path` is the language's page on this site, `htmlLang` its <html lang> and hreflang, `nativeName` its name in
// itself. English is the root page and the x-default. scripts/site-pages.mjs holds the same rows for the build, with
// each page's head texts; tests/site-pages.test.mjs checks that both agree. Pure data: nothing here reads the DOM.
export const LOCALES = [
  { code: 'en', path: '/', htmlLang: 'en', nativeName: 'English' },
  { code: 'es', path: '/es/', htmlLang: 'es', nativeName: 'Español' },
  { code: 'pt', path: '/pt/', htmlLang: 'pt', nativeName: 'Português' },
  { code: 'de', path: '/de/', htmlLang: 'de', nativeName: 'Deutsch' },
  { code: 'it', path: '/it/', htmlLang: 'it', nativeName: 'Italiano' },
  { code: 'pl', path: '/pl/', htmlLang: 'pl', nativeName: 'Polski' },
  { code: 'ru', path: '/ru/', htmlLang: 'ru', nativeName: 'Русский' },
  { code: 'ko', path: '/ko/', htmlLang: 'ko', nativeName: '한국어' },
  { code: 'ja', path: '/ja/', htmlLang: 'ja', nativeName: '日本語' },
  { code: 'zh', path: '/zh/', htmlLang: 'zh-Hans', nativeName: '简体中文' },
  { code: 'fi', path: '/fi/', htmlLang: 'fi', nativeName: 'Suomi' },
] as const;

export type Locale = (typeof LOCALES)[number];
export type LocaleCode = Locale['code'];

/** The site's address, such as 'https://dresser.example.org' (no path, no trailing slash), or '' for none: canonical
 *  links, hreflang, robots.txt and sitemap.xml name it, and with '' the build writes none of them. Change it here and
 *  in scripts/site-pages.mjs, then build again. */
export const SITE_ORIGIN = '';
