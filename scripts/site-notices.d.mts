// Types for vite.config.ts, which publishes the licences page and the privacy note with site-notices.mjs.
export const LICENCES_PAGE: string;
export const PRIVACY_PAGE: string;
export const LICENCES_DIR: string;
export const COMPONENTS: readonly { name: string; version: string | null; licence: string; source: string; texts: readonly (readonly string[])[] }[];
export const WEIGHTS_NOTE: string;
export const WEIGHTS_SOURCE: string;
export function licenceText(root: string, from: string, until?: string): Buffer;
export function licencesPage(root: string): string;
export function privacyPage(snapshotUrl: string | null): string;
export function buildSnapshotUrl(root: string, env?: Record<string, string | undefined>): string | null;
export function noticeFiles(root: string, snapshotUrl: string | null): [string, Buffer][];
