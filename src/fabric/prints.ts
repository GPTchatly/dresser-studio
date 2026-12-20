// NEW (prints, PLAN-appearance-and-prints.md §5): repeating fabric prints. Display only: a print never
// reaches NeDO, the collider or the cloth mesh, so it can change while the drape is kept.
import * as THREE from 'three';
import type { FabricPrint, PatternPiece, PrintFace, PrintKind } from '../types/garment';
import type { MessageKey } from '../i18n/index';

/** Pattern texture coordinates (`localUvs`) are pattern millimetres divided by this. */
export const PATTERN_UV_MM = 420;
export const PRINT_TILE_SIZE = 1024;
export const MIN_REPEAT_MM = 3, MAX_REPEAT_MM = 600;

/** NEW (i18n, M2/M3): the names of a print's colours (KindInfo.colorNames), each with its catalog keys: the name as shown
 *  under the colour, and the colour control's label ("Print ground"). */
export type PrintColourName = 'Ground' | 'Stripe' | 'Stripe 2' | 'Stripe 3' | 'Check' | 'Second' | 'Accent' | 'Line' | 'Dots' | 'Tooth' | 'Petals' | 'Centres' | 'Leaves' | 'Diamond' | 'Twill' | 'Spots' | 'Motif';
export const PRINT_COLOUR_KEYS: Readonly<Record<PrintColourName, { nameKey: MessageKey; labelKey: MessageKey }>> = Object.freeze({
  Ground: { nameKey: 'prints.colourGround', labelKey: 'prints.colourGroundLabel' }, Stripe: { nameKey: 'prints.colourStripe', labelKey: 'prints.colourStripeLabel' },
  'Stripe 2': { nameKey: 'prints.colourStripe2', labelKey: 'prints.colourStripe2Label' }, 'Stripe 3': { nameKey: 'prints.colourStripe3', labelKey: 'prints.colourStripe3Label' },
  Check: { nameKey: 'prints.colourCheck', labelKey: 'prints.colourCheckLabel' }, Second: { nameKey: 'prints.colourSecond', labelKey: 'prints.colourSecondLabel' },
  Accent: { nameKey: 'prints.colourAccent', labelKey: 'prints.colourAccentLabel' }, Line: { nameKey: 'prints.colourLine', labelKey: 'prints.colourLineLabel' },
  Dots: { nameKey: 'prints.colourDots', labelKey: 'prints.colourDotsLabel' }, Tooth: { nameKey: 'prints.colourTooth', labelKey: 'prints.colourToothLabel' },
  Petals: { nameKey: 'prints.colourPetals', labelKey: 'prints.colourPetalsLabel' }, Centres: { nameKey: 'prints.colourCentres', labelKey: 'prints.colourCentresLabel' },
  Leaves: { nameKey: 'prints.colourLeaves', labelKey: 'prints.colourLeavesLabel' }, Diamond: { nameKey: 'prints.colourDiamond', labelKey: 'prints.colourDiamondLabel' },
  Twill: { nameKey: 'prints.colourTwill', labelKey: 'prints.colourTwillLabel' }, Spots: { nameKey: 'prints.colourSpots', labelKey: 'prints.colourSpotsLabel' },
  Motif: { nameKey: 'prints.colourMotif', labelKey: 'prints.colourMotifLabel' },
});

/** NEW (i18n, M2/M3): `labelKey` is the kind's name in the catalog, shown in the page's language; `label` stays English. */
interface KindInfo { kind: Exclude<PrintKind, 'none'>; label: string; labelKey: MessageKey; colors: string[]; repeatMm: number; params: Record<string, number>; colorNames: PrintColourName[] }
/** Defaults for each print; the first colour (the ground) is replaced by the fabric colour when chosen. */
export const PRINT_KINDS: KindInfo[] = [
  { kind: 'stripes', label: 'Stripes', labelKey: 'prints.kindStripes', colors: ['#f4f1ea', '#2f4a6d'], repeatMm: 20, params: { ratio: 0.5 }, colorNames: ['Ground', 'Stripe', 'Stripe 2', 'Stripe 3'] },
  { kind: 'gingham', label: 'Gingham', labelKey: 'prints.kindGingham', colors: ['#f4f1ea', '#b8463f'], repeatMm: 12, params: {}, colorNames: ['Ground', 'Check'] },
  { kind: 'tartan', label: 'Tartan', labelKey: 'prints.kindTartan', colors: ['#1f3352', '#2f5d45', '#a8343a', '#e8dcb0'], repeatMm: 120, params: { sett: 0 }, colorNames: ['Ground', 'Second', 'Accent', 'Line'] },
  { kind: 'polka', label: 'Polka dots', labelKey: 'prints.kindPolka', colors: ['#f4f1ea', '#1f2d40'], repeatMm: 24, params: { dot: 0.3, halfDrop: 1 }, colorNames: ['Ground', 'Dots'] },
  { kind: 'houndstooth', label: 'Houndstooth', labelKey: 'prints.kindHoundstooth', colors: ['#f4f1ea', '#22252a'], repeatMm: 16, params: {}, colorNames: ['Ground', 'Tooth'] },
  { kind: 'floral', label: 'Floral', labelKey: 'prints.kindFloral', colors: ['#f4f1ea', '#c4566e', '#f2c14e', '#4f7d5c'], repeatMm: 90, params: { density: 0.6, seed: 7 }, colorNames: ['Ground', 'Petals', 'Centres', 'Leaves'] },
  // NEW (custom prints): six more kinds; Motif is the print designer.
  { kind: 'chevron', label: 'Chevron', labelKey: 'prints.kindChevron', colors: ['#f4f1ea', '#2f4a6d'], repeatMm: 40, params: { depth: 0.25, ratio: 0.5 }, colorNames: ['Ground', 'Stripe'] },
  { kind: 'argyle', label: 'Argyle', labelKey: 'prints.kindArgyle', colors: ['#e9e2d0', '#7a2e3b', '#2f4a6d'], repeatMm: 60, params: { line: 0.03 }, colorNames: ['Ground', 'Diamond', 'Line'] },
  { kind: 'windowpane', label: 'Windowpane', labelKey: 'prints.kindWindowpane', colors: ['#f4f1ea', '#3a4a5c'], repeatMm: 60, params: { line: 0.04 }, colorNames: ['Ground', 'Line'] },
  { kind: 'herringbone', label: 'Herringbone', labelKey: 'prints.kindHerringbone', colors: ['#d9d4c7', '#4a4741'], repeatMm: 14, params: { broken: 1 }, colorNames: ['Ground', 'Twill'] },
  { kind: 'animal', label: 'Animal spots', labelKey: 'prints.kindAnimal', colors: ['#d8a65a', '#2b1d12', '#9c6a2f'], repeatMm: 120, params: { density: 0.35, seed: 3 }, colorNames: ['Ground', 'Spots', 'Centres'] },
  { kind: 'motif', label: 'Motif (design your own)', labelKey: 'prints.kindMotif', colors: ['#f4f1ea', '#c4566e', '#2f4a6d'], repeatMm: 30, params: { shape: 3, layout: 1, size: 0.6, turn: 0, outline: 0, alt: 0, seed: 1 }, colorNames: ['Ground', 'Motif', 'Accent'] },
  { kind: 'image', label: 'Your image', labelKey: 'prints.kindImage', colors: ['#f4f1ea'], repeatMm: 100, params: {}, colorNames: ['Ground'] },
];
/** NEW (custom prints): motif shapes and layouts, by their index in `params.shape` and `params.layout`. */
export const MOTIF_SHAPES = ['Dot', 'Square', 'Diamond', 'Star', 'Heart', 'Cross', 'Triangle', 'Ring', 'Flower'] as const;
export const MOTIF_LAYOUTS = ['Grid', 'Half-drop', 'Tossed', 'Scattered'] as const;
/** NEW (i18n, M2/M3): each shape's and layout's name in the catalog, shown in the page's language. */
export const MOTIF_SHAPE_KEYS: Readonly<Record<typeof MOTIF_SHAPES[number], MessageKey>> = Object.freeze({
  Dot: 'prints.shapeDot', Square: 'prints.shapeSquare', Diamond: 'prints.shapeDiamond', Star: 'prints.shapeStar', Heart: 'prints.shapeHeart',
  Cross: 'prints.shapeCross', Triangle: 'prints.shapeTriangle', Ring: 'prints.shapeRing', Flower: 'prints.shapeFlower',
});
export const MOTIF_LAYOUT_KEYS: Readonly<Record<typeof MOTIF_LAYOUTS[number], MessageKey>> = Object.freeze({
  Grid: 'prints.layoutGrid', 'Half-drop': 'prints.layoutHalfDrop', Tossed: 'prints.layoutTossed', Scattered: 'prints.layoutScattered',
});
/** NEW (i18n, M2/M3): `nameKey` is the sett's name in the catalog, shown in the page's language; `name` stays English. */
export const TARTAN_SETTS: { name: string; nameKey: MessageKey; threads: Array<[number, number]> }[] = [
  // [colour index, thread count]; each sett is mirrored about its last stripe. Totals are multiples of 4 for the twill.
  { name: 'Classic', nameKey: 'prints.settClassic', threads: [[0, 24], [2, 4], [0, 4], [1, 20], [3, 2], [1, 20]] },
  { name: 'Buffalo check', nameKey: 'prints.settBuffalo', threads: [[0, 16], [2, 16]] },
  { name: 'Fine', nameKey: 'prints.settFine', threads: [[0, 8], [2, 2], [0, 8], [3, 2]] },
];
const PARAM_BOUNDS: Record<string, [number, number, boolean]> = {
  ratio: [0.05, 0.95, false], dot: [0.05, 0.48, false], halfDrop: [0, 1, true], sett: [0, TARTAN_SETTS.length - 1, true], density: [0.1, 1, false], seed: [0, 9999, true],
  depth: [0.05, 0.5, false], line: [0.005, 0.2, false], broken: [0, 1, true],
  shape: [0, MOTIF_SHAPES.length - 1, true], layout: [0, MOTIF_LAYOUTS.length - 1, true], size: [0.1, 1, false], turn: [0, 359, true], outline: [0, 0.4, false], alt: [0, 1, true],
};

export function kindInfo(kind: PrintKind): KindInfo | undefined { return PRINT_KINDS.find((item) => item.kind === kind); }

/** A fresh print of this kind on the given ground colour. */
export function defaultPrint(kind: Exclude<PrintKind, 'none'>, ground: string, previous?: FabricPrint): FabricPrint {
  const info = kindInfo(kind)!;
  return { kind, colors: [ground, ...info.colors.slice(1)], repeatMm: info.repeatMm, angleDeg: previous?.angleDeg ?? 0, params: { ...info.params }, ...(kind === 'image' && previous?.image ? { image: previous.image } : {}) };
}

const isColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Validated print, or undefined for no print. Files never carry anything the renderer would not draw. */
export function sanitizePrint(value: unknown, ground: string): FabricPrint | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const data = value as Record<string, unknown>, info = PRINT_KINDS.find((item) => item.kind === data.kind);
  if (!info) return undefined;
  const given = Array.isArray(data.colors) ? data.colors.filter(isColor).slice(0, 4) : [];
  const colors = info.colors.map((fallback, index) => given[index] ?? (index ? fallback : ground));
  for (let index = colors.length; index < given.length; index++) colors.push(given[index]);
  const params: Record<string, number> = { ...info.params };
  if (typeof data.params === 'object' && data.params !== null) for (const [key, raw] of Object.entries(data.params as Record<string, unknown>)) {
    // ONLINE (Stage 6 review, F5): own keys only; "constructor" or "toString" in a file is not a parameter.
    const bounds = Object.hasOwn(PARAM_BOUNDS, key) ? PARAM_BOUNDS[key] : undefined; if (!bounds || !Object.hasOwn(info.params, key) || !finite(raw)) continue;
    const clamped = Math.min(bounds[1], Math.max(bounds[0], raw)); params[key] = bounds[2] ? Math.round(clamped) : clamped;
  }
  const print: FabricPrint = {
    kind: info.kind, colors: colors.slice(0, info.kind === 'stripes' ? Math.max(2, Math.min(4, given.length || 2)) : info.colors.length),
    repeatMm: finite(data.repeatMm) ? Math.min(MAX_REPEAT_MM, Math.max(MIN_REPEAT_MM, data.repeatMm)) : info.repeatMm,
    angleDeg: finite(data.angleDeg) ? Math.max(-360, Math.min(360, data.angleDeg)) : 0, params,
  };
  const image = data.image as Record<string, unknown> | undefined;
  if (image && typeof image === 'object' && typeof image.id === 'string' && /^[0-9a-f]{64}$/.test(image.id) && finite(image.widthPx) && finite(image.heightPx)) {
    print.image = { id: image.id, name: typeof image.name === 'string' ? image.name.slice(0, 120) : 'image', widthPx: Math.max(1, Math.min(8192, Math.round(image.widthPx))), heightPx: Math.max(1, Math.min(8192, Math.round(image.heightPx))) };
  }
  return print;
}

export function sanitizePrintFace(value: unknown): PrintFace | undefined {
  return value === 'auto' || value === 'as-drawn' || value === 'mirrored' ? value : undefined;
}

// ---- Print coordinates (§5.2) ----

/**
 * Print coordinates in tile units: the pattern point (mm) minus the piece's print offset, turned so the
 * tile's v axis lies along the grain turned by the print angle, divided by the repeat, u mirrored when the
 * drawing faces the body. The turn is about the pattern origin, so pieces drawn in one frame (as the
 * templates are, at body height) keep stripes and checks matched across seams.
 */
export function printUvs(localUvs: ArrayLike<number>, piece: Pick<PatternPiece, 'grainDeg' | 'printOffsetMm'>, print: PrintPlacement, mirrored: boolean, out = new Float32Array(localUvs.length)): Float32Array {
  const theta = ((piece.grainDeg ?? 0) + print.angleDeg) * Math.PI / 180, cos = Math.cos(theta), sin = Math.sin(theta);
  const ox = piece.printOffsetMm?.x ?? 0, oy = piece.printOffsetMm?.y ?? 0, repeat = Math.max(MIN_REPEAT_MM, print.repeatMm), repeatV = repeat * tileAspect(print), sign = mirrored ? -1 : 1;
  for (let at = 0; at < localUvs.length; at += 2) {
    const x = localUvs[at] * PATTERN_UV_MM - ox, y = localUvs[at + 1] * PATTERN_UV_MM - oy;
    out[at] = sign * (cos * x + sin * y) / repeat; out[at + 1] = (-sin * x + cos * y) / repeatV;
  }
  return out;
}
type PrintPlacement = Pick<FabricPrint, 'angleDeg' | 'repeatMm'> & { kind?: PrintKind; image?: FabricPrint['image'] };
/** Height ÷ width of one tile on the fabric: 1, except for your own image, which keeps its proportions. */
export function tileAspect(print: PrintPlacement): number {
  return print.kind === 'image' && print.image ? Math.min(8, Math.max(0.125, print.image.heightPx / print.image.widthPx)) : 1;
}

/**
 * Tile pixel → pattern millimetres as an affine map (canvas-style a…f: x = a·px + c·py + e, y = b·px + d·py + f),
 * the inverse of `printUvs` for a texture whose image is upright (row 0 at v = 1). The 2D editor fills
 * outlines with it, so the table shows the same print as the 3D view.
 */
export function tileToPattern(piece: Pick<PatternPiece, 'grainDeg' | 'printOffsetMm'>, print: PrintPlacement, mirrored: boolean, tileSize: number) {
  const theta = ((piece.grainDeg ?? 0) + print.angleDeg) * Math.PI / 180, cos = Math.cos(theta), sin = Math.sin(theta);
  const r = Math.max(MIN_REPEAT_MM, print.repeatMm), rv = r * tileAspect(print), m = mirrored ? -1 : 1, n = tileSize;
  const ox = piece.printOffsetMm?.x ?? 0, oy = piece.printOffsetMm?.y ?? 0;
  return { a: cos * r * m / n, b: sin * r * m / n, c: sin * rv / n, d: -cos * rv / n, e: ox - sin * rv, f: oy + cos * rv };
}

/** Sum of the signed 2D areas of a piece's triangles (pattern frame, y up): positive = counter-clockwise. */
export function patternWinding(localUvs: ArrayLike<number>, indices: ArrayLike<number>): number {
  let sum = 0;
  for (let at = 0; at < indices.length; at += 3) {
    const a = indices[at] * 2, b = indices[at + 1] * 2, c = indices[at + 2] * 2;
    sum += (localUvs[b] - localUvs[a]) * (localUvs[c + 1] - localUvs[a + 1]) - (localUvs[b + 1] - localUvs[a + 1]) * (localUvs[c] - localUvs[a]);
  }
  return sum;
}

/**
 * Right side out (§5.3): the fabric's right side is outside. The display mesh is wound so its front faces
 * point away from the body (`outwardRenderIndices`); if that took flipping the solver's winding, the
 * drawing's counter-clockwise side faces the body, and the print is mirrored so it reads right outside.
 */
export function resolvePrintMirror(face: PrintFace | undefined, winding: number, renderFlipped: boolean): boolean {
  if (face === 'as-drawn') return false;
  if (face === 'mirrored') return true;
  return (winding > 0) === renderFlipped;
}

// ---- Tiles (§5.4) ----

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
const mix = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Threads of a tartan sett, mirrored about its last stripe: one colour index per thread. */
export function tartanThreads(sett: number): number[] {
  const half = (TARTAN_SETTS[sett] ?? TARTAN_SETTS[0]).threads.flatMap(([colour, count]) => Array<number>(count).fill(colour));
  return [...half, ...half.slice().reverse()];
}

/**
 * Colour function of a geometric print at (u, v) in [0, 1): u across the grain, v along it. Every kind is
 * periodic over the unit square, so tiles are seamless by construction. Null for floral and image prints.
 */
export function printColorFunction(print: FabricPrint): ((u: number, v: number) => Rgb) | null {
  const c = print.colors.map(rgb), ground = c[0], second = c[1] ?? c[0];
  switch (print.kind) {
    case 'stripes': {
      const ratio = print.params.ratio ?? 0.5, others = c.length - 1, width = (1 - ratio) / Math.max(1, others);
      return (u) => u < ratio || others < 1 ? ground : c[1 + Math.min(others - 1, Math.floor((u - ratio) / width))];
    }
    case 'gingham': {
      const half = mix(ground, second, 0.5);
      return (u, v) => { const across = u < 0.5, along = v < 0.5; return across && along ? second : across || along ? half : ground; };
    }
    case 'tartan': case 'houndstooth': {
      const list = print.kind === 'tartan' ? tartanThreads(print.params.sett ?? 0) : [1, 1, 1, 1, 0, 0, 0, 0], count = list.length;
      const blend = print.kind === 'tartan' ? 0.18 : 0;
      return (u, v) => {
        const warp = Math.floor(u * count) % count, weft = Math.floor(v * count) % count;
        // 2/2 twill: each thread passes over two and under two, stepping one thread per row.
        const warpUp = (warp + weft) % 4 < 2, warpColour = c[list[warp] % c.length], weftColour = c[list[weft] % c.length];
        return blend ? mix(warpUp ? warpColour : weftColour, warpUp ? weftColour : warpColour, blend) : warpUp ? warpColour : weftColour;
      };
    }
    case 'polka': {
      const centres = print.params.halfDrop ? [[0.25, 0.25], [0.75, 0.75]] : [[0.5, 0.5]];
      const radius = (print.params.dot ?? 0.3) * (print.params.halfDrop ? Math.SQRT1_2 : 1) / 2;
      return (u, v) => {
        for (const [x, y] of centres) {
          let dx = Math.abs(u - x), dy = Math.abs(v - y); dx = Math.min(dx, 1 - dx); dy = Math.min(dy, 1 - dy);
          if (dx * dx + dy * dy < radius * radius) return second;
        }
        return ground;
      };
    }
    // NEW (custom prints)
    case 'chevron': {
      // Two stripe pairs per tile along the grain, one zigzag across it.
      const depth = print.params.depth ?? 0.25, ratio = print.params.ratio ?? 0.5;
      return (u, v) => { const zig = 1 - Math.abs(2 * u - 1), w = 2 * (v - depth * zig); return w - Math.floor(w) < ratio ? ground : second; };
    }
    case 'argyle': {
      // A diamond touching the tile edges (the corners make the next diamond in the ground) and two over-lines through the diamonds' centres.
      const line = (print.params.line ?? 0.03) / 2, over = c[2] ?? second;
      return (u, v) => {
        const a = u - v + 0.5, b = u + v + 0.5, da = Math.abs(a - Math.floor(a) - 0.5), db = Math.abs(b - Math.floor(b) - 0.5);
        if (Math.min(da, db) < line) return over;
        return Math.abs(u - 0.5) + Math.abs(v - 0.5) < 0.5 ? second : ground;
      };
    }
    case 'windowpane': {
      const line = (print.params.line ?? 0.04) / 2;
      return (u, v) => Math.min(u, 1 - u) < line || Math.min(v, 1 - v) < line ? second : ground;
    }
    case 'herringbone': {
      // Two twill columns per tile, sloping opposite ways; "broken" offsets the second by half a stripe.
      const shift = print.params.broken ? 0.5 : 0;
      return (u, v) => { const p = u < 0.5 ? 4 * (v + u) : 4 * (v - u) + shift; return p - Math.floor(p) < 0.5 ? second : ground; };
    }
    case 'animal': return animalFunction(print, c);
    case 'motif': return motifFunction(print, c);
    default: return null;
  }
}

/** A small hash of integers to [0, 1), for seeded cells. */
function cellRandom(seed: number, i: number, j: number, k: number): number {
  let h = Math.imul(seed + 0x9e3779b9, 0x85ebca6b) ^ Math.imul(i + 1, 0xc2b2ae35) ^ Math.imul(j + 7, 0x27d4eb2f) ^ Math.imul(k + 13, 0x165667b1);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** Leopard-like rosettes on a jittered grid: broken dark rings around a darker centre. Wrapped by cell, so seamless. */
function animalFunction(print: FabricPrint, c: Rgb[]): (u: number, v: number) => Rgb {
  const ground = c[0], spot = c[1] ?? c[0], centre = c[2] ?? c[0], seed = print.params.seed ?? 3;
  const k = 2 * Math.round(1.5 + 2 * (print.params.density ?? 0.5)); // even, for the shifted rows
  const cells = Array.from({ length: k * k }, (_, index) => {
    const i = index % k, j = Math.floor(index / k), r = (n: number) => cellRandom(seed, i, j, n);
    const angle = r(6) * Math.PI;
    // Wide jitter, and every other row shifted half a cell when the grid allows it, so spots never line up in columns.
    return { x: (i + 0.1 + 0.8 * r(0) + (k % 2 === 0 && j % 2 ? 0.5 : 0)) / k, y: (j + 0.1 + 0.8 * r(1)) / k, radius: (0.3 + 0.1 * r(2)) / k, phase: r(3) * Math.PI * 2, phase2: r(4) * Math.PI * 2, squash: 0.7 + 0.35 * r(5), cos: Math.cos(angle), sin: Math.sin(angle), solid: r(7) < 0.25 };
  });
  return (u, v) => {
    const ci = Math.floor(u * k), cj = Math.floor(v * k);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const i = ci + di, j = cj + dj, cell = cells[((j % k + k) % k) * k + ((i % k + k) % k)];
      const x = u - (cell.x + Math.floor(i / k)), y = v - (cell.y + Math.floor(j / k));
      if (x * x + y * y > cell.radius * cell.radius * 2.2) continue;
      const px = (cell.cos * x + cell.sin * y), py = (-cell.sin * x + cell.cos * y) / cell.squash;
      const d = Math.hypot(px, py), theta = Math.atan2(py, px);
      const edge = cell.radius * (1 + 0.2 * Math.sin(3 * theta + cell.phase) + 0.1 * Math.sin(5 * theta + cell.phase2));
      if (d >= edge) continue;
      if (cell.solid) return d < edge * 0.55 ? spot : ground;
      if (d < edge * 0.52) return centre;
      return Math.sin(4 * theta + cell.phase * 2) > 0.55 ? centre : spot;
    }
    return ground;
  };
}

const STAR = Array.from({ length: 10 }, (_, n) => { const a = Math.PI / 2 + n * Math.PI / 5, r = n % 2 ? 0.42 : 1; return [r * Math.cos(a), r * Math.sin(a) - 0.06]; });
/** Is the point (x, y), in a unit motif box (y up), inside the shape? */
export function insideMotif(shape: number, x: number, y: number): boolean {
  switch (shape) {
    case 1: return Math.max(Math.abs(x), Math.abs(y)) < 0.8;
    case 2: return Math.abs(x) + Math.abs(y) < 1;
    case 3: {
      let inside = false;
      for (let a = 0, b = STAR.length - 1; a < STAR.length; b = a++) {
        const [xa, ya] = STAR[a], [xb, yb] = STAR[b];
        if ((ya > y) !== (yb > y) && x < (xb - xa) * (y - ya) / (yb - ya) + xa) inside = !inside;
      }
      return inside;
    }
    case 4: { const X = x * 1.2, Y = y * 1.2 + 0.12, q = X * X + Y * Y - 1; return q * q * q - X * X * Y * Y * Y < 0; }
    case 5: return (Math.abs(x) < 0.32 && Math.abs(y) < 0.95) || (Math.abs(y) < 0.32 && Math.abs(x) < 0.95);
    case 6: { const yy = y + 0.12; return yy > -0.5 && yy < 1 - Math.sqrt(3) * Math.abs(x); }
    case 7: { const r = x * x + y * y; return r < 1 && r > 0.62 * 0.62; }
    case 8: { const r = Math.hypot(x, y); return r < 0.5 + 0.5 * Math.abs(Math.cos(2.5 * Math.atan2(y, x))); }
    default: return x * x + y * y < 1;
  }
}

/** The print designer: one shape repeated on a grid, half-drop, tossed or scattered layout, with an optional outline and alternating colour. */
function motifFunction(print: FabricPrint, c: Rgb[]): (u: number, v: number) => Rgb {
  const p = print.params, ground = c[0], motif = c[1] ?? c[0], accent = c[2] ?? motif;
  const shape = p.shape ?? 0, layout = p.layout ?? 0, size = p.size ?? 0.6, outline = p.outline ?? 0, alt = !!p.alt, seed = p.seed ?? 1;
  const base = (p.turn ?? 0) * Math.PI / 180;
  // Each motif: centre, radius, turn, colour index (0 = motif, 1 = alternate).
  type Motif = { x: number; y: number; radius: number; cos: number; sin: number; second: boolean };
  const make = (x: number, y: number, radius: number, turn: number, second: boolean): Motif => ({ x, y, radius, cos: Math.cos(turn), sin: Math.sin(turn), second });
  let motifs: Motif[], k = 1;
  if (layout === 0) motifs = [make(0.5, 0.5, size * 0.45, base, false)];
  else if (layout === 1 || layout === 2) {
    const radius = size * Math.SQRT1_2 / 2;
    motifs = [make(0.25, 0.25, radius, base, false), make(0.75, 0.75, radius, base + (layout === 2 ? Math.PI : 0), true)];
  } else {
    k = 3;
    motifs = Array.from({ length: k * k }, (_, index) => {
      const i = index % k, j = Math.floor(index / k), r = (n: number) => cellRandom(seed, i, j, n);
      return make((i + 0.5 + 0.6 * (r(0) - 0.5)) / k, (j + 0.5 + 0.6 * (r(1) - 0.5)) / k, size * (0.7 + 0.3 * r(2)) * 0.42 / k, base + (r(3) - 0.5) * Math.PI * 1.2, (i + j) % 2 === 1);
    });
  }
  const inner = 1 / Math.max(0.2, 1 - outline);
  const colourOf = (m: Motif, x: number, y: number): Rgb | null => {
    const dx = x - m.x, dy = y - m.y, reach = m.radius * 1.1;
    if (dx * dx + dy * dy > reach * reach) return null;
    const lx = (m.cos * dx + m.sin * dy) / m.radius, ly = (-m.sin * dx + m.cos * dy) / m.radius;
    if (!insideMotif(shape, lx, ly)) return null;
    const fill = alt && m.second ? accent : motif, edge = alt && m.second ? motif : accent;
    return outline > 0 && !insideMotif(shape, lx * inner, ly * inner) ? edge : fill;
  };
  return (u, v) => {
    if (k === 1) {
      // Grid, half-drop and tossed motifs reach less than half a tile: only the nearest copy can cover (u, v).
      for (const m of motifs) { const hit = colourOf(m, u - Math.round(u - m.x), v - Math.round(v - m.y)); if (hit) return hit; }
      return ground;
    }
    const ci = Math.floor(u * k), cj = Math.floor(v * k);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const i = ci + di, j = cj + dj, m = motifs[((j % k + k) % k) * k + ((i % k + k) % k)];
      const hit = colourOf(m, u - Math.floor(i / k), v - Math.floor(j / k)); if (hit) return hit;
    }
    return ground;
  };
}
export function printColorAt(print: FabricPrint, u: number, v: number): Rgb | null { return printColorFunction(print)?.(u, v) ?? null; }

/**
 * RGBA pixels of a geometric tile, 3×3 supersampled; row 0 is the top (v = 1). Null for floral and image.
 * NEW (custom prints): a pixel whose four corners and centre agree is filled without the other samples, so
 * only pixels on an edge pay for all nine (every print's features are wider than a pixel at tile size).
 */
export function geometricTilePixels(print: FabricPrint, size = PRINT_TILE_SIZE): Uint8ClampedArray<ArrayBuffer> | null {
  const colourAt = printColorFunction(print); if (!colourAt) return null;
  const pixels = new Uint8ClampedArray(size * size * 4), samples = [1 / 6, 0.5, 5 / 6];
  let above: Rgb[] = Array.from({ length: size + 1 }, (_, column) => colourAt(column / size, 1)), below: Rgb[] = new Array(size + 1);
  const same = (a: Rgb, b: Rgb) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  for (let row = 0; row < size; row++) {
    for (let column = 0; column <= size; column++) below[column] = colourAt(column / size, 1 - (row + 1) / size);
    for (let column = 0; column < size; column++) {
      const at = (row * size + column) * 4, middle = colourAt((column + 0.5) / size, 1 - (row + 0.5) / size);
      if (same(middle, above[column]) && same(middle, above[column + 1]) && same(middle, below[column]) && same(middle, below[column + 1])) {
        pixels[at] = middle[0]; pixels[at + 1] = middle[1]; pixels[at + 2] = middle[2]; pixels[at + 3] = 255; continue;
      }
      supersample(row, column, at);
    }
    [above, below] = [below, above];
  }
  return pixels;
  function supersample(row: number, column: number, at: number): void {
    let r = 0, g = 0, b = 0;
    for (const sy of samples) for (const sx of samples) {
      const colour = colourAt!((column + sx) / size, 1 - (row + sy) / size);
      r += colour[0]; g += colour[1]; b += colour[2];
    }
    pixels[at] = r / 9; pixels[at + 1] = g / 9; pixels[at + 2] = b / 9; pixels[at + 3] = 255;
  }
}

function seededRandom(seed: number): () => number {
  let state = (seed * 2654435761 + 1013904223) >>> 0;
  return () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Scattered flowers, buds and leaves, each drawn with its wrap-around copies so the tile is seamless. */
function drawFloral(ctx: CanvasRenderingContext2D, print: FabricPrint, size: number): void {
  const [ground, petal = '#c4566e', centre = '#f2c14e', leaf = '#4f7d5c'] = print.colors;
  ctx.fillStyle = ground; ctx.fillRect(0, 0, size, size);
  const random = seededRandom(print.params.seed ?? 7), density = print.params.density ?? 0.6;
  const grid = Math.max(2, Math.round(2 + density * 3)), cell = size / grid;
  const motifs: Array<{ x: number; y: number; scale: number; turn: number; type: number }> = [];
  for (let gy = 0; gy < grid; gy++) for (let gx = 0; gx < grid; gx++) {
    motifs.push({ x: (gx + 0.15 + random() * 0.7) * cell, y: (gy + 0.15 + random() * 0.7) * cell, scale: cell * (0.2 + random() * 0.1), turn: random() * Math.PI * 2, type: 0 });
    for (let extra = 0; extra < 2; extra++) motifs.push({ x: (gx + random()) * cell, y: (gy + random()) * cell, scale: cell * (0.08 + random() * 0.06), turn: random() * Math.PI * 2, type: extra === 0 ? 1 : 2 });
  }
  const draw = (motif: typeof motifs[number]) => {
    const s = motif.scale;
    ctx.save(); ctx.translate(motif.x, motif.y); ctx.rotate(motif.turn);
    if (motif.type === 1) { // a leaf pair
      ctx.fillStyle = leaf;
      for (const side of [-1, 1]) { ctx.beginPath(); ctx.ellipse(side * s * 0.9, 0, s, s * 0.42, side * 0.35, 0, Math.PI * 2); ctx.fill(); }
      ctx.strokeStyle = leaf; ctx.lineWidth = Math.max(1, s * 0.12); ctx.beginPath(); ctx.moveTo(-s * 1.7, 0); ctx.lineTo(s * 1.7, 0); ctx.stroke();
    } else if (motif.type === 2) { // a bud
      ctx.fillStyle = petal; ctx.beginPath(); ctx.arc(0, 0, s * 0.55, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = centre; ctx.beginPath(); ctx.arc(0, 0, s * 0.2, 0, Math.PI * 2); ctx.fill();
    } else { // a flower: leaves behind, five petals, a centre
      ctx.fillStyle = leaf;
      for (const angle of [0.6, 2.9]) { ctx.save(); ctx.rotate(angle); ctx.beginPath(); ctx.ellipse(s * 1.25, 0, s * 0.75, s * 0.3, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
      ctx.fillStyle = petal;
      for (let k = 0; k < 5; k++) { ctx.save(); ctx.rotate(k * Math.PI * 2 / 5); ctx.beginPath(); ctx.ellipse(s * 0.55, 0, s * 0.55, s * 0.36, 0, 0, Math.PI * 2); ctx.fill(); ctx.restore(); }
      ctx.fillStyle = centre; ctx.beginPath(); ctx.arc(0, 0, s * 0.3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  };
  for (const type of [1, 2, 0]) for (const motif of motifs) if (motif.type === type) {
    for (const dy of [-size, 0, size]) for (const dx of [-size, 0, size]) draw({ ...motif, x: motif.x + dx, y: motif.y + dy });
  }
}

/** The tile as a canvas, `size`², upright. An image print without its image draws the plain ground. */
export function createPrintCanvas(print: FabricPrint, size = PRINT_TILE_SIZE, image?: CanvasImageSource | null): HTMLCanvasElement {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d'); if (!ctx) throw new Error('The browser could not draw the fabric print.');
  const pixels = geometricTilePixels(print, size);
  if (pixels) ctx.putImageData(new ImageData(pixels, size, size), 0, 0);
  else if (print.kind === 'floral') drawFloral(ctx, print, size);
  else {
    ctx.fillStyle = print.colors[0]; ctx.fillRect(0, 0, size, size);
    if (image) { ctx.imageSmoothingQuality = 'high'; ctx.drawImage(image, 0, 0, size, size); }
  }
  return canvas;
}

/** Key for reusing a tile: everything that changes its pixels, nothing that only moves it. */
export function printTileKey(print: FabricPrint | undefined): string {
  return print && print.kind !== 'none' ? JSON.stringify([print.kind, print.colors, print.params, print.image?.id ?? null]) : '';
}

/** A repeating texture on the second UV set (`uv1`), mipmapped and anisotropic so fine stripes hold still. */
export function createPrintTexture(canvas: HTMLCanvasElement, anisotropy = 8): THREE.CanvasTexture {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.channel = 1;
  texture.anisotropy = anisotropy;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function hasPrint(print: FabricPrint | undefined): print is FabricPrint {
  return !!print && print.kind !== 'none';
}
