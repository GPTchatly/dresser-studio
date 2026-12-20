// Types for vite.config.ts, which writes the service worker with release-files.mjs.
export interface ReleaseResult {
  names: string[]; sizes: Map<string, number>; closed: Set<string>; pages: Map<string, Set<string>>;
  groups: Record<'editor' | 'fitting' | 'pdf' | 'examples' | 'ondemand', Set<string>> & Record<`lang-${string}`, Set<string>>;
  entryFile: string | null; failures: string[];
}
export const SAVED_GROUPS: readonly string[];
export const APP_MODULE: string;
export function glob(pattern: string): RegExp;
export function releaseFiles(input: { dist: string; manifest: Record<string, unknown>; budgets: unknown }): ReleaseResult;
export function releaseId(dist: string, names: readonly string[], headers?: string): string;
export function siteHeaders(root: string): string;
export function workerFileList(result: ReleaseResult): Record<string, [string, number]>;
export function writeServiceWorker(input: { dist: string; manifest: Record<string, unknown>; budgets: unknown; template: string; headers?: string }): { release: string; result: ReleaseResult };
export function renderServiceWorker(template: string, release: { release: string; entry: string; files: Record<string, [string, number]> }): string;
export function readServiceWorker(text: string): { release: string; entry: string; files: Record<string, [string, number]> } | null;
