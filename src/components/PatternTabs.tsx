// NEW (multi-pattern, PLAN-multi-pattern.md §5.2): the open patterns as tabs in the header, or one dropdown when they don't
// fit or more than 8 are open. The active tab is the pattern's name: double-click or F2 renames it. + opens another pattern.
import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import { ChevronDown, Plus, X } from 'lucide-react';
import { MAX_PATTERNS, TABS_AT_MOST, tabLayout } from '../project/workspace';
// NEW (i18n, M2): the tabs' own words in the page's language (tabs.*); the names of patterns and fabrics stay as stored.
import { t } from '../i18n/index';

export interface TabInfo { id: string; name: string; color: string; pieces: number; fabric: string }
/** Room kept beside the tabs for the + button, Side by side and the save status. */
const STRIP_OTHER_PX = 190;
const SideBySide = () => <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/><path d="M15 3v18"/></svg>;

export function PatternTabs({ tabs, activeId, onActivate, onClose, onRename, templates, onNew, onOpenFile, onImportAsNew, onDuplicate, onSideBySide, sideBySide, lockedReason, status }: {
  tabs: TabInfo[]; activeId: string;
  onActivate: (id: string) => void; onClose: (id: string) => void;
  /** Renames the active pattern (each keystroke, merged into one Undo step). */
  onRename: (name: string) => void;
  templates: Array<{ id: string; name: string }>;
  onNew: (templateId: string) => void; onOpenFile: () => void; onImportAsNew: () => void; onDuplicate: () => void;
  /** Opens or leaves Fit patterns; absent with one pattern open. */
  onSideBySide?: () => void; sideBySide?: boolean;
  /** Why switching is not possible now (a walk is being recorded), or null. */
  lockedReason: string | null;
  status: ReactNode;
}) {
  const hostRef = useRef<HTMLDivElement>(null), listRef = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(Number.POSITIVE_INFINITY), layoutRef = useRef<'tabs' | 'menu'>('tabs');
  const [menu, setMenu] = useState<'add' | 'list' | null>(null), [filter, setFilter] = useState(''), [editing, setEditing] = useState(false);
  const active = tabs.find((tab) => tab.id === activeId) ?? tabs[0], locked = !!lockedReason, full = tabs.length >= MAX_PATTERNS;
  useEffect(() => {
    const host = hostRef.current; if (!host) return;
    const measure = () => setRoom(host.clientWidth - STRIP_OTHER_PX);
    const observer = new ResizeObserver(measure); observer.observe(host); measure();
    return () => observer.disconnect();
  }, []);
  const layout = tabLayout(tabs.length, room, layoutRef.current); layoutRef.current = layout;
  useEffect(() => {
    if (!menu) return;
    const close = (event: PointerEvent) => { if (!hostRef.current?.contains(event.target as Node)) setMenu(null); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setMenu(null); };
    document.addEventListener('pointerdown', close); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', key); };
  }, [menu]);
  useEffect(() => { if (menu !== 'list') setFilter(''); }, [menu]);
  useEffect(() => { setEditing(false); }, [activeId]);
  const tip = (tab: TabInfo) => lockedReason && tab.id !== activeId ? t('tabs.tipLocked', { name: tab.name, count: tab.pieces, fabric: tab.fabric, reason: lockedReason })
    : t('tabs.tip', { name: tab.name, count: tab.pieces, fabric: tab.fabric });
  const choose = (id: string) => { setMenu(null); if (id !== activeId && !locked) onActivate(id); };
  const rename = (event: ReactKeyboardEvent) => { if (event.key === 'F2') { event.preventDefault(); setEditing(true); } };
  // ← → move between tabs; the focused tab is opened with Enter or Space, as any button.
  const arrows = (event: ReactKeyboardEvent) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    const buttons = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ?? []), at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault(); buttons[(at + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
  };
  const nameInput = <input className="tab-name-input" aria-label={t('tabs.patternName')} value={active.name} maxLength={100} autoFocus onFocus={(event) => event.target.select()}
    onChange={(event) => onRename(event.target.value)} onBlur={() => setEditing(false)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); (event.target as HTMLInputElement).blur(); } }}/>;
  const closeButton = (tab: TabInfo) => tabs.length > 1 && <button type="button" className="tab-close" aria-label={t('tabs.close', { name: tab.name })} title={locked ? lockedReason! : t('tabs.closeTitle', { name: tab.name })} disabled={locked} onClick={(event) => { event.stopPropagation(); setMenu(null); onClose(tab.id); }}><X size={12}/></button>;
  const shown = tabs.filter((tab) => tab.name.toLowerCase().includes(filter.trim().toLowerCase()));
  return <div className="pattern-tabs" ref={hostRef}>
    {layout === 'tabs' ? <div className="tab-list" role="tablist" aria-label={t('tabs.openPatterns')} ref={listRef} onKeyDown={arrows}>
      {tabs.map((tab) => { const selected = tab.id === active.id; return <div key={tab.id} className={`pattern-tab ${selected ? 'active' : ''}`}>
        {selected && editing ? nameInput : <button type="button" role="tab" aria-selected={selected} tabIndex={selected ? 0 : -1} className="tab-button" title={tip(tab)}
          aria-disabled={locked && !selected} onClick={() => choose(tab.id)} onDoubleClick={() => { if (selected) setEditing(true); }} onKeyDown={selected ? rename : undefined}>
          <span className="tab-dot" style={{ background: tab.color }}/><span className="tab-name">{tab.name}</span></button>}
        {closeButton(tab)}
      </div>; })}
    </div> : <div className="tab-menu">
      {editing ? nameInput : <button type="button" className="tab-menu-button" aria-haspopup="listbox" aria-expanded={menu === 'list'} title={t('tabs.tipRename', { tip: tip(active) })}
        onClick={() => setMenu(menu === 'list' ? null : 'list')} onDoubleClick={() => { setMenu(null); setEditing(true); }} onKeyDown={rename}>
        <span className="tab-dot" style={{ background: active.color }}/><span className="tab-name">{active.name}</span><ChevronDown size={13}/><small>{t('tabs.patternCount', { count: tabs.length })}</small></button>}
      {menu === 'list' && <div className="tab-popover tab-list-popover">
        {tabs.length > TABS_AT_MOST && <input type="search" className="tab-filter" aria-label={t('tabs.filter')} placeholder={t('tabs.filter')} value={filter} onChange={(event) => setFilter(event.target.value)} autoFocus/>}
        <ul role="listbox" aria-label={t('tabs.openPatterns')}>
          {shown.map((tab) => <li key={tab.id} role="option" aria-selected={tab.id === active.id} className={tab.id === active.id ? 'active' : ''}>
            <button type="button" className="tab-option" title={tip(tab)} disabled={locked && tab.id !== active.id} onClick={() => choose(tab.id)}>
              <span className="tab-dot" style={{ background: tab.color }}/><span className="tab-name">{tab.name}</span><small>{t('tabs.pieceCount', { count: tab.pieces })}</small></button>
            {closeButton(tab)}</li>)}
          {!shown.length && <li className="tab-empty">{t('tabs.noMatch')}</li>}
        </ul>
        <button type="button" className="button ghost compact tab-new" disabled={full} onClick={() => setMenu('add')}><Plus size={13}/>{t('tabs.newPattern')}</button>
      </div>}
    </div>}
    <div className="tab-add">
      <button type="button" className="icon-button" aria-label={t('tabs.openAnother')} title={full ? t('tabs.atMost', { max: MAX_PATTERNS }) : t('tabs.addTitle')} aria-haspopup="menu" aria-expanded={menu === 'add'} onClick={() => setMenu(menu === 'add' ? null : 'add')}><Plus size={15}/></button>
      {menu === 'add' && <div className="tab-popover tab-add-menu" role="menu" aria-label={t('tabs.openAnother')}>
        <span className="tab-menu-heading">{t('tabs.newPattern')}</span>
        {templates.map((template) => <button type="button" role="menuitem" key={template.id} disabled={full} onClick={() => { setMenu(null); onNew(template.id); }}>{template.name}</button>)}
        <hr/>
        <button type="button" role="menuitem" disabled={full} onClick={() => { setMenu(null); onOpenFile(); }}>{t('tabs.openFile')}</button>
        <button type="button" role="menuitem" disabled={full} onClick={() => { setMenu(null); onImportAsNew(); }}>{t('tabs.importAsNew')}</button>
        <button type="button" role="menuitem" disabled={full} onClick={() => { setMenu(null); onDuplicate(); }}>{t('tabs.duplicate')}</button>
      </div>}
    </div>
    {onSideBySide && <button type="button" className={`icon-button tab-side-by-side ${sideBySide ? 'active' : ''}`} aria-pressed={!!sideBySide} onClick={onSideBySide}
      title={sideBySide ? t('fit.back') : t('tabs.sideBySideTitle')} aria-label={t('tabs.sideBySide')}><SideBySide/></button>}
    {status}
  </div>;
}
