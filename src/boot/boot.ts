// ONLINE: the start-up file, the one script index.html loads. It decides before the app is
// downloaded: a visitor without a saved copy, when the site is closed to new visitors, gets a short page and not the
// app. A visitor with a saved copy makes no request for the usage snapshot. Everything here stays small (the build
// check counts it against the closed page's budget), so the app itself is a separate download (src/main.tsx).
import { SNAPSHOT_URL } from './siteConfig';
import { loadSnapshot } from './snapshot';
import { decideStart, refreshAllowance, setAllowance } from './allowance';
import { noticeLoadFailed } from './notices';
import { registerServiceWorker, saveGroup, startedFromSavedCopy, takeWaitingUpdate, workerStatus } from './serviceWorker';
import { showClosedPage, showLoadFailure } from './closedPage';
import { canDrape, saveFittingRoom } from './fittingRoom';
import { currentLocale, reportUnlessSwitcherFailure } from '../i18n/core';

async function start(): Promise<void> {
  // A release waiting behind this page's own takes over first, and the page reloads under it (T7).
  if (await takeWaitingUpdate()) return;
  const saved = await startedFromSavedCopy();
  const result = saved || !SNAPSHOT_URL ? null : await loadSnapshot(SNAPSHOT_URL);
  const decision = decideStart({ saved, snapshotUrl: SNAPSHOT_URL, result, nowMs: Date.now() });
  setAllowance(decision.view);
  if (decision.load === 'closed') { showClosedPage(decision.view); return; }
  // A part of the app that will not load later (a new release replaced it, or the network failed) gets a banner.
  // NEW (i18n): but not a catalog the language list loads: the App says so itself (src/i18n/core.ts).
  window.addEventListener('vite:preloadError', (event) => reportUnlessSwitcherFailure((event as Event & { payload?: unknown }).payload, noticeLoadFailed));
  try {
    await import('../main');
  } catch {
    await showLoadFailure();
    return;
  }
  // 5.2: the fitting room is saved in the background in Normal, on a device that can drape (src/boot/fittingRoom.ts).
  if (await registerServiceWorker()) {
    // NEW (i18n, plan M1): a language page asks for its own group (the page and its catalog) as the fitting room is asked
    // for, so the page starts offline next time. This covers the first visit, and every start asks again.
    const { code } = currentLocale();
    if (code !== 'en') void saveGroup(`lang-${code}`);
    void saveFittingRoom(decision.view.state, {
      fittingSaved: async () => (await workerStatus())?.groups.fitting.saved ?? null,
      canDrape,
      refresh: () => refreshAllowance(),
      save: saveGroup,
    });
  }
}

void start();
