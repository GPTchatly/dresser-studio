// ONLINE: what a visitor without a saved copy sees instead of the app when the site is closed to new
// visitors or paused, and when the app itself would not load. Plain DOM with textContent: no app code, no markup
// parsing, nothing downloaded.
import type { AllowanceView } from './allowance';
import { highestPct } from './snapshot';
import { retryAfterSeconds } from './rateLimit';
// NEW (i18n): the words are in the page's language (src/boot/messages.ts).
import { bootText } from './messages';

// The app's look (DESIGN.md, "The Pattern Sheet"): its ink-blue top bar in miniature, then one column of text.
const SANS = '"Segoe UI", system-ui, -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif';
const BLUE = '#12355b', BLUE_DEEP = '#0c2744', INK = '#14202e', MUTED = '#556474';

/** The top bar's mark and name, where the app's own top bar would be. No link: this page is the site's address. */
function band(): HTMLElement {
  const bar = document.createElement('header');
  Object.assign(bar.style, { height: '54px', display: 'flex', alignItems: 'center', gap: '9px', padding: '0 16px', background: BLUE, color: '#fff', font: `700 1.0625rem/1 ${SANS}` });
  const mark = document.createElement('span');
  Object.assign(mark.style, { width: '28px', height: '28px', borderRadius: '3px', background: '#d42b3a', display: 'grid', placeItems: 'center' });
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [name, value] of [['width', '19'], ['height', '19'], ['viewBox', '0 0 24 24'], ['fill', 'none'], ['stroke', '#fff'], ['stroke-linecap', 'round'], ['stroke-linejoin', 'round'], ['aria-hidden', 'true']]) svg.setAttribute(name, value);
  for (const [d, width, dash] of [['M6 4h6a8 8 0 0 1 0 16H6z', '2.2', ''], ['M10 8h2a4 4 0 0 1 0 8h-2z', '1.5', '2.2 2.4']]) {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    line.setAttribute('d', d);
    line.setAttribute('stroke-width', width);
    if (dash) line.setAttribute('stroke-dasharray', dash);
    svg.append(line);
  }
  mark.append(svg);
  const name = document.createElement('span');
  name.textContent = bootText('brand');
  bar.append(mark, name);
  return bar;
}

function page(title: string, lines: string[], action?: { label: string; run: () => void }): HTMLElement {
  const root = document.getElementById('root') ?? document.body;
  root.replaceChildren(band());
  const box = document.createElement('main');
  Object.assign(box.style, { maxWidth: '34rem', margin: '12vh auto 3rem', padding: '0 1.5rem', font: `16px/1.5 ${SANS}`, color: INK });
  const heading = document.createElement('h1');
  heading.textContent = title;
  Object.assign(heading.style, { fontSize: '1.5rem', fontWeight: '650', lineHeight: '1.15', letterSpacing: '-0.01em', margin: '0 0 1rem' });
  box.append(heading);
  for (const line of lines) { const paragraph = document.createElement('p'); paragraph.textContent = line; paragraph.style.margin = '0 0 0.75rem'; box.append(paragraph); }
  if (action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = action.label;
    Object.assign(button.style, { font: 'inherit', fontWeight: '600', padding: '7px 16px', marginTop: '0.5rem', cursor: 'pointer', border: `1px solid ${BLUE}`, borderRadius: '3px', background: BLUE, color: '#fff' });
    button.addEventListener('pointerenter', () => { button.style.background = BLUE_DEEP; });
    button.addEventListener('pointerleave', () => { button.style.background = BLUE; });
    button.addEventListener('click', action.run);
    box.append(button);
  }
  root.append(box);
  document.title = `${title} · Dresser`;
  return box;
}

/** Stage 6: the privacy note and the licences page (scripts/site-notices.mjs), as fixed links. */
function noticeLinks(): HTMLElement {
  const line = document.createElement('p');
  Object.assign(line.style, { fontSize: '0.875rem', margin: '2rem 0 0', color: MUTED });
  for (const [label, href] of [[bootText('privacy'), '/privacy.html'], [bootText('licences'), '/licences.html']]) {
    if (line.childNodes.length) line.append(' · ');
    const link = document.createElement('a');
    link.href = href;
    link.textContent = label;
    Object.assign(link.style, { color: BLUE, textUnderlineOffset: '2px' });
    line.append(link);
  }
  return line;
}

export function hoursAgo(fromMs: number, nowMs: number): string {
  const hours = Math.max(0, Math.floor((nowMs - fromMs) / 3600_000));
  return hours === 0 ? bootText('lessThanAnHour') : bootText('hoursAgo', { count: hours });
}

/** Closed to new visitors (85% and above), or paused at the hard stop. */
export function showClosedPage(view: AllowanceView, nowMs = Date.now()): void {
  const used = view.snapshot ? bootText('usedPct', { pct: highestPct(view.snapshot) }) : bootText('usedMost');
  const updated = view.snapshot ? bootText('updated', { ago: hoursAgo(view.snapshot.updatedMs, nowMs) }) : '';
  const box = page(bootText('closedTitle'), [
    view.state === 'paused' ? bootText('closedPaused', { updated }) : bootText('closedUsed', { used, updated }),
    bootText('closedSaved'),
    bootText('closedLater'),
  ]);
  box.append(noticeLinks());
}

/** The app's code would not load: the request limit (429) waits and reloads; anything else offers a reload. */
export async function showLoadFailure(fetchImpl: typeof fetch = fetch): Promise<void> {
  let seconds: number | null = null;
  try {
    const probe = await fetchImpl('/', { cache: 'no-store', credentials: 'same-origin' });
    if (probe.status === 429) seconds = retryAfterSeconds(probe.headers.get('Retry-After'), Date.now());
    await probe.body?.cancel().catch(() => undefined);
  } catch { /* offline: the reload button below */ }
  if (seconds === null) {
    page(bootText('failedTitle'), [bootText('failedText')], { label: bootText('reload'), run: () => location.reload() });
    return;
  }
  const box = page(bootText('waitingTitle'), [bootText('waitingText')]);
  const line = document.createElement('p');
  box.append(line);
  const until = Date.now() + seconds * 1000;
  const tick = () => {
    const left = Math.ceil((until - Date.now()) / 1000);
    if (left <= 0) { location.reload(); return; }
    line.textContent = bootText('retryIn', { count: left });
    setTimeout(tick, 250);
  };
  tick();
}
