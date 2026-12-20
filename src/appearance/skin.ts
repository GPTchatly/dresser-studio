// NEW (appearance step 2): the body's surface (PLAN-appearance-and-prints.md §2, merged with Surface colour).
// The colour is always `body.color`. The Skin finish multiplies it by a texture that darkens and reddens
// the lips, flushes the cheeks, tints the nails and draws the brows, all from the body masks (R lips,
// G brows, B cheeks, A nails), and makes lips and nails glossier through a roughness texture. Because
// the texture only multiplies the colour, a GLB or FBX without it still shows the plain Surface colour.
import * as THREE from 'three';
import { appAssetUrls } from '../assets/registry';
import { appFetch } from '../boot/appFetch';

export type BodyFinish = 'mannequin' | 'skin';

export interface BodyLook {
  finish: BodyFinish;
  /** Surface colour, #rrggbb. */
  color: string;
  /** Brow colour, #rrggbb. */
  brow: string;
}

/** Texels (RGBA, 0–255, row 0 at the top) of the colour multiplier and the roughness multiplier. */
export interface SkinTexels {
  width: number;
  height: number;
  color: Uint8ClampedArray;
  roughness: Uint8ClampedArray;
}

const LIPS = [0.92, 0.7, 0.72] as const;
const CHEEKS = [1, 0.9, 0.9] as const;
const NAILS = [1, 0.93, 0.93] as const;
const LIP_ROUGHNESS = 0.8, NAIL_ROUGHNESS = 0.6;

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);

/** A fixed per-texel value in [0, 1), so the brows have the same strokes every time. */
function grain(x: number, y: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * The Skin finish's textures for one surface and brow colour, from the masks' RGBA texels.
 * Pure: runs without a browser.
 */
export function composeSkinTexels(masks: { width: number; height: number; data: ArrayLike<number> }, look: Pick<BodyLook, 'color' | 'brow'>, target?: SkinTexels): SkinTexels {
  const { width, height, data } = masks;
  const size = width * height * 4;
  const result = target && target.width === width && target.height === height ? target
    : { width, height, color: new Uint8ClampedArray(size), roughness: new Uint8ClampedArray(size) };
  const base = channels(look.color), brow = channels(look.brow);
  // Brows multiply the surface towards the brow colour; a brow lighter than the skin does not show.
  const browRatio = base.map((value, k) => value > 0.004 ? Math.min(1, brow[k] / value) : 1);
  for (let texel = 0, at = 0; texel < width * height; texel++, at += 4) {
    const lips = data[at] / 255, brows = data[at + 1] / 255, cheeks = data[at + 2] / 255, nails = data[at + 3] / 255;
    const strokes = brows > 0 ? brows * (0.8 + 0.2 * grain(texel % width, Math.floor(texel / width))) * 0.85 : 0;
    for (let k = 0; k < 3; k++) {
      let ratio = 1;
      ratio += (CHEEKS[k] - ratio) * 0.7 * cheeks;
      ratio += (LIPS[k] - ratio) * lips;
      ratio += (NAILS[k] - ratio) * 0.8 * nails;
      ratio += (browRatio[k] - ratio) * strokes;
      result.color[at + k] = ratio * 255;
    }
    result.color[at + 3] = 255;
    const roughness = 1 + (LIP_ROUGHNESS - 1) * lips + (NAIL_ROUGHNESS - 1) * nails;
    result.roughness[at] = result.roughness[at + 1] = result.roughness[at + 2] = Math.max(0, roughness) * 255;
    result.roughness[at + 3] = 255;
  }
  return result;
}

export interface MaskTexels { width: number; height: number; data: Uint8Array }

/**
 * Reads the masks PNG written by `scripts/rebuild-mannequin.mjs` (8-bit RGBA, no interlace, filter 0 on
 * every row). Browsers can't be used for this: a canvas pre-multiplies alpha, and the nails mask lives in
 * the alpha channel, so every other mask would be lost wherever there is no nail.
 */
export async function decodeMaskPng(bytes: Uint8Array): Promise<MaskTexels> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const invalid = () => new Error('The skin masks are damaged. Restore the models folder from the ZIP.');
  if (bytes.length < 33 || view.getUint32(0) !== 0x89504e47) throw invalid();
  let offset = 8, width = 0, height = 0;
  const parts: Uint8Array[] = [];
  while (offset + 8 <= bytes.length) {
    const length = view.getUint32(offset), type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8); height = view.getUint32(offset + 12);
      if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0) throw invalid();
    } else if (type === 'IDAT') parts.push(body);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  if (!width || !height || !parts.length) throw invalid();
  const stream = new Blob(parts as BlobPart[]).stream().pipeThrough(new DecompressionStream('deflate'));
  const raw = new Uint8Array(await new Response(stream).arrayBuffer());
  const stride = width * 4 + 1;
  if (raw.length !== stride * height) throw invalid();
  const data = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row++) {
    if (raw[row * stride] !== 0) throw invalid();
    data.set(raw.subarray(row * stride + 1, (row + 1) * stride), row * width * 4);
  }
  return { width, height, data };
}

let masksPending: Promise<MaskTexels> | null = null;

/** The body masks PNG as texels, loaded once. */
export function loadBodyMasks(file: string): Promise<MaskTexels> {
  if (!masksPending) {
    // ONLINE: only the mask files the build published can be fetched; a model naming another file fails here.
    masksPending = Promise.resolve().then(() => {
      const url = appAssetUrls().masks[file];
      if (!url) throw new Error('The skin masks are missing from this version of the app.');
      return appFetch(url);
    })
      .then(async (response) => {
        if (!response.ok) throw new Error(`The skin masks could not be loaded (HTTP ${response.status}). Restore the models folder from the ZIP.`);
        return decodeMaskPng(new Uint8Array(await response.arrayBuffer()));
      })
      .catch((error: unknown) => { masksPending = null; throw error; });
  }
  return masksPending;
}

/** The two textures of the Skin finish, redrawn in place when the colours change. */
export class SkinTextures {
  readonly map: THREE.CanvasTexture;
  readonly roughnessMap: THREE.CanvasTexture;
  private texels: SkinTexels | undefined;
  private key = '';
  // ONLINE: an explicit field instead of a parameter property (TypeScript 7 erasableSyntaxOnly).
  private readonly masks: MaskTexels;

  constructor(masks: MaskTexels) {
    this.masks = masks;
    const canvas = () => Object.assign(document.createElement('canvas'), { width: masks.width, height: masks.height });
    this.map = new THREE.CanvasTexture(canvas());
    this.map.colorSpace = THREE.SRGBColorSpace;
    this.roughnessMap = new THREE.CanvasTexture(canvas());
    for (const texture of [this.map, this.roughnessMap]) { texture.anisotropy = 8; texture.name = texture === this.map ? 'Skin' : 'Skin roughness'; }
  }

  update(look: Pick<BodyLook, 'color' | 'brow'>): void {
    const key = `${look.color}:${look.brow}`;
    if (key === this.key) return;
    this.key = key;
    this.texels = composeSkinTexels(this.masks, look, this.texels);
    const draw = (texture: THREE.CanvasTexture, texels: Uint8ClampedArray) => {
      const context = (texture.image as HTMLCanvasElement).getContext('2d');
      if (!context) return;
      const image = context.createImageData(this.masks.width, this.masks.height);
      image.data.set(texels);
      context.putImageData(image, 0, 0);
      texture.needsUpdate = true;
    };
    draw(this.map, this.texels.color);
    draw(this.roughnessMap, this.texels.roughness);
  }

  dispose(): void { this.map.dispose(); this.roughnessMap.dispose(); }
}

/** The body's material: today's plain mannequin, or skin with the given textures. */
export function createBodyMaterial(look: BodyLook, textures: SkinTextures | null): THREE.MeshStandardMaterial {
  if (look.finish !== 'skin' || !textures) {
    return new THREE.MeshStandardMaterial({ name: 'Mannequin', color: look.color, roughness: 0.63, metalness: 0.06 });
  }
  return new THREE.MeshPhysicalMaterial({
    name: 'Skin', color: look.color, map: textures.map, roughnessMap: textures.roughnessMap,
    roughness: 0.52, metalness: 0, specularIntensity: 0.35,
    // A faint warm sheen stands in for light scattered under the skin at grazing angles.
    sheen: 0.3, sheenRoughness: 0.55, sheenColor: new THREE.Color(0.85, 0.5, 0.4),
  });
}
