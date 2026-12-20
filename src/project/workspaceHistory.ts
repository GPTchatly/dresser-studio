// NEW (multi-pattern, PLAN-multi-pattern.md §5.1): one Undo history for all open patterns (D4). Each step remembers the
// tab that was shown before the edit and the one shown after it, so Undo and Redo first switch to the pattern they change.
import type { DresserWorkspace } from './workspace';

export interface WorkspaceStep {
  workspace: DresserWorkspace;
  /** The tab shown when this step is undone (the one active before the edit). */
  tabId: string;
  /** The tab shown when this step is redone (the one active after the edit). */
  redoTabId: string;
}
export interface WorkspaceHistory { past: WorkspaceStep[]; present: DresserWorkspace; future: WorkspaceStep[]; group: string; time: number }

export const HISTORY_STEPS = 50;
/** Edits of the same control within this time are one step. */
export const MERGE_MS = 900;

export const startHistory = (workspace: DresserWorkspace): WorkspaceHistory => ({ past: [], present: workspace, future: [], group: '', time: 0 });

/** Records an edit made with `tabId` active. Merge groups are per tab, so typing in two patterns never merges. */
export function pushEdit(history: WorkspaceHistory, next: DresserWorkspace, tabId: string, group = '', now = Date.now(), redoTabId = tabId): WorkspaceHistory {
  if (next === history.present) return history;
  const key = group ? `${tabId}:${group}` : '', coalesce = !!key && key === history.group && now - history.time < MERGE_MS;
  return { present: next, past: coalesce ? history.past : [...history.past.slice(-(HISTORY_STEPS - 1)), { workspace: history.present, tabId, redoTabId }], future: [], group: key, time: now };
}

/** The history after Undo, and the tab to show; null when there is nothing to undo. */
export function undoEdit(history: WorkspaceHistory): { history: WorkspaceHistory; tabId: string } | null {
  const last = history.past.at(-1); if (!last) return null;
  return { tabId: last.tabId, history: { past: history.past.slice(0, -1), present: last.workspace, future: [{ ...last, workspace: history.present }, ...history.future], group: '', time: 0 } };
}

/** The history after Redo, and the tab to show; null when there is nothing to redo. */
export function redoEdit(history: WorkspaceHistory): { history: WorkspaceHistory; tabId: string } | null {
  const first = history.future[0]; if (!first) return null;
  return { tabId: first.redoTabId, history: { past: [...history.past, { ...first, workspace: history.present }], present: first.workspace, future: history.future.slice(1), group: '', time: 0 } };
}

/** The tab to show: `wanted` if it is open, else `current` if it is, else the first. */
export function shownTab(workspace: DresserWorkspace, wanted: string, current: string): string {
  return workspace.tabs.some((tab) => tab.id === wanted) ? wanted : workspace.tabs.some((tab) => tab.id === current) ? current : workspace.tabs[0].id;
}
