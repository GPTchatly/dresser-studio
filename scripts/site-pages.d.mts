// Types for vite.config.ts, which publishes the language pages, robots.txt and sitemap.xml with site-pages.mjs.
export interface SitePage { code: string; path: string; htmlLang: string; title: string; description: string; keywords: readonly string[]; loading: string }
export interface PageHead { lang: string; title: string; description: string; keywords: string; canonical: string | null; alternates: string[]; favicon: string; loading: string }
export const SITE_ORIGIN: string;
export const PAGES: readonly SitePage[];
export function pageFile(page: Pick<SitePage, 'path'>): string;
export function pageHead(code: string, origin?: string): PageHead;
export function localizePage(builtHtml: string, code: string, origin?: string): string;
export function robotsTxt(origin?: string): string;
export function sitemapXml(origin?: string): string;
