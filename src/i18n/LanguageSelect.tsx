// NEW (i18n, plan M1): the language list in the top bar. It names each language in its own words, marks each name with
// its language, and shows the page's own. Choosing another hands its code (from the fixed table) to the App
// (`onChoose`), which switches the language in place. The list is controlled by the page's language, so while the
// catalog loads it still shows the current one, then the new one; when the catalog cannot load it stays as it was.
import { LOCALES } from './locales';
import type { LocaleCode } from './locales';
import { currentLocale, t } from './index';

export function LanguageSelect({ onChoose }: { onChoose: (code: LocaleCode) => void }) {
  const current = currentLocale();
  return <select className="language-select" aria-label={t('switcher.label')} value={current.code} onChange={(event) => {
    const chosen = LOCALES.find((locale) => locale.code === event.target.value);
    if (chosen && chosen.code !== current.code) onChoose(chosen.code);
  }}>{LOCALES.map((locale) => <option key={locale.code} value={locale.code} lang={locale.htmlLang}>{locale.nativeName}</option>)}</select>;
}
