// NEW: Shared, millimetre-based import contracts. Imported outlines are previewed before acceptance.
import type { BodyMeasurements, PatternPiece, Point2D } from '../types/garment';

export interface ImportContour {
  id: string;
  name: string;
  points: Point2D[]; // Millimetres, document coordinates (positive y points down).
  recommended: boolean;
  note?: string;
  sourcePage?: number;
  seamAllowanceMm?: number;
  /** NEW (holes): a page border or frame; never a piece that other outlines belong to. */
  frame?: boolean;
  /** NEW (sleeves): notches found on this outline, in its frame (src/import/notches.ts). */
  notches?: ImportNotch[];
}
/** NEW (sleeves): a notch position on an imported outline; 2 or 3 = a double or triple notch. */
export interface ImportNotch { x: number; y: number; count: 1 | 2 | 3 }

/**
 * NEW (holes): how an outline lies inside other outlines of the same document.
 * `hole`: inside a piece (cut-out or fisheye dart); by default imported as part of it.
 * `parallel`: runs along its container's edge, like a stitch line inside a cut line; a piece of its own.
 * `parentIds` lists the containing outlines that can own it, innermost first.
 */
export interface ContourNesting { kind: 'hole' | 'parallel'; parentIds: string[] }

export interface ImportPreview {
  sourceName: string;
  format: 'svg' | 'pdf' | 'native' | 'measurements';
  contours: ImportContour[];
  warnings: string[];
  widthMm: number;
  heightMm: number;
  imageUrl?: string;
  pageCount?: number;
  pageNumber?: number;
  measurementValues?: Partial<BodyMeasurements>;
  nativeVariables?: Record<string, number>; // Values in millimetres, converted on draft import.
  measurementRows?: Array<{ name: string; value: number; mappedTo?: keyof BodyMeasurements }>;
}

export interface PatternImportResult {
  pieces: PatternPiece[];
  warnings: string[];
  sourceName: string;
}

export const MAX_FILE_BYTES = 40 * 1024 * 1024;
export const MAX_XML_BYTES = 10 * 1024 * 1024;
export const MAX_CONTOURS = 250;
export const MAX_POINTS_PER_CONTOUR = 800;
/** ONLINE (bound 2): pdf.js skips an embedded image larger than this many pixels (16 megapixels). */
export const MAX_PDF_IMAGE_PIXELS = 16_000_000;
/**
 * ONLINE (Stage 6 review, F3): the path points read from one PDF page, curves counted as the points they are drawn
 * with. Each path was already held to 100,000 points; a page of many paths is held too, and the paths after this
 * many points are not read (the page image stays available for tracing).
 */
export const MAX_PDF_PAGE_PATH_POINTS = 2_000_000;
