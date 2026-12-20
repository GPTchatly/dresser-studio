// NEW (body sizes stage 2): "Drape sizes…". Drapes the dress on a range of sizes in turn with NeDO, one at a time, and
// remembers each drape in this browser, so ◀ ▶ then switches between those sizes at once (PLAN-body-sizes.md §6).
// UPDATED (multi-pattern, PLAN-multi-pattern.md §7.4): one batch for any figures. "Drape patterns…" drapes several open
// patterns on the lineup's avatar the same way, so Fit patterns finds them.
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Shirt, LoaderCircle, Trash2 } from 'lucide-react';
import type { DresserProject } from '../project/project';
import type { BodyArrangementContext } from '../project/bodyArrangement';
import type { PatternPiece } from '../types/garment';
import { SIZE_CHART, SIZE_IDS, sizeLabel } from '../data/sizeChart';
import type { SizeId } from '../data/sizeChart';
import { bodyWithShape, nearestSize, sizeShape } from '../project/bodySizes';
import type { SizeMemory } from '../project/bodySizes';
import { drapeFigures, sizeFigures } from '../physics/drapeRunner';
import type { FigureJob, SizeDrapeUpdate } from '../physics/drapeRunner';
import { garmentOpensLegs } from '../project/legArrangement';
import { DRAPE_LIMIT, drapeMemory } from '../physics/drapeMemory';
import { getNedoHealth } from '../physics/nedoClient';
import { t, textOf } from '../i18n/index';
import type { MessageKey, Text } from '../i18n/index';

type Row = SizeDrapeUpdate | { phase: 'waiting' } | { phase: 'skipped' };
/** UPDATED (i18n, M2/M3): a row's words, written at render in the page's language; `openKey` says why open seams may
 *  stay open. A failure's message comes from the engine or the drape runner and stays as written (M4). */
function rowText(row: Row, openKey: MessageKey): string {
  switch (row.phase) {
    case 'waiting': return t('batch.waiting');
    case 'skipped': return t('shell.drapeReady');
    case 'preparing': return t('batch.preparing');
    case 'draping': return t('batch.draping', { time: row.simTime.toFixed(1) });
    case 'done': return t(row.already ? (row.settled ? 'batch.alreadySettled' : 'batch.alreadyStopped') : row.settled ? 'batch.rememberedSettled' : 'batch.rememberedStopped', { time: row.simTime.toFixed(1) });
    case 'open': return t(openKey, { time: row.simTime.toFixed(1) });
    case 'failed': return row.message;
  }
}
/** NEW (i18n, M2/M3): what a batch of sizes or of patterns says when a figure, or the batch, could not be draped. */
type BatchKind = 'size' | 'pattern';
const FAILED_KEYS: Record<BatchKind, { one: MessageKey; all: MessageKey }> = {
  size: { one: 'batch.sizeFailed', all: 'batch.sizesFailed' },
  pattern: { one: 'batch.patternFailed', all: 'batch.patternsFailed' },
};

/** The batch: rows by figure id, Stop, the health check, the remembered count and Forget all. */
function useDrapeBatch(kind: BatchKind) {
  const [rows, setRows] = useState<Record<string, Row>>({});
  const [running, setRunning] = useState(false), [message, setMessage] = useState<Text | null>(null), [count, setCount] = useState<number | null>(null);
  const controller = useRef<AbortController | null>(null), draped = useRef<string[]>([]);
  const countDrapes = () => { void drapeMemory.count().then(setCount, () => setCount(null)); };
  useEffect(() => { countDrapes(); return () => controller.current?.abort(); }, []);
  const start = async (jobs: FigureJob[]) => {
    setRows(Object.fromEntries(jobs.map((job) => [job.id, { phase: 'waiting' }]))); setMessage(null); setRunning(true);
    const abort = new AbortController(); controller.current = abort;
    try {
      const health = await getNedoHealth().catch((failed: unknown) => ({ ready: false, reason: failed instanceof Error ? failed.message : undefined }));
      if (!health.ready) { setMessage(() => health.reason || (() => t('batch.engineUnavailable'))); setRows({}); return; }
      await drapeFigures(jobs, { memory: drapeMemory, signal: abort.signal, failure: t(FAILED_KEYS[kind].one), onUpdate: (id, update) => {
        if (update.phase === 'done' && !update.already) draped.current.push(id);
        setRows((old) => ({ ...old, [id]: update }));
      } });
    } catch (failed: unknown) {
      setMessage(() => failed instanceof Error ? failed.message : () => t(FAILED_KEYS[kind].all));
    } finally {
      if (abort.signal.aborted) setRows((old) => Object.fromEntries(Object.entries(old).map(([id, row]) => [id, row.phase === 'done' || row.phase === 'open' || row.phase === 'failed' ? row : { phase: 'skipped' }])));
      controller.current = null; setRunning(false); countDrapes();
    }
  };
  const forget = () => { void drapeMemory.forget().then(() => { setRows({}); setMessage(() => () => t('batch.forgotten')); countDrapes(); }, () => setMessage(() => () => t('batch.forgetFailed'))); };
  const reset = () => { setRows({}); setMessage(null); };
  return { rows, running, message, count, draped, start, forget, reset, stop: () => controller.current?.abort() };
}
type Batch = ReturnType<typeof useDrapeBatch>;

function BatchRows({ batch, ids, label, openKey }: { batch: Batch; ids: string[]; label: (id: string) => ReactNode; openKey: MessageKey }) {
  return <ol className="drape-size-rows" aria-label={t('batch.toDrape')} aria-live="polite">
    {ids.map((id) => { const row = batch.rows[id]; return <li key={id} className={row ? `drape-size-${row.phase}` : ''}>
      <strong>{label(id)}</strong>
      <span>{row ? <>{(row.phase === 'draping' || row.phase === 'preparing') && <LoaderCircle size={12} className="motion-spinner"/>}{rowText(row, openKey)}</> : t('batch.toDrape')}</span>
    </li>; })}
  </ol>;
}
function BatchFooter({ batch, ready, finished, onClose, onStart, drapeLabel }: { batch: Batch; ready: boolean; finished: boolean; onClose: () => void; onStart: () => void; drapeLabel: string }) {
  return <>
    {batch.message && <p className="warning-note" role="alert">{textOf(batch.message)}</p>}
    <div className="button-pair">
      {batch.running ? <button className="button secondary" onClick={batch.stop}>{t('batch.stop')}</button> : <button className="button secondary" onClick={onClose}>{finished ? t('batch.close') : t('shell.cancel')}</button>}
      <button className="button primary" disabled={batch.running || !ready} onClick={onStart}>{batch.running ? t('shell.drapeRunning') : drapeLabel}</button>
    </div>
    <p className="fine-print drape-sizes-memory">{batch.count === null ? t('batch.noMemory') : t('batch.remembered', { count: batch.count, max: DRAPE_LIMIT })}
      {!!batch.count && !batch.running && <button type="button" className="button ghost compact" onClick={batch.forget}><Trash2 size={12}/>{t('batch.forgetAll')}</button>}</p>
  </>;
}

export function DrapeSizesDialog({ project, sizeMemory, arrange, onClose, preselect }: {
  project: DresserProject; sizeMemory: SizeMemory;
  /** NEW (body sizes stage 3): the sizes to pick first (Compare sizes asks for the ones it has no drape for). */
  preselect?: SizeId[];
  /** The pieces as they would follow this body, as choosing the size arranges them. */
  arrange: (project: DresserProject, context: BodyArrangementContext) => PatternPiece[];
  /** Called with the sizes drapes were remembered for (none when nothing new was draped). */
  onClose: (draped: SizeId[]) => void;
}) {
  const base = SIZE_IDS.indexOf(project.body.size ?? nearestSize(project.body.measurements));
  // UPDATED (size picks): any sizes can be picked, in sequence or not; From/To fills a run of sizes at once.
  const [picked, setPicked] = useState<SizeId[]>(() => preselect?.length ? [...preselect] : SIZE_IDS.slice(Math.max(0, base - 2), Math.min(SIZE_IDS.length, base + 3)));
  const [from, setFrom] = useState<SizeId>(() => SIZE_IDS.find((id) => picked.includes(id)) ?? SIZE_IDS[0]), [to, setTo] = useState<SizeId>(() => [...SIZE_IDS].reverse().find((id) => picked.includes(id)) ?? SIZE_IDS[0]);
  const batch = useDrapeBatch('size');
  const sizes = SIZE_IDS.filter((id) => picked.includes(id));
  const choose = (end: 'from' | 'to', size: SizeId) => {
    const index = SIZE_IDS.indexOf(size);
    let first = from, last = to;
    if (end === 'from') { first = size; if (index > SIZE_IDS.indexOf(to)) last = size; } else { last = size; if (index < SIZE_IDS.indexOf(from)) first = size; }
    setFrom(first); setTo(last); setPicked(SIZE_IDS.slice(SIZE_IDS.indexOf(first), SIZE_IDS.indexOf(last) + 1));
    batch.reset();
  };
  const toggle = (size: SizeId) => { setPicked((old) => old.includes(size) ? old.filter((id) => id !== size) : [...old, size]); batch.reset(); };
  const start = () => {
    const snapshot = project, memory = sizeMemory;
    void batch.start(sizeFigures({ body: (size) => bodyWithShape(snapshot.body, size, sizeShape(size, memory)), pose: snapshot.pose, openLegs: garmentOpensLegs(snapshot.pieces),
      arrange: (context) => arrange(snapshot, context), seamLinks: snapshot.seamLinks, fabric: snapshot.fabric, settings: snapshot.simulation }, sizes));
  };
  const close = () => { batch.stop(); onClose([...batch.draped.current] as SizeId[]); };
  return <div className="dialog-backdrop"><div role="dialog" aria-modal="true" aria-label={t('batch.sizesTitle')} className="confirm-dialog drape-sizes-dialog">
    <Shirt size={24}/>
    <h2>{t('batch.sizesTitle')}</h2>
    <p>{t('batch.sizesIntro')}</p>
    <div className="size-chips drape-sizes-picks" role="group" aria-label={t('batch.sizesToDrape')}>
      {SIZE_CHART.map(({ id }) => <button type="button" key={id} className={`size-chip ${picked.includes(id) ? 'selected' : ''} ${sizeMemory[id] ? 'adjusted' : ''}`} aria-pressed={picked.includes(id)} disabled={batch.running} title={t(picked.includes(id) ? 'batch.leaveOutSize' : 'batch.drapeSize', { size: sizeLabel(id) })} onClick={() => toggle(id)}>{id}</button>)}
    </div>
    <div className="drape-sizes-range">
      <label className="field-label">{t('batch.fillFrom')}<select aria-label={t('batch.firstSize')} value={from} disabled={batch.running} onChange={(event) => choose('from', event.target.value as SizeId)}>{SIZE_CHART.map(({ id }) => <option key={id} value={id}>{sizeLabel(id)}</option>)}</select></label>
      <label className="field-label">{t('batch.to')}<select aria-label={t('batch.lastSize')} value={to} disabled={batch.running} onChange={(event) => choose('to', event.target.value as SizeId)}>{SIZE_CHART.map(({ id }) => <option key={id} value={id}>{sizeLabel(id)}</option>)}</select></label>
    </div>
    <BatchRows batch={batch} ids={sizes} label={(size) => `${size}${sizeMemory[size as SizeId] ? '*' : ''}`} openKey="batch.openSize"/>
    {Object.keys(sizeMemory).some((size) => sizes.includes(size as SizeId)) && <p className="fine-print">{t('batch.adjustedNote')}</p>}
    <BatchFooter batch={batch} ready={sizes.length > 0} finished={!batch.running && sizes.some((size) => batch.rows[size])} onClose={close} onStart={start}
      drapeLabel={!sizes.length ? t('batch.pickSizes') : sizes.length === 1 ? t('batch.drapeOneSize') : t('batch.drapeSizes', { count: sizes.length })}/>
  </div></div>;
}

export interface BatchPattern { id: string; name: string; color: string; fabric: string }
/** NEW (multi-pattern): drapes the picked open patterns on the lineup's avatar, one at a time, with no limit of 4. */
export function DrapePatternsDialog({ patterns, preselect, avatarLabel, figures, onClose }: {
  /** Every open pattern, in tab order. */
  patterns: BatchPattern[];
  /** The patterns to pick first: the lineup's patterns that have no drape. */
  preselect: string[];
  /** The lineup's avatar, as shown at the top ("size 38*, A-pose"). */
  avatarLabel: string;
  /** The figures of these patterns as the workspace is now: called when Drape is pressed, so later edits don't mix in. */
  figures: (ids: string[]) => FigureJob[];
  /** Called with the patterns drapes were remembered for (none when nothing new was draped). */
  onClose: (draped: string[]) => void;
}) {
  const [picked, setPicked] = useState<string[]>(() => [...preselect]);
  const batch = useDrapeBatch('pattern');
  const ids = patterns.map((pattern) => pattern.id).filter((id) => picked.includes(id)), byId = new Map(patterns.map((pattern) => [pattern.id, pattern]));
  const toggle = (id: string) => { setPicked((old) => old.includes(id) ? old.filter((item) => item !== id) : [...old, id]); batch.reset(); };
  const close = () => { batch.stop(); onClose([...batch.draped.current]); };
  return <div className="dialog-backdrop"><div role="dialog" aria-modal="true" aria-label={t('batch.patternsTitle')} className="confirm-dialog drape-sizes-dialog drape-patterns-dialog">
    <Shirt size={24}/>
    <h2>{t('batch.patternsTitle')}</h2>
    <p>{t('batch.patternsIntro', { avatar: avatarLabel })}</p>
    <div className="size-chips drape-pattern-picks" role="group" aria-label={t('batch.patternsToDrape')}>
      {patterns.map((pattern) => <button type="button" key={pattern.id} className={`size-chip lineup-chip ${picked.includes(pattern.id) ? 'selected' : ''}`} aria-pressed={picked.includes(pattern.id)} disabled={batch.running}
        title={t(picked.includes(pattern.id) ? 'batch.leaveOutPattern' : 'batch.drapePattern', { name: pattern.name, fabric: pattern.fabric })} onClick={() => toggle(pattern.id)}><span className="tab-dot" style={{ background: pattern.color }}/><span className="lineup-chip-name">{pattern.name}</span></button>)}
    </div>
    <BatchRows batch={batch} ids={ids} label={(id) => byId.get(id)?.name ?? id} openKey="batch.openPattern"/>
    <BatchFooter batch={batch} ready={ids.length > 0} finished={!batch.running && ids.some((id) => batch.rows[id])} onClose={close} onStart={() => { void batch.start(figures(ids)); }}
      drapeLabel={!ids.length ? t('batch.pickPatterns') : ids.length === 1 ? t('batch.drapeOnePattern') : t('batch.drapePatterns', { count: ids.length })}/>
  </div></div>;
}
