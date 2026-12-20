// NEW (prints §5.5): your own print image. Local only: nothing leaves the PC. Images are kept in IndexedDB
// (`dresser-assets`, keyed by SHA-256) so the autosave holds only the id; a saved project carries them as data URLs.
import type { FabricPrint, PrintImage } from '../types/garment';
import { PRINT_TILE_SIZE, createPrintCanvas, printTileKey } from './prints';
import { checkImage, decodeScaled } from './imageHeader';

const DATABASE = 'dresser-assets', STORE = 'images';
export const MAX_IMAGE_PX = 2048;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
interface StoredImage extends PrintImage { blob: Blob }
export interface EmbeddedImage { id: string; name: string; widthPx: number; heightPx: number; dataUrl: string }

let database: Promise<IDBDatabase> | null = null;
/** Fires `change` when an image is stored or restored, so views redraw a print whose image just arrived. */
export const printImageEvents = new EventTarget();
function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('This browser cannot store print images.'));
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'id' }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { database = null; reject(request.error ?? new Error('The image store could not be opened.')); };
  });
  return database;
}
async function transact<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = run(db.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
  });
}

async function sha256(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * ONLINE (Stage 6 review, F7): decoded images, the most recently used last. Each can be 2048 × 2048 pixels (16 MB),
 * so only this many are kept; one dropped is not closed (a tile may still be drawing it) and is decoded again if needed.
 */
export const MAX_DECODED_IMAGES = 6;
const bitmaps = new Map<string, Promise<ImageBitmap | null>>();

/** Downscales a local PNG, JPEG or WebP to at most 2048 px, stores it, and returns its reference. */
export async function storePrintImage(file: File): Promise<PrintImage> {
  if (!IMAGE_TYPES.includes(file.type)) throw new Error('Choose a PNG, JPEG or WebP image.');
  // ONLINE (bound 1): size and header first; the decoder then works at no more than 2048 px.
  const header = await checkImage(file, `“${file.name.slice(0, 60)}”`);
  const source = await decodeScaled(file, header, MAX_IMAGE_PX);
  const width = source.width, height = source.height;
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('The browser could not read this image.');
  ctx.imageSmoothingQuality = 'high'; ctx.drawImage(source, 0, 0, width, height); source.close();
  const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) => result ? resolve(result) : reject(new Error('The image could not be encoded.')), type, 0.9));
  const image: PrintImage = { id: await sha256(blob), name: file.name.slice(0, 120) || 'image', widthPx: width, heightPx: height };
  await transact('readwrite', (store) => store.put({ ...image, blob } satisfies StoredImage));
  bitmaps.delete(image.id); tiles.clear(); printImageEvents.dispatchEvent(new Event('change'));
  return image;
}

/** The decoded image, or null when this browser no longer has it (the print then shows its ground colour). */
export function loadPrintImage(id: string): Promise<ImageBitmap | null> {
  let pending = bitmaps.get(id);
  if (pending) { bitmaps.delete(id); bitmaps.set(id, pending); } // ONLINE (F7): now the most recently used
  else {
    // ONLINE (bound 1): a stored image is checked and decoded at no more than 2048 px, whatever it states.
    const loading = transact<StoredImage | undefined>('readonly', (store) => store.get(id))
      .then(async (stored) => stored ? decodeScaled(stored.blob, await checkImage(stored.blob), MAX_IMAGE_PX) : null).catch(() => null);
    pending = loading;
    bitmaps.set(id, loading);
    if (bitmaps.size > MAX_DECODED_IMAGES) bitmaps.delete(bitmaps.keys().next().value!);
    void loading.then((bitmap) => { if (!bitmap && bitmaps.get(id) === loading) bitmaps.delete(id); });
  }
  return pending;
}

/** For "Save project": the stored images as data URLs. Missing ones are left out. */
export async function embedPrintImages(ids: string[]): Promise<EmbeddedImage[]> {
  const out: EmbeddedImage[] = [];
  for (const id of new Set(ids)) {
    const stored = await transact<StoredImage | undefined>('readonly', (store) => store.get(id)).catch(() => undefined);
    if (!stored) continue;
    const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = () => reject(reader.error); reader.readAsDataURL(stored.blob); });
    out.push({ id, name: stored.name, widthPx: stored.widthPx, heightPx: stored.heightPx, dataUrl });
  }
  return out;
}

/** The `assets.images` block of a project file, validated; anything malformed is dropped. */
export function readEmbeddedImages(data: unknown): EmbeddedImage[] {
  const assets = typeof data === 'object' && data !== null ? (data as Record<string, unknown>).assets : null;
  const images = typeof assets === 'object' && assets !== null ? (assets as Record<string, unknown>).images : null;
  if (!Array.isArray(images)) return [];
  return images.slice(0, 16).flatMap((item): EmbeddedImage[] => {
    if (typeof item !== 'object' || item === null) return [];
    const { id, name, widthPx, heightPx, dataUrl } = item as Record<string, unknown>;
    if (typeof id !== 'string' || !/^[0-9a-f]{64}$/.test(id) || typeof dataUrl !== 'string' || !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) return [];
    if (typeof widthPx !== 'number' || typeof heightPx !== 'number' || !(widthPx >= 1 && widthPx <= 8192 && heightPx >= 1 && heightPx <= 8192)) return [];
    return [{ id, name: typeof name === 'string' ? name.slice(0, 120) : 'image', widthPx, heightPx, dataUrl }];
  });
}

/**
 * "Open project": move embedded images back into the store, keyed by their own content hash.
 * ONLINE (bound 1): each image's bytes and header are checked first; an image over a limit is not stored,
 * and `refused` says why, one message per image.
 */
export async function restoreEmbeddedImages(images: EmbeddedImage[]): Promise<{ restored: number; refused: string[] }> {
  let restored = 0;
  const refused: string[] = [];
  for (const image of images) {
    const blob = await (await fetch(image.dataUrl)).blob();
    let header;
    try { header = await checkImage(blob, `The embedded image “${image.name.slice(0, 60)}”`); }
    catch (error: unknown) { refused.push(error instanceof Error ? error.message : 'An embedded image could not be read.'); continue; }
    if (await sha256(blob) !== image.id) continue;
    await transact('readwrite', (store) => store.put({ id: image.id, name: image.name, widthPx: header.width, heightPx: header.height, blob } satisfies StoredImage));
    bitmaps.delete(image.id); tiles.clear(); restored++;
  }
  if (restored) printImageEvents.dispatchEvent(new Event('change'));
  return { restored, refused };
}

const tiles = new Map<string, Promise<{ canvas: HTMLCanvasElement; missingImage: boolean }>>();
/**
 * The print's tile canvas at `size`², shared by the 3D view, the pattern table and the exports. Your own
 * image is loaded from the store first; if this browser no longer has it, the tile is the plain ground.
 */
export function getPrintTile(print: FabricPrint, size = PRINT_TILE_SIZE): Promise<{ canvas: HTMLCanvasElement; missingImage: boolean }> {
  const key = `${size}:${printTileKey(print)}`;
  let pending = tiles.get(key);
  if (!pending) {
    pending = (async () => {
      const image = print.kind === 'image' && print.image ? await loadPrintImage(print.image.id) : null;
      return { canvas: createPrintCanvas(print, size, image), missingImage: print.kind === 'image' && !image };
    })();
    tiles.set(key, pending);
    if (tiles.size > 6) tiles.delete(tiles.keys().next().value!);
  }
  return pending;
}
