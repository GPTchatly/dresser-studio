// NEW (appearance step 5): hair styles as guide strands (PLAN-appearance-and-prints.md §4.2).
// Each guide is one hair card: a polyline from root to tip with a width and an outward direction per point.
// Roots are spread over the scalp inside a hairline; each style's recipe grows them with a comb direction,
// gravity, lift off the scalp and collision with the head and the body. Seeded: the same settings and body
// always give the same hair.
import type { BodyCollider, BodyContact } from '../../physics/bodyCollider';
import type { AppearanceSettings } from '../appearance';
import type { MessageKey } from '../../i18n/index';
import type { HeadFit } from './head';
import { headNormal, hugHead, keepOutside, shellRadius, surfacePoint, toHead, unitLength } from './head';

export type HairSettings = AppearanceSettings['hair'];

export interface HairGuide {
  /** Root to tip, metres, three per point. */
  points: Float32Array;
  /** Card width at each point, metres. */
  widths: Float32Array;
  /** Outward direction at each point (the card faces it), unit. */
  normals: Float32Array;
  /** 0 = inner layer (darker, under), 1 = outer layer. */
  layer: number;
  /** Brightness of this card, about 1. */
  tone: number;
  /** Texture variant (0–3). */
  variant: number;
  /** NEW (step 6): height above the cloth this card rests at, metres (the outer layer rests higher). */
  clearance: number;
  /** NEW (step 6): a card of a tail or braid follows that tail's centre line: point k follows chain point offset + k. */
  chain?: { index: number; offset: number };
}

/** Extra solid parts of a style: the bun's core and the bands of ponytails and braids. */
export interface HairSolid {
  kind: 'core' | 'tie' | 'tie-end';
  /** A torus: centre, axis (unit), major and tube radius, metres. */
  centre: [number, number, number]; axis: [number, number, number]; radius: number; tube: number;
  /** NEW (step 6): the centre-line point of a tail it sits on; it moves with it when the hair rests on the cloth. */
  anchor?: { chain: number; point: number };
}

/** NEW (step 6): the centre line of a tail or braid, and how far above the cloth each point rests (its half depth). */
export interface HairChain { points: Float32Array; clearance: Float32Array }

export interface HairGuides { guides: HairGuide[]; solids: HairSolid[]; chains?: HairChain[] }

/** v1 styles (clear of the dress). */
export const HAIR_STYLES_V1 = ['none', 'pixie', 'bob', 'top-bun', 'high-ponytail'] as const;
/** NEW (step 6): long styles, which reach the dress and rest on it (§4.4). */
export const HAIR_STYLES_V2 = ['long-straight', 'long-waves', 'low-ponytail', 'braid', 'curly'] as const;
/** Every style, in the order the panel lists them. */
export const HAIR_STYLES = [...HAIR_STYLES_V1, ...HAIR_STYLES_V2] as const;
/** Styles whose hair below the chin lies on the shoulders and back: in the walk it follows the upper body. */
export const HAIR_FOLLOWS_BODY: ReadonlySet<string> = new Set<string>(HAIR_STYLES_V2);
export const HAIR_STYLE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  none: 'None', pixie: 'Pixie crop', bob: 'Bob', 'top-bun': 'Top bun', 'high-ponytail': 'High ponytail',
  'long-straight': 'Long straight', 'long-waves': 'Long waves', 'low-ponytail': 'Low ponytail', braid: 'Single braid', curly: 'Curly volume',
});
/** NEW (i18n, M2/M3): each style's name in the catalog, shown in the page's language (HAIR_STYLE_LABELS stays English). */
export const HAIR_STYLE_KEYS: Readonly<Record<typeof HAIR_STYLES[number], MessageKey>> = Object.freeze({
  none: 'look.hairNone', pixie: 'look.hairPixie', bob: 'look.hairBob', 'top-bun': 'look.hairTopBun', 'high-ponytail': 'look.hairHighPonytail',
  'long-straight': 'look.hairLongStraight', 'long-waves': 'look.hairLongWaves', 'low-ponytail': 'look.hairLowPonytail', braid: 'look.hairBraid', curly: 'look.hairCurly',
});
/** Which options a style uses. NEW (i18n, M2/M3): `lengthKey` is the length control's name in the catalog. */
export const HAIR_STYLE_OPTIONS: Readonly<Record<string, { part: boolean; fringe: boolean; length: string; lengthKey: MessageKey; volume: boolean }>> = Object.freeze({
  pixie: { part: true, fringe: true, length: 'Length', lengthKey: 'look.length', volume: true },
  bob: { part: true, fringe: true, length: 'Length', lengthKey: 'look.length', volume: true },
  'top-bun': { part: false, fringe: true, length: 'Bun size', lengthKey: 'look.bunSize', volume: true },
  'high-ponytail': { part: false, fringe: true, length: 'Tail length', lengthKey: 'look.tailLength', volume: true },
  'long-straight': { part: true, fringe: true, length: 'Length', lengthKey: 'look.length', volume: true },
  'long-waves': { part: true, fringe: true, length: 'Length', lengthKey: 'look.length', volume: true },
  'low-ponytail': { part: false, fringe: true, length: 'Tail length', lengthKey: 'look.tailLength', volume: true },
  braid: { part: false, fringe: true, length: 'Braid length', lengthKey: 'look.braidLength', volume: true },
  curly: { part: true, fringe: true, length: 'Length', lengthKey: 'look.length', volume: true },
});

/** A small seeded generator (mulberry32). */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashSettings(settings: HairSettings): number {
  const text = `${settings.style}|${settings.length.toFixed(3)}|${settings.volume.toFixed(3)}|${settings.part}|${settings.fringe}`;
  let hash = 2166136261;
  for (let k = 0; k < text.length; k++) { hash ^= text.charCodeAt(k); hash = Math.imul(hash, 16777619); }
  return hash >>> 0;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const smooth = (edge0: number, edge1: number, x: number) => { const t = clamp((x - edge0) / (edge1 - edge0), 0, 1); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const normalize = (v: number[]) => { const length = Math.hypot(v[0], v[1], v[2]) || 1; v[0] /= length; v[1] /= length; v[2] /= length; return v; };
const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * The hairline, as the lowest head-frame height (q.y) with hair for each azimuth from the front
 * (0 = forehead, π/2 = over the ear, π = nape). Calibrated on renders of the default body.
 */
const HAIRLINE: ReadonlyArray<[number, number]> = [
  [0, 0.38], [0.35, 0.35], [0.6, 0.26], [0.8, 0.1], [0.98, -0.07], [1.16, -0.25], [1.3, -0.33], [1.42, -0.2], [1.5, -0.08],
  [1.82, -0.12], [2.0, -0.45], [2.3, -0.8], [2.7, -1.05], [Math.PI, -1.12],
];
function hairlineHeight(azimuth: number): number {
  const a = Math.abs(azimuth);
  for (let k = 1; k < HAIRLINE.length; k++) if (a <= HAIRLINE[k][0]) {
    const [a0, y0] = HAIRLINE[k - 1], [a1, y1] = HAIRLINE[k];
    return y0 + (y1 - y0) * (a - a0) / (a1 - a0);
  }
  return HAIRLINE[HAIRLINE.length - 1][1];
}

/** Hair density (0–1) at a head direction: 1 well inside the hairline, fading over its edge, 0 outside. */
export function scalpDensity(head: HeadFit, ux: number, uy: number, uz: number): number {
  const radius = shellRadius(head, ux, uy, uz), qy = uy * radius, qz = uz * radius;
  const azimuth = Math.atan2(ux, uz);
  // Low on the head only the back counts: steep directions under the jaw meet the neck, not the nape.
  const underneath = smooth(-0.8, -1.0, qy) * (1 - smooth(-0.25, -0.45, qz));
  // A short fade: roots reach the line evenly, so it reads as one clean edge.
  return smooth(hairlineHeight(azimuth) - 0.02, hairlineHeight(azimuth) + 0.06, qy) * (1 - underneath);
}

/** True if a world point is inside (or within `margin` of) an ear's box. */
function nearEar(head: HeadFit, p: number[], margin: number): boolean {
  return head.ears.some((ear) => Math.abs(p[0] - ear.centre[0]) < ear.half[0] + margin && Math.abs(p[1] - ear.centre[1]) < ear.half[1] + margin && Math.abs(p[2] - ear.centre[2]) < ear.half[2] + margin);
}

interface Root { u: number[]; q: number[]; point: number[]; density: number }
/** Roots sit just off the skin (metres), clear of the shell's sampling error. */
const ROOT_LIFT = 0.0006;

/** Roots spread evenly over the scalp (a jittered Fibonacci sphere in head directions), kept by density. */
function scalpRoots(head: HeadFit, count: number, random: () => number): Root[] {
  const roots: Root[] = [], golden = Math.PI * (3 - Math.sqrt(5));
  for (let k = 0; k < count; k++) {
    const y = 1 - 2 * (k + 0.5 + (random() - 0.5) * 0.8) / count, r = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = k * golden + (random() - 0.5) * golden * 0.8;
    const u = [Math.sin(theta) * r, y, Math.cos(theta) * r];
    const density = scalpDensity(head, u[0], u[1], u[2]);
    if (density <= 0.02 || random() > density) continue;
    const radius = shellRadius(head, u[0], u[1], u[2]);
    roots.push({ u, q: [u[0] * radius, u[1] * radius, u[2] * radius], point: surfacePoint(head, u[0], u[1], u[2], ROOT_LIFT), density });
  }
  return roots;
}

interface GrowOptions {
  steps: number;
  step: number;
  /** Stiffness: share of the last direction kept each step. */
  stiffness: number;
  /** Pull of gravity at arc length s (metres). */
  gravity: (s: number) => number;
  /** Comb direction (world, unit) and its pull at a point. */
  comb?: (p: number[], s: number) => [number[], number];
  /** Lift off the head surface at arc length s, metres. */
  lift: (s: number) => number;
  /** Stop before this point? */
  stop?: (p: number[], s: number) => boolean;
  /** Random sway per step. */
  noise: number;
  /** Keep the strand beside the face below the brows (down-falling styles). */
  faceGuard?: boolean;
  /** Share (0–1) of any float above the lift that is pulled back toward the head each step: short hair lies down. */
  hug?: number;
  /** NEW (step 6): step length below the chin (long hair is coarser there), metres. */
  lowStep?: number;
  /** NEW (step 6): clearance from the neck, shoulders and back at arc length s (default 4 mm). */
  bodyMargin?: (s: number) => number;
  /** NEW (step 6): where a strand lying on an upward-facing surface (a shoulder) slides to, world unit vector. */
  shelf?: (p: number[]) => number[];
  width: (t: number) => number;
}

const contact: BodyContact = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };

/** Below the brows and in front of the ears, hair hangs beside the face, not over it. */
function guardFace(head: HeadFit, p: number[], lift: number): void {
  const ear = head.ears[0].centre[2];
  const below = smooth(head.browY + 0.05, head.browY - 0.005, p[1]), front = smooth(ear - 0.03, ear + 0.01, p[2]);
  const guard = (head.semi[0] * 0.97 + lift) * below * front;
  if (Math.abs(p[0]) < guard) p[0] = (p[0] >= 0 ? 1 : -1) * guard;
}

/** Grows one strand from a root over the head, under its comb and gravity, kept outside head and body. */
function grow(head: HeadFit, collider: BodyCollider | null, start: number[], direction: number[], options: GrowOptions, random: () => number): number[][] {
  const points = [start.slice()], t = normalize(direction.slice());
  const p = start.slice();
  let s = 0;
  for (let k = 0; k < options.steps; k++) {
    const g = options.gravity(s);
    const next = [t[0] * options.stiffness, t[1] * options.stiffness - g, t[2] * options.stiffness];
    if (options.comb) { const [c, w] = options.comb(p, s); next[0] += c[0] * w; next[1] += c[1] * w; next[2] += c[2] * w; }
    next[0] += (random() - 0.5) * options.noise; next[1] += (random() - 0.5) * options.noise; next[2] += (random() - 0.5) * options.noise;
    normalize(next);
    const step = options.lowStep && p[1] < head.chinY ? options.lowStep : options.step;
    const candidate = [p[0] + next[0] * step, p[1] + next[1] * step, p[2] + next[2] * step];
    // Well below the chin the head is far away: long hair (grown with a low step) only meets the body there.
    if (!options.lowStep || candidate[1] > head.chinY - 0.04) keepOutside(head, candidate, options.lift(s + step), smooth(0, 0.025, s + step));
    if (options.hug) hugHead(head, candidate, options.lift(s + step), options.hug);
    if (options.faceGuard) guardFace(head, candidate, options.lift(s + step));
    const margin = options.bodyMargin?.(s + step) ?? 0.004;
    if (collider && candidate[1] < head.chinY + 0.03 && collider.project(candidate[0], candidate[1], candidate[2], margin, contact)) {
      candidate[0] = contact.x; candidate[1] = contact.y; candidate[2] = contact.z;
      // Lying on top of the shoulder, long hair slides off it to the front or the back instead of along it.
      if (options.shelf && contact.ny > 0.3) {
        const slide = options.shelf(candidate), amount = step * 0.8 * contact.ny;
        candidate[0] += slide[0] * amount; candidate[1] += slide[1] * amount; candidate[2] += slide[2] * amount;
      }
      // In a crease (shoulder and arm) leaving one surface can bring the point near the other: settle it.
      if (options.lowStep) for (let pass = 0; pass < 4 && collider.project(candidate[0], candidate[1], candidate[2], margin, contact); pass++) { candidate[0] = contact.x; candidate[1] = contact.y; candidate[2] = contact.z; }
    }
    if (options.stop?.(candidate, s + step)) break;
    const moved = [candidate[0] - p[0], candidate[1] - p[1], candidate[2] - p[2]];
    const length = Math.hypot(moved[0], moved[1], moved[2]);
    if (length < 1e-6) break;
    t[0] = moved[0] / length; t[1] = moved[1] / length; t[2] = moved[2] / length;
    p[0] = candidate[0]; p[1] = candidate[1]; p[2] = candidate[2];
    s += length;
    points.push(p.slice());
  }
  return points;
}

/** Cards narrow toward the hairline, so its edge breaks into fine strands instead of square card ends. */
function atEdge(root: Root, width: (t: number) => number): (t: number) => number {
  const share = lerp(0.4, 1, smooth(0.25, 0.9, root.density));
  return (t) => width(t) * share;
}

/** A guide from a polyline: widths by the profile, outward directions from the head (or a given function). */
function toGuide(head: HeadFit, points: number[][], width: (t: number) => number, layer: number, random: () => number, outward?: (p: number[], k: number) => number[]): HairGuide | null {
  if (points.length < 3) return null;
  const count = points.length, guide: HairGuide = {
    points: new Float32Array(count * 3), widths: new Float32Array(count), normals: new Float32Array(count * 3),
    layer, tone: 0.92 + random() * 0.16, variant: Math.floor(random() * 4), clearance: 0,
  };
  // Resting on the cloth, the outer layer lies over the inner one; the tone spreads the cards a little.
  guide.clearance = 0.0025 + 0.0025 * layer + 0.0015 * (guide.tone - 0.92) / 0.16;
  const lengths = [0];
  for (let k = 1; k < count; k++) lengths.push(lengths[k - 1] + Math.hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1], points[k][2] - points[k - 1][2]));
  const total = lengths[count - 1] || 1;
  for (let k = 0; k < count; k++) {
    guide.points.set(points[k], k * 3);
    guide.widths[k] = width(lengths[k] / total);
    guide.normals.set(outward ? outward(points[k], k) : headNormal(head, points[k][0], points[k][1], points[k][2]), k * 3);
  }
  return guide;
}

/** Card width along a strand: full from the root, a little wider mid-length, tapering at the tip. */
const cardWidth = (base: number) => (t: number) => base * (0.85 + 0.3 * Math.sin(Math.PI * Math.min(1, t / 0.75))) * (1 - 0.6 * smooth(0.72, 1, t));

/** Tangent of the head surface nearest to a wanted direction at a point. */
function tangent(head: HeadFit, p: number[], wanted: number[]): number[] {
  const n = headNormal(head, p[0], p[1], p[2]);
  const along = dot(wanted, n);
  return normalize([wanted[0] - n[0] * along, wanted[1] - n[1] * along, wanted[2] - n[2] * along]);
}

/** Side of the part a root lies on: +1 combs toward the body's left (+x), −1 toward its right. */
function partSide(settings: HairSettings, q: number[]): number {
  const partX = settings.part === 'left' ? 0.3 : settings.part === 'right' ? -0.3 : 0;
  return q[0] >= partX ? 1 : -1;
}
/** Front patch whose hair falls forward as a fringe. */
function inFringe(q: number[]): boolean {
  return q[2] > 0.42 && q[1] > 0.15 && Math.abs(q[0]) < 0.62;
}

/** Down-falling styles: the comb leads away from the part and back behind the crown; gravity does the rest. */
function combAway(head: HeadFit, settings: HairSettings, root: Root, sweepForward: number): number[] {
  const side = partSide(settings, root.q), q = root.q;
  const front = smooth(-0.55, 0.25, q[2]);
  const wanted = normalize([lerp(0, side, front), lerp(-0.9, -0.15, front), lerp(-0.6, sweepForward, front)]);
  return tangent(head, root.point, wanted);
}

function growFringe(head: HeadFit, collider: BodyCollider | null, root: Root, random: () => number, liftBase: number, cutY: number, sweep: number): number[][] {
  const start = root.point.slice();
  const forward = tangent(head, start, normalize([sweep * 0.35, -0.1, 1]));
  return grow(head, collider, start, forward, {
    steps: 45, step: 0.004, stiffness: 0.8, gravity: (s) => 0.15 + 0.6 * smooth(0.01, 0.04, s), noise: 0.06,
    comb: () => [[sweep * 0.2, 0, 1], 0.15], lift: (s) => liftBase + 0.02 * s, width: () => 0,
    stop: (p) => p[1] < cutY,
  }, random);
}

/** Pixie crop: short layers lying close to the head, longer on top and swept forward and to the side. */
function pixie(head: HeadFit, collider: BodyCollider | null, settings: HairSettings, random: () => number): HairGuides {
  const guides: HairGuide[] = [], scale = head.semi[1] / 0.085;
  const top = (0.04 + 0.035 * settings.length) * scale, sides = (0.02 + 0.015 * settings.length) * scale, nape = 0.014 * scale;
  const volume = settings.volume;
  for (const layer of [0, 1]) {
    for (const root of scalpRoots(head, layer ? 3000 : 1900, random)) {
      const q = root.q, side = partSide(settings, q);
      const reach = lerp(lerp(nape, sides, smooth(-1.3, -0.5, q[1])), top, smooth(-0.1, 0.75, q[1])) * (0.8 + random() * 0.35);
      // On top the hair sweeps forward (over the forehead with a fringe) and away from the part; at the sides
      // and the nape it lies down and back.
      const front = smooth(-0.3, 0.6, q[2]) * smooth(0.0, 0.6, q[1]);
      const forward = settings.fringe ? 0.9 : -0.3;
      const wanted = normalize([side * lerp(0.4, 0.7, front), lerp(-0.8, -0.05, front), lerp(-0.5, forward, front)]);
      const start = root.point.slice(), comb = tangent(head, start, wanted);
      const fringeCut = head.browY + 0.012 * scale;
      // Sideburns grow in front of the ear and may pass beside it.
      const sideburn = root.point[1] < head.ears[0].centre[1] + head.ears[0].half[1] && root.point[2] > head.ears[0].centre[2] + head.ears[0].half[2];
      const points = grow(head, collider, start, comb, {
        steps: Math.max(3, Math.round(reach / 0.004)), step: 0.004, stiffness: 0.86, gravity: () => 0.12, noise: 0.1, hug: 0.45,
        comb: () => [comb, 0.2],
        lift: (s) => (layer ? 0.002 + 0.003 * volume : 0.0008) + 0.05 * s * volume,
        width: () => 0, stop: (p) => (!sideburn && nearEar(head, p, 0.003)) || (p[1] < fringeCut && p[2] > head.ears[0].centre[2] + 0.02 && Math.abs(p[0]) < head.semi[0] * 0.75),
      }, random);
      const guide = toGuide(head, points, atEdge(root, cardWidth((layer ? 0.0065 : 0.009) * scale)), layer, random);
      if (guide) guides.push(guide);
    }
  }
  return { guides, solids: [] };
}

/** Bob: falls from the part over the ears to a level cut (chin length by default), tips turned under. */
function bob(head: HeadFit, collider: BodyCollider | null, settings: HairSettings, random: () => number): HairGuides {
  const guides: HairGuide[] = [], scale = head.semi[1] / 0.085, face = head.eyeY - head.chinY;
  const cut = head.eyeY - face * lerp(0.5, 1.15, settings.length);
  const volume = settings.volume;
  for (const layer of [0, 1]) {
    for (const root of scalpRoots(head, layer ? 1300 : 900, random)) {
      const q = root.q;
      let points: number[][];
      if (settings.fringe && inFringe(q)) {
        points = growFringe(head, collider, root, random, 0.002 + 0.003 * volume * layer, head.browY + 0.002 * scale, 0);
      } else {
        const start = root.point.slice(), comb = combAway(head, settings, root, -0.35);
        // Slightly longer at the front (an A-line), level all round.
        const ragged = (random() - 0.5) * 0.006 * scale;
        const cutAt = (p: number[]) => cut + ragged - 0.01 * smooth(head.origin[2] - 0.02, head.origin[2] + 0.08, p[2]);
        points = grow(head, collider, start, comb, {
          steps: 70, step: 0.006, stiffness: 0.85, faceGuard: true, gravity: (s) => 0.08 + 0.25 * smooth(0.0, 0.05, s), noise: 0.04,
          comb: (_, s) => [comb, 0.3 * (1 - smooth(0, 0.04, s))],
          lift: (s) => (layer ? 0.0025 : 0.001) + Math.min(0.004 + 0.012 * volume, (0.04 + 0.1 * volume) * s),
          width: () => 0, stop: (p) => p[1] < cutAt(p),
        }, random);
        turnUnder(head, collider, points, 0.012 * scale, 0.004 + 0.003 * volume);
      }
      const guide = toGuide(head, points, atEdge(root, cardWidth((layer ? 0.014 : 0.018) * scale)), layer, random);
      if (guide) guides.push(guide);
    }
  }
  return { guides, solids: [] };
}

/** Bends the last `reach` metres of a strand toward the neck, so a cut end turns under. */
function turnUnder(head: HeadFit, collider: BodyCollider | null, points: number[][], reach: number, depth: number): void {
  let s = 0;
  for (let k = points.length - 1; k > 0 && s < reach; k--) {
    const p = points[k], t = 1 - s / reach;
    const inward = normalize([head.origin[0] - p[0], 0, head.origin[2] - 0.01 - p[2]]);
    p[0] += inward[0] * depth * t * t; p[2] += inward[2] * depth * t * t;
    keepOutside(head, p, 0.002);
    if (collider && collider.project(p[0], p[1], p[2], 0.003, contact)) { p[0] = contact.x; p[1] = contact.y; p[2] = contact.z; }
    s += Math.hypot(p[0] - points[k - 1][0], p[1] - points[k - 1][1], p[2] - points[k - 1][2]);
  }
}

/** Directions along great circles through the given unit directions, about `step` radians apart. */
function slerpPath(legs: number[][], step: number): number[][] {
  const out: number[][] = [legs[0]];
  for (let k = 1; k < legs.length; k++) {
    const from = legs[k - 1], to = legs[k], angle = Math.acos(clamp(dot(from, to), -1, 1));
    const steps = Math.max(1, Math.ceil(angle / step)), sin = Math.sin(angle) || 1;
    for (let j = 1; j <= steps; j++) {
      const t = j / steps, a = Math.sin((1 - t) * angle) / sin, b = Math.sin(t * angle) / sin;
      out.push(angle < 1e-6 ? to : [a * from[0] + b * to[0], a * from[1] + b * to[1], a * from[2] + b * to[2]]);
    }
  }
  return out;
}

/** Strands from every root to a tie point, along the scalp (the path turns from the root's direction to the tie's). */
function gathered(head: HeadFit, settings: HairSettings, tie: number[], random: () => number, collider: BodyCollider | null, guides: HairGuide[]): void {
  const scale = head.semi[1] / 0.085, tieLength = Math.hypot(tie[0], tie[1], tie[2]);
  const tu = [tie[0] / tieLength, tie[1] / tieLength, tie[2] / tieLength];
  for (const layer of [0, 1]) {
    for (const root of scalpRoots(head, layer ? 1500 : 1100, random)) {
      if (settings.fringe && inFringe(root.q)) {
        const points = growFringe(head, collider, root, random, 0.002 + 0.002 * layer, head.browY + 0.002 * scale, 0);
        const guide = toGuide(head, points, atEdge(root, cardWidth((layer ? 0.009 : 0.012) * scale)), layer, random);
        if (guide) guides.push(guide);
        continue;
      }
      const u = root.u;
      if (Math.acos(clamp(dot(u, tu), -1, 1)) < 0.12) continue;
      // Hair from in front of and beside the ears is brushed up over them, never across them.
      const ear = head.ears[root.point[0] >= 0 ? 0 : 1], earTop = ear.centre[1] + ear.half[1];
      const legs: number[][] = [u];
      if (root.point[1] < earTop + 0.015 && Math.abs(root.point[0]) > head.semi[0] * 0.55 && root.point[2] > ear.centre[2] - 0.035) {
        // In front of the ear it first rises straight up, then passes above the ear.
        if (root.point[2] > ear.centre[2] + ear.half[2]) legs.push(normalize(toHead(head, root.point[0] * 0.92, earTop + 0.02, root.point[2]).slice()));
        else legs.push(normalize(toHead(head, ear.centre[0] * 0.9, earTop + 0.022, ear.centre[2] - 0.005).slice()));
      }
      legs.push(tu);
      const directions = slerpPath(legs, 0.08), points: number[][] = [];
      directions.forEach((d, k) => {
        const t = k / (directions.length - 1);
        // Tight to the scalp, gathering a little more bulk near the tie.
        const lift = (layer ? 0.0018 : 0.0008) + (0.001 + 0.004 * settings.volume) * smooth(0.6, 1, t) + 0.0012 * settings.volume * Math.sin(Math.PI * t);
        points.push(surfacePoint(head, d[0], d[1], d[2], lift));
      });
      const guide = toGuide(head, points, atEdge(root, (t) => (layer ? 0.012 : 0.016) * scale * (1 - 0.65 * smooth(0.5, 1, t))), layer, random);
      if (guide) guides.push(guide);
    }
  }
}

/** Top bun: everything gathered to the top of the head, wound into a bun. */
function topBun(head: HeadFit, collider: BodyCollider | null, settings: HairSettings, random: () => number): HairGuides {
  const guides: HairGuide[] = [], scale = head.semi[1] / 0.085;
  const tie = [0, 0.97, -0.22];
  gathered(head, settings, tie, random, collider, guides);
  const tu = normalize(tie.slice()), base = surfacePoint(head, tu[0], tu[1], tu[2], 0.003);
  const axis = headNormal(head, base[0], base[1], base[2]);
  const tube = (0.011 + 0.006 * settings.volume) * scale, radius = (0.014 + 0.012 * settings.length) * scale;
  const centre = [base[0] + axis[0] * tube * 0.95, base[1] + axis[1] * tube * 0.95, base[2] + axis[2] * tube * 0.95];
  const e1 = normalize(cross(axis, [1, 0, 0])), e2 = normalize(cross(axis, e1));
  for (const layer of [0, 1]) {
    const cards = layer ? 150 : 90;
    for (let k = 0; k < cards; k++) {
      const phase = random() * Math.PI * 2, minor = random() * Math.PI * 2, turns = 0.55 + random() * 0.3, coil = 1.2 + random() * 0.6;
      const out = tube * (layer ? 1.0 + random() * 0.12 : 0.92), points: number[][] = [], normals: number[][] = [];
      for (let j = 0; j <= 28; j++) {
        const s = j / 28, phi = phase + s * Math.PI * 2 * turns, theta = minor + s * Math.PI * 2 * coil;
        const radial = [Math.cos(phi) * e1[0] + Math.sin(phi) * e2[0], Math.cos(phi) * e1[1] + Math.sin(phi) * e2[1], Math.cos(phi) * e1[2] + Math.sin(phi) * e2[2]];
        const n = normalize([Math.cos(theta) * radial[0] + Math.sin(theta) * axis[0], Math.cos(theta) * radial[1] + Math.sin(theta) * axis[1], Math.cos(theta) * radial[2] + Math.sin(theta) * axis[2]]);
        points.push([centre[0] + radial[0] * radius + n[0] * out, centre[1] + radial[1] * radius + n[1] * out, centre[2] + radial[2] * radius + n[2] * out]);
        normals.push(n);
      }
      const guide = toGuide(head, points, () => (layer ? 0.009 : 0.012) * scale, layer, random, (_, j) => normals[j]);
      if (guide) guides.push(guide);
    }
  }
  return { guides, solids: [{ kind: 'core', centre: centre as [number, number, number], axis: axis as [number, number, number], radius, tube: tube * 0.88 }] };
}

/** High ponytail: gathered to the back of the crown, held by a band, the tail hanging down the back. */
function highPonytail(head: HeadFit, collider: BodyCollider | null, settings: HairSettings, random: () => number): HairGuides {
  const guides: HairGuide[] = [], scale = head.semi[1] / 0.085;
  const tie = [0, 0.62, -0.82];
  gathered(head, settings, tie, random, collider, guides);
  const tu = normalize(tie.slice()), base = surfacePoint(head, tu[0], tu[1], tu[2], 0.004);
  const out = headNormal(head, base[0], base[1], base[2]);
  const bandRadius = 0.008 * scale, length = (0.15 + 0.25 * settings.length) * scale;
  // The tail's centre line: out of the band, over the back of the head and down, clear of head and back.
  const thickness = (0.022 + 0.02 * settings.volume) * scale;
  const start = [base[0] + out[0] * 0.006, base[1] + out[1] * 0.006, base[2] + out[2] * 0.006];
  const spine = grow(head, collider, start, normalize([out[0], out[1] - 0.2, out[2]]), {
    steps: Math.ceil(length / 0.006), step: 0.006, stiffness: 0.85, gravity: (s) => 0.12 + 0.5 * smooth(0.0, 0.05, s), noise: 0,
    lift: () => thickness, width: () => 0,
  }, () => 0.5);
  // Frames along the centre line.
  const frames = spine.map((p, k) => {
    const next = spine[Math.min(spine.length - 1, k + 1)], previous = spine[Math.max(0, k - 1)];
    const t = normalize([next[0] - previous[0], next[1] - previous[1], next[2] - previous[2]]);
    const n1 = normalize(cross(t, [1, 0, 0])), n2 = normalize(cross(t, n1));
    return { p, t, n1, n2 };
  });
  const total = spine.length - 1;
  const tailRadius = (s: number) => lerp(bandRadius, thickness, smooth(0, 0.3, s)) * (1 - 0.45 * smooth(0.6, 1, s));
  for (const layer of [0, 1]) {
    const cards = layer ? 300 : 160;
    for (let k = 0; k < cards; k++) {
      const angle = random() * Math.PI * 2, depth = layer ? 0.8 + random() * 0.25 : 0.25 + random() * 0.5;
      const reach = 0.6 + random() * 0.4, wave = random() * Math.PI * 2, spread = (random() - 0.5) * 0.5;
      const points: number[][] = [], normals: number[][] = [];
      const last = Math.max(3, Math.round(total * reach));
      for (let j = 0; j <= last; j++) {
        const { p, n1, n2 } = frames[j], s = j / total;
        const a = angle + spread * s + 0.2 * Math.sin(wave + s * 9) * s;
        const radial = [Math.cos(a) * n1[0] + Math.sin(a) * n2[0], Math.cos(a) * n1[1] + Math.sin(a) * n2[1], Math.cos(a) * n1[2] + Math.sin(a) * n2[2]];
        const r = tailRadius(s) * depth;
        const point = [p[0] + radial[0] * r, p[1] + radial[1] * r, p[2] + radial[2] * r];
        keepOutside(head, point, 0.002);
        if (collider && point[1] < head.chinY + 0.03 && collider.project(point[0], point[1], point[2], 0.004, contact)) { point[0] = contact.x; point[1] = contact.y; point[2] = contact.z; }
        points.push(point); normals.push(radial);
      }
      const guide = toGuide(head, points, (t) => (layer ? 0.008 : 0.011) * scale * (1 - 0.6 * smooth(0.75, 1, t)), layer, random, (_, j) => normals[j]);
      if (guide) { guide.chain = { index: 0, offset: 0 }; guides.push(guide); }
    }
  }
  const t0 = frames[Math.min(2, frames.length - 1)].t;
  // NEW (step 6): the tail rests on the cloth as a whole, by its centre line.
  const chain = tailChain(spine, (j) => tailRadius(j / total));
  return { guides, chains: [chain], solids: [{ kind: 'tie', centre: [start[0], start[1], start[2]], axis: [t0[0], t0[1], t0[2]], radius: bandRadius + 0.0025 * scale, tube: 0.0028 * scale, anchor: { chain: 0, point: 0 } }] };
}

/**
 * NEW (step 6): a tail's centre line as a chain, resting on the cloth by its half depth at each point, with room
 * for the cards' spread and the back's muscles either side of the spine.
 */
function tailChain(spine: number[][], halfDepth: (j: number) => number): HairChain {
  const points = new Float32Array(spine.length * 3), clearance = new Float32Array(spine.length);
  spine.forEach((p, j) => { points.set(p, j * 3); clearance[j] = halfDepth(j) * 1.1 + 0.004; });
  return { points, clearance };
}

// ---------------------------------------------------------------------------------------------------
// NEW (appearance step 6): long styles (PLAN §4.2 v2). They reach the dress: below the chin they are grown
// against the body, and the viewport rests them on the cloth after every cloth frame (onCloth.ts).

/** Height of the body (crown to soles) relative to the default body. Long hair is measured on it. */
const bodyScale = (head: HeadFit) => Math.max(0.5, (head.topY - head.floorY) / 1.68);

/** A seeded number in [0, 1) for a pair of integers (a clump of neighbouring roots). */
function hash01(a: number, b: number): number {
  let h = Math.imul((a + 1013) * 73856093 ^ (b + 7919) * 19349663, 0x9e3779b1);
  h ^= h >>> 15; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}
/** Neighbouring roots share a clump: their waves and curls keep step, so they read as locks. */
function clumpOf(root: Root, across: number): number {
  const azimuth = Math.atan2(root.u[0], root.u[2]), elevation = Math.asin(clamp(root.u[1], -1, 1));
  return hash01(Math.floor((azimuth / Math.PI + 1) * across), Math.floor((elevation / Math.PI + 0.5) * across * 0.5));
}

/** Arc length at each point of a polyline. */
function arcLengths(points: number[][]): number[] {
  const lengths = [0];
  for (let k = 1; k < points.length; k++) lengths.push(lengths[k - 1] + Math.hypot(points[k][0] - points[k - 1][0], points[k][1] - points[k - 1][1], points[k][2] - points[k - 1][2]));
  return lengths;
}

/** Frame of a hanging strand at point k: along it, away from the body's vertical axis, and across. */
function strandFrame(head: HeadFit, points: number[][], k: number): { t: number[]; out: number[]; side: number[] } {
  const a = points[Math.max(0, k - 1)], b = points[Math.min(points.length - 1, k + 1)];
  const t = normalize([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
  const p = points[k], out = normalize([p[0] - head.origin[0], 0, p[2] - head.origin[2] + 0.02]);
  const side = normalize(cross(t, out));
  return { t, out: normalize(cross(side, t)), side };
}

/**
 * Facing of long hair: the head's outward direction above the chin, the body surface's under the hair below
 * it (the shoulder's top, the back), so cards lie flat where a lock bends over the shoulder.
 */
function hangingNormal(head: HeadFit, collider: BodyCollider | null): (p: number[]) => number[] {
  const probe: BodyContact = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
  return (p) => {
    const n = headNormal(head, p[0], p[1], p[2]), below = smooth(head.chinY + 0.02, head.chinY - 0.04, p[1]);
    if (!below) return n;
    let body = normalize([p[0] - head.origin[0], 0, p[2] - head.origin[2] + 0.02]);
    if (collider?.project(p[0], p[1], p[2], 0.06, probe)) body = [probe.nx, probe.ny, probe.nz];
    return normalize([lerp(n[0], body[0], below), lerp(n[1], body[1], below), lerp(n[2], body[2], below)]);
  };
}

/** Keeps a reshaped point off the head (above the chin) and off the body (below it). */
function settle(head: HeadFit, collider: BodyCollider | null, p: number[], margin: number): void {
  if (p[1] > head.chinY - 0.04) keepOutside(head, p, 0.002);
  for (let pass = 0; pass < 4 && collider && p[1] < head.chinY + 0.03 && collider.project(p[0], p[1], p[2], margin, contact); pass++) { p[0] = contact.x; p[1] = contact.y; p[2] = contact.z; }
}

/** Arc length where a strand first drops below a height (or `fallback` if it never does). */
function startBelow(points: number[][], lengths: number[], y: number, fallback: number): number {
  for (let k = 0; k < points.length; k++) if (points[k][1] < y) return Math.min(lengths[k], fallback);
  return fallback;
}

/** Waves across the strand below the ears; the amplitude grows over the first 8 cm. */
function addWaves(head: HeadFit, collider: BodyCollider | null, points: number[][], phase: number, amplitude: number, wavelength: number, margin: number): void {
  const lengths = arcLengths(points), start = startBelow(points, lengths, head.eyeY - 0.01, 0.12);
  const frames = points.map((_, k) => strandFrame(head, points, k));
  points.forEach((p, k) => {
    const s = lengths[k]; if (s <= start) return;
    const a = amplitude * smooth(start, start + 0.08, s), angle = phase + 2 * Math.PI * (s - start) / wavelength;
    const { side, out } = frames[k], across = Math.sin(angle) * a, depth = 0.35 * Math.cos(angle) * a;
    p[0] += side[0] * across + out[0] * depth; p[1] += side[1] * across + out[1] * depth; p[2] += side[2] * across + out[2] * depth;
    settle(head, collider, p, margin);
  });
}

/** Curls: the strand coils around its own path below the brows. Returns the outward direction of each point. */
function addCurls(head: HeadFit, collider: BodyCollider | null, points: number[][], phase: number, radius: number, pitch: number, margin: number): number[][] {
  const facing = hangingNormal(head, collider);
  const lengths = arcLengths(points), start = startBelow(points, lengths, head.browY, 0.1);
  const frames = points.map((_, k) => strandFrame(head, points, k)), normals: number[][] = [];
  points.forEach((p, k) => {
    const s = lengths[k];
    if (s <= start) { normals.push(facing(p)); return; }
    const r = radius * smooth(start, start + 0.05, s), angle = phase + 2 * Math.PI * (s - start) / pitch;
    const { side, out } = frames[k], radial = normalize([Math.cos(angle) * out[0] + Math.sin(angle) * side[0], Math.cos(angle) * out[1] + Math.sin(angle) * side[1], Math.cos(angle) * out[2] + Math.sin(angle) * side[2]]);
    p[0] += radial[0] * r; p[1] += radial[1] * r; p[2] += radial[2] * r;
    settle(head, collider, p, margin);
    // Near the root the card still faces away from the head; down the coil it faces out of the coil.
    normals.push(r < radius * 0.3 ? facing(p) : radial);
  });
  return normals;
}

/**
 * Long hair (straight, waves or curls): it falls away from the part like the bob, then over the shoulders to a
 * slightly rounded cut on the back. Most locks from in front of the ears fall in front of the shoulders.
 */
function longHair(head: HeadFit, collider: BodyCollider | null, settings: HairSettings, random: () => number, kind: 'straight' | 'waves' | 'curly'): HairGuides {
  const guides: HairGuide[] = [], scale = head.semi[1] / 0.085, body = bodyScale(head), volume = settings.volume, curly = kind === 'curly';
  // The cut, below the chin: just past the shoulders to the waist (curls: to below the shoulder blades).
  const drop = (curly ? lerp(0.1, 0.3, settings.length) : lerp(0.14, 0.42, settings.length)) * body;
  const cutY = head.chinY - drop;
  for (const layer of [0, 1]) {
    // Curls: an inner layer of loose waves for body, and ringlets over it.
    const ringlets = curly && layer === 1;
    for (const root of scalpRoots(head, curly ? (layer ? 330 : 420) : (layer ? 650 : 760), random)) {
      const q = root.q;
      if (settings.fringe && inFringe(q)) {
        const points = growFringe(head, collider, root, random, 0.002 + 0.003 * volume * layer, head.browY + 0.002 * scale, 0);
        const guide = toGuide(head, points, atEdge(root, cardWidth((layer ? 0.014 : 0.018) * scale)), layer, random);
        if (guide) guides.push(guide);
        continue;
      }
      const start = root.point.slice(), comb = combAway(head, settings, root, -0.35);
      const azimuth = Math.abs(Math.atan2(q[0], q[2]));
      const front = azimuth < 1.2 && random() < 0.7;
      const ragged = (random() - 0.5) * 0.014 * body;
      // Locks in front rest on the chest, a little shorter; at the back the middle hangs longest.
      const cutAt = (p: number[]) => front ? cutY + 0.05 * body + ragged : cutY + ragged - 0.03 * body * (1 - smooth(0.02, 0.15, Math.abs(p[0])));
      const lift = curly
        ? (s: number) => (layer ? 0.004 : 0.0015) + Math.min(0.01 + 0.025 * volume, (0.12 + 0.2 * volume) * s)
        : (s: number) => (layer ? 0.0025 : 0.001) + Math.min(0.004 + 0.012 * volume, (0.04 + 0.1 * volume) * s);
      const margin = curly ? 0.006 + 0.006 * layer + 0.012 * volume : 0.004 + 0.003 * layer + 0.003 * volume;
      const points = grow(head, collider, start, comb, {
        steps: 260, step: 0.006, lowStep: ringlets ? 0.0055 : 0.011, stiffness: curly ? 0.8 : 0.86, faceGuard: true,
        gravity: (s) => (curly ? 0.05 : 0.08) + (curly ? 0.3 : 0.5) * smooth(0, 0.05, s), noise: curly ? 0.05 : 0.03,
        comb: (p, s) => {
          if (p[1] > head.chinY) return [comb, 0.3 * (1 - smooth(0, 0.04, s))];
          // Below the chin the hair hangs; a lock wider than the neck is drawn in, so it never slides out to
          // the shoulder's tip and down the arm. Curls spread out a little.
          const wide = -Math.sign(p[0]) * smooth(0.08 * body, 0.14 * body, Math.abs(p[0])), spread = curly ? Math.sign(p[0]) * 0.3 * volume : 0;
          return [normalize([wide + spread, -1, 0]), 0.4 * Math.abs(wide) + 0.15 * Math.abs(spread)];
        },
        shelf: () => [0, 0, front ? 1 : -1],
        lift, bodyMargin: () => margin, width: () => 0, stop: (p) => p[1] < cutAt(p),
      }, random);
      const clump = clumpOf(root, curly ? 22 : 14);
      let normals: number[][] | undefined;
      const facing = hangingNormal(head, collider);
      if (kind === 'waves') addWaves(head, collider, points, clump * Math.PI * 2, (0.007 + 0.008 * volume) * scale, (0.07 + 0.02 * clump) * body, margin);
      else if (curly && !ringlets) addWaves(head, collider, points, clump * Math.PI * 2, (0.012 + 0.01 * volume) * scale, 0.045 * body, margin);
      else if (ringlets) normals = addCurls(head, collider, points, clump * Math.PI * 2, (0.007 + 0.004 * volume) * scale, (0.028 + 0.008 * clump) * body, margin);
      const width = ringlets ? (t: number) => 0.012 * scale * (1 - 0.5 * smooth(0.85, 1, t)) : cardWidth((layer ? 0.017 : 0.021) * scale);
      const guide = toGuide(head, points, atEdge(root, width), layer, random, normals ? (_, k) => normals![k] : (p) => facing(p));
      if (guide) guides.push(guide);
    }
  }
  return { guides, solids: [] };
}

/**
 * A tail's centre line hanging from a band at the nape down the back. It is grown against the body with its
 * own half depth as the margin, so the tail lies on the back instead of in it. Returns the line and frames
 * (along it, across the back, and away from it).
 */
function hangingTail(head: HeadFit, collider: BodyCollider | null, start: number[], length: number, halfDepth: number) {
  const spine = grow(head, collider, start, normalize([0, -1, -0.45]), {
    steps: Math.ceil(length / 0.008), step: 0.008, stiffness: 0.8, gravity: (s) => 0.2 + 0.5 * smooth(0, 0.04, s), noise: 0,
    // A tail lies against the back rather than hanging in the air behind it.
    comb: (_, s) => [[0, 0, 1], 0.12 * smooth(0.03, 0.08, s)],
    lift: () => halfDepth, bodyMargin: () => halfDepth * 1.1 + 0.003, width: () => 0,
  }, () => 0.5);
  const frames = spine.map((p, k) => {
    const next = spine[Math.min(spine.length - 1, k + 1)], previous = spine[Math.max(0, k - 1)];
    const t = normalize([next[0] - previous[0], next[1] - previous[1], next[2] - previous[2]]);
    const side = normalize(cross([0, 0, 1], t)), out = normalize(cross(side, t));
    return { p, t, side, out };
  });
  return { spine, frames, lengths: arcLengths(spine) };
}

/** Low ponytail: gathered at the nape, the tail lying down the back, a little flattened. */
function lowPonytail(head: HeadFit, collider: BodyCollider | null, settings: HairSettings, random: () => number): HairGuides {
  const guides: HairGuide[] = [], scale = head.semi[1] / 0.085, body = bodyScale(head);
  const tie = [0, -0.36, -0.93];
  gathered(head, settings, tie, random, collider, guides);
  const tu = normalize(tie.slice()), base = surfacePoint(head, tu[0], tu[1], tu[2], 0.004), outward = headNormal(head, base[0], base[1], base[2]);
  const bandRadius = 0.008 * scale, thickness = (0.021 + 0.018 * settings.volume) * scale, flat = 0.6;
  const start = [base[0] + outward[0] * 0.007, base[1] + outward[1] * 0.007, base[2] + outward[2] * 0.007];
  const { spine, frames, lengths } = hangingTail(head, collider, start, (0.16 + 0.3 * settings.length) * body, thickness * flat);
  const total = lengths[lengths.length - 1] || 1;
  const radius = (s: number) => lerp(bandRadius, thickness, smooth(0, 0.25, s)) * (1 - 0.45 * smooth(0.6, 1, s));
  for (const layer of [0, 1]) {
    for (let k = 0; k < (layer ? 300 : 170); k++) {
      const angle = random() * Math.PI * 2, depth = layer ? 0.8 + random() * 0.25 : 0.25 + random() * 0.5;
      const reach = 0.65 + random() * 0.35, wave = random() * Math.PI * 2, spread = (random() - 0.5) * 0.5;
      const points: number[][] = [], normals: number[][] = [];
      for (let j = 0; j < spine.length && lengths[j] <= total * reach + 1e-9; j++) {
        const { p, side, out } = frames[j], s = lengths[j] / total;
        const a = angle + spread * s + 0.2 * Math.sin(wave + s * 9) * s;
        const r = radius(s) * depth;
        const point = [p[0] + (Math.cos(a) * side[0] + Math.sin(a) * out[0] * flat) * r, p[1] + (Math.cos(a) * side[1] + Math.sin(a) * out[1] * flat) * r, p[2] + (Math.cos(a) * side[2] + Math.sin(a) * out[2] * flat) * r];
        if (point[1] > head.chinY - 0.04) keepOutside(head, point, 0.002);
        points.push(point); normals.push(normalize([Math.cos(a) * side[0] + Math.sin(a) * out[0], Math.cos(a) * side[1] + Math.sin(a) * out[1], Math.cos(a) * side[2] + Math.sin(a) * out[2]]));
      }
      const guide = toGuide(head, points, (t) => (layer ? 0.008 : 0.011) * scale * (1 - 0.6 * smooth(0.75, 1, t)), layer, random, (_, j) => normals[j]);
      if (guide) { guide.chain = { index: 0, offset: 0 }; guides.push(guide); }
    }
  }
  const t0 = frames[Math.min(2, frames.length - 1)].t;
  const chain = tailChain(spine, (j) => radius(lengths[j] / total) * flat);
  return { guides, chains: [chain], solids: [{ kind: 'tie', centre: [start[0], start[1], start[2]], axis: [t0[0], t0[1], t0[2]], radius: bandRadius + 0.0025 * scale, tube: 0.0028 * scale, anchor: { chain: 0, point: 0 } }] };
}

/**
 * Single braid: gathered at the nape, then three bundles woven down the back (each crosses over the middle in
 * turn), a band, and a short loose end.
 */
function braid(head: HeadFit, collider: BodyCollider | null, settings: HairSettings, random: () => number): HairGuides {
  const guides: HairGuide[] = [], scale = head.semi[1] / 0.085, body = bodyScale(head);
  const tie = [0, -0.36, -0.93];
  gathered(head, settings, tie, random, collider, guides);
  const tu = normalize(tie.slice()), base = surfacePoint(head, tu[0], tu[1], tu[2], 0.004), outward = headNormal(head, base[0], base[1], base[2]);
  const bundle = (0.008 + 0.005 * settings.volume) * scale, across = 1.15 * bundle, deep = 0.7 * bundle, period = 6 * bundle;
  const plait = (0.14 + 0.3 * settings.length) * body, tuft = 0.05 * scale, halfDepth = deep + bundle;
  const start = [base[0] + outward[0] * 0.007, base[1] + outward[1] * 0.007, base[2] + outward[2] * 0.007];
  const { spine, frames, lengths } = hangingTail(head, collider, start, plait + tuft, halfDepth);
  const end = Math.min(plait, lengths[lengths.length - 1] - 0.01);
  let endIndex = 0;
  while (endIndex < spine.length - 1 && lengths[endIndex + 1] <= end) endIndex++;
  for (let strand = 0; strand < 3; strand++) {
    const phase = (strand * 2 * Math.PI) / 3;
    for (const layer of [0, 1]) {
      for (let k = 0; k < (layer ? 90 : 50); k++) {
        const angle = random() * Math.PI * 2, depth = layer ? 0.75 + random() * 0.3 : 0.2 + random() * 0.5, loose = 0.6 + random() * 0.4;
        const points: number[][] = [], normals: number[][] = [];
        for (let j = 0; j < spine.length; j++) {
          const { p, side, out } = frames[j], s = lengths[j];
          if (s > end + tuft * loose) break;
          const turn = (2 * Math.PI * s) / period, ramp = smooth(0, 0.03, s), taper = 1 - 0.4 * smooth(end * 0.75, end, s);
          // Past the band the bundles merge into a loose, flaring end.
          const woven = s <= end, flare = woven ? 0 : smooth(end, end + tuft, s);
          const weave = woven ? ramp * taper : 0;
          const centre = [
            p[0] + side[0] * across * Math.sin(turn + phase) * weave + out[0] * deep * Math.sin(2 * (turn + phase)) * weave,
            p[1] + side[1] * across * Math.sin(turn + phase) * weave + out[1] * deep * Math.sin(2 * (turn + phase)) * weave,
            p[2] + side[2] * across * Math.sin(turn + phase) * weave + out[2] * deep * Math.sin(2 * (turn + phase)) * weave,
          ];
          const r = woven ? bundle * taper * lerp(0.55, 1, ramp) : bundle * (0.6 + 1.1 * flare);
          const a = angle + 0.6 * turn, radial = normalize([Math.cos(a) * side[0] + Math.sin(a) * out[0], Math.cos(a) * side[1] + Math.sin(a) * out[1], Math.cos(a) * side[2] + Math.sin(a) * out[2]]);
          const point = [centre[0] + radial[0] * r * depth, centre[1] + radial[1] * r * depth, centre[2] + radial[2] * r * depth];
          if (point[1] > head.chinY - 0.04) keepOutside(head, point, 0.002);
          points.push(point); normals.push(radial);
        }
        const guide = toGuide(head, points, (t) => (layer ? 0.007 : 0.009) * scale * (1 - 0.5 * smooth(0.9, 1, t)), layer, random, (_, j) => normals[j]);
        if (guide) { guide.chain = { index: 0, offset: 0 }; guides.push(guide); }
      }
    }
  }
  const t0 = frames[Math.min(2, frames.length - 1)].t, te = frames[endIndex].t, pe = spine[endIndex];
  const chain = tailChain(spine, (j) => lengths[j] <= end ? halfDepth * (1 - 0.4 * smooth(end * 0.75, end, lengths[j])) : bundle * (0.6 + 1.1 * smooth(end, end + tuft, lengths[j])));
  return {
    guides, chains: [chain], solids: [
      { kind: 'tie', centre: [start[0], start[1], start[2]], axis: [t0[0], t0[1], t0[2]], radius: 0.008 * scale + 0.0025 * scale, tube: 0.0028 * scale, anchor: { chain: 0, point: 0 } },
      { kind: 'tie-end', centre: [pe[0], pe[1], pe[2]], axis: [te[0], te[1], te[2]], radius: bundle * 0.75, tube: 0.0026 * scale, anchor: { chain: 0, point: endIndex } },
    ],
  };
}

/** The guides of a style on this head. `collider` keeps strands off the neck and shoulders. */
export function generateHairGuides(head: HeadFit, collider: BodyCollider | null, settings: HairSettings): HairGuides {
  const random = seededRandom(hashSettings(settings));
  switch (settings.style) {
    case 'pixie': return pixie(head, collider, settings, random);
    case 'bob': return bob(head, collider, settings, random);
    case 'top-bun': return topBun(head, collider, settings, random);
    case 'high-ponytail': return highPonytail(head, collider, settings, random);
    case 'long-straight': return longHair(head, collider, settings, random, 'straight');
    case 'long-waves': return longHair(head, collider, settings, random, 'waves');
    case 'curly': return longHair(head, collider, settings, random, 'curly');
    case 'low-ponytail': return lowPonytail(head, collider, settings, random);
    case 'braid': return braid(head, collider, settings, random);
    default: return { guides: [], solids: [] };
  }
}

/** Head-frame height of a world point (for tests and the scalp cap). */
export const headHeight = (head: HeadFit, p: number[]) => toHead(head, p[0], p[1], p[2])[1];
export { unitLength };
