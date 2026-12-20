// ONLINE: the larger downloads wait for the visitor's word while the site saves its
// allowance (Saver, closed to new visitors, paused), unless this device has them saved already. The fitting room
// (first drape), the PDF reader (first PDF import) and the examples ask here before they are fetched.
import { getAllowance, refreshAllowance, savingAllowance } from '../boot/allowance';
import { askDownload } from '../boot/notices';
import type { DownloadGroup } from '../boot/notices';
import { workerStatus } from '../boot/serviceWorker';
import type { WorkerStatus } from '../boot/serviceWorker';
// NEW (i18n, plan M1): the words are in the page's language, read when they are shown (src/i18n/messages).
import { t } from '../i18n/index';
import type { MessageKey } from '../i18n/index';

export const DOWNLOAD_LABELS: Record<DownloadGroup, MessageKey> = {
  fitting: 'downloads.fitting',
  pdf: 'downloads.pdf',
  examples: 'downloads.examples',
};

/** The sizes the build wrote into the page (scripts/release-files.mjs, SIZES_META): "fitting=1380434;pdf=781301;examples=71110". */
export function parseDownloadSizes(content: string | null | undefined): Partial<Record<DownloadGroup, number>> {
  const sizes: Partial<Record<DownloadGroup, number>> = {};
  for (const pair of (content ?? '').split(';')) {
    const match = /^(fitting|pdf|examples)=(\d{1,10})$/.exec(pair);
    if (match) sizes[match[1] as DownloadGroup] = Number(match[2]);
  }
  return sizes;
}
const pageSizes = (): Partial<Record<DownloadGroup, number>> =>
  parseDownloadSizes(typeof document === 'undefined' ? null : document.querySelector('meta[name="dresser-download-sizes"]')?.getAttribute('content'));

export interface DownloadDeps {
  allowance: () => ReturnType<typeof getAllowance>;
  refresh: () => Promise<ReturnType<typeof getAllowance>>;
  status: () => Promise<WorkerStatus | null>;
  ask: typeof askDownload;
  sizes: () => Partial<Record<DownloadGroup, number>>;
}
const defaults: DownloadDeps = { allowance: getAllowance, refresh: () => refreshAllowance(), status: workerStatus, ask: askDownload, sizes: pageSizes };

const granted = new Set<DownloadGroup>();

/**
 * Whether the files of `group` may be fetched now. Asks the visitor only while the site saves its allowance and this
 * device does not have them saved; a yes holds for the rest of the visit. A saved copy, which made no request for the
 * usage figures at start-up, fetches them first.
 */
export async function allowDownload(group: DownloadGroup, deps: DownloadDeps = defaults): Promise<boolean> {
  if (granted.has(group)) return true;
  let view = deps.allowance();
  if (view.state === 'unchecked') view = await deps.refresh();
  if (!savingAllowance(view.state)) return true;
  const status = await deps.status();
  if (status?.groups[group]?.saved) return true;
  const ok = await deps.ask({ group, label: t(DOWNLOAD_LABELS[group]), bytes:status?.groups[group]?.bytes ?? deps.sizes()[group] ?? null });
  if (ok) granted.add(group);
  return ok;
}

/** Forgets this visit's answers (tests). */
export function resetDownloadAnswers(): void { granted.clear(); }

export class DownloadDeclined extends Error {
  /** NEW (i18n): the download declined, so a notice of it can be written again in a language chosen later. */
  readonly group: DownloadGroup;
  constructor(group: DownloadGroup) {
    super(t('downloads.declined', { label: t(DOWNLOAD_LABELS[group]) }));
    this.name = 'DownloadDeclined';
    this.group = group;
  }
}
