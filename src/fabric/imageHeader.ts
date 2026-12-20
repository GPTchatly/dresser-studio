// ONLINE (opened-file bound 1): an image's type and pixel size, read from its header before the
// browser decodes anything. A stranger's PNG, JPEG or WebP can claim any size; the decoder would allocate
// width × height × 4 bytes for it. Only these three formats are read; anything else is refused.

export type ImageType = 'image/png' | 'image/jpeg' | 'image/webp';
export interface ImageHeader { type: ImageType; width: number; height: number }

/** Images chosen or opened: at most 20 MB as a file. */
export const IMAGE_MAX_BYTES = 20 * 1024 * 1024;
/** And at most 8,192 pixels on a side, read from the header. */
export const IMAGE_MAX_SIDE_PX = 8192;

const u16be = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u32be = (b: Uint8Array, at: number) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
const ascii = (b: Uint8Array, at: number, length: number) => String.fromCharCode(...b.subarray(at, at + length));

function png(b: Uint8Array): ImageHeader | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (b.length < 24 || signature.some((value, i) => b[i] !== value) || ascii(b, 12, 4) !== 'IHDR') return null;
  return { type: 'image/png', width: u32be(b, 16), height: u32be(b, 20) };
}

function jpeg(b: Uint8Array): ImageHeader | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let at = 2;
  while (at + 3 < b.length) {
    if (b[at] !== 0xff) return null;
    let marker = b[at + 1];
    while (marker === 0xff && at + 2 < b.length) { at++; marker = b[at + 1]; }
    at += 2;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9 || marker === 0xda) return null;
    if (at + 1 >= b.length) return null;
    const length = u16be(b, at);
    if (length < 2) return null;
    const startOfFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (startOfFrame) return at + 6 < b.length ? { type: 'image/jpeg', height: u16be(b, at + 3), width: u16be(b, at + 5) } : null;
    at += length;
  }
  return null;
}

function webp(b: Uint8Array): ImageHeader | null {
  if (b.length < 30 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WEBP') return null;
  const chunk = ascii(b, 12, 4);
  if (chunk === 'VP8 ') {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { type: 'image/webp', width: (b[26] | (b[27] << 8)) & 0x3fff, height: (b[28] | (b[29] << 8)) & 0x3fff };
  }
  if (chunk === 'VP8L') {
    if (b[20] !== 0x2f) return null;
    const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
    return { type: 'image/webp', width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === 'VP8X') {
    return { type: 'image/webp', width: (b[24] | (b[25] << 8) | (b[26] << 16)) + 1, height: (b[27] | (b[28] << 8) | (b[29] << 16)) + 1 };
  }
  return null;
}

/** The type and size the file's own header states, or null when it is not a PNG, JPEG or WebP header. */
export function readImageHeader(bytes: Uint8Array): ImageHeader | null {
  return png(bytes) ?? jpeg(bytes) ?? webp(bytes);
}

/**
 * Checks an image file before it is decoded: its byte size, its header, and its stated pixel size.
 * Throws an error whose message names the limit and the file's own figure.
 */
export async function checkImage(blob: Blob, what = 'This image'): Promise<ImageHeader> {
  if (blob.size > IMAGE_MAX_BYTES) throw new Error(`${what} is ${(blob.size / 1048576).toFixed(1)} MB. Images may be at most ${IMAGE_MAX_BYTES / 1048576} MB.`);
  const header = readImageHeader(new Uint8Array(await blob.arrayBuffer()));
  if (!header || header.width < 1 || header.height < 1) throw new Error(`${what} is not a readable PNG, JPEG or WebP image.`);
  if (header.width > IMAGE_MAX_SIDE_PX || header.height > IMAGE_MAX_SIDE_PX) {
    throw new Error(`${what} is ${header.width.toLocaleString('en')} × ${header.height.toLocaleString('en')} pixels. Images may be at most ${IMAGE_MAX_SIDE_PX.toLocaleString('en')} pixels on a side.`);
  }
  return header;
}

/**
 * Decodes an already checked image straight to at most `maxSide` pixels on its longer side.
 * The decoder first turns the image as its EXIF orientation says (Chrome does so for JPEG and PNG, not for WebP;
 * other browsers differ), then resizes it to the size it is given. So, for an image that is not square, a probe
 * decode at a few pixels' width shows whether this browser turns it, and the size is swapped to match. The probe
 * is at most about 50,000 pixels, whatever the image states.
 * ONLINE (Stage 6 review, F7): one image is decoded at a time; the others wait their turn, so a prints library or a
 * project with many images never decodes several at once.
 */
let decoding: Promise<unknown> = Promise.resolve();
export function decodeScaled(blob: Blob, header: ImageHeader, maxSide: number): Promise<ImageBitmap> {
  const turn = decoding.then(() => decodeNow(blob, header, maxSide));
  decoding = turn.catch(() => undefined);
  return turn;
}
async function decodeNow(blob: Blob, header: ImageHeader, maxSide: number): Promise<ImageBitmap> {
  const scale = Math.min(1, maxSide / Math.max(header.width, header.height));
  let width = Math.max(1, Math.round(header.width * scale)), height = Math.max(1, Math.round(header.height * scale));
  const ratio = header.height / header.width;
  // Within 1% of square, a turn changes the shape by less than 1%, and the probe would need to be large to see it.
  if (Math.abs(Math.log(ratio)) > 0.01) {
    const long = Math.max(ratio, 1 / ratio);
    // Wide enough that the two possible heights differ by at least 4 pixels, however the browser rounds them.
    const probeWidth = Math.max(1, Math.ceil(4 / (long - 1 / long)));
    const probe = await createImageBitmap(blob, { resizeWidth: probeWidth });
    const turned = Math.abs(probe.height - probeWidth / ratio) < Math.abs(probe.height - probeWidth * ratio);
    probe.close();
    if (turned) [width, height] = [height, width];
  }
  return createImageBitmap(blob, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' });
}
