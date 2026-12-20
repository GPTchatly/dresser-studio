// NEW (multi-pattern, PLAN-multi-pattern.md §7.1): the top bar of Fit patterns. The user picks which open patterns stand in
// the lineup (1 to 4, in tab order) and the avatar they are fitted on; chips become a checklist when there are many.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Ruler } from 'lucide-react';
import { tabLayout } from '../project/workspace';
// NEW (i18n, M2): the bar's own words in the page's language (fit.*, and the tabs' filter words); pattern and fabric
// names stay as stored.
import { currentLocale, t } from '../i18n/index'; // UPDATED (i18n, M2/M3, AC-7, R9): currentLocale
import { useAside } from './overlayRoom'; // NEW (i18n, M2/M3, AC-7, R9)

/** The most patterns in the lineup at once (as Compare sizes). */
export const LINEUP_MAX = 4;
export interface LineupPattern { id: string; name: string; color: string; fabric: string }
export interface LineupControls {
  /** Every open pattern, in tab order. */
  patterns: LineupPattern[];
  /** The patterns in the lineup, in tab order. */
  chosen: string[];
  /** The lineup's avatar: 'avatar' (the workspace avatar) or a chart size. Changing it changes the lineup only. */
  avatar: string; avatarOptions: Array<{ value: string; label: string }>;
  onAvatar: (value: string) => void;
  onChoose: (ids: string[]) => void;
  onClose: () => void;
  /** Whether each open pattern has a remembered drape on the lineup's avatar (shown in the checklist). */
  lookupDraped?: (signal: AbortSignal) => Promise<Record<string, boolean>>;
}

/** The chips' share of the bar: the rest holds the title, the avatar, the stretch map and Back to fitting. */
const BAR_OTHER_PX = 700;

export function FitPatternsBar({ controls, stretchMap, onStretchMap }: { controls: LineupControls; stretchMap: boolean; onStretchMap: () => void }) {
  const { patterns, chosen } = controls;
  const barRef = useRef<HTMLDivElement>(null), [room, setRoom] = useState(1200), layoutRef = useRef<'tabs' | 'menu'>('tabs');
  const [open, setOpen] = useState(false), [filter, setFilter] = useState(''), [draped, setDraped] = useState<Record<string, boolean> | null>(null);
  useEffect(() => {
    const host = barRef.current?.parentElement; if (!host) return;
    const observer = new ResizeObserver(() => setRoom(host.clientWidth - BAR_OTHER_PX)); observer.observe(host); setRoom(host.clientWidth - BAR_OTHER_PX);
    return () => observer.disconnect();
  }, []);
  const layout = tabLayout(patterns.length, room, layoutRef.current); layoutRef.current = layout;
  // The checklist shows which patterns are draped on this avatar; looked up when it opens.
  useEffect(() => {
    if (!open || !controls.lookupDraped) return;
    const abort = new AbortController(); setDraped(null);
    void controls.lookupDraped(abort.signal).then((found) => { if (!abort.signal.aborted) setDraped(found); }, () => undefined);
    return () => abort.abort();
  }, [open, controls.avatar, controls.lookupDraped]);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => { if (!barRef.current?.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', key); };
  }, [open]);
  // NEW (i18n, M2/M3, AC-7, R9): where the bar, centred, would cover a button of the camera controls (a longer wording, a
  // narrower view) and fits whole in the room left of them, it stands there instead; where it fits nowhere it stays.
  const barStyle = useAside(barRef, '.camera-controls button', 'left', false, [room, layout, chosen.length, patterns.length, controls.avatar, stretchMap, currentLocale().code]);
  // NEW (i18n, M2/M3, AC-7): the checklist opens centred under its button, as before; where that would take it past an
  // edge of the fitting view (a narrow view, a longer bar that went on to a second row), it is moved back inside.
  const listRef = useRef<HTMLDivElement>(null), [shift, setShift] = useState(0);
  // NEW (i18n, M2/M3, AC-7, R10): the checklist's search field takes the focus once it is placed, without scrolling. With
  // autoFocus the browser focused it where it first opened and, where that was past the view's edge, scrolled the fitting
  // view (overflow: hidden, but scrollable) to show it: the bar's title and the checklist then stood outside the view.
  const searchRef = useRef<HTMLInputElement>(null), focused = useRef(false);
  useLayoutEffect(() => {
    const list = listRef.current, view = barRef.current?.closest('.fitting-view');
    if (!open || !list || !view) { setShift(0); focused.current = false; return; } // UPDATED (i18n, M2/M3, AC-7, R10): focused again at the next opening
    const box = list.getBoundingClientRect(), edges = view.getBoundingClientRect(), left = box.left - shift, right = box.right - shift;
    const next = left < edges.left ? edges.left - left : right > edges.right ? Math.max(edges.left - left, edges.right - right) : 0;
    if (Math.abs(next - shift) > 0.5) setShift(next);
    else if (!focused.current) { focused.current = true; searchRef.current?.focus({ preventScroll: true }); } // NEW (i18n, M2/M3, AC-7, R10): once per opening
  }, [open, room, shift, barStyle?.right]); // UPDATED (i18n, M2/M3, AC-7, R9): and when the bar moves
  const toggle = (id: string) => {
    const has = chosen.includes(id);
    if (has && chosen.length === 1) return;
    if (!has && chosen.length >= LINEUP_MAX) return;
    const next = has ? chosen.filter((item) => item !== id) : [...chosen, id];
    controls.onChoose(patterns.map((pattern) => pattern.id).filter((item) => next.includes(item)));
  };
  const why = (id: string): string => {
    const has = chosen.includes(id), name = patterns.find((pattern) => pattern.id === id)?.name ?? t('fit.thisPattern');
    return has ? (chosen.length === 1 ? t('fit.keepOne') : t('fit.takeOut', { name })) : chosen.length >= LINEUP_MAX ? t('fit.atMost', { max: LINEUP_MAX }) : t('fit.add', { name });
  };
  const disabled = (id: string) => chosen.includes(id) ? chosen.length === 1 : chosen.length >= LINEUP_MAX;
  const shown = patterns.filter((pattern) => pattern.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return <div className="compare-bar lineup-bar" role="group" aria-label={t('fit.title')} ref={barRef} style={barStyle}>{/* UPDATED (i18n, M2/M3, AC-7, R9): barStyle */}
    <strong>{t('fit.title')}</strong>
    <label className="lineup-avatar"><select aria-label={t('fit.avatar')} value={controls.avatar} onChange={(event) => controls.onAvatar(event.target.value)} title={t('fit.avatarTitle')}>
      {controls.avatarOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><ChevronDown size={12}/></label>
    {layout === 'tabs' ? <div className="lineup-chips" role="group" aria-label={t('fit.inLineup')}>
      {patterns.map((pattern) => { const has = chosen.includes(pattern.id); return <button type="button" key={pattern.id} className={`size-chip lineup-chip ${has ? 'selected' : ''}`} aria-pressed={has}
        disabled={disabled(pattern.id)} title={why(pattern.id)} onClick={() => toggle(pattern.id)}><span className="tab-dot" style={{ background: pattern.color }}/><span className="lineup-chip-name">{pattern.name}</span></button>; })}
    </div> : <div className="lineup-picker">
      <button type="button" className="button secondary compact" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{t('fit.chosenOf', { chosen: chosen.length, total: patterns.length })}<ChevronDown size={12}/></button>
      {open && <div className="lineup-checklist" ref={listRef} style={shift ? { transform: `translateX(calc(-50% + ${shift}px))` } : undefined}>
        <input type="search" ref={searchRef} aria-label={t('tabs.filter')} placeholder={t('tabs.filter')} value={filter} onChange={(event) => setFilter(event.target.value)}/>{/* UPDATED (i18n, M2/M3, AC-7, R10): focused by the effect above, not autoFocus */}
        <ul role="listbox" aria-multiselectable="true" aria-label={t('fit.inLineup')}>
          {shown.map((pattern) => { const has = chosen.includes(pattern.id); return <li key={pattern.id} role="option" aria-selected={has} aria-disabled={disabled(pattern.id)}>
            <label title={why(pattern.id)}><input type="checkbox" checked={has} disabled={disabled(pattern.id)} onChange={() => toggle(pattern.id)}/>
              <span className="tab-dot" style={{ background: pattern.color }}/><strong>{pattern.name}</strong><small>{pattern.fabric}</small>
              <em>{draped === null ? (controls.lookupDraped ? '…' : '') : draped[pattern.id] ? t('fit.draped') : t('fit.notDraped')}</em></label></li>; })}
          {!shown.length && <li className="lineup-empty">{t('tabs.noMatch')}</li>}
        </ul></div>}
    </div>}
    <button type="button" className={`icon-button ${stretchMap ? 'active' : ''}`} aria-pressed={stretchMap} onClick={onStretchMap} title={t('fit.stretchTitle')} aria-label={t('fit.stretch')}><Ruler size={16}/></button>
    <button type="button" className="button secondary compact" onClick={controls.onClose}>{t('fit.back')}</button>
  </div>;
}
