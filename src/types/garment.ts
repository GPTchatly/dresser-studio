// NEW: persisted anatomical anchoring is independent of flat/wrapped cloth mapping.
export type BodyAlignmentAnchor = 'upper-body' | 'waist' | 'hips';
// NEW (sleeves): a sleeve starts wrapped around one arm.
export type LimbAnchor = 'left-arm' | 'right-arm';
// NEW (trousers): a trouser piece starts wrapped round one leg; 'legs' (placement controls only) recognises a whole pair.
export type LegAnchor = 'left-leg' | 'right-leg';
export type PlacementAnchor = BodyAlignmentAnchor | LimbAnchor | LegAnchor | 'legs';

export type ViewMode = '3d' | 'split' | '2d';
export type WorkMode = 'simulation' | 'model-editor';

export type SidebarTab =
  | 'avatar'
  | 'help'
  | 'world'
  | 'patterns'
  | 'cords'
  | 'fasteners'
  | 'bindings'
  | 'pins';

export type Tool2D = 'select' | 'pan' | 'pen' | 'seam' | 'allowance' | 'print' | 'notch';
export type Tool3D = 'orbit' | 'pan' | 'grab' | 'pin' | 'measure';
export type PoseType = 'A-pose' | 'T-pose' | 'Relaxed';
export type ViewportShadingMode = 'fabric';

export type ExportFormat = 'GLB' | 'FBX';
export type ExportMeshType = 'Skinned' | 'Static';
export type ExportDensity = 'Low Poly' | 'Medium Poly' | 'High Poly';
export type TexturePlacement = 'In model' | 'Separate';
export type TextureSize = 512 | 1024 | 2048;

export interface ExportModelOptions {
  type: ExportMeshType;
  density: ExportDensity;
  format: ExportFormat;
  solidify: boolean;
  includeMannequin: boolean;
  includeMaxDistance: boolean;
  includeTextures: boolean;
  texturePlacement: TexturePlacement;
  textureSize: TextureSize;
}

export interface MeshStats {
  objects: number;
  vertices: number;
  edges: number;
  faces: number;
  triangles: number;
  widthMm: number;
  heightMm: number;
  areaMm2: number;
  perimeterMm: number;
}

export interface Point2D {
  x: number; // in mm
  y: number; // in mm
}

export interface PanelPlacement3D {
  positionMm: [number, number, number];
  rotationDeg: [number, number, number];
  curvature: {
    axis: 'x' | 'y' | 'z';
    amount: number;
  };
}

// NEW: distinguish a sewing outline from a cut outline that already includes sewing space.
export type SeamAllowanceMode = 'none' | 'outside' | 'inside';

/**
 * NEW (sleeves): a notch (passmark) on the stitch line: `t` (0–1) along source edge `edge`, numbered as
 * sewing edges are (outline, then holes). Single, double or triple. Notches only mark positions; they
 * enter the physics through a seam's match points (SeamLink.matches).
 */
export interface PatternNotch { edge: number; t: number; count: 1 | 2 | 3 }

/**
 * NEW (sleeves): the arm a limb piece starts wrapped around, in world millimetres. Set by body alignment
 * (src/project/limbArrangement.ts) from the current mannequin, so the 3D mapping stays a pure function.
 */
export interface LimbFrame {
  /** Shoulder joint, elbow and wrist: the arm's axis (the A-pose forearm is bent forward). */
  rootMm: [number, number, number];
  elbowMm?: [number, number, number];
  endMm: [number, number, number];
  /** Unit vector across the axis on the arm's outer (upper) side; the grainline lies there. */
  outward: [number, number, number];
  /** Wrap radius of the sleeve's body, and how far along the axis the bicep line sits from the shoulder joint. */
  radiusMm: number;
  bicepMm: number;
  /** Wrap radius in bands along the arm, shoulder to wrist (arm plus clearance): the sleeve tapers with the arm. */
  profileMm?: number[];
  /** Each band's centre across the arm, as an offset from the joint line (it runs off-centre in the arm). */
  offsetsMm?: number[][];
  /** Each band's oval (half-extents outward and forward, arm plus clearance) that the sleeve's rows wrap on. */
  sectionMm?: number[][];
  /** The wrist and hand in the row planes: [along, offset x, y, z, half-extent outward, forward], clearance included. */
  handRowsMm?: number[][];
  /** Past the wrist the wrap widens by handBoostMm (ramping in from handFromMm along the arm) to clear the hand. */
  handBoostMm?: number;
  handFromMm?: number;
  /** +1: the pattern's +x side faces forward; −1: backward. */
  frontSign: 1 | -1;
}

/**
 * NEW (trousers): the leg a trouser piece starts wrapped round, in world millimetres. Set by body alignment
 * (src/project/legArrangement.ts) from the current mannequin and the pieces it is sewn to, so the 3D mapping stays a
 * pure function. Coordinates are mirrored per leg: x runs away from the body's middle, z forward.
 */
export interface LegFrame {
  /** The leg: +1 the mannequin's left (world +x), −1 its right. */
  side: 1 | -1;
  /** +1 when the pattern's +across side is the inner (crotch and inseam) side; −1 the other. */
  innerSign: 1 | -1;
  /** Height (mm) at which the pattern's crotch line (its widest row) starts. */
  crotchYmm: number;
  /**
   * Rows along the grain, shared by the front and back of one leg: [w, y, k, kind, cx, cz, xStart, zFront, zBack,
   * r0…r31].
   * w is the distance from the crotch line (up positive), y the row's height, k how much the body's outline (with
   * clearance) is enlarged so the front and back go round it, kind 0 a loop round the leg and 1 half the torso
   * closed along the body's middle, (xStart, zFront…zBack) where the front and back start (the outline's straight side
   * on the body's middle, or one point), and r the outline's radii about (cx, cz) at 32 even angles.
   */
  rows: number[][];
}

export interface PatternPiece {
  id: string;
  name: string;
  side: 'front' | 'back';
  points: Point2D[];
  /**
   * NEW (holes): closed inner loops in the same frame as `points`: cut-outs, or fisheye darts once
   * their two sides are sewn. Their edges are numbered after the outline's (src/project/pieceLoops.ts).
   * Absent or empty = no holes.
   */
  holes?: Point2D[][];
  /** NEW (sleeves): passmarks on the stitch line. Absent or empty = none. */
  notches?: PatternNotch[];
  seamAllowanceMm: number;
  // NEW: null edge overrides inherit the piece width; zero represents an edge on a fold.
  seamAllowanceMode?: SeamAllowanceMode;
  seamAllowanceOverridesMm?: Array<number | null>;
  color: string;
  symmetry?: boolean;
  placement3D: PanelPlacement3D;
  // NEW: imported panel arrangement, drafting-table location and explicit temporary support.
  // NEW (sleeves): 'limb' wraps the piece around an arm (bodyAlignment 'left-arm' or 'right-arm').
  // NEW (trousers): 'leg' wraps it round a leg (bodyAlignment 'left-leg' or 'right-leg').
  arrangement?: 'wrapped' | 'flat' | 'limb' | 'leg';
  // NEW: automatically positioned pieces follow body changes; explicit moves opt out.
  bodyAlignment?: BodyAlignmentAnchor | LimbAnchor | LegAnchor | 'manual';
  /** NEW (sleeves): a limb piece normally faces its front by the notches; true turns it round the arm. */
  limbFlip?: boolean;
  /** NEW (sleeves): present with arrangement 'limb'. */
  limbFrame?: LimbFrame;
  /** NEW (trousers): a leg piece's inner (crotch) side is found from its seams or shape; true takes the other side. */
  legFlip?: boolean;
  /** NEW (trousers): present with arrangement 'leg'. */
  legFrame?: LegFrame;
  layoutOffsetMm?: Point2D;
  pinTop?: boolean;
  // NEW (prints): display only; never part of the physics signature, so they never reset the drape.
  /** Grainline in the piece's 2D frame, degrees counter-clockwise; 0 = +Y as drawn. */
  grainDeg?: number;
  /** Slides the print on this piece (pattern millimetres), for matching across seams. */
  printOffsetMm?: Point2D;
  /** Which way the drawing faces when worn: auto (from the drape), as drawn, or mirrored. */
  printFace?: PrintFace;
}

export type PrintFace = 'auto' | 'as-drawn' | 'mirrored';
// NEW (custom prints): chevron, argyle, windowpane, herringbone, animal and motif (the print designer).
export type PrintKind = 'none' | 'stripes' | 'gingham' | 'tartan' | 'polka' | 'houndstooth' | 'floral' | 'chevron' | 'argyle' | 'windowpane' | 'herringbone' | 'animal' | 'motif' | 'image';
export interface PrintImage { id: string; name: string; widthPx: number; heightPx: number }
// NEW (prints): a repeating print on the fabric. It changes only the look, never the physics.
export interface FabricPrint {
  kind: PrintKind;
  /** 1–4 colours; the first is the ground. */
  colors: string[];
  /** One tile on the fabric, 3–600 mm. */
  repeatMm: number;
  /** Against the grain, degrees: 0, 45 (bias), 90 or any. */
  angleDeg: number;
  /** Kind-specific: stripe ratio, dot size, half drop, tartan sett, motif density, seed; motif shape, layout, size, turn, outline, alt. */
  params: Record<string, number>;
  /** id = SHA-256 of the stored image (IndexedDB `dresser-assets`). */
  image?: PrintImage;
}

export interface SeamLink {
  id: string;
  fromPieceId: string;
  toPieceId: string;
  color: string;
  // NEW: explicitly sew polygon edges rather than guessing a connection from piece names.
  fromEdge?: number;
  toEdge?: number;
  // NEW: a sewing edge may contain several source segments, including both sides
  // of a closed dart. Indices follow the original contour; dart legs are skipped.
  fromEdges?: number[];
  toEdges?: number[];
  kind?: 'seam' | 'dart';
  reverse?: boolean;
  /**
   * NEW (sleeves): the part of each chain that is sewn, as fractions of the chain's stitch length in the
   * chain's own direction. Default [0, 1]: the whole chain, as before.
   */
  fromSpan?: [number, number];
  toSpan?: [number, number];
  /**
   * NEW (sleeves): points that meet, [from, to], fractions of each chain's stitch length (the same frame
   * as the spans). Between them the longer side is eased evenly. Absent = even ease over the whole span.
   */
  matches?: Array<[number, number]>;
  /** NEW (sleeves): the links of one seam sewn to several edges share this id. */
  group?: string;
  /** NEW (sleeves): 'fine' samples the seam densely enough for gathers to fold. */
  detail?: 'auto' | 'fine';
}

// NEW (fabric model 2): "classic" is one rubber-like sheet, the same in every direction (the physics of
// every earlier project); "textile" ("Woven / knit") has threads along and across the grainline.
export type FabricPhysics = 'classic' | 'textile';
/** NEW (fabric model 2): a fabric's physical constants, SI units (docs/PHYSICS.md "Fabric model 2"). */
export interface TextileProperties {
  kind: 'woven' | 'knit';
  /** The Stiffness (0–1) at which bendingRigidity applies; the slider scales it from there. */
  referenceStiffness: number;
  /** N·m */
  bendingRigidity: number;
  /** In-plane shear, N/m. */
  shearModulus: number;
  /** Thread stiffness along the grainline (warp, or a knit's wales) and across it (weft, courses), N/m. */
  warpStiffness: number;
  weftStiffness: number;
  /** Share of the thread stiffness kept when a thread is shortened, 0–1: below 1 the cloth folds rather than shrinks. */
  compression: number;
  /** Friction against the body and against itself. */
  friction: number;
  clothFriction: number;
}

export interface FabricPreset {
  id: string;
  name: string;
  baseColor: string;
  roughness: number;
  metallic: number;
  weightGsm: number;
  drapeStiffness: number;
  print?: FabricPrint;
  /** NEW (fabric model 2): absent means classic. */
  physics?: FabricPhysics;
  /** NEW (fabric model 2): presets only; other fabrics look theirs up by ID or use a generic woven. */
  textile?: TextileProperties;
}

export interface GarmentTemplate {
  id: string;
  templateNumber: string;
  name: string;
  category: string;
  audience: 'women' | 'men' | 'unisex';
  pieces: PatternPiece[];
  seamLinks: SeamLink[];
  fabric: FabricPreset;
}

// NEW: convenient import for native measurement-file readers.
export type { BodyMeasurements } from './mannequin';
