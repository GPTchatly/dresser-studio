// NEW (multi-pattern, PLAN-multi-pattern.md §4, §6): several patterns open at once on one avatar.
// - The avatar (body, size, Custom body, pose, appearance) belongs to the workspace and is shared by every pattern (D1).
// - A pattern is a project without the avatar fields; fabric and simulation settings stay with it (D2).
// - The app keeps editing one DresserProject: the active pattern composed with the avatar. An edit is split back
//   into the workspace, keeping the same object for every part that did not change, so undo steps share untouched
//   patterns and autosave writes only the patterns that changed.
import { AUTOSAVE_KEY, parseProject } from './project';
import type { DresserProject } from './project';

/** The person every open pattern is fitted on. */
export interface AvatarSettings { body: DresserProject['body']; pose: DresserProject['pose']; appearance: DresserProject['appearance']; customBody?: DresserProject['customBody'] }
/** One pattern: a DresserProject without the avatar fields. */
export type PatternDocument = Omit<DresserProject, 'body' | 'pose' | 'appearance' | 'customBody'>;
export interface PatternTab { id: string; doc: PatternDocument }
/** The open patterns, in tab order, and the avatar they share. */
export interface DresserWorkspace { avatar: AvatarSettings; tabs: PatternTab[] }

/** At most this many patterns are open at once (D5). */
export const MAX_PATTERNS = 24;
/** Above this many open patterns, the tabs become one dropdown (D5). */
export const TABS_AT_MOST = 8;
/** The narrowest a tab gets, the + button beside the tabs, and the room the tabs need to come back after a dropdown. */
export const TAB_MIN_PX = 88, TAB_ADD_PX = 40, TAB_HYSTERESIS_PX = 24;

const AVATAR_FIELDS = ['body', 'pose', 'appearance', 'customBody'] as const;
const newId = (): string => globalThis.crypto.randomUUID();

export function splitProject(project: DresserProject): { avatar: AvatarSettings; doc: PatternDocument } {
  const { body, pose, appearance, customBody, ...doc } = project;
  return { avatar: { body, pose, appearance, ...(customBody ? { customBody } : {}) }, doc };
}

export function findTab(workspace: DresserWorkspace, tabId: string): PatternTab {
  return workspace.tabs.find((tab) => tab.id === tabId) ?? workspace.tabs[0];
}

/** The pattern of this tab on the workspace avatar, in exactly the shape (and key order) of a saved project. */
export function composeDocument(avatar: AvatarSettings, doc: PatternDocument): DresserProject {
  const { schema, version, name, templateId, pieces, seamLinks, fabric, simulation, ...rest } = doc;
  return { schema, version, name, templateId, pieces, seamLinks, fabric, body: avatar.body, pose: avatar.pose, simulation, appearance: avatar.appearance,
    ...(avatar.customBody ? { customBody: avatar.customBody } : {}), ...rest };
}
export const composeProject = (workspace: DresserWorkspace, tabId: string): DresserProject => composeDocument(workspace.avatar, findTab(workspace, tabId).doc);

/** The workspace after the active pattern became `next`. Unchanged parts keep their objects; other tabs always do. */
export function applyProjectEdit(workspace: DresserWorkspace, tabId: string, next: DresserProject): DresserWorkspace {
  const tab = findTab(workspace, tabId), { avatar } = workspace;
  const avatarChanged = AVATAR_FIELDS.some((field) => next[field] !== avatar[field]);
  const docKeys = new Set([...Object.keys(tab.doc), ...Object.keys(next)].filter((key) => !(AVATAR_FIELDS as readonly string[]).includes(key)));
  const docChanged = [...docKeys].some((key) => (next as unknown as Record<string, unknown>)[key] !== (tab.doc as unknown as Record<string, unknown>)[key]);
  if (!avatarChanged && !docChanged) return workspace;
  const parts = splitProject(next);
  return { avatar: avatarChanged ? parts.avatar : avatar, tabs: docChanged ? workspace.tabs.map((item) => item === tab ? { id: tab.id, doc: parts.doc } : item) : workspace.tabs };
}

/** Replaces one tab's document without touching the avatar (pieces arranged for the avatar when a tab is opened). */
export function replaceTabDocument(workspace: DresserWorkspace, tabId: string, doc: PatternDocument): DresserWorkspace {
  return { ...workspace, tabs: workspace.tabs.map((tab) => tab.id === tabId ? { id: tab.id, doc } : tab) };
}

/** Opens a pattern in a new tab after `afterId` (at the end without it). */
export function addTab(workspace: DresserWorkspace, doc: PatternDocument, afterId?: string, id: string = newId()): { workspace: DresserWorkspace; id: string } {
  if (workspace.tabs.length >= MAX_PATTERNS) throw new Error(`At most ${MAX_PATTERNS} patterns can be open at once. Close one first.`);
  const at = afterId ? workspace.tabs.findIndex((tab) => tab.id === afterId) : -1;
  const tabs = [...workspace.tabs];
  tabs.splice(at < 0 ? tabs.length : at + 1, 0, { id, doc });
  return { workspace: { ...workspace, tabs }, id };
}

/** Closes a tab. The last open pattern cannot be closed. Returns the tab to show next (the right neighbour, else the left). */
export function closeTab(workspace: DresserWorkspace, tabId: string): { workspace: DresserWorkspace; next: string } {
  const at = workspace.tabs.findIndex((tab) => tab.id === tabId);
  if (at < 0) throw new Error('This pattern is not open.');
  if (workspace.tabs.length === 1) throw new Error('The last open pattern cannot be closed.');
  const tabs = workspace.tabs.filter((tab) => tab.id !== tabId);
  return { workspace: { ...workspace, tabs }, next: (tabs[at] ?? tabs[at - 1]).id };
}

/** A copy of a pattern in a new tab beside it. Piece and seam ids stay: they only need to be unique within one pattern. */
export function duplicateTab(workspace: DresserWorkspace, tabId: string, id: string = newId()): { workspace: DresserWorkspace; id: string } {
  const source = findTab(workspace, tabId).doc;
  return addTab(workspace, { ...structuredClone(source), name: `${source.name} copy`.slice(0, 100) }, tabId, id);
}

/** The tab next to `tabId` in `direction`, wrapping round. */
export function neighbourTab(workspace: DresserWorkspace, tabId: string, direction: 1 | -1): string {
  const count = workspace.tabs.length, at = Math.max(0, workspace.tabs.findIndex((tab) => tab.id === tabId));
  return workspace.tabs[(at + direction + count) % count].id;
}

/** Tabs, or one dropdown, for this many patterns in this much room. `previous` keeps the dropdown until the tabs fit with room to spare. */
export function tabLayout(count: number, availablePx: number, previous: 'tabs' | 'menu' = 'tabs'): 'tabs' | 'menu' {
  if (count > TABS_AT_MOST) return 'menu';
  const needed = count * TAB_MIN_PX + TAB_ADD_PX;
  return needed + (previous === 'menu' ? TAB_HYSTERESIS_PX : 0) > availablePx ? 'menu' : 'tabs';
}

/**
 * The patterns in the lineup (PLAN §7.1), in tab order: the user's last choice among the open tabs; without one,
 * the active pattern and the next ones in tab order (then the ones before it), up to `max`.
 */
export function lineupPatterns(order: string[], chosen: string[] | null, activeId: string, max: number): string[] {
  const kept = chosen ? order.filter((id) => chosen.includes(id)).slice(0, max) : [];
  if (kept.length) return kept;
  const at = Math.max(0, order.indexOf(activeId)), picked = new Set(order.slice(at, at + max));
  for (let index = at - 1; index >= 0 && picked.size < max; index--) picked.add(order[index]);
  return order.filter((id) => picked.has(id));
}

// --- Storage (PLAN §6). The store is passed in, so tests use a Map. -------------------------------------------------

export const WORKSPACE_KEY = 'dresser.workspace.v1';
export const PATTERN_KEY_PREFIX = `${WORKSPACE_KEY}.pattern.`;
export const patternKey = (tabId: string): string => `${PATTERN_KEY_PREFIX}${tabId}`;
type ReadStore = Pick<Storage, 'getItem'> & Partial<Pick<Storage, 'key' | 'length'>>;
type WriteStore = Pick<Storage, 'setItem' | 'removeItem'>;
/** ONLINE (bound 5): `held`: stored patterns that could not be opened and are not yet set aside (see setAsidePatterns). */
interface StoredIndex { schema: 'dresser-workspace'; version: 1; avatar: AvatarSettings; order: string[]; active: string; held?: string[] }
const validId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value);

/**
 * ONLINE (opened-file bound 5): a stored pattern that fails to open (a budget of the opened-file
 * bounds, or damage) is set aside under its own key instead of being dropped with the next save. It stays
 * there, as stored, until it is downloaded or discarded, and the rest of the workspace opens as usual.
 */
export const SET_ASIDE_PREFIX = 'dresser.setAside.v1.';
/** The id that stands for the single-project autosave of earlier builds in `failed` and `held`. Tab ids are UUIDs. */
export const HELD_AUTOSAVE = 'autosave';
export interface SetAsidePattern { key: string; name: string; reason: string; source: string }
export interface FailedPattern { id: string; name: string; reason: string; source: string }

export interface LoadedWorkspace {
  workspace: DresserWorkspace; activeId: string;
  /** Where it came from: the workspace keys, the single-project autosave of earlier builds, or a new project. */
  source: 'workspace' | 'autosave' | 'new';
  /** Names of stored patterns that could not be opened. */
  skipped: string[];
  /** ONLINE (bound 5): the stored text of each pattern that could not be opened, for setAsidePatterns. */
  failed: FailedPattern[];
  /**
   * ONLINE (bound 5): patterns that could not be opened and could not be set aside (the storage is full). Each keeps
   * its own key, and the autosave (HELD_AUTOSAVE) is not written over; the index lists them, so every start-up tries
   * again until a copy is stored. setAsidePatterns adds to it.
   */
  held: string[];
  /** Pattern documents as stored, so they are not written again unchanged; stale keys map to null and are removed on the next write. */
  written: Map<string, PatternDocument | null>;
}

/** Reads the workspace: the workspace keys, else the v2 autosave as the only pattern (read, never changed), else `fallback()`. */
export function loadWorkspace(store: ReadStore | null, fallback: () => DresserProject): LoadedWorkspace {
  const skipped: string[] = [], failed: FailedPattern[] = [], held: string[] = [], written = new Map<string, PatternDocument | null>();
  const reasonOf = (error: unknown) => error instanceof Error ? error.message.slice(0, 400) : 'It could not be read.';
  const read = (key: string): string | null => { try { return store?.getItem(key) ?? null; } catch { return null; } };
  // ONLINE (bound 5): the autosave of earlier builds is read, never changed; when it cannot be opened, it is set aside.
  const readAutosave = (): DresserProject | null => {
    const saved = read(AUTOSAVE_KEY);
    try { return saved ? parseProject(saved) : null; }
    catch (error: unknown) {
      if (saved) failed.push({ id: HELD_AUTOSAVE, name: nameIn(saved) ?? 'The autosaved pattern', reason: reasonOf(error), source: saved });
      return null;
    }
  };
  try {
    const index: unknown = JSON.parse(read(WORKSPACE_KEY) ?? 'null');
    const data = typeof index === 'object' && index !== null ? index as Partial<StoredIndex> : null;
    if (data?.schema === 'dresser-workspace' && data.version === 1 && Array.isArray(data.order)) {
      let avatar: AvatarSettings | null = null;
      const tabs: PatternTab[] = [];
      const open = (id: string) => {
        const source = read(patternKey(id));
        let name = 'A pattern';
        try {
          const doc: unknown = JSON.parse(source ?? 'null');
          if (typeof doc === 'object' && doc !== null && typeof (doc as { name?: unknown }).name === 'string') name = (doc as { name: string }).name;
          // parseProject checks a stored pattern exactly as it checks a file: pieces, seams, darts, holes, prints and the avatar.
          const project = parseProject(JSON.stringify({ ...(doc as object), ...(data.avatar ?? {}) }));
          const parts = splitProject(project);
          avatar ??= parts.avatar;
          tabs.push({ id, doc: parts.doc }); written.set(id, parts.doc);
        } catch (error: unknown) { skipped.push(name); if (source) failed.push({ id, name, reason: reasonOf(error), source }); }
      };
      for (const id of new Set(data.order.filter(validId))) { open(id); if (tabs.length >= MAX_PATTERNS) break; }
      // ONLINE (bound 5): patterns held at an earlier start-up are tried again: opened if they now open and there is
      // room, else set aside (setAsidePatterns), else held once more.
      const earlier = Array.isArray(data.held) ? [...new Set(data.held.filter(validId))] : [];
      for (const id of earlier) {
        if (id === HELD_AUTOSAVE || written.has(id) || failed.some((item) => item.id === id)) continue;
        if (tabs.length < MAX_PATTERNS) open(id);
        else if (read(patternKey(id)) !== null) held.push(id);
      }
      if (avatar && tabs.length) {
        if (earlier.includes(HELD_AUTOSAVE)) {
          const project = readAutosave();
          if (project && tabs.length < MAX_PATTERNS) { const id = newId(); tabs.push({ id, doc: splitProject(project).doc }); }
          else if (project) held.push(HELD_AUTOSAVE);
        }
        // Pattern keys that the index does not list (a tab closed just before the page closed) go on the next write.
        // A pattern that could not be opened keeps its key until setAsidePatterns has stored a copy of it.
        const count = typeof store?.length === 'number' ? store.length : 0;
        for (let at = 0; at < count; at++) {
          const key = store?.key?.(at), id = key?.startsWith(PATTERN_KEY_PREFIX) ? key.slice(PATTERN_KEY_PREFIX.length) : null;
          if (id !== null && !written.has(id) && !held.includes(id) && !failed.some((item) => item.id === id)) written.set(id, null);
        }
        const activeId = tabs.some((tab) => tab.id === data.active) ? data.active as string : tabs[0].id;
        return { workspace: { avatar, tabs }, activeId, source: 'workspace', skipped, failed, held, written };
      }
    }
  } catch { /* an unreadable index falls back to the autosave */ }
  const project = readAutosave();
  const parts = splitProject(project ?? fallback()), id = newId();
  return { workspace: { avatar: parts.avatar, tabs: [{ id, doc: parts.doc }] }, activeId: id, source: project ? 'autosave' : 'new', skipped, failed, held, written };
}

function nameIn(source: string): string | null {
  try { const value: unknown = JSON.parse(source); const name = typeof value === 'object' && value !== null ? (value as { name?: unknown }).name : null; return typeof name === 'string' && name.trim() ? name.trim().slice(0, 80) : null; }
  catch { return null; }
}

/** A 53-bit hash of a text (cyrb53), naming its set-aside copy. */
function textHash(text: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let at = 0; at < text.length; at++) { const code = text.charCodeAt(at); h1 = Math.imul(h1 ^ code, 2654435761); h2 = Math.imul(h2 ^ code, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
/** Where a pattern's set-aside copy is stored: one key per pattern and stored text, so a newer text never meets an older copy. */
export const setAsideKey = (item: Pick<FailedPattern, 'id' | 'source'>): string => `${SET_ASIDE_PREFIX}${item.id}.${textHash(item.source)}`;

/**
 * ONLINE (bound 5): copies each pattern that could not be opened to its set-aside key. Once the copy is stored, the
 * pattern's own key goes with the next save (`written`). A pattern whose copy cannot be stored (the storage is full)
 * is held: it keeps its own key, the index lists it and the next start-up tries again (`held`); a held autosave is
 * not written over. Returns every set-aside pattern in the store, this session's and earlier ones.
 */
export function setAsidePatterns(store: Pick<Storage, 'getItem' | 'setItem'> & Partial<Pick<Storage, 'key' | 'length'>>, loaded: Pick<LoadedWorkspace, 'failed' | 'written' | 'held'>): SetAsidePattern[] {
  for (const item of loaded.failed) {
    const key = setAsideKey(item);
    try {
      const existing = store.getItem(key);
      if (existing === null) store.setItem(key, JSON.stringify({ name: item.name, reason: item.reason, source: item.source }));
      else if ((JSON.parse(existing) as { source?: unknown }).source !== item.source) throw new Error('Another text holds this key.');
      if (item.id !== HELD_AUTOSAVE) loaded.written.set(item.id, null);
      // Called twice (React runs state initializers twice in development): a later success ends an earlier hold.
      if (loaded.held.includes(item.id)) loaded.held.splice(loaded.held.indexOf(item.id), 1);
    } catch { if (!loaded.held.includes(item.id)) loaded.held.push(item.id); }
  }
  return listSetAside(store);
}

/** ONLINE (bound 5): the start-up notice for stored patterns that could not be opened, saying where each one is now. */
export function notOpenedNote(loaded: Pick<LoadedWorkspace, 'skipped' | 'failed' | 'held' | 'source'>): string | null {
  const names = [...loaded.skipped, ...loaded.failed.filter((item) => item.id === HELD_AUTOSAVE).map((item) => item.name)];
  if (!names.length) return null;
  const quoted = (list: string[]) => list.map((name) => `“${name}”`).join(', ');
  const kept = loaded.failed.filter((item) => loaded.held.includes(item.id)).map((item) => item.name);
  const aside = loaded.failed.length - kept.length;
  let note = names.length === 1 ? `${quoted(names)} could not be opened.` : `${names.length} stored patterns could not be opened (${quoted(names)}).`;
  if (aside) note += aside === names.length ? ` ${names.length === 1 ? 'It is' : 'They are'} set aside below, to download or discard.` : ` ${aside} of them ${aside === 1 ? 'is' : 'are'} set aside below, to download or discard.`;
  if (kept.length) note += ` This browser's storage is too full to set aside ${quoted(kept)}, so ${kept.length === 1 ? 'it stays' : 'they stay'} stored as ${kept.length === 1 ? 'it was' : 'they were'} and ${kept.length === 1 ? 'is' : 'are'} tried again at the next start-up.`;
  return `${note} ${loaded.source === 'workspace' ? 'The other patterns are open.' : 'A new pattern is open.'}`;
}
export function listSetAside(store: Pick<Storage, 'getItem'> & Partial<Pick<Storage, 'key' | 'length'>>): SetAsidePattern[] {
  const out: SetAsidePattern[] = [];
  const count = typeof store.length === 'number' ? store.length : 0;
  for (let at = 0; at < count; at++) {
    const key = store.key?.(at);
    if (!key?.startsWith(SET_ASIDE_PREFIX)) continue;
    try {
      const value: unknown = JSON.parse(store.getItem(key) ?? 'null');
      const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
      if (typeof record.source !== 'string') continue;
      out.push({ key, name: typeof record.name === 'string' ? record.name.slice(0, 80) : 'A pattern', reason: typeof record.reason === 'string' ? record.reason.slice(0, 400) : '', source: record.source });
    } catch { /* not ours to read */ }
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}
export function discardSetAside(store: Pick<Storage, 'removeItem'>, key: string): void {
  if (key.startsWith(SET_ASIDE_PREFIX)) { try { store.removeItem(key); } catch { /* already gone */ } }
}

/**
 * Writes the patterns whose document changed since the last write, then the index, then removes closed patterns.
 * Returns the name of a pattern that could not be stored (the browser storage is full), or null when all is stored.
 */
export function saveWorkspace(store: WriteStore, workspace: DresserWorkspace, activeId: string, written: Map<string, PatternDocument | null>, held: readonly string[] = []): { ok: true } | { ok: false; failed: string } {
  for (const tab of workspace.tabs) {
    if (written.get(tab.id) === tab.doc) continue;
    try { store.setItem(patternKey(tab.id), JSON.stringify(tab.doc)); written.set(tab.id, tab.doc); }
    catch { return { ok: false, failed: tab.doc.name }; }
  }
  const index: StoredIndex = { schema: 'dresser-workspace', version: 1, avatar: workspace.avatar, order: workspace.tabs.map((tab) => tab.id), active: activeId,
    ...(held.length ? { held: [...held] } : {}) };
  try { store.setItem(WORKSPACE_KEY, JSON.stringify(index)); } catch { return { ok: false, failed: 'the list of open patterns' }; }
  for (const id of [...written.keys()]) {
    if (workspace.tabs.some((tab) => tab.id === id)) continue;
    try { store.removeItem(patternKey(id)); written.delete(id); } catch { /* removed on a later write */ }
  }
  return { ok: true };
}
