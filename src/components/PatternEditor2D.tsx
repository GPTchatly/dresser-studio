// UPDATED: dimensioned pattern table with gesture-level edits, explicit edge sewing and polygon drafting.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MousePointer2, Hand, PenTool, ZoomOut, ZoomIn, Maximize2, Link2, Check, X, Scissors, FlipHorizontal2, FlipVertical2, CopyPlus, Move, Shirt, Ruler } from 'lucide-react';
import type { FabricPreset, PatternNotch, PatternPiece, Point2D, SeamLink, Tool2D } from '../types/garment';
import { nearestEdgePosition, normalizeNotches, toggleNotchAt } from '../project/notches';
import { hasPrint, PRINT_TILE_SIZE, printTileKey, tileToPattern } from '../fabric/prints';
import { getPrintTile, printImageEvents } from '../fabric/printImages';
import type { SelectedEdge } from './WorkspacePanels';
import { pieceOffset, polygonSelfIntersects } from '../project/patternGeometry';
import { getPatternOutlines } from '../project/seamAllowance';
import { analyzePatternTopology, seamEdgeIndices } from '../project/sewingTopology';
import { placeSewingAction } from '../viewport/sewingActionPlacement';
import { useAside } from './overlayRoom'; // NEW (i18n, M2/M3, AC-7, R9)
import { indexSewnEdges, selectedSeamEdges, sewnSeamAtEdge } from '../project/seamSelection';
import type { MirrorAxis } from '../project/patternTransforms';
import { edgeEnds, holeGeometryError, pieceEdgeCount, pieceLoops, pieceVertices, pointInPiece, pointInPolygon, withVertex } from '../project/pieceLoops';
// NEW (i18n, M2/M3): the table's own words in the page's language (editor.*): its tools, hints and notices, and the words
// it draws on the canvas (drawn again when the language changes). Edge and hole numbers (E3, H1.2) and units stay as they are.
import { currentLocale, t } from '../i18n/index';
import type { MessageKey, Params, Text } from '../i18n/index';

interface PatternEditor2DProps {
  pieces: PatternPiece[];
  selectedPieceId: string | null;
  onSelectPiece: (id: string | null) => void;
  /** NEW (holes): `holes` is passed when a hole point moved. */
  onUpdatePiecePoints: (pieceId: string, points: Point2D[], holes?: Point2D[][]) => void;
  onUpdatePieceLayout: (pieceId: string, offset: Point2D) => void;
  onCreatePiece: (points: Point2D[]) => boolean;
  keyboardEnabled: boolean;
  patternFilter: string;
  seamLinks: SeamLink[];
  selectedEdges: SelectedEdge[];
  selectedSeamId: string | null;
  onSeamSelect: (id: string | null) => void;
  /** NEW (i18n, M3): a picked segment comes with the message of its label, which App writes (labelledEdge). */
  onEdgeSelect: (edge: SelectedEdge, label?: { key: MessageKey; params?: Params }) => void;
  tool: Tool2D;
  onToolChange: (tool: Tool2D) => void;
  onNotify: (message: Text) => void;
  allowanceEdge: SelectedEdge | null;
  onAllowanceEdgeSelect: (edge: SelectedEdge) => void;
  onMirrorPiece: (id: string, axis: MirrorAxis, copy: boolean) => void;
  /** NEW (prints): the fabric (its print fills the outlines), which pieces face the body when worn, and the Move print tool. */
  fabric?: FabricPreset;
  printFaces?: Record<string, boolean>;
  onUpdatePrintOffset?: (pieceId: string, offset: Point2D) => void;
  /** NEW (sleeves): the Notch tool adds or removes notches on a piece. */
  onUpdateNotches?: (pieceId: string, notches: PatternNotch[]) => void;
  /** NEW (sleeves): "Sew to several edges" is on: the first edge is sewn to all the others. */
  multiSewing?: boolean;
  onSewEdges?: () => void;
  sewActionDisabled?: boolean;
  /** NEW (multi-pattern): the open pattern's tab. Each pattern keeps its own view of the table. */
  documentKey?: string;
}
interface TableView { zoom: number; x: number; y: number }
interface DragState { kind: 'pan' | 'vertex' | 'piece' | 'print'; pointerX: number; pointerY: number; view: TableView; piece?: PatternPiece; vertex?: number; points?: Point2D[]; holes?: Point2D[][]; offset?: Point2D; printOffset?: Point2D; moved: boolean; inspectSeamId?: string | null }
const NO_FACES: Record<string, boolean> = {};
// The inks of the sheet: front pieces blue, back pieces red, sewing green, the highlighter for what is selected.
const INK_FRONT = '#12355b', INK_BACK = '#d42b3a', INK_TEXT = '#14202e', INK_MUTED = '#556474', MARK = '#ffd400', GREEN = '#197a42', AMBER = '#8a5300';
const distanceToSegment = (p: Point2D, a: Point2D, b: Point2D) => { const length = (b.x - a.x) ** 2 + (b.y - a.y) ** 2; const t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (length || 1))); return Math.hypot(p.x - a.x - t * (b.x - a.x), p.y - a.y - t * (b.y - a.y)); };
// NEW (holes): a click inside a hole is not on the piece.
function inside(point: Point2D, outlines: { cut: Point2D[]; cutHoles: Point2D[][] } | undefined, piece: PatternPiece): boolean {
  return outlines ? pointInPiece(point, outlines.cut, outlines.cutHoles) : pointInPiece(point, piece.points, piece.holes);
}

export function PatternEditor2D({ pieces, selectedPieceId, onSelectPiece, onUpdatePiecePoints, onUpdatePieceLayout, onCreatePiece, keyboardEnabled, patternFilter, seamLinks, selectedEdges, selectedSeamId, onSeamSelect, onEdgeSelect, tool, onToolChange, onNotify, allowanceEdge, onAllowanceEdgeSelect, onMirrorPiece, fabric, printFaces = NO_FACES, onUpdatePrintOffset, onUpdateNotches, multiSewing = false, onSewEdges, sewActionDisabled = false, documentKey = '' }: PatternEditor2DProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null), containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 500, height: 600 });
  const [view, setView] = useState<TableView>({ zoom: 0.25, x: 150, y: 460 });
  const [draft, setDraft] = useState<Point2D[]>([]);
  const [tick, setTick] = useState(0);
  const drag = useRef<DragState | null>(null);
  const pickedEdge = useRef<{ documentKey: string; pieceId: string; edgeIndex: number; segmentIndex: number; fraction: number } | null>(null);
  // NEW (prints): the same tile as the 3D view, filled into each cut outline with the same transform.
  const [showPrint, setShowPrint] = useState(true);
  const [printTile, setPrintTile] = useState<HTMLCanvasElement | null>(null);
  const print = hasPrint(fabric?.print) ? fabric!.print! : null, printKey = printTileKey(fabric?.print), [printImagesRevision, setPrintImagesRevision] = useState(0);
  useEffect(() => { const changed = () => setPrintImagesRevision((value) => value + 1); printImageEvents.addEventListener('change', changed); return () => printImageEvents.removeEventListener('change', changed); }, []);
  useEffect(() => {
    let cancelled = false;
    if (!print) { setPrintTile(null); return; }
    void getPrintTile(print, PRINT_TILE_SIZE).then(({ canvas }) => { if (!cancelled) setPrintTile(canvas); }).catch(() => { if (!cancelled) setPrintTile(null); });
    return () => { cancelled = true; };
  }, [printKey, printImagesRevision]);
  // NEW: reuse physical cut/stitch geometry while panning and zooming.
  const outlinesById = useMemo(() => new Map(pieces.map((piece) => [piece.id, getPatternOutlines(piece)])), [pieces]);
  // NEW: dart closures join sewing boundaries without moving the editable cutting outline.
  const sewingById = useMemo(() => new Map(pieces.map((piece) => [piece.id, analyzePatternTopology(piece, seamLinks)])), [pieces, seamLinks]);
  // NEW: saved connections can be inspected without reusing the two-edge authoring selection.
  const sewnEdgesByPiece = useMemo(() => indexSewnEdges(seamLinks), [seamLinks]);
  const inspectedEdges = useMemo(() => selectedSeamEdges(seamLinks.find((seam) => seam.id === selectedSeamId)), [seamLinks, selectedSeamId]);
  const visible = useMemo(() => pieces.filter((piece) => patternFilter === 'ALL' || piece.side === patternFilter), [pieces, patternFilter]);
  const screen = (point: Point2D): Point2D => ({ x: view.x + point.x * view.zoom, y: view.y - point.y * view.zoom });
  const world = (point: Point2D): Point2D => ({ x: (point.x - view.x) / view.zoom, y: (view.y - point.y) / view.zoom });
  const fit = useCallback(() => {
    const items = pieces.filter((piece) => patternFilter === 'ALL' || piece.side === patternFilter);
    const points = items.flatMap((piece) => { const offset = pieceOffset(piece); return (outlinesById.get(piece.id)?.cut ?? piece.points).map((point) => ({ x: point.x + offset.x, y: point.y + offset.y })); });
    if (!points.length) return;
    const xs = points.map((point) => point.x), ys = points.map((point) => point.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    // The pieces are fitted into the part of the table that the tool strip on the left leaves free.
    const left = (containerRef.current?.querySelector<HTMLElement>('.tool-strip')?.offsetWidth ?? 40) + 34, right = 30;
    const zoom = Math.max(0.025, Math.min(1.5, (size.width - left - right) / Math.max(100, maxX - minX), (size.height - 155) / Math.max(100, maxY - minY)));
    setView({ zoom, x: left + (size.width - left - right) / 2 - (maxX + minX) / 2 * zoom, y: (size.height + 5) / 2 + (maxY + minY) / 2 * zoom });
  }, [pieces, patternFilter, size, outlinesById]);
  const fitRef = useRef(fit); fitRef.current = fit;
  const topology = pieces.map((piece) => piece.id).join('|');
  // UPDATED (multi-pattern): switching pattern keeps the old one's view and brings back the new one's (or fits it the first
  // time). The document is part of the key, as two patterns can have the same piece ids. A half-drawn outline is dropped.
  const views = useRef(new Map<string, TableView>()), viewRef = useRef(view), shownDocument = useRef(documentKey); viewRef.current = view;
  useEffect(() => {
    if (shownDocument.current !== documentKey) {
      views.current.set(shownDocument.current, viewRef.current); shownDocument.current = documentKey; setDraft([]);
      const saved = views.current.get(documentKey);
      if (saved) { setView(saved); return; }
    }
    fitRef.current();
  }, [topology, patternFilter, size.width, size.height, documentKey]);
  useEffect(() => {
    const element = containerRef.current; if (!element) return;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element); return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const wheel = (event: WheelEvent) => {
      event.preventDefault(); const rect = canvas.getBoundingClientRect(); const x = event.clientX - rect.left, y = event.clientY - rect.top;
      setView((old) => { const zoom = Math.max(0.025, Math.min(3, old.zoom * Math.exp(-event.deltaY * 0.0015))); return { zoom, x: x - (x - old.x) * zoom / old.zoom, y: y - (y - old.y) * zoom / old.zoom }; });
    };
    canvas.addEventListener('wheel', wheel, { passive: false }); return () => canvas.removeEventListener('wheel', wheel);
  }, []);
  const finishDraft = () => {
    if (draft.length < 3) { onNotify(() => t('editor.tooFewPoints')); return; }
    if (polygonSelfIntersects(draft)) { onNotify(() => t('editor.crossesItself')); return; }
    // NEW: preserve the draft if project validation rejects its physical dimensions.
    if (onCreatePiece(draft)) { setDraft([]); onToolChange('select'); }
  };
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      // NEW: drawing shortcuts never act through a modal or a hidden pattern table.
      const target = event.target as HTMLElement | null;
      if (!keyboardEnabled || target?.closest('[role="dialog"], input, select, textarea, [contenteditable="true"]')) return;
      if (event.key === 'Escape') setDraft([]);
      if (event.key === 'Enter' && tool === 'pen' && draft.length >= 3) { event.preventDefault(); finishDraft(); }
    };
    window.addEventListener('keydown', keyboard); return () => window.removeEventListener('keydown', keyboard);
  });

  // NEW (i18n, M2): the canvas is drawn again in the language chosen.
  const localeCode = currentLocale().code;
  useEffect(() => {
    const canvas = canvasRef.current; if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, size.width * dpr); canvas.height = Math.max(1, size.height * dpr);
    const ctx = canvas.getContext('2d'); if (!ctx) return;
    ctx.scale(dpr, dpr); ctx.fillStyle = '#fdfdfb'; ctx.fillRect(0, 0, size.width, size.height);
    const spacing = view.zoom < 0.1 ? 500 : view.zoom > 0.65 ? 20 : 100;
    const left = -view.x / view.zoom, right = (size.width - view.x) / view.zoom, bottom = (view.y - size.height) / view.zoom, top = view.y / view.zoom;
    ctx.lineWidth = 0.7;
    for (let x = Math.floor(left / spacing) * spacing; x <= right; x += spacing) { const sx = view.x + x * view.zoom; ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, size.height); ctx.strokeStyle = x % (spacing * 5) === 0 ? '#12355b26' : '#12355b0f'; ctx.stroke(); }
    for (let y = Math.floor(bottom / spacing) * spacing; y <= top; y += spacing) { const sy = view.y - y * view.zoom; ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(size.width, sy); ctx.strokeStyle = y % (spacing * 5) === 0 ? '#12355b26' : '#12355b0f'; ctx.stroke(); }
    // NEW: solid cutting outline, dashed stitching outline and shaded extra sewing fabric.
    const drawPath = (coords: Point2D[]) => { coords.forEach((point, index) => { if (!index) ctx.moveTo(point.x, point.y); else ctx.lineTo(point.x, point.y); }); ctx.closePath(); };
    // The piece numbers are printed at one size for the whole view; a number that has no room inside its piece is set beside it, clear of the other pieces.
    const numberSize = Math.round(Math.max(16, Math.min(34, view.zoom * 130)));
    const boxes = new Map(visible.map((piece) => { const offset = pieceOffset(piece), spots = (outlinesById.get(piece.id)?.cut ?? piece.points).map((point) => screen({ x: point.x + offset.x, y: point.y + offset.y })); return [piece.id, { l: Math.min(...spots.map((spot) => spot.x)), r: Math.max(...spots.map((spot) => spot.x)), t: Math.min(...spots.map((spot) => spot.y)), b: Math.max(...spots.map((spot) => spot.y)) }] as const; }));
    visible.forEach((piece) => {
      const active = piece.id === selectedPieceId, preview = drag.current?.piece?.id === piece.id ? drag.current : null;
      const points = preview?.points ?? piece.points, holes = preview?.points ? preview.holes ?? [] : piece.holes ?? [], offset = preview?.offset ?? pieceOffset(piece);
      const outlines = preview?.points ? getPatternOutlines({ ...piece, points, holes }) : outlinesById.get(piece.id)!;
      const toCanvas = (point: Point2D) => screen({ x: point.x + offset.x, y: point.y + offset.y });
      const coords = points.map(toCanvas), cut = outlines.cut.map(toCanvas), stitch = outlines.stitch.map(toCanvas);
      // NEW (holes): holes are further loops of the same paths, filled even-odd so they stay open.
      const cutHoles = outlines.cutHoles.map((hole) => hole.map(toCanvas)), stitchHoles = outlines.stitchHoles.map((hole) => hole.map(toCanvas));
      const drawCut = () => { drawPath(cut); cutHoles.forEach(drawPath); }, drawStitch = () => { drawPath(stitch); stitchHoles.forEach(drawPath); };
      const loops = pieceLoops({ points, holes });
      const shade = piece.side === 'back' ? INK_BACK : INK_FRONT, number = pieces.findIndex((item) => item.id === piece.id) + 1, enabled = piece.seamAllowanceMode === 'outside' || piece.seamAllowanceMode === 'inside';
      const printPattern = print && printTile && showPrint ? ctx.createPattern(printTile, 'repeat') : null;
      if (printPattern && print) {
        const mirrored = piece.printFace === 'mirrored' || (piece.printFace !== 'as-drawn' && !!printFaces[piece.id]);
        const m = tileToPattern({ grainDeg: piece.grainDeg, printOffsetMm: preview?.printOffset ?? piece.printOffsetMm }, print, mirrored, printTile!.width), z = view.zoom;
        printPattern.setTransform(new DOMMatrix([z * m.a, -z * m.b, z * m.c, -z * m.d, view.x + z * (m.e + offset.x), view.y - z * (m.f + offset.y)]));
        ctx.save(); ctx.beginPath(); drawCut(); ctx.fillStyle = printPattern; ctx.globalAlpha = active ? 1 : 0.88; ctx.fill('evenodd'); ctx.restore();
      } else { ctx.beginPath(); drawCut(); ctx.fillStyle = `${shade}${active ? '1c' : '0d'}`; ctx.fill('evenodd'); }
      if (enabled && !outlines.error) { ctx.beginPath(); drawCut(); drawStitch(); ctx.fillStyle = `${shade}22`; ctx.fill('evenodd'); }
      // The selected piece is traced with the highlighter, under its cut line.
      if (active) { ctx.save(); ctx.beginPath(); drawCut(); ctx.strokeStyle = MARK; ctx.lineWidth = 9; ctx.lineJoin = 'round'; ctx.stroke(); ctx.restore(); }
      ctx.beginPath(); drawCut(); ctx.strokeStyle = outlines.error ? AMBER : shade; ctx.lineWidth = active ? 2.2 : 1.6; ctx.stroke();
      if (enabled && !outlines.error) { ctx.beginPath(); drawStitch(); ctx.setLineDash([5, 3]); ctx.strokeStyle = shade; ctx.lineWidth = active ? 1.6 : 1.2; ctx.stroke(); ctx.setLineDash([]); }
      const center = coords.reduce((sum, point) => ({ x: sum.x + point.x / coords.length, y: sum.y + point.y / coords.length }), { x: 0, y: 0 });
      // NEW (prints): the grainline, a double-headed arrow beside the name, along the piece's grain angle.
      let grainBox: { l: number; r: number; t: number; b: number } | null = null;
      {
        const xs = coords.map((point) => point.x), ys = coords.map((point) => point.y);
        const length = Math.min(Math.max(...ys) - Math.min(...ys), Math.max(...xs) - Math.min(...xs)) * 0.45, grain = (piece.grainDeg ?? 0) * Math.PI / 180;
        if (length > 24) {
          const dx = -Math.sin(grain), dy = -Math.cos(grain), gap = Math.max(16, (Math.max(...xs) - Math.min(...xs)) * 0.26), cx = center.x - dy * gap, cy = center.y + dx * gap; // screen y points down
          const a = { x: cx - dx * length / 2, y: cy - dy * length / 2 }, b = { x: cx + dx * length / 2, y: cy + dy * length / 2 };
          grainBox = { l: Math.min(a.x, b.x) - 6, r: Math.max(a.x, b.x) + 6, t: Math.min(a.y, b.y) - 2, b: Math.max(a.y, b.y) + 2 };
          ctx.save(); ctx.strokeStyle = active ? shade : INK_MUTED; ctx.fillStyle = ctx.strokeStyle; ctx.lineWidth = active ? 1.4 : 1; ctx.globalAlpha = active ? 1 : 0.8;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          for (const [tip, sign] of [[b, 1], [a, -1]] as const) { ctx.beginPath(); ctx.moveTo(tip.x, tip.y); ctx.lineTo(tip.x - sign * dx * 8 - dy * 4, tip.y - sign * dy * 8 + dx * 4); ctx.lineTo(tip.x - sign * dx * 8 + dy * 4, tip.y - sign * dy * 8 - dx * 4); ctx.closePath(); ctx.fill(); }
          ctx.restore();
        }
      }
      ctx.textAlign = 'center';
      // Every piece carries its number. The name and a line about the piece follow only where they sit clear of the outline and of the grainline.
      {
        const minX = Math.min(...coords.map((point) => point.x)), maxX = Math.max(...coords.map((point) => point.x)), minY = Math.min(...coords.map((point) => point.y)), maxY = Math.max(...coords.map((point) => point.y)), spanX = maxX - minX, spanY = maxY - minY;
        const side = t(piece.side === 'back' ? 'editor.back' : 'editor.front'), custom = piece.seamAllowanceOverridesMm?.some((width) => width !== null && width !== piece.seamAllowanceMm);
        const about = outlines.error ? t('editor.allowanceNoFit') : enabled ? t(custom ? 'editor.aboutAllowanceCustom' : 'editor.aboutAllowance', { side, mm: piece.seamAllowanceMm })
          : t('editor.aboutPoints', { side, count: pieceVertices({ points, holes }).length, holes: holes.length ? t('editor.holeCount', { count: holes.length }) : '' });
        const short = outlines.error ? t('editor.checkAllowance') : enabled ? t('editor.shortAllowance', { side, mm: piece.seamAllowanceMm }) : side;
        const numberFont = `700 ${numberSize}px system-ui`, nameFont = '600 12px system-ui', lineFont = '11px system-ui', text = String(number);
        const widthOf = (label: string, font: string) => { ctx.font = font; return ctx.measureText(label).width; }, numberWidth = widthOf(text, numberFont);
        // A row of text is clear when its box lies inside the cut line and the stitch line, off the grainline arrow, with no corner of either line in it.
        const lines = enabled && !outlines.error && stitch.length > 2 ? [cut, stitch] : [cut];
        const clear = (middle: number, top: number, width: number, height: number) => {
          const l = middle - width / 2 - 3, r = middle + width / 2 + 3, t = top - 2, b = top + height + 2, grain = grainBox;
          if (grain && l < grain.r && r > grain.l && t < grain.b && b > grain.t) return false;
          if (lines.some((loop) => loop.some((point) => point.x > l && point.x < r && point.y > t && point.y < b))) return false;
          return [[l, t], [r, t], [l, b], [r, b], [middle, t], [middle, b], [l, (t + b) / 2], [r, (t + b) / 2]].every(([x, y]) => lines.every((loop) => pointInPolygon({ x, y }, loop)) && !cutHoles.some((hole) => pointInPolygon({ x, y }, hole)));
        };
        const stacked = (named: boolean, line: string) => {
          const stack = numberSize + (named ? 16 : 0) + (line ? 15 : 0), top = Math.max(minY + 5, Math.min(maxY - stack - 5, center.y - stack / 2));
          if (!clear(center.x, top + numberSize * 0.12, numberWidth, numberSize * 0.76)) return null;
          if (named && !clear(center.x, top + numberSize + 2, widthOf(piece.name, nameFont), 13)) return null;
          if (line && !clear(center.x, top + numberSize + 18, widthOf(line, lineFont), 12)) return null;
          return { top, named, line };
        };
        const inside = stacked(true, about) ?? stacked(true, short) ?? stacked(true, '') ?? stacked(false, '');
        ctx.fillStyle = shade; ctx.font = numberFont;
        if (inside) {
          ctx.fillText(text, center.x, inside.top + numberSize * 0.86);
          if (inside.named) { ctx.font = nameFont; ctx.fillStyle = INK_TEXT; ctx.fillText(piece.name, center.x, inside.top + numberSize + 13); }
          if (inside.line) { ctx.font = lineFont; ctx.fillStyle = INK_MUTED; ctx.fillText(inside.line, center.x, inside.top + numberSize + 28); }
        } else {
          // No room inside: the number stands beside the piece, on the first side that is free of the other pieces, with a short leader to it.
          const reach = Math.min(8, spanX / 2, spanY / 2), half = numberWidth / 2, tall = numberSize * 0.76;
          const sides = [
            { x: center.x, y: minY - 9 - tall, from: { x: center.x, y: minY - 6 }, to: { x: center.x, y: minY + reach } },
            { x: maxX + 11 + half, y: center.y - tall / 2, from: { x: maxX + 7, y: center.y }, to: { x: maxX - reach, y: center.y } },
            { x: minX - 11 - half, y: center.y - tall / 2, from: { x: minX - 7, y: center.y }, to: { x: minX + reach, y: center.y } },
            { x: center.x, y: maxY + 9, from: { x: center.x, y: maxY + 6 }, to: { x: center.x, y: maxY - reach } },
          ];
          const free = (side: typeof sides[number]) => side.y > 2 && side.y + tall < size.height - 2 && side.x - half > 2 && side.x + half < size.width - 2
            && [...boxes].every(([id, box]) => id === piece.id || side.x + half < box.l - 2 || side.x - half > box.r + 2 || side.y + tall < box.t - 2 || side.y > box.b + 2);
          const side = sides.find(free) ?? sides[0];
          ctx.fillText(text, side.x, side.y + tall);
          ctx.save(); ctx.strokeStyle = shade; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(side.from.x, side.from.y); ctx.lineTo(side.to.x, side.to.y); ctx.stroke(); ctx.beginPath(); ctx.arc(side.to.x, side.to.y, 1.8, 0, Math.PI * 2); ctx.fill(); ctx.restore();
        }
      }
      // NEW (sleeves): notches, ticks across the cut line at their stitch-line position; double and triple side by side.
      if (!outlines.error && piece.notches?.length) {
        const stitchEdges = outlines.stitchEdges, reach = (enabled ? Math.max(piece.seamAllowanceMm, 4) : 5) + 3;
        const area = outlines.stitch.reduce((sum, point, at) => { const next = outlines.stitch[(at + 1) % outlines.stitch.length]; return sum + point.x * next.y - next.x * point.y; }, 0);
        ctx.save(); ctx.strokeStyle = tool === 'notch' ? INK_TEXT : INK_MUTED; ctx.lineWidth = tool === 'notch' ? 2 : 1.4;
        for (const notch of normalizeNotches({ ...piece, points, holes })) {
          const edge = stitchEdges[notch.edge]; if (!edge) continue;
          const dx = edge.b.x - edge.a.x, dy = edge.b.y - edge.a.y, length = Math.hypot(dx, dy); if (length < 1e-9) continue;
          const sign = (area > 0 ? 1 : -1) * (notch.edge >= points.length ? -1 : 1), nx = sign * dy / length, ny = -sign * dx / length;
          for (let k = 0; k < notch.count; k++) {
            const shift = (k - (notch.count - 1) / 2) * Math.max(1.5, 4 / view.zoom);
            const base = { x: edge.a.x + dx * notch.t + dx / length * shift, y: edge.a.y + dy * notch.t + dy / length * shift };
            const a = toCanvas({ x: base.x - nx * 2, y: base.y - ny * 2 }), b = toCanvas({ x: base.x + nx * reach, y: base.y + ny * reach });
            ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
          }
        }
        ctx.restore();
      }
      if (active && tool !== 'seam' && tool !== 'allowance') [...coords, ...holes.flat().map(toCanvas)].forEach((point) => { ctx.beginPath(); ctx.arc(point.x, point.y, 3.2, 0, Math.PI * 2); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = shade; ctx.lineWidth = 1.5; ctx.stroke(); });
      // NEW: select and label a whole curved/assembled seam, preserving a segment mode for precision.
      if (tool === 'allowance') loops.forEach((loop) => loop.points.forEach((_, local) => {
        const edgeIndex = loop.start + local, ends = edgeEnds(loops, edgeIndex)!;
        const a = toCanvas(ends.a), b = toCanvas(ends.b);
        const selected = allowanceEdge?.pieceId === piece.id && allowanceEdge.edgeIndex === edgeIndex;
        if (selected) { ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineWidth = 8; ctx.strokeStyle = MARK; ctx.globalCompositeOperation = 'multiply'; ctx.stroke(); ctx.globalCompositeOperation = 'source-over'; }
        if ((active || selected) && (selected || Math.hypot(a.x - b.x, a.y - b.y) > 15)) { const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2; ctx.fillStyle = selected ? MARK : '#fff'; ctx.beginPath(); ctx.arc(x, y, 9, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = INK_TEXT; ctx.font = '11px system-ui'; ctx.fillText(loop.hole < 0 ? String(edgeIndex + 1) : `H${loop.hole + 1}.${local + 1}`, x, y + 4); }
      }));
      // NEW: keep both saved sewing chains visible in every tool, including closed dart legs.
      for (const selected of inspectedEdges) {
        if (selected.pieceId !== piece.id) continue;
        for (const index of selected.edgeIndices ?? [selected.edgeIndex]) {
          const edge = outlines.stitchEdges[index]; if (!edge) continue;
          const a = toCanvas(edge.a), b = toCanvas(edge.b);
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
          ctx.lineWidth = 8; ctx.strokeStyle = MARK; ctx.globalCompositeOperation = 'multiply'; ctx.stroke(); ctx.globalCompositeOperation = 'source-over';
        }
      }
      const sewing = sewingById.get(piece.id);
      if (tool === 'seam' && sewing) {
        for (const edge of sewing.edges) {
          const matchingSelections = selectedEdges.filter((selected) => selected.pieceId === piece.id && (selected.edgeIndices ?? [selected.edgeIndex]).some((index) => edge.edgeIndices.includes(index)));
          const selection = matchingSelections.length > 0;
          const selectedSet = new Set(matchingSelections.flatMap((selected) => selected.edgeIndices ?? [selected.edgeIndex]));
          for (const index of edge.edgeIndices) {
            const segment = outlines.stitchEdges[index]; if (!segment) continue;
            const a = toCanvas(segment.a), b = toCanvas(segment.b);
            if (selectedSet.has(index) || edge.kind === 'dart-leg') {
              ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
              ctx.lineWidth = selectedSet.has(index) ? 8 : 2.5; ctx.strokeStyle = selectedSet.has(index) ? MARK : GREEN; ctx.globalCompositeOperation = 'multiply'; ctx.stroke(); ctx.globalCompositeOperation = 'source-over';
            }
          }
          // Place one label at the material arclength midpoint, never across a dart intake gap.
          let remaining = edge.lengthMm / 2;
          for (const index of edge.edgeIndices) {
            const segment = outlines.stitchEdges[index]; if (!segment) continue;
            const length = Math.hypot(segment.b.x - segment.a.x, segment.b.y - segment.a.y);
            if (remaining > length) { remaining -= length; continue; }
            const ratio = length ? remaining / length : 0;
            const location = toCanvas({ x: segment.a.x + ratio * (segment.b.x - segment.a.x), y: segment.a.y + ratio * (segment.b.y - segment.a.y) });
            if (active || selection) {
              ctx.font = '11px system-ui'; const label = edge.kind === 'dart-leg' || edge.edgeIndices[0] >= points.length ? edge.label : `E${edge.edgeIndices[0] + 1}`;
              const width = Math.max(19, ctx.measureText(label).width + 10);
              ctx.fillStyle = selection ? MARK : '#fffffff0'; ctx.fillRect(location.x - width / 2, location.y - 8, width, 16);
              ctx.fillStyle = INK_TEXT; ctx.fillText(label, location.x, location.y + 4);
            }
            break;
          }
        }
        sewing.darts.forEach((dart, number) => {
          // NEW (holes): a fisheye dart has two tips; the dashed line spans its widest point.
          const tips = dart.tips.map(toCanvas), tip = tips[0], a = toCanvas(dart.mouthA), b = toCanvas(dart.mouthB);
          ctx.setLineDash(dart.closed ? [3, 3] : [2, 4]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
          ctx.strokeStyle = dart.closed ? GREEN : AMBER; ctx.lineWidth = dart.closed ? 2 : 1; ctx.stroke(); ctx.setLineDash([]);
          for (const point of tips) { ctx.beginPath(); ctx.arc(point.x, point.y, 3.5, 0, Math.PI * 2); ctx.fillStyle = dart.closed ? GREEN : AMBER; ctx.fill(); }
          ctx.font = '11px system-ui'; ctx.textAlign = 'left'; ctx.fillText(dart.closed ? t('editor.dartClosed', { number: number + 1 }) : `D${number + 1}`, tip.x + 7, tip.y + 3); ctx.textAlign = 'center';
        });
      }
    });
    // NEW: guides use the midpoint of the complete stitch chain, including closed-dart boundaries.
    for (const seam of seamLinks) {
      const fromEdges = seamEdgeIndices(seam, 'from'), toEdges = seamEdgeIndices(seam, 'to');
      if (!fromEdges.length || !toEdges.length) continue;
      const a = visible.find((piece) => piece.id === seam.fromPieceId), b = visible.find((piece) => piece.id === seam.toPieceId); if (!a || !b) continue;
      const midpoint = (piece: PatternPiece, indices: number[]) => {
        const edges = outlinesById.get(piece.id)?.stitchEdges, offset = pieceOffset(piece); if (!edges) return null;
        const total = indices.reduce((sum, index) => { const edge = edges[index]; return sum + (edge ? Math.hypot(edge.b.x - edge.a.x, edge.b.y - edge.a.y) : 0); }, 0);
        let remaining = total / 2;
        for (const index of indices) { const edge = edges[index]; if (!edge) continue; const length = Math.hypot(edge.b.x - edge.a.x, edge.b.y - edge.a.y); if (remaining > length) { remaining -= length; continue; } const t = length ? remaining / length : 0; return screen({ x: edge.a.x + t * (edge.b.x - edge.a.x) + offset.x, y: edge.a.y + t * (edge.b.y - edge.a.y) + offset.y }); }
        return null;
      };
      const p = midpoint(a, fromEdges), q = midpoint(b, toEdges); if (!p || !q) continue;
      ctx.beginPath(); ctx.setLineDash([2, 4]); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.strokeStyle = GREEN; ctx.lineWidth = seam.id === selectedSeamId ? 3.5 : 1.8; ctx.stroke(); ctx.setLineDash([]);
    }
    if (draft.length) { ctx.beginPath(); draft.map(screen).forEach((point, i) => { if (!i) ctx.moveTo(point.x, point.y); else ctx.lineTo(point.x, point.y); }); ctx.strokeStyle = INK_FRONT; ctx.lineWidth = 2; ctx.stroke(); draft.map(screen).forEach((point) => { ctx.beginPath(); ctx.arc(point.x, point.y, 3, 0, Math.PI * 2); ctx.fillStyle = INK_FRONT; ctx.fill(); }); }
    // Scale bar stays in physical millimetres at every zoom level.
    const barMm = view.zoom < 0.15 ? 500 : view.zoom > 1 ? 50 : 100, barPx = barMm * view.zoom;
    ctx.strokeStyle = INK_MUTED; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(24, size.height - 22); ctx.lineTo(24 + barPx, size.height - 22); ctx.moveTo(24, size.height - 26); ctx.lineTo(24, size.height - 18); ctx.moveTo(24 + barPx, size.height - 26); ctx.lineTo(24 + barPx, size.height - 18); ctx.stroke(); ctx.fillStyle = INK_MUTED; ctx.font = '11px system-ui'; ctx.textAlign = 'left'; ctx.fillText(`${barMm} mm`, 24, size.height - 32);
  }, [pieces, selectedPieceId, view, size, draft, tick, tool, patternFilter, seamLinks, selectedEdges, outlinesById, allowanceEdge, sewingById, inspectedEdges, selectedSeamId, print, printTile, showPrint, printFaces, localeCode]);

  const eventPoint = (event: React.PointerEvent<HTMLCanvasElement>): Point2D => { const rect = event.currentTarget.getBoundingClientRect(); return { x: event.clientX - rect.left, y: event.clientY - rect.top }; };
  const pointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const p = eventPoint(event); const w = world(p);
    if (event.button === 1 || event.button === 2 || tool === 'pan' || event.altKey) { drag.current = { kind: 'pan', pointerX: p.x, pointerY: p.y, view, moved: false }; event.currentTarget.setPointerCapture(event.pointerId); return; }
    if (event.button !== 0) return;
    if (tool === 'pen') { if (draft.length > 2 && Math.hypot(screen(draft[0]).x - p.x, screen(draft[0]).y - p.y) < 10) finishDraft(); else setDraft((old) => [...old, { x: Math.round(w.x), y: Math.round(w.y) }]); return; }
    // NEW (prints): Move print slides the print on one piece, to match stripes and checks across seams.
    if (tool === 'print') {
      const hit = [...visible].reverse().find((piece) => { const offset = pieceOffset(piece); return inside({ x: w.x - offset.x, y: w.y - offset.y }, outlinesById.get(piece.id), piece); });
      onSelectPiece(hit?.id ?? null);
      if (hit && print) { drag.current = { kind: 'print', pointerX: p.x, pointerY: p.y, view, piece: hit, printOffset: hit.printOffsetMm ?? { x: 0, y: 0 }, moved: false }; event.currentTarget.setPointerCapture(event.pointerId); }
      return;
    }
    // NEW (sleeves): the Notch tool toggles a notch on the nearest stitch line; Shift adds a double notch.
    if (tool === 'notch') {
      let best: { piece: PatternPiece; edge: number; t: number } | null = null, nearest = 12;
      for (const piece of visible) {
        const offset = pieceOffset(piece), edges = outlinesById.get(piece.id)!.stitchEdges.map((edge) => ({ a: screen({ x: edge.a.x + offset.x, y: edge.a.y + offset.y }), b: screen({ x: edge.b.x + offset.x, y: edge.b.y + offset.y }) }));
        const hit = nearestEdgePosition(edges, p);
        if (hit && hit.distance < nearest) { nearest = hit.distance; best = { piece, edge: hit.edge, t: hit.t }; }
      }
      if (!best) return;
      onSelectPiece(best.piece.id);
      try { onUpdateNotches?.(best.piece.id, toggleNotchAt(best.piece, { edge: best.edge, t: best.t }, event.shiftKey ? 2 : 1)); }
      catch (error: unknown) { onNotify(error instanceof Error ? error.message : () => t('editor.notchFailed')); }
      return;
    }
    if (tool === 'seam' || tool === 'allowance') {
      let best: SelectedEdge | null = null, distance = 12;
      let bestSeamId: string | null = null, inspectOnly = false, segment = 0, pickedSegment = 0, fraction = 0.5;
      for (const piece of visible) {
        const offset = pieceOffset(piece);
        const loops = pieceLoops(piece);
        const edges = tool === 'seam' ? outlinesById.get(piece.id)!.stitchEdges : Array.from({ length: pieceEdgeCount(piece) }, (_, index) => edgeEnds(loops, index)!);
        const logical = sewingById.get(piece.id)?.edges ?? [];
        edges.forEach((edge, index) => {
          const whole = logical.find((candidate) => candidate.edgeIndices.includes(index));
          // NEW: closed dart legs leave authoring topology but remain inspectable as saved connections.
          const sewnId = sewnSeamAtEdge(sewnEdgesByPiece, piece.id, index, selectedSeamId);
          if (tool === 'seam' && !event.shiftKey && !whole && !sewnId) return;
          const a = screen({ x: edge.a.x + offset.x, y: edge.a.y + offset.y }), b = screen({ x: edge.b.x + offset.x, y: edge.b.y + offset.y });
          const d = distanceToSegment(p, a, b);
          if (d < distance) {
            distance = d; bestSeamId = sewnId; inspectOnly = tool === 'seam' && !event.shiftKey && !whole;
            const lengthSquared = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
            pickedSegment = index;
            fraction = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / (lengthSquared || 1)));
            const one = !(tool === 'seam' && !event.shiftKey && whole); segment = one && tool === 'seam' ? index + 1 : 0;
            best = !one && whole
              ? { pieceId: piece.id, edgeIndex: whole.edgeIndices[0], edgeIndices: [...whole.edgeIndices], label: whole.label, dartId: whole.dartId }
              : { pieceId: piece.id, edgeIndex: index, ...(tool === 'seam' ? { edgeIndices: [index] } : {}) };
          }
        });
      }
      if (best) {
        onSelectPiece((best as SelectedEdge).pieceId);
        if (tool === 'allowance') onAllowanceEdgeSelect(best);
        else {
          onSeamSelect(bestSeamId);
          if (!inspectOnly) {
            const selected = best as SelectedEdge;
            pickedEdge.current = { documentKey, pieceId: selected.pieceId, edgeIndex: selected.edgeIndex, segmentIndex: pickedSegment, fraction };
            onEdgeSelect(selected, segment ? { key: 'editor.segment', params: { number: segment } } : undefined);
          }
        }
      } else onSeamSelect(null);
      return;
    }
    // NEW: normal selection also locates sewn edges; waiting for a click preserves piece dragging.
    let nearestSewn: { pieceId: string; seamId: string } | null = null, nearestDistance = 9;
    for (const piece of visible) {
      const offset = pieceOffset(piece), edges = outlinesById.get(piece.id)?.stitchEdges ?? [];
      for (const [index] of sewnEdgesByPiece.get(piece.id) ?? []) {
        const edge = edges[index]; if (!edge) continue;
        const a = screen({ x: edge.a.x + offset.x, y: edge.a.y + offset.y }), b = screen({ x: edge.b.x + offset.x, y: edge.b.y + offset.y });
        const distance = distanceToSegment(p, a, b), seamId = sewnSeamAtEdge(sewnEdgesByPiece, piece.id, index, selectedSeamId);
        if (distance < nearestDistance && seamId) { nearestSewn = { pieceId: piece.id, seamId }; nearestDistance = distance; }
      }
    }
    const selected = visible.find((piece) => piece.id === selectedPieceId);
    if (selected) {
      const offset = pieceOffset(selected), index = pieceVertices(selected).findIndex((point) => { const s = screen({ x: point.x + offset.x, y: point.y + offset.y }); return Math.hypot(s.x - p.x, s.y - p.y) < 9; });
      if (index >= 0) { drag.current = { kind: 'vertex', pointerX: p.x, pointerY: p.y, view, piece: selected, vertex: index, points: structuredClone(selected.points), holes: structuredClone(selected.holes ?? []), moved: false, inspectSeamId: nearestSewn?.seamId ?? null }; event.currentTarget.setPointerCapture(event.pointerId); return; }
    }
    const hit = [...visible].reverse().find((piece) => { const offset = pieceOffset(piece); return inside({ x: w.x - offset.x, y: w.y - offset.y }, outlinesById.get(piece.id), piece); });
    onSelectPiece(hit?.id ?? nearestSewn?.pieceId ?? null);
    if (hit) { drag.current = { kind: 'piece', pointerX: p.x, pointerY: p.y, view, piece: hit, offset: pieceOffset(hit), moved: false, inspectSeamId: nearestSewn?.seamId ?? null }; event.currentTarget.setPointerCapture(event.pointerId); }
    else onSeamSelect(nearestSewn?.seamId ?? null);
  };
  const pointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const current = drag.current; if (!current) return;
    const p = eventPoint(event), dx = p.x - current.pointerX, dy = p.y - current.pointerY;
    if (Math.hypot(dx, dy) > 3) current.moved = true;
    if (current.kind === 'pan') setView({ ...current.view, x: current.view.x + dx, y: current.view.y + dy });
    else if (current.piece && current.kind === 'vertex' && current.vertex !== undefined) { const offset = pieceOffset(current.piece), w = world(p); const moved = withVertex(current.piece, current.vertex, { x: Math.round((w.x - offset.x) * 10) / 10, y: Math.round((w.y - offset.y) * 10) / 10 }); current.points = moved.points; current.holes = moved.holes ?? []; setTick((t) => t + 1); }
    else if (current.piece && current.kind === 'print') { const start = current.piece.printOffsetMm ?? { x: 0, y: 0 }; current.printOffset = { x: start.x + dx / current.view.zoom, y: start.y - dy / current.view.zoom }; setTick((t) => t + 1); }
    else if (current.piece && current.kind === 'piece') { const original = pieceOffset(current.piece); current.offset = { x: original.x + dx / current.view.zoom, y: original.y - dy / current.view.zoom }; setTick((t) => t + 1); }
  };
  const pointerUp = () => {
    const current = drag.current; drag.current = null;
    if (current && current.kind !== 'pan' && !current.moved) onSeamSelect(current.inspectSeamId ?? null);
    if (current?.moved && current.piece) {
      if (current.kind === 'vertex' && current.points) {
        const holes = current.holes ?? [];
        if (polygonSelfIntersects(current.points)) onNotify(() => t('editor.editCrosses'));
        else if (holes.length && holeGeometryError(current.points, holes)) { const reason = holeGeometryError(current.points, holes)!; onNotify(() => t('editor.pointsKept', { reason })); }
        else if (holes.length) onUpdatePiecePoints(current.piece.id, current.points, holes); else onUpdatePiecePoints(current.piece.id, current.points);
      }
      if (current.kind === 'piece' && current.offset) onUpdatePieceLayout(current.piece.id, current.offset);
      if (current.kind === 'print' && current.printOffset) onUpdatePrintOffset?.(current.piece.id, { x: Math.round(current.printOffset.x * 10) / 10, y: Math.round(current.printOffset.y * 10) / 10 });
    }
    setTick((t) => t + 1);
  };
  // NEW (i18n, M2/M3, AC-7, R9): a tool's hint, or the drawing controls, that centred over the table would cover a button of
  // the tool strip (a longer wording, or a narrow pane) stands in the room right of the strip instead, wrapping if it must.
  const overlayRef = useRef<HTMLDivElement>(null);
  const besideStyle = useAside(overlayRef, '.tool-strip button', 'right', true, [tool, draft.length, multiSewing, selectedEdges.length, selectedSeamId, localeCode]);
  const actionRef = useRef<HTMLButtonElement>(null);
  const showSewAction = tool === 'seam' && !!onSewEdges && selectedEdges.length >= (multiSewing ? 3 : 2);
  const lastEdge = showSewAction ? selectedEdges.at(-1) : undefined;
  const selectedPiece = lastEdge && visible.find(piece => piece.id === lastEdge.pieceId);
  const actionKey = showSewAction ? JSON.stringify([documentKey, localeCode, multiSewing, selectedEdges.map(edge => [edge.pieceId, edge.edgeIndex, edge.edgeIndices])]) : '';
  let actionAnchor: Point2D | null = null;
  if (lastEdge && selectedPiece) {
    const picked = pickedEdge.current, indices = lastEdge.edgeIndices ?? [lastEdge.edgeIndex];
    const samePick = picked?.documentKey === documentKey && picked.pieceId === lastEdge.pieceId && picked.edgeIndex === lastEdge.edgeIndex && indices.includes(picked.segmentIndex);
    const index = samePick ? picked.segmentIndex : indices[Math.floor(indices.length / 2)];
    const edge = outlinesById.get(selectedPiece.id)?.stitchEdges[index], fraction = samePick ? picked.fraction : 0.5;
    if (edge) {
      const offset = pieceOffset(selectedPiece);
      actionAnchor = screen({ x: offset.x + edge.a.x + fraction * (edge.b.x - edge.a.x), y: offset.y + edge.a.y + fraction * (edge.b.y - edge.a.y) });
    }
  }
  const [actionPlacement, setActionPlacement] = useState<{ point: Point2D; view: TableView; outlines: typeof outlinesById; visible: PatternPiece[]; key: string; width: number; height: number } | null>(null);
  const placedSelection = useRef('');
  useEffect(() => {
    const button = actionRef.current, table = containerRef.current, anchor = actionAnchor;
    if (!showSewAction || !button || !table || !anchor || !size.width || !size.height) {
      setActionPlacement(null); if (!showSewAction) placedSelection.current = ''; return;
    }
    const controls = [...table.querySelectorAll<HTMLElement>('.tool-strip, .table-tools, .table-hint')];
    const cutOutlines = visible.map(piece => {
      const offset = pieceOffset(piece);
      return (outlinesById.get(piece.id)?.cut ?? piece.points).map(point => screen({ x: point.x + offset.x, y: point.y + offset.y }));
    });
    const place = () => {
      const tableBox = table.getBoundingClientRect(), buttonBox = button.getBoundingClientRect();
      const controlBoxes = controls.map(control => control.getBoundingClientRect()).filter(box => box.width > 0 && box.height > 0)
        .map(box => ({ left: box.left - tableBox.left, right: box.right - tableBox.left, top: box.top - tableBox.top, bottom: box.bottom - tableBox.top }));
      if (!buttonBox.width || !buttonBox.height) return;
      const dimensions = { width: buttonBox.width, height: buttonBox.height };
      const point = placeSewingAction(anchor, dimensions, size, cutOutlines, controlBoxes);
      const newSelection = placedSelection.current !== actionKey; placedSelection.current = actionKey;
      if (!point && newSelection && anchor.x >= 0 && anchor.y >= 0 && anchor.x <= size.width && anchor.y <= size.height) {
        // If a newly picked edge fills the view, make just enough room for the action around it.
        for (const factor of [0.85, 0.7, 0.55, 0.4]) {
          const zoom = Math.max(0.025, view.zoom * factor), ratio = zoom / view.zoom;
          const reduced = cutOutlines.map(outline => outline.map(p => ({ x: anchor.x + (p.x - anchor.x) * ratio, y: anchor.y + (p.y - anchor.y) * ratio })));
          if (zoom < view.zoom && placeSewingAction(anchor, dimensions, size, reduced, controlBoxes)) {
            setView({ zoom, x: anchor.x + (view.x - anchor.x) * ratio, y: anchor.y + (view.y - anchor.y) * ratio }); break;
          }
        }
      }
      setActionPlacement(old => !point ? null : old?.point.x === point.x && old.point.y === point.y && old.view === view && old.outlines === outlinesById && old.visible === visible && old.key === actionKey && old.width === size.width && old.height === size.height
        ? old : { point, view, outlines: outlinesById, visible, key: actionKey, width: size.width, height: size.height });
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(table); observer.observe(button); controls.forEach(control => observer.observe(control));
    return () => observer.disconnect();
  }, [showSewAction, actionAnchor?.x, actionAnchor?.y, actionKey, visible, outlinesById, view, size, besideStyle?.left, besideStyle?.right, localeCode]);
  const actionPoint = actionPlacement?.view === view && actionPlacement.outlines === outlinesById && actionPlacement.visible === visible && actionPlacement.key === actionKey && actionPlacement.width === size.width && actionPlacement.height === size.height ? actionPlacement.point : null;
  const zoomBy = (factor: number) => setView((old) => { const zoom = Math.max(0.025, Math.min(3, old.zoom * factor)), x = size.width / 2, y = size.height / 2; return { zoom, x: x - (x - old.x) * zoom / old.zoom, y: y - (y - old.y) * zoom / old.zoom }; });
  return <section className="pattern-table" ref={containerRef} aria-label={t('editor.region')}>
    <canvas ref={canvasRef} className={`pattern-canvas tool-${tool}`} onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={() => { drag.current = null; setTick((t) => t + 1); }} onContextMenu={(event) => event.preventDefault()} aria-label={t('editor.canvas')}/>
    <div className="tool-strip" role="group" aria-label={t('editor.toolStrip')}>{([{ id: 'select', nameKey: 'editor.toolSelect', titleKey: 'editor.toolSelectTitle', icon: MousePointer2 }, { id: 'pan', nameKey: 'editor.toolPan', titleKey: 'editor.toolPanTitle', icon: Hand }, { id: 'seam', nameKey: 'editor.toolSew', titleKey: 'editor.toolSewTitle', icon: Link2 }, { id: 'pen', nameKey: 'editor.toolDraw', titleKey: 'editor.toolDrawTitle', icon: PenTool }, { id: 'allowance', nameKey: 'editor.toolAllowance', titleKey: 'editor.toolAllowanceTitle', icon: Scissors }, { id: 'notch', nameKey: 'editor.toolNotch', titleKey: 'editor.toolNotchTitle', icon: Ruler }, { id: 'print', nameKey: 'editor.toolPrint', titleKey: 'editor.toolPrintTitle', icon: Move }] as const).map(({ id, nameKey, titleKey, icon: Icon }) => <button key={id} type="button" disabled={id === 'print' && !print} className={tool === id ? 'active' : ''} title={id === 'print' && !print ? t('editor.toolPrintNeedsPrint') : t(titleKey)} aria-label={t(titleKey)} aria-pressed={tool === id} onClick={() => { onToolChange(id); setDraft([]); }}><Icon size={15}/><span>{t(nameKey)}</span></button>)}</div>
    <div className="table-tools" role="group" aria-label={t('editor.tableTools')}><button className={`icon-button ${showPrint && print ? 'active' : ''}`} disabled={!print} title={print ? t('editor.showPrint') : t('editor.showPrintNeedsPrint')} aria-label={t('editor.showPrint')} aria-pressed={showPrint && !!print} onClick={() => setShowPrint((value) => !value)}><Shirt size={16}/></button><span className="tool-divider"/><button className="icon-button" title={t('editor.mirrorXTitle')} aria-label={t('editor.mirrorX')} disabled={!selectedPieceId} onClick={() => { if (selectedPieceId) onMirrorPiece(selectedPieceId, 'horizontal', false); }}><FlipHorizontal2 size={16}/></button><button className="icon-button" title={t('editor.mirrorYTitle')} aria-label={t('editor.mirrorY')} disabled={!selectedPieceId} onClick={() => { if (selectedPieceId) onMirrorPiece(selectedPieceId, 'vertical', false); }}><FlipVertical2 size={16}/></button><button className="icon-button" title={t('editor.mirrorCopyTitle')} aria-label={t('editor.mirrorCopy')} disabled={!selectedPieceId} onClick={() => { if (selectedPieceId) onMirrorPiece(selectedPieceId, 'horizontal', true); }}><CopyPlus size={16}/></button><span className="tool-divider"/><button className="icon-button" title={t('editor.zoomOut')} onClick={() => zoomBy(0.8)}><ZoomOut size={16}/></button><button className="icon-button" title={t('editor.zoomIn')} onClick={() => zoomBy(1.25)}><ZoomIn size={16}/></button><button className="icon-button" title={t('editor.fitAll')} onClick={fit}><Maximize2 size={16}/></button></div>
    {/* UPDATED (i18n, M2/M3, AC-7, R9): each hint and the drawing controls with overlayRef and besideStyle (above). */}
    {tool === 'allowance' && <div className="table-hint" ref={overlayRef} style={besideStyle}>{t('editor.allowanceHint')}</div>}
    {tool === 'notch' && <div className="table-hint" ref={overlayRef} style={besideStyle}>{t('editor.notchHint')}</div>}
    {tool === 'print' && <div className="table-hint" ref={overlayRef} style={besideStyle}>{t('editor.printHint')}</div>}
    {tool === 'seam' && <div className="table-hint" ref={overlayRef} style={besideStyle}>{multiSewing ? (selectedEdges.length === 0 ? t('editor.multiFirst') : t('editor.multiRest', { count: selectedEdges.length - 1 })) : selectedSeamId && selectedEdges.length === 0 ? t('editor.sewnSelected') : t('editor.selectTwo', { selected: selectedEdges.length })}</div>}
    {showSewAction && <button ref={actionRef} type="button" className="button primary compact sew-edge-action" disabled={sewActionDisabled} style={actionPoint ? { left: actionPoint.x, top: actionPoint.y } : { left: 0, top: 0, visibility: 'hidden' }} onClick={() => onSewEdges?.()}><Link2 size={14}/>{t('seams.sewEdges')}</button>}
    {tool === 'pen' && <div className="draft-controls" ref={overlayRef} style={besideStyle}><span>{t('editor.draftPoints', { count: draft.length })}</span><button className="icon-button" title={t('editor.closeOutline')} disabled={draft.length < 3} onClick={finishDraft}><Check size={16}/></button><button className="icon-button" title={t('editor.cancelDrawing')} onClick={() => { setDraft([]); onToolChange('select'); }}><X size={16}/></button></div>}
  </section>;
}
