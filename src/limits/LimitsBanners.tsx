// ONLINE: what the visitor sees of the site's limits. The indicator in the top bar opens the usage
// panel; the banners show the request limit's wait, a new release, a part that would not load, the Saver state and
// the downloads that wait for the visitor's word.
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Globe, X } from 'lucide-react';
import { getAllowance, refreshAllowance, savingAllowance, shownReason, subscribeAllowance } from '../boot/allowance';
import type { AllowanceView } from '../boot/allowance';
import { answerDownload, dismissLoadFailed, getNotices, subscribeNotices } from '../boot/notices';
import { applyUpdate, workerStatus } from '../boot/serviceWorker';
import type { SavedGroup, WorkerStatus } from '../boot/serviceWorker';
import { highestPct } from '../boot/snapshot';
import type { MetricId } from '../boot/snapshot';
import { RATE_LIMIT } from '../boot/siteConfig';
import { hoursAgo } from '../boot/closedPage';
import { bootText } from '../boot/messages';
import { getNedoHealth } from '../physics/nedoClient';
import { MAX_FILE_BYTES, MAX_XML_BYTES } from '../import/types';
import { MAX_PROJECT_BYTES } from '../project/project';
import { MAX_SAVED_PRINTS } from '../fabric/printLibrary';
// NEW (i18n, plan M1): every word here is in the page's language (src/i18n/messages); English reads as it always did.
import { currentLocale, formatNumber, t } from '../i18n/index';
import type { MessageKey } from '../i18n/index';
import { DOWNLOAD_LABELS } from './downloads';
import './limits.css';

/** The prints library's import cap (WorkspacePanels.tsx); tests/limits-ui.test.mjs keeps the two equal. */
export const PRINTS_LIBRARY_MAX_BYTES = 16 * 1024 * 1024;

const useAllowance = (): AllowanceView => useSyncExternalStore(subscribeAllowance, getAllowance);
const useNotices = () => useSyncExternalStore(subscribeNotices, getNotices);
// NEW (i18n): a figure in these words: English keeps the form it always had, the other languages write it their way.
const figure = (value: number, english: string): string => (currentLocale().code === 'en' ? english : formatNumber(value));
export const megabytes = (bytes: number): string => { const fixed = (bytes / 1e6).toFixed(bytes < 1e7 ? 1 : 0); return t('limits.megabytes', { size: figure(Number(fixed), fixed) }); };
const mib = (bytes: number): string => { const whole = Math.round(bytes / 1024 / 1024); return t('limits.megabytes', { size: figure(whole, String(whole)) }); };

/** The top bar's words for the allowance. */
export function indicatorText(view: AllowanceView): string {
  if (view.snapshot) return t('limits.indicatorUsed', { pct: highestPct(view.snapshot) });
  if (view.state === 'unchecked') return t('limits.indicator');
  return t('limits.indicatorUnavailable');
}

const STATE_LINES: Record<AllowanceView['state'], MessageKey | null> = {
  normal: null,
  saver: 'limits.stateSaver',
  closed: 'limits.stateClosed',
  paused: 'limits.statePaused',
  unavailable: null,
  unchecked: null,
};
const stateLineOf = (state: AllowanceView['state']): string | null => { const key = STATE_LINES[state]; return key ? t(key) : null; };

export function UsageIndicator() {
  const view = useAllowance();
  const [open, setOpen] = useState(false);
  const tone = view.state === 'normal' || view.state === 'unavailable' || view.state === 'unchecked' ? 'calm' : 'saving';
  return <>
    <button type="button" className={`button ghost compact usage-indicator ${tone}`} onClick={() => setOpen(true)} title={t('limits.indicatorTitle')}><Globe size={15}/><span>{indicatorText(view)}</span></button>
    {open && <UsagePanel onClose={() => setOpen(false)}/>}
  </>;
}

const BAR_LABELS: Record<MetricId, MessageKey> = { transfer: 'limits.barTransfer', requests: 'limits.barRequests', other: 'limits.barOther' };
const GROUP_LABELS: Record<SavedGroup, MessageKey> = { editor: 'limits.groupEditor', fitting: 'limits.groupFitting', pdf: 'limits.groupPdf', examples: 'limits.groupExamples' };
/** One line of "Saved on this device". */
export function groupText(status: WorkerStatus['groups'][SavedGroup]): string {
  if (status.saved) return t('limits.groupSaved');
  if (status.savedFiles > 0) return t('limits.groupPartly', { saved: status.savedFiles, files: status.files });
  return t('limits.groupNotYet', { size: megabytes(status.bytes) });
}
interface DeviceView { webgpu: boolean; shaderF16: boolean | null; maxClothVertices: number | null; memoryGB: number | null; reason: string | null }

export function UsagePanel({ onClose }: { onClose: () => void }) {
  const view = useAllowance();
  const [saved, setSaved] = useState<WorkerStatus | null | 'loading'>('loading');
  const [device, setDevice] = useState<DeviceView | null | 'loading'>('loading');
  useEffect(() => {
    let live = true;
    if (getAllowance().state === 'unchecked') void refreshAllowance();
    void workerStatus().then((status) => { if (live) setSaved(status); }, () => { if (live) setSaved(null); });
    void getNedoHealth().then((health) => {
      const extra = health as unknown as Partial<{ shaderF16: boolean; maxClothVertices: number; memoryGB: number | null }>;
      if (live) setDevice({ webgpu: health.ready, shaderF16: typeof extra.shaderF16 === 'boolean' ? extra.shaderF16 : null, maxClothVertices: typeof extra.maxClothVertices === 'number' ? extra.maxClothVertices : null, memoryGB: typeof extra.memoryGB === 'number' ? extra.memoryGB : null, reason: health.ready ? null : health.reason ?? null });
    }, () => { if (live) setDevice(null); });
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', close);
    return () => { live = false; window.removeEventListener('keydown', close); };
  }, [onClose]);
  const stateLine = stateLineOf(view.state);
  return <div className="dialog-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section className="usage-panel" role="dialog" aria-modal="true" aria-labelledby="usage-panel-title">
      <button type="button" className="icon-button usage-close" aria-label={t('limits.close')} onClick={onClose}><X size={16}/></button>
      <h2 id="usage-panel-title">{t('limits.panelTitle')}</h2>
      {view.snapshot ? <>
        <div className="usage-bars">{view.snapshot.metrics.map((metric) => <div key={metric.id} className="usage-bar"><span>{t(BAR_LABELS[metric.id])}</span><meter min={0} max={100} low={60} high={85} optimum={0} value={metric.usedPct}/><strong>{metric.usedPct}%</strong></div>)}</div>
        <p className="usage-fine">{t('limits.updated', { ago: hoursAgo(view.snapshot.updatedMs, Date.now()) })}</p>
      </> : <p className="usage-fine">{view.state === 'unchecked' ? t('limits.checkingFigures') : t('limits.figuresUnavailable', { reason: shownReason(view) ?? t('limits.figuresUnread') })}</p>}
      {stateLine && <p className="usage-state">{stateLine}</p>}
      <p>{t('limits.drapingFree')}</p>
      <h3>{t('limits.savedTitle')}</h3>
      {saved === 'loading' ? <p className="usage-fine">{t('limits.checking')}</p> : saved === null ? <p className="usage-fine">{t('limits.nothingSaved')}</p> :
        <ul className="usage-list">{(Object.keys(GROUP_LABELS) as SavedGroup[]).map((group) => <li key={group}><span>{t(GROUP_LABELS[group])}</span><strong>{groupText(saved.groups[group])}</strong></li>)}</ul>}
      <h3>{t('limits.limitsTitle')}</h3>
      <ul className="usage-list">
        <li><span>{t('limits.requestsLabel')}</span><strong>{t('limits.requestsValue', { requests: figure(RATE_LIMIT.requests, String(RATE_LIMIT.requests)), count: RATE_LIMIT.periodSeconds })}</strong></li>
        <li><span>{t('limits.projectFile')}</span><strong>{mib(MAX_PROJECT_BYTES)}</strong></li>
        <li><span>{t('limits.pdfFile')}</span><strong>{mib(MAX_FILE_BYTES)}</strong></li>
        <li><span>{t('limits.svgXml')}</span><strong>{mib(MAX_XML_BYTES)}</strong></li>
        <li><span>{t('limits.printsLabel')}</span><strong>{t('limits.printsValue', { size: mib(PRINTS_LIBRARY_MAX_BYTES), count: MAX_SAVED_PRINTS })}</strong></li>
      </ul>
      <h3>{t('limits.deviceTitle')}</h3>
      {device === 'loading' ? <p className="usage-fine">{t('limits.checking')}</p> : device === null ? <p className="usage-fine">{t('limits.noSimulator')}</p> :
        <ul className="usage-list">
          <li><span>WebGPU</span><strong>{device.webgpu ? t('limits.yes') : t('limits.no')}</strong></li>
          {device.webgpu && <li><span>{t('limits.halfFloats')}</span><strong>{device.shaderF16 === null ? t('limits.unknown') : device.shaderF16 ? t('limits.halfFloatsYes') : t('limits.halfFloatsNo')}</strong></li>}
          {device.webgpu && device.maxClothVertices !== null && <li><span>{t('limits.largestGarment')}</span><strong>{t('limits.clothPoints', { points: figure(device.maxClothVertices, device.maxClothVertices.toLocaleString('en-US')), count: device.maxClothVertices })}{device.memoryGB ? ` · ${t('limits.memoryReported', { gb: figure(device.memoryGB, String(device.memoryGB)) })}` : ''}</strong></li>}
        </ul>}
      {device !== 'loading' && device !== null && !device.webgpu && device.reason && <p className="usage-fine">{device.reason}</p>}
      <p className="usage-fine"><a href="/privacy.html" target="_blank" rel="noreferrer">{bootText('privacy')}</a> · <a href="/licences.html" target="_blank" rel="noreferrer">{bootText('licences')}</a></p>
    </section>
  </div>;
}

/** Whole seconds until `untilMs`, counting down; null when there is no wait or it is over. */
export function secondsLeft(untilMs: number | null, nowMs: number): number | null {
  return untilMs === null || nowMs >= untilMs ? null : Math.ceil((untilMs - nowMs) / 1000);
}
function useSecondsLeft(untilMs: number | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (untilMs === null) return;
    setNow(Date.now());
    const timer = setInterval(() => { const at = Date.now(); setNow(at); if (at >= untilMs) clearInterval(timer); }, 250);
    return () => clearInterval(timer);
  }, [untilMs]);
  return secondsLeft(untilMs, now);
}

export function LimitsBanners() {
  const notices = useNotices();
  const view = useAllowance();
  const seconds = useSecondsLeft(notices.rateLimitedUntilMs);
  const [stateDismissed, setStateDismissed] = useState<string | null>(null);
  const stateLine = savingAllowance(view.state) ? stateLineOf(view.state) : null;
  const banners = [];
  if (seconds !== null) banners.push(<div key="rate" role="status" className="limits-banner wait">{t('limits.rateWait', { count: seconds })}</div>);
  if (notices.download) {
    // NEW (i18n): the label is written from the group when shown, so it follows a language chosen while the banner waits.
    const { group, bytes } = notices.download, label = t(DOWNLOAD_LABELS[group]);
    banners.push(<div key="download" role="alert" className="limits-banner ask"><span>{bytes ? t('limits.askDownloadSized', { label, size: megabytes(bytes) }) : t('limits.askDownload', { label })}</span><button type="button" className="button primary compact" onClick={() => answerDownload(true)}>{bytes ? t('limits.downloadSized', { size: megabytes(bytes) }) : t('limits.download')}</button><button type="button" className="button ghost compact" onClick={() => answerDownload(false)}>{t('limits.notNow')}</button></div>);
  }
  if (notices.loadFailed) banners.push(<div key="failed" role="alert" className="limits-banner wait"><span>{t('limits.loadFailed')}</span><button type="button" className="button primary compact" onClick={() => location.reload()}>{t('limits.reload')}</button><button type="button" className="icon-button" aria-label={t('limits.dismiss')} onClick={dismissLoadFailed}><X size={14}/></button></div>);
  if (notices.updateReady) banners.push(<div key="update" role="status" className="limits-banner calm"><span>{t('limits.updateReady')}</span><button type="button" className="button secondary compact" onClick={() => void applyUpdate()}>{t('limits.updateNow')}</button></div>);
  if (stateLine && stateDismissed !== view.state) banners.push(<div key="state" role="status" className="limits-banner saving"><span>{stateLine}</span><button type="button" className="icon-button" aria-label={t('limits.dismiss')} onClick={() => setStateDismissed(view.state)}><X size={14}/></button></div>);
  return banners.length ? <div className="limits-banners">{banners}</div> : null;
}
