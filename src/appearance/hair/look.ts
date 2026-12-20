// NEW (appearance step 5): how hair is drawn (PLAN-appearance-and-prints.md §4.2, items 5–6). A strand
// atlas drawn in code (no download, no licence question), alpha-tested with alpha to coverage so there is
// no sorting, an anisotropic highlight along the strands, and a depth material so the cards cast strand
// shadows rather than rectangles. Browser only (it draws on canvases).
import * as THREE from 'three';
import { HAIR_VARIANTS } from './mesh';
import type { MessageKey } from '../../i18n/index';

/** Colour quick picks (any other colour works the same way). NEW (i18n, M2/M3): `nameKey` is the name in the catalog,
 *  shown in the page's language; `name` stays the English name. */
export const HAIR_COLORS: ReadonlyArray<{ name: string; nameKey: MessageKey; color: string }> = Object.freeze([
  { name: 'Black', nameKey: 'look.hairBlack', color: '#1c1815' }, { name: 'Dark brown', nameKey: 'look.hairDarkBrown', color: '#3b2a20' }, { name: 'Brown', nameKey: 'look.hairBrown', color: '#5c3e2a' },
  { name: 'Light brown', nameKey: 'look.hairLightBrown', color: '#7d5a3c' }, { name: 'Dark blonde', nameKey: 'look.hairDarkBlonde', color: '#9c7b52' }, { name: 'Blonde', nameKey: 'look.hairBlonde', color: '#c9a66b' },
  { name: 'Platinum', nameKey: 'look.hairPlatinum', color: '#e2d5bb' }, { name: 'Auburn', nameKey: 'look.hairAuburn', color: '#7b3522' }, { name: 'Copper', nameKey: 'look.hairCopper', color: '#a8562c' }, { name: 'Grey', nameKey: 'look.hairGrey', color: '#9a958f' },
]);

function seeded(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 4294967296; };
}

/**
 * The strand atlas, 1024²: HAIR_VARIANTS columns, each one card from root (v 0, canvas bottom) to tip
 * (v 1, top). White strands of slightly different brightness on a clear ground: dense in the middle of the
 * card, sparser at its edges, ending at different lengths near the tip. The material colour tints them.
 */
export function createHairStrandTexture(size = 1024): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!, random = seeded(9157);
  context.clearRect(0, 0, size, size);
  const column = size / HAIR_VARIANTS;
  for (let variant = 0; variant < HAIR_VARIANTS; variant++) {
    const left = variant * column;
    // A soft body, densest in the middle of the card, so it reads as a bundle; the alpha cut turns its
    // fading edges into broken strands. Canvas rows run top-down while v runs bottom-up (root at the bottom).
    const body = context.createLinearGradient(left, 0, left + column, 0);
    body.addColorStop(0, 'rgba(160,160,160,0)'); body.addColorStop(0.3, 'rgba(165,165,165,0.45)'); body.addColorStop(0.5, 'rgba(170,170,170,0.62)');
    body.addColorStop(0.7, 'rgba(165,165,165,0.45)'); body.addColorStop(1, 'rgba(160,160,160,0)');
    context.fillStyle = body; context.fillRect(left, 0, column, size);
    const strands = 300;
    for (let k = 0; k < strands; k++) {
      // Strands bunch toward the middle of the card and start and end at different places.
      const across = 0.5 + (random() + random() + random() - 1.5) * 0.45;
      const x = left + Math.min(0.99, Math.max(0.01, across)) * column;
      const edge = Math.abs(across - 0.5) > 0.28;
      const end = size * (0.004 + random() * (edge ? 0.06 : 0.02)), root = size * (1 - random() * (edge ? 0.08 : 0.015));
      const grey = Math.round(170 + random() * 85), alpha = 0.6 + random() * 0.4;
      context.strokeStyle = `rgba(${grey},${grey},${grey},${alpha})`;
      context.lineWidth = 1.2 + random() * 2.4;
      const sway = (random() - 0.5) * column * 0.1, phase = random() * Math.PI * 2;
      context.beginPath(); context.moveTo(x, root);
      for (let y = root; y >= end; y -= 16) {
        const t = 1 - y / size;
        context.lineTo(x + sway * t + Math.sin(phase + t * 7) * 1.5, y);
      }
      context.stroke();
    }
    // Strands run to both ends of the card. The soft root and the wispy tip are a fixed few millimetres of
    // vertex alpha (createHairCardGeometry), the same on long and short cards: a fade measured in card
    // lengths left a part centimetres wide, and a haze under the cut once the texture was mipmapped.
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.anisotropy = 8;
  texture.wrapS = THREE.ClampToEdgeWrapping; texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

/**
 * The scalp cap's texture: fine streaks running down the head (v is the head height) that tile, opaque
 * enough to read as hair roots; its alpha varies along the streaks so the cap's fading edge breaks up.
 */
export function createScalpTexture(size = 256): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d')!, random = seeded(4242);
  context.fillStyle = 'rgba(200,200,200,0.72)'; context.fillRect(0, 0, size, size);
  for (let k = 0; k < 520; k++) {
    const x = random() * size, y = random() * size, length = 20 + random() * 60, grey = Math.round(150 + random() * 105);
    context.strokeStyle = `rgba(${grey},${grey},${grey},${0.5 + random() * 0.5})`; context.lineWidth = 1 + random() * 1.5;
    for (const shift of [-size, 0, size]) { context.beginPath(); context.moveTo(x, y + shift); context.lineTo(x + (random() - 0.5) * 4, y + length + shift); context.stroke(); }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace; texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  return texture;
}

/** A faint sheen in the hair's own colour; more washes the hair grey at grazing angles. */
export function hairSheenColor(color: string): THREE.Color { return new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.15); }

export function createHairMaterial(color: string, strands: THREE.Texture): THREE.MeshPhysicalMaterial {
  const material = new THREE.MeshPhysicalMaterial({
    color, map: strands, vertexColors: true, alphaTest: 0.5, alphaToCoverage: true, side: THREE.DoubleSide,
    roughness: 0.55, metalness: 0, specularIntensity: 0.25,
    // Strands run along v: the highlight stretches across them, as on real hair.
    anisotropy: 0.5, anisotropyRotation: Math.PI / 2,
    sheen: 0.12, sheenRoughness: 0.45, sheenColor: hairSheenColor(color),
  });
  material.name = 'Hair';
  return material;
}

/** The scalp cap: hair colour, darker (it is the hair's roots), alpha-tested against its fading edge. */
export function createScalpMaterial(color: string, noise: THREE.Texture): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color, map: noise, vertexColors: true, alphaTest: 0.5, alphaToCoverage: true, roughness: 0.7, metalness: 0 });
  material.name = 'Hair_scalp';
  return material;
}

/** Bun core: the bun's inside, hair coloured, slightly darker. */
export function createHairCoreMaterial(color: string): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: new THREE.Color(color).multiplyScalar(0.7), roughness: 0.6, metalness: 0 });
  material.name = 'Hair_bun';
  return material;
}

/** The ponytail band: a dark matte elastic. */
export function createHairTieMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({ color: '#1d1b1d', roughness: 0.55, metalness: 0 });
  material.name = 'Hair_tie';
  return material;
}

/** Shadow caster for alpha-tested hair: the strands' own alpha decides what casts. */
export function createHairDepthMaterial(map: THREE.Texture): THREE.MeshDepthMaterial {
  return new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.5 });
}

/**
 * The renderer's canvas has an alpha channel (three.js r187 always asks for one), and alpha-to-coverage
 * writes the strands' alpha into it, so the page behind the canvas would show through the hair as a grey
 * veil. While a hair mesh draws, only colour is written; the canvas stays opaque and the coverage
 * antialiasing of the strands is kept. Shadow passes do not call these hooks.
 */
export function keepCanvasOpaque(mesh: THREE.Mesh): void {
  mesh.onBeforeRender = (renderer) => { renderer.getContext().colorMask(true, true, true, false); };
  // three.js caches the colour mask as fully on; put it back so its cache stays true.
  mesh.onAfterRender = (renderer) => { renderer.getContext().colorMask(true, true, true, true); };
}
