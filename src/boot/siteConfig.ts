// ONLINE: the site's own settings that the app is built with. The start-up code (src/boot/)
// loads before the app and must stay small, so it reads them from here, not from a JSON file.

/**
 * The usage snapshot's full address (one static file on GitHub Pages, in a public repository that holds
 * nothing else), or null while none is published. With null the app makes no request for it and the usage panel says
 * the figures are unavailable. vercel.json's connect-src must name exactly this address, and nothing else beyond the
 * site itself (tests/site-limits.test.mjs and tests/vercel-config.test.mjs). Keep the line below in this form, with the
 * address in quotes: the tests and the limits check's build read and replace it.
 */
export const SNAPSHOT_URL: string | null = null;

/**
 * The per-network request limit, as the Cloudflare rate limiting rule enforces it in front of the site (Cloudflare
 * Free: one rule, counted by IP, a 10-second period and a 10-second block). Equal to limits/hobby.json "rateLimit".
 */
export const RATE_LIMIT = { requests: 100, periodSeconds: 10 } as const;
