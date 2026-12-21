// NEW (i18n): the site's language pages, robots.txt and sitemap.xml. vite.config.ts
// (dresserPages) gives the page Vite builds its English head and publishes a copy for each other language at
// /<code>/index.html, with robots.txt and sitemap.xml; scripts/check-build.mjs checks every published page against the
// rows below, and tests/site-pages.test.mjs checks the generator. The rows' code, path and htmlLang, and SITE_ORIGIN,
// are those of src/i18n/locales.ts (the test keeps them equal); the head texts live only here. Every value is escaped
// where it is written, so a quote, `&` or `<` in a translation stays text. Nothing here adds a script: the site's
// Content Security Policy needs no change.

/** The site's address, such as 'https://dresser.example.org' (no path, no trailing slash), or '' for none. Canonical
 *  links, language links and sitemap.xml need an absolute address: with '' the pages carry none of those links,
 *  robots.txt names no sitemap and the build publishes no sitemap.xml. Change it here and in src/i18n/locales.ts. */
export const SITE_ORIGIN = '';

/** One row per page, in the order of src/i18n/locales.ts. English is the root page and the x-default; its title and
 *  description are the ones index.html has always had. `loading` is the text shown until the app has started. */
export const PAGES = [
  { code: 'en', path: '/', htmlLang: 'en',
    title: 'Dresser · Tailoring Studio',
    description: 'A tailoring workspace that runs in your browser, with adjustable female and male mannequins, editable pattern imports and stable cloth draping.',
    keywords: ['sewing pattern', 'dress pattern', 'pattern maker', 'pattern making', 'cloth simulation', 'virtual fitting', '3D draping', 'tailoring', 'mannequin'],
    loading: 'Loading Dresser… If this page stays like this, reload it in a few seconds.' },
  { code: 'es', path: '/es/', htmlLang: 'es',
    title: 'Dresser · Estudio de sastrería',
    description: 'Un taller de sastrería que funciona en tu navegador, con maniquíes femeninos y masculinos ajustables, patrones importados editables y una simulación estable de la caída de la tela.',
    keywords: ['patrón de costura', 'patrón de vestido', 'patronaje', 'simulación de telas', 'prueba virtual', 'drapeado 3D', 'sastrería', 'costura', 'maniquí'],
    loading: 'Cargando Dresser… Si la página se queda así, vuelve a cargarla dentro de unos segundos.' },
  { code: 'pt', path: '/pt/', htmlLang: 'pt',
    title: 'Dresser · Estúdio de alfaiataria',
    description: 'Um espaço de alfaiataria que funciona no seu navegador, com manequins femininos e masculinos ajustáveis, moldes importados editáveis e uma simulação estável do caimento do tecido.',
    keywords: ['molde de costura', 'molde de vestido', 'modelagem', 'simulação de tecido', 'prova virtual', 'caimento 3D', 'alfaiataria', 'costura', 'manequim'],
    loading: 'Carregando o Dresser… Se a página continuar assim, recarregue-a dentro de alguns segundos.' },
  { code: 'de', path: '/de/', htmlLang: 'de',
    title: 'Dresser · Schneiderstudio',
    description: 'Eine Schneiderwerkstatt, die in Ihrem Browser läuft – mit verstellbaren weiblichen und männlichen Schneiderpuppen, bearbeitbaren importierten Schnittmustern und stabiler Simulation des Stofffalls.',
    keywords: ['Schnittmuster', 'Kleiderschnitt', 'Schnittkonstruktion', 'Stoffsimulation', 'virtuelle Anprobe', '3D-Drapierung', 'Schneiderei', 'Nähen', 'Schneiderpuppe'],
    loading: 'Dresser wird geladen… Wenn die Seite so bleibt, laden Sie sie in ein paar Sekunden neu.' },
  { code: 'it', path: '/it/', htmlLang: 'it',
    title: 'Dresser · Studio di sartoria',
    description: 'Un laboratorio di sartoria che funziona nel browser, con manichini femminili e maschili regolabili, cartamodelli importati modificabili e una simulazione stabile della caduta del tessuto.',
    keywords: ['cartamodello', 'cartamodello abito', 'modellistica', 'simulazione dei tessuti', 'prova virtuale', 'drappeggio 3D', 'sartoria', 'cucito', 'manichino'],
    loading: 'Caricamento di Dresser… Se la pagina resta così, ricaricala tra qualche secondo.' },
  { code: 'pl', path: '/pl/', htmlLang: 'pl',
    title: 'Dresser · Pracownia krawiecka',
    description: 'Pracownia krawiecka działająca w przeglądarce: regulowane manekiny damskie i męskie, edytowalne importowane wykroje i stabilna symulacja układania się tkaniny.',
    keywords: ['wykrój', 'wykrój sukienki', 'konstrukcja odzieży', 'symulacja tkaniny', 'wirtualna przymiarka', 'drapowanie 3D', 'krawiectwo', 'szycie', 'manekin'],
    loading: 'Wczytywanie Dressera… Jeśli strona nadal tak wygląda, odśwież ją za kilka sekund.' },
  { code: 'ru', path: '/ru/', htmlLang: 'ru',
    title: 'Dresser · Студия кроя и шитья',
    description: 'Рабочее пространство для кроя и шитья прямо в браузере: регулируемые женские и мужские манекены, редактируемые импортированные выкройки и стабильная симуляция драпировки ткани.',
    keywords: ['выкройка', 'выкройка платья', 'конструирование одежды', 'симуляция ткани', 'виртуальная примерка', '3D-драпировка', 'портновское дело', 'шитьё', 'манекен'],
    loading: 'Загрузка Dresser… Если страница не меняется, перезагрузите её через несколько секунд.' },
  { code: 'ko', path: '/ko/', htmlLang: 'ko',
    title: 'Dresser · 테일러링 스튜디오',
    description: '브라우저에서 실행되는 의상 제작 작업 공간입니다. 체형을 조절할 수 있는 여성 및 남성 마네킹, 편집 가능한 패턴 가져오기, 안정적인 원단 드레이핑 시뮬레이션을 제공합니다.',
    keywords: ['옷본', '원피스 패턴', '패턴 제작', '의류 패턴', '원단 시뮬레이션', '가상 피팅', '3D 드레이핑', '재단', '마네킹'],
    loading: 'Dresser를 불러오는 중… 화면이 이대로 멈춰 있으면 몇 초 후에 페이지를 새로 고쳐 주세요.' },
  { code: 'ja', path: '/ja/', htmlLang: 'ja',
    title: 'Dresser · 洋裁スタジオ',
    description: 'ブラウザで動く洋裁の作業スペース。体型を調整できる女性用・男性用マネキン、編集できる型紙の読み込み、安定した布のドレープシミュレーションを備えています。',
    keywords: ['型紙', 'ワンピース 型紙', 'パターン作成', '布シミュレーション', 'バーチャルフィッティング', '3Dドレーピング', '洋裁', '仕立て', 'マネキン'],
    loading: 'Dresser を読み込んでいます… この画面のままの場合は、数秒後にページを再読み込みしてください。' },
  { code: 'zh', path: '/zh/', htmlLang: 'zh-Hans',
    title: 'Dresser · 裁缝工作室',
    description: '在浏览器中运行的服装裁剪工作台：可调节的男女两款人台、可编辑的导入纸样，以及稳定的布料悬垂模拟。',
    keywords: ['缝纫纸样', '连衣裙纸样', '服装制版', '布料模拟', '虚拟试衣', '3D 立体裁剪', '裁缝', '人台'],
    loading: '正在加载 Dresser… 如果页面一直停留在这里，请过几秒钟后刷新。' },
  { code: 'fi', path: '/fi/', htmlLang: 'fi',
    title: 'Dresser · Ompelustudio',
    description: 'Selaimessa toimiva ompelun ja kaavoituksen työtila: säädettävät naisten ja miesten sovitusnuket, muokattavat tuodut kaavat ja vakaa kankaan laskeuman simulointi.',
    keywords: ['ompelukaava', 'mekon kaava', 'kaavoitus', 'kangassimulaatio', 'virtuaalinen sovitus', '3D-laskeuma', 'räätälöinti', 'ompelu', 'mallinukke'],
    loading: 'Dresseriä ladataan… Jos sivu pysyy tällaisena, lataa se uudelleen muutaman sekunnin kuluttua.' },
];

// The same five replacements are valid in HTML text, HTML attributes and XML.
const escape = (text) => String(text).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
/** Host names the URL parser lets through but DNS does not have (an underscore, a label that starts or ends with a
 *  hyphen, an empty label) are refused too: labels of lower-case letters, digits and inner hyphens. So is port 0. */
const DNS_ORIGIN = /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::[1-9]\d*)?$/;
/** The address as given, if it is '' or an https origin exactly as the URL parser writes it: https://<host>[:<port>],
 *  lower case, no default port, nothing else (no path, trailing slash, query, fragment, credentials or space);
 *  anything else throws. */
function checkedOrigin(origin) {
  if (origin === '') return origin;
  let url = null;
  try { url = new URL(origin); } catch { url = null; }
  if (url?.protocol !== 'https:' || url.origin !== origin || !DNS_ORIGIN.test(origin)) {
    throw new Error(`The site's address must be '' or https://<host>[:<port>] with nothing else, not "${origin}".`);
  }
  return origin;
}
const pageUrl = (page, origin) => `${origin}${page.path}`;
/** Every page's language versions: the 11 pages, then x-default (the root page). Each page lists itself and the others. */
const alternates = (origin) => [...PAGES.map((page) => [page.htmlLang, pageUrl(page, origin)]), ['x-default', pageUrl(PAGES[0], origin)]];

/** The page's file in dist: index.html for the root page, <code>/index.html for the others. */
export const pageFile = (page) => `${page.path.slice(1)}index.html`;

/** A page's head as written: its tags, the favicon at an address that holds on every page, and the loading text, all
 *  escaped. Without an address, `canonical` is null and `alternates` empty. check-build compares the published pages
 *  with it. */
export function pageHead(code, origin = SITE_ORIGIN) {
  const page = PAGES.find((row) => row.code === code);
  if (!page) throw new Error(`No page for the language "${code}".`);
  const address = checkedOrigin(origin);
  return {
    lang: `<html lang="${escape(page.htmlLang)}">`,
    title: `<title>${escape(page.title)}</title>`,
    description: `<meta name="description" content="${escape(page.description)}" />`,
    keywords: `<meta name="keywords" content="${escape(page.keywords.join(', '))}" />`,
    canonical: address ? `<link rel="canonical" href="${escape(pageUrl(page, address))}" />` : null,
    alternates: address ? alternates(address).map(([hreflang, href]) => `<link rel="alternate" hreflang="${escape(hreflang)}" href="${escape(href)}" />`) : [],
    favicon: '<link rel="icon" type="image/svg+xml" href="/favicon.svg" />',
    loading: escape(page.loading),
  };
}

/** Replaces the one occurrence of `anchor` (a string, or a /g pattern); a missing or repeated anchor throws. */
function replaceOnce(html, anchor, to) {
  const found = typeof anchor === 'string' ? html.split(anchor).length - 1 : (html.match(anchor) ?? []).length;
  if (found !== 1) throw new Error(`The page holds ${found} of ${anchor}; it must hold exactly one.`);
  return html.replace(anchor, () => to);
}

/** The page Vite built (index.html, English) for one language: its lang, title, description and keywords, the canonical
 *  link and the 12 language links (when the site has an address), the loading text, and the favicon at /favicon.svg.
 *  The scripts, styles and the rest stay as built. It takes only the page as Vite built it, never one it has localized
 *  (every localized page carries the keywords, which the built page does not). */
export function localizePage(builtHtml, code, origin = SITE_ORIGIN) {
  const head = pageHead(code, origin);
  if (builtHtml.includes('<meta name="keywords"')) throw new Error('localizePage takes the page as Vite built it, not one it has localized.');
  let html = builtHtml;
  html = replaceOnce(html, '<html lang="en">', head.lang);
  html = replaceOnce(html, /<title>[^<]*<\/title>/g, head.title);
  html = replaceOnce(html, /<meta name="description" content="[^"]*" \/>/g, `${head.description}\n    ${head.keywords}`);
  html = replaceOnce(html, /<link rel="icon" type="image\/svg\+xml" href="[^"]*" \/>/g, head.favicon);
  html = replaceOnce(html, escape(PAGES[0].loading), head.loading);
  const links = head.canonical ? [head.canonical, ...head.alternates] : [];
  return replaceOnce(html, '</head>', links.length ? `  ${links.join('\n    ')}\n  </head>` : '</head>');
}

/** /robots.txt: every crawler may read everything, and the sitemap's address when the site has one. */
export function robotsTxt(origin = SITE_ORIGIN) {
  const address = checkedOrigin(origin);
  return address ? `User-agent: *\nAllow: /\n\nSitemap: ${address}/sitemap.xml\n` : 'User-agent: *\nAllow: /\n';
}

/** /sitemap.xml: one <url> per page, each with the 12 language links (sitemaps.org, with xhtml:link alternates). It
 *  needs the site's address; the build publishes it only when SITE_ORIGIN is set. */
export function sitemapXml(origin = SITE_ORIGIN) {
  const address = checkedOrigin(origin);
  if (!address) throw new Error('sitemap.xml needs the site\'s address: SITE_ORIGIN is blank.');
  const links = alternates(address).map(([hreflang, href]) => `    <xhtml:link rel="alternate" hreflang="${escape(hreflang)}" href="${escape(href)}" />`).join('\n');
  const urls = PAGES.map((page) => `  <url>\n    <loc>${escape(pageUrl(page, address))}</loc>\n${links}\n  </url>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${urls}\n</urlset>\n`;
}
