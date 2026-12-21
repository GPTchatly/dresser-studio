// ONLINE: where the app's own files are served from. main.tsx registers the URLs the Vite build gave them
// (content-hashed, cached for a year); the loaders read them here. Node tests never register anything:
// they read the source files directly and never call the browser loaders.
import { appFetch } from '../boot/appFetch';

export interface AppAssetUrls {
  /** The mannequin model as gzip parts, each at most 512 KiB, joined in order before unpacking. */
  modelParts: readonly string[];
  rig: string;
  /** Skin mask images by the file name the model gives them. */
  masks: Readonly<Record<string, string>>;
  /** Bundled example projects by file name. */
  examples: Readonly<Record<string, string>>;
  /** The pdf.js worker as gzip parts, loaded only when a PDF is opened. */
  pdfWorkerParts: readonly string[];
  /** pdf.js character maps, standard fonts and image decoders, under a folder named by its version. */
  pdfAssetBase: string;
}

let registered: AppAssetUrls | null = null;

export function registerAssetUrls(urls: AppAssetUrls): void { registered = urls; }

export function appAssetUrls(): AppAssetUrls {
  if (!registered) throw new Error('The app files are not available. Reload the page.');
  return registered;
}

/** At most this many bytes in all, after unpacking: the largest packed file is the shared mannequin bundle. */
const UNPACKED_LIMIT = 16 * 1024 * 1024;

/**
 * Fetches gzip parts in order, joins them and unpacks them in the browser. A missing or damaged part fails
 * with the given message: gzip's own check (CRC-32 and length) refuses a truncated or altered file.
 */
export async function fetchPacked(parts: readonly string[], failure: string): Promise<Uint8Array> {
  if (!parts.length) throw new Error(failure);
  // ONLINE (Stage 5): the per-network request limit (429) is waited out and tried again.
  const responses = await Promise.all(parts.map((url) => appFetch(url, { credentials: 'same-origin' })));
  const bad = responses.find((response) => !response.ok);
  if (bad) throw new Error(`${failure} (HTTP ${bad.status}).`);
  const packed = new Blob(await Promise.all(responses.map((response) => response.blob())));
  let unpacked: ArrayBuffer;
  try { unpacked = await new Response(packed.stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer(); }
  catch { throw new Error(`${failure} The download was damaged; reload the page.`); }
  if (unpacked.byteLength > UNPACKED_LIMIT) throw new Error(`${failure} The file is larger than expected.`);
  return new Uint8Array(unpacked);
}
