// NEW (custom prints, PLAN-custom-prints.md): ready-made print designs and "My prints", the user's own saved
// designs. A design is an ordinary print (kind, colours, repeat, settings), so it can be edited after it is applied.
// My prints live in this browser (localStorage `dresser.prints.v1`); an image print keeps only its image id, the image
// itself stays in IndexedDB. Export / import moves the library between browsers as a JSON file with images inside.
import type { FabricPrint } from '../types/garment';
import { hasPrint, sanitizePrint } from './prints';

export interface PrintDesign { id: string; name: string; print: FabricPrint }

const design = (id: string, name: string, kind: FabricPrint['kind'], colors: string[], repeatMm: number, params: Record<string, number> = {}, angleDeg = 0): PrintDesign =>
  ({ id, name, print: { kind, colors, repeatMm, angleDeg, params } });

/** Built-in designs, in the order the library shows them. */
export const PRINT_DESIGNS: PrintDesign[] = [
  design('breton', 'Breton stripe', 'stripes', ['#f6f3ec', '#1f2f55'], 16, { ratio: 0.68 }, 90),
  design('pinstripe', 'Pinstripe', 'stripes', ['#2a2f3a', '#d9d6cf'], 12, { ratio: 0.92 }),
  design('awning', 'Awning stripe', 'stripes', ['#f6f1e4', '#3d7a6a'], 50, { ratio: 0.5 }),
  design('candy', 'Candy stripe', 'stripes', ['#ffffff', '#d64e6a', '#ffffff', '#f2a3b5'], 16, { ratio: 0.25 }),
  design('gingham-classic', 'Classic gingham', 'gingham', ['#f7f4ee', '#2f5aa8'], 8),
  design('gingham-picnic', 'Picnic gingham', 'gingham', ['#f7f4ee', '#c63b3b'], 25),
  design('black-watch', 'Black Watch', 'tartan', ['#0f1f3a', '#1d4a33', '#0b0f14', '#1d4a33'], 110, { sett: 0 }),
  design('buffalo', 'Buffalo check', 'tartan', ['#b8282e', '#b8282e', '#16181c', '#16181c'], 60, { sett: 1 }),
  design('royal-tartan', 'Royal tartan', 'tartan', ['#b52a32', '#1f3a7a', '#f2d24b', '#f4f1ea'], 120, { sett: 0 }),
  design('pin-dots', 'Pin dots', 'polka', ['#1f2d40', '#f4f1ea'], 8, { dot: 0.18, halfDrop: 1 }),
  design('coin-dots', 'Coin dots', 'polka', ['#f4ead8', '#b03a48'], 40, { dot: 0.42, halfDrop: 1 }),
  design('houndstooth', 'Houndstooth', 'houndstooth', ['#f4f1ea', '#22252a'], 10),
  design('dogtooth', 'Dogtooth', 'houndstooth', ['#e9e1cf', '#5b3a29'], 28),
  design('ditsy', 'Ditsy floral', 'floral', ['#24324a', '#f0b6c3', '#f6e3a1', '#7fa384'], 45, { density: 0.9, seed: 11 }),
  design('rose-garden', 'Rose garden', 'floral', ['#f7f0e6', '#c4566e', '#f2c14e', '#4f7d5c'], 120, { density: 0.5, seed: 7 }),
  design('chevron', 'Chevron', 'chevron', ['#f4f1ea', '#2f4a6d'], 40, { depth: 0.25, ratio: 0.5 }),
  design('argyle', 'Argyle', 'argyle', ['#e9e2d0', '#7a2e3b', '#2f4a6d'], 60, { line: 0.05 }),
  design('windowpane', 'Windowpane', 'windowpane', ['#cfc8b8', '#5a3b2e'], 70, { line: 0.03 }),
  design('herringbone', 'Herringbone', 'herringbone', ['#e3ddcf', '#3f3c37'], 22, { broken: 1 }),
  design('leopard', 'Leopard', 'animal', ['#d8a65a', '#2b1d12', '#9c6a2f'], 120, { density: 0.35, seed: 3 }),
  design('stars', 'Stars', 'motif', ['#1f2d4f', '#f2d24b', '#f2d24b'], 60, { shape: 3, layout: 3, size: 0.8, turn: 0, outline: 0, alt: 0, seed: 4 }),
  design('hearts', 'Hearts', 'motif', ['#fbe9ee', '#d23a5e', '#7a1f36'], 24, { shape: 4, layout: 2, size: 0.62, turn: 0, outline: 0, alt: 0, seed: 1 }),
  design('diamonds', 'Diamonds', 'motif', ['#20302a', '#c9a24a', '#e8dcb0'], 20, { shape: 2, layout: 1, size: 0.7, turn: 0, outline: 0.3, alt: 0, seed: 1 }),
  design('daisies', 'Daisies', 'motif', ['#9cc3d9', '#ffffff', '#f2c14e'], 80, { shape: 8, layout: 3, size: 0.9, turn: 0, outline: 0, alt: 0, seed: 9 }),
];

// ---- My prints ----

export const LIBRARY_KEY = 'dresser.prints.v1';
export const MAX_SAVED_PRINTS = 60;
export const LIBRARY_FORMAT = 'dresser-prints';
export interface SavedPrint extends PrintDesign { savedAt: number }

/** Validated saved prints: malformed entries are dropped, names trimmed, ids made unique, at most 60 kept. */
export function sanitizeLibrary(value: unknown): SavedPrint[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>(), out: SavedPrint[] = [];
  for (const item of value) {
    if (out.length >= MAX_SAVED_PRINTS) break;
    if (typeof item !== 'object' || item === null) continue;
    const data = item as Record<string, unknown>, raw = data.print as Record<string, unknown> | undefined;
    const ground = raw && Array.isArray(raw.colors) && typeof raw.colors[0] === 'string' && /^#[0-9a-f]{6}$/i.test(raw.colors[0]) ? raw.colors[0] : '#f4f1ea';
    const print = sanitizePrint(raw, ground); if (!hasPrint(print)) continue;
    let id = typeof data.id === 'string' && /^[a-z0-9-]{1,40}$/.test(data.id) ? data.id : newPrintId();
    while (seen.has(id)) id = newPrintId();
    seen.add(id);
    const name = (typeof data.name === 'string' ? data.name.trim() : '').slice(0, 40) || 'My print';
    out.push({ id, name, print, savedAt: typeof data.savedAt === 'number' && Number.isFinite(data.savedAt) ? data.savedAt : 0 });
  }
  return out;
}

let counter = 0;
export function newPrintId(): string { return `p-${Date.now().toString(36)}-${(counter++).toString(36)}`; }

/** A copy of the print with the given name added at the front of the library (the oldest beyond 60 drop off). */
export function addToLibrary(library: SavedPrint[], name: string, print: FabricPrint, now = Date.now()): SavedPrint[] {
  const entry: SavedPrint = { id: newPrintId(), name: name.trim().slice(0, 40) || 'My print', print: structuredClone(print), savedAt: now };
  return [entry, ...library].slice(0, MAX_SAVED_PRINTS);
}

/** Imported prints join the library unless the same design is already there; the library's own entries come first. */
export function mergeLibrary(library: SavedPrint[], incoming: SavedPrint[]): { library: SavedPrint[]; added: number } {
  const keys = new Set(library.map((entry) => designKey(entry.print))), ids = new Set(library.map((entry) => entry.id));
  const merged = library.slice(); let added = 0;
  for (const entry of incoming) {
    if (merged.length >= MAX_SAVED_PRINTS) break;
    const key = designKey(entry.print); if (keys.has(key)) continue;
    keys.add(key); merged.push(ids.has(entry.id) ? { ...entry, id: newPrintId() } : entry); ids.add(entry.id); added++;
  }
  return { library: merged, added };
}

/** Everything that makes two designs look the same (kind, colours, repeat, angle, settings, image). */
export function designKey(print: FabricPrint): string {
  return JSON.stringify([print.kind, print.colors, print.repeatMm, print.angleDeg, Object.entries(print.params).sort(([a], [b]) => a.localeCompare(b)), print.image?.id ?? null]);
}

/** Image ids the library refers to (for export). */
export function libraryImageIds(library: SavedPrint[]): string[] {
  return [...new Set(library.flatMap((entry) => entry.print.kind === 'image' && entry.print.image ? [entry.print.image.id] : []))];
}

/** The prints of an exported library file, validated; an unknown file gives an empty list. */
export function readLibraryFile(data: unknown): SavedPrint[] {
  if (typeof data !== 'object' || data === null) return [];
  const file = data as Record<string, unknown>;
  return file.format === LIBRARY_FORMAT ? sanitizeLibrary(file.prints) : [];
}

export function loadLibrary(storage: Pick<Storage, 'getItem'> | null = globalThis.localStorage ?? null): SavedPrint[] {
  try { return sanitizeLibrary(JSON.parse(storage?.getItem(LIBRARY_KEY) ?? '[]')); } catch { return []; }
}
/** Stores the library; false when the browser refused (storage full or blocked). */
export function storeLibrary(library: SavedPrint[], storage: Pick<Storage, 'setItem'> | null = globalThis.localStorage ?? null): boolean {
  try { storage?.setItem(LIBRARY_KEY, JSON.stringify(library)); return !!storage; } catch { return false; }
}
