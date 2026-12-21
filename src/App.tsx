// UPDATED: integrated tailoring workspace with local imports, editable body, sewing, history and recovery.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Box3 } from 'three';
import { CircleHelp, Upload, FolderOpen, Save, Download, Undo2, Redo2, X, ChevronDown, Check, Box, RotateCcw } from 'lucide-react';
import { COMPARE_MAX, Viewport3D, type CompareRequest, type DrapeState, type Viewport3DHandle } from './components/Viewport3D';
import { PatternEditor2D } from './components/PatternEditor2D';
import { PatternImportModal } from './components/PatternImportModal';
import { DownloadModelModal } from './components/DownloadModelModal';
import { ModelInspectorPanel } from './components/ModelInspectorPanel';
import { DrapePatternsDialog, DrapeSizesDialog } from './components/DrapeBatchDialog';
import { drapeMemory } from './physics/drapeMemory';
import { appAssetUrls } from './assets/registry';
import { appFetch } from './boot/appFetch';
import { allowDownload, DownloadDeclined } from './limits/downloads';
import { LimitsBanners, UsageIndicator } from './limits/LimitsBanners';
// NEW (i18n): the language list in the top bar (src/i18n/LanguageSelect.tsx), and the shell's words in the page's
// language (the shell.* messages; English reads as it always did). t() is called while rendering or acting, never when
// this module loads: another language's catalog arrives after that (src/main.tsx). Choosing a language switches it in
// place (switchLanguage) and renders the app again; nothing is stored then.
import { LanguageSelect } from './i18n/LanguageSelect';
import { currentLocale, formatNumber, switchLanguage, t, textOf } from './i18n/index';
import type { MessageKey, Params, Text } from './i18n/index';
import type { LocaleCode } from './i18n/locales';
import { saveGroup } from './boot/serviceWorker';
// NEW (multi-pattern): several open patterns in tabs on one shared avatar, and Fit patterns (PLAN-multi-pattern.md).
import { PatternTabs } from './components/PatternTabs';
import type { TabInfo } from './components/PatternTabs';
import { AvatarChoiceDialog } from './components/AvatarChoiceDialog';
import { LINEUP_MAX } from './components/FitPatterns';
import type { LineupControls } from './components/FitPatterns';
import type { ImportMode } from './components/PatternImportModal';
import { disposeFigures, findDrapes } from './physics/drapeRunner';
import type { FigureJob } from './physics/drapeRunner';
import { addTab, applyProjectEdit, closeTab, composeDocument, composeProject, discardSetAside, duplicateTab, findTab, HELD_AUTOSAVE, lineupPatterns, listSetAside, loadWorkspace, MAX_PATTERNS, neighbourTab, notOpenedNote, replaceTabDocument, saveWorkspace, setAsidePatterns, splitProject } from './project/workspace';
import type { AvatarSettings, DresserWorkspace, PatternDocument, SetAsidePattern } from './project/workspace';
import { pushEdit, redoEdit, shownTab, startHistory, undoEdit } from './project/workspaceHistory';
import type { WorkspaceHistory } from './project/workspaceHistory';
import { BodyPanel, DrapePanel, ExportPanel, FabricPanel, HelpPanel, PiecesPanel, SeamsPanel } from './components/WorkspacePanels';
import type { SelectedEdge } from './components/WorkspacePanels';
import type { PatternImportResult } from './import/types';
import { AUTOSAVE_KEY, MAX_PROJECT_BYTES, MAX_PIECES, checkProjectOutlineWork, createProject, parseProject, projectOutlineWork, validatePiece } from './project/project';
import type { DresserProject } from './project/project';
import { exportPatternSvg, polygonSelfIntersects } from './project/patternGeometry';
import { getPatternOutlines } from './project/seamAllowance';
import { replaceProjectPiece } from './project/projectEdits';
import { createMirroredCopy, mirrorPatternPiece } from './project/patternTransforms';
import { analyzePatternTopology } from './project/sewingTopology';
import { createDartConnection, createSewingConnection, removeSewingConnection } from './project/sewingOperations';
import { arrangeMirroredPair } from './project/patternArrangement';
import { createMultiSewing, followOpening, pathFromSelections, planMultiSewing, seamGroup, swapGroup, withNotchMatches } from './project/multiSewing';
import type { MultiSewingPlan } from './project/multiSewing';
// NEW: one shared placement workflow for sidebar copies, reflected copies and existing pieces.
import { createDuplicateCopy, placeCopiedPiece, placePieceOnTable, placePieceRelative, translatePiecePlacement } from './project/patternPlacement';
import { DEFAULT_COPY_PLACEMENT } from './project/placementActions';
import { arrangePiecesOnBody } from './project/bodyArrangement';
import { garmentOpensLegs } from './project/legArrangement';
import { planTrouserSewing, trouserSewingProblems } from './project/trouserSewing';
import { measureTrouserPattern, trouserFitRows } from './project/trouserFit';
import type { BodyArrangementContext } from './project/bodyArrangement';
import type { CopyPlacementOptions, PlacementAnchor, PlacementDirection } from './project/placementActions';
import type { MirrorAxis } from './project/patternTransforms';
import { downloadFile, safeFilename } from './utils/download';
import { bodyGeometryKey, sanitizeBodySettings } from './types/mannequin';
import type { BodyMeasurements } from './types/mannequin';
import { GARMENT_TEMPLATES } from './data/templates';
// NEW (body sizes): mannequins by clothing size, and this browser's adjusted sizes.
import { SIZE_CHART, SIZE_IDS, sizeLabel } from './data/sizeChart';
import type { SizeId } from './data/sizeChart';
import { formatBodyLength, loadMeasurementSystem, measurementUnit, storeMeasurementSystem, type MeasurementSystem } from './data/measurementUnits';
import { bodyWithShape, chartShape, forgetSizes, isAdjusted, loadSizeMemory, nearestSize, rememberSize, shapeOf, sizeShape, stepSize, storeSizeMemory } from './project/bodySizes';
import type { SizeMemory } from './project/bodySizes';
import type { MeshStats, PatternPiece, Point2D, PoseType, Tool2D, ViewMode } from './types/garment';
import { embedPrintImages, readEmbeddedImages, restoreEmbeddedImages, storePrintImage } from './fabric/printImages';
import { defaultPrint, hasPrint } from './fabric/prints';
import type { FabricPreset } from './types/garment';
import './App.css';

type Panel = 'avatar' | 'fabric' | 'pieces' | 'seams' | 'drape' | 'export' | 'help';
// UPDATED (multi-pattern): the open patterns, their one Undo history, and which one is shown. The shown pattern's id is view
// state, outside Undo; each step remembers the tab it changed (workspaceHistory.ts).
interface WorkspaceState { history: WorkspaceHistory; activeTabId: string }
/** NEW (multi-pattern): what each pattern's tab keeps while another is shown (not saved). */
interface TabUi { selectedPieceId: string | null; patternFilter: string; tool2D: Tool2D; allowanceEdge: SelectedEdge | null }
const browserStore = (): Storage | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };
const templateLabel = (name: string) => name.replace("WOMEN'S ", '').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
/** NEW (multi-pattern): a pattern's colour in its tab: the print's ground, else the fabric. */
const fabricDot = (fabric: FabricPreset): string => (hasPrint(fabric.print) ? fabric.print.colors[0] : undefined) ?? fabric.baseColor;
// NEW (i18n): a pose is stored by its English name and shown in the page's language.
const POSE_LABELS: Record<PoseType, MessageKey> = { 'A-pose': 'shell.poseA', 'T-pose': 'shell.poseT', Relaxed: 'shell.poseRelaxed' };
const poseName = (pose: PoseType): string => t(POSE_LABELS[pose]);
/** NEW (i18n): an edge label App writes (a dart leg, a part of an opening to sew) keeps its message, so a language chosen
 *  while the edge is picked writes it again (relabelled). */
const EDGE_TEXT = new WeakMap<SelectedEdge, { key: MessageKey; params?: Params }>();
const labelledEdge = (edge: SelectedEdge, key: MessageKey, params?: Params): SelectedEdge => {
  const labelled = { ...edge, label: t(key, params) };
  EDGE_TEXT.set(labelled, { key, params });
  return labelled;
};
const relabelled = (edge: SelectedEdge): SelectedEdge => { const text = EDGE_TEXT.get(edge); return text ? labelledEdge(edge, text.key, text.params) : edge; };
/** NEW (i18n): an error App raises with catalog text keeps the function that writes it, for its notice. A notice in the
 *  toast is a Text (src/i18n/index.ts): its timer and dismissal are as before. */
class CatalogError extends Error {
  readonly text: () => string;
  constructor(text: () => string) { super(text()); this.text = text; }
}
/** NEW (i18n): a failed action's notice: the error's own words (an App error's, or a declined download's, in the language
 *  shown), else `fallback`. */
const failure = (error: unknown, fallback: () => string): Text => error instanceof CatalogError ? error.text
  : error instanceof DownloadDeclined ? () => new DownloadDeclined(error.group).message : error instanceof Error ? error.message : fallback;
const avatarLabel = (body: DresserProject['body'], pose: PoseType, system: MeasurementSystem): string => body.model === 'male' ? t('body.maleLabel', { height: formatBodyLength(body.measurements.heightCm, system, 0), chest: formatBodyLength(body.measurements.bustCm, system, 0), hips: formatBodyLength(body.measurements.hipsCm, system, 0), pose: poseName(pose), unit: measurementUnit(system) }) : t('shell.avatarLabel', { body: body.size ? t('shell.sizeLower', { size: body.size }) : t('shell.custom'), height: formatBodyLength(body.measurements.heightCm, system, 0), bust: formatBodyLength(body.measurements.bustCm, system, 0), hips: formatBodyLength(body.measurements.hipsCm, system, 0), pose: poseName(pose), unit: measurementUnit(system) });
const EMPTY_STATS: MeshStats = { objects: 0, vertices: 0, edges: 0, faces: 0, triangles: 0, widthMm: 0, heightMm: 0, areaMm2: 0, perimeterMm: 0 };
// NEW: only explicitly automatic pieces follow future mannequin changes.
// UPDATED (trousers): a piece wrapped round a leg follows the body too.
const isBodyAligned = (piece: PatternPiece): boolean => piece.bodyAlignment === 'upper-body' || piece.bodyAlignment === 'waist' || piece.bodyAlignment === 'hips' || piece.bodyAlignment === 'left-arm' || piece.bodyAlignment === 'right-arm' || piece.bodyAlignment === 'left-leg' || piece.bodyAlignment === 'right-leg';
// NEW (sleeves): the anchors that wrap a piece round an arm.
const isLimbAnchor = (anchor: unknown): anchor is 'left-arm' | 'right-arm' => anchor === 'left-arm' || anchor === 'right-arm';
// NEW (trousers): the anchors that wrap trouser pieces round the legs; 'legs' places a whole pair of trousers.
const isLegAnchor = (anchor: unknown): anchor is 'left-leg' | 'right-leg' | 'legs' => anchor === 'left-leg' || anchor === 'right-leg' || anchor === 'legs';
/** NEW (trousers): the anchor a piece keeps once placed: 'legs' is an action, not a stored anchor. */
const storedAnchor = (anchor: PlacementAnchor): Exclude<PlacementAnchor, 'legs'> => anchor === 'legs' ? 'hips' : anchor;
/** NEW (trousers): the pieces of the garment already round the legs, and `extra`: those placed again with any leg change. */
const legPieceIds = (pieces: PatternPiece[], extra: string[]): string[] => [...new Set([...pieces.filter((piece) => piece.arrangement === 'leg').map((piece) => piece.id), ...extra])];
// UPDATED (trousers): trousers open the legs (garmentOpensLegs); the key carries it only then.
const bodyShapeKey = (project: DresserProject): string => bodyGeometryKey(project.body, project.pose, garmentOpensLegs(project.pieces));
const placementKey = (pieces: PatternPiece[]): string => JSON.stringify(pieces.map(({ id, arrangement, bodyAlignment, placement3D, limbFrame, legFrame }) => ({ id, arrangement, bodyAlignment, placement3D, limbFrame, legFrame })));
// NEW (body sizes stage 2): the pieces as a body change places them: body-aligned pieces follow the body, hand-placed ones stay.
// The project's own pieces come back unchanged when nothing moves. Drape sizes… arranges each size the same way.
// UPDATED (12-12): pieces that would reach through the floor as flat panels go round the legs if they are trouser pieces (a
// front and a back), as Align garment to body puts them. A file saved before trousers had its legs flat at the hips, where
// NeDO refuses the start. Everything that fits above the floor is placed as before.
const arrangedForBody = (project: DresserProject, context: BodyArrangementContext): PatternPiece[] => {
  const targetIds = project.pieces.filter(isBodyAligned).map((piece) => piece.id);
  if (!targetIds.length) return project.pieces;
  const arrange = (options: { checkFloor?: boolean; recogniseLegs?: boolean }) => arrangePiecesOnBody(project.pieces, context, { targetIds, seams: project.seamLinks, ...options }).pieces;
  let arranged: PatternPiece[];
  try { arranged = arrange({ checkFloor: true }); } catch { arranged = arrange({ recogniseLegs: true }); }
  return placementKey(arranged) === placementKey(project.pieces) ? project.pieces : arranged.map((piece, index) => validatePiece(piece, index));
};
// NEW (body sizes): ◀ ▶ chevrons for the size steps, drawn as Lucide draws them (the bundled icon set has no side chevrons).
const Chevron = ({ left }: { left?: boolean }) => <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={left ? 'm15 18-6-6 6-6' : 'm9 18 6-6-6-6'}/></svg>;
// The steps of the work, in order; the Guide stands apart from them.
const STEPS = [{ id: 'avatar', label: 'shell.stepAvatar' }, { id: 'pieces', label: 'shell.stepPieces' }, { id: 'seams', label: 'shell.stepSeams' }, { id: 'fabric', label: 'shell.stepFabric' }, { id: 'drape', label: 'shell.stepDrape' }, { id: 'export', label: 'shell.stepExport' }] as const satisfies readonly { id: string; label: MessageKey }[];
const DRAPE_NOTES: Record<DrapeState, MessageKey> = { unavailable: 'shell.drapeUnavailable', loading: 'shell.drapeLoading', ready: 'shell.drapeReady', running: 'shell.drapeRunning', paused: 'shell.drapePaused', settled: 'shell.drapeSettled' };
// The mark: a D drawn as a pattern sheet draws it, a cut line outside and a stitch line inside.
const BrandMark = () => <svg width={19} height={19} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path strokeWidth={2.2} d="M6 4h6a8 8 0 0 1 0 16H6z"/><path strokeWidth={1.5} strokeDasharray="2.2 2.4" d="M10 8h2a4 4 0 0 1 0 8h-2z"/></svg>;

export function App() {
  const [measurementSystem, setMeasurementSystem] = useState<MeasurementSystem>(loadMeasurementSystem);
  const changeMeasurementSystem = (system: MeasurementSystem) => { setMeasurementSystem(system); storeMeasurementSystem(system); };
  // UPDATED (multi-pattern): the workspace is read once (migrating the single-project autosave of earlier builds), and the
  // app edits `project`: the shown pattern on the shared avatar. Its object stays the same while neither part changes.
  const [loaded] = useState(() => loadWorkspace(browserStore(), () => createProject()));
  const [workspaceState, setWorkspaceState] = useState<WorkspaceState>(() => ({ history: startHistory(loaded.workspace), activeTabId: loaded.activeId }));
  const { history, activeTabId } = workspaceState, workspace = history.present, activeDoc = findTab(workspace, activeTabId).doc;
  const stateRef = useRef(workspaceState); stateRef.current = workspaceState;
  const project = useMemo(() => composeDocument(workspace.avatar, activeDoc), [workspace.avatar, activeDoc]);
  const projectRef = useRef(project); projectRef.current = project;
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [activePanel, setActivePanel] = useState<Panel | null>('avatar');
  // What the fitting room reports about the drape: it feeds the Drape step and the next-step note.
  const [drapeState, setDrapeState] = useState<DrapeState>('loading');
  const [engineNote, setEngineNote] = useState<Text>('');
  const [selectedPieceId, setSelectedPieceId] = useState<string | null>(null);
  // NEW: request focus after the new mesh and any split-view resize are ready.
  const [pieceFocusRequest, setPieceFocusRequest] = useState<{ pieceId: string; sequence: number } | null>(null);
  const [patternFilter, setPatternFilter] = useState('ALL');
  const [isSimulating, setIsSimulating] = useState(false);
  // NEW (prints): the 3D toolbar's Prints button opens the Fabric step at its Prints section.
  const [printsRequest, setPrintsRequest] = useState(0);
  useEffect(() => { if (printsRequest) document.getElementById('fabric-prints')?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }, [printsRequest]);
  const [showMannequin, setShowMannequin] = useState(true), [showSeams, setShowSeams] = useState(false);
  // NEW (body sizes stage 2): the Drape sizes… dialog.
  const [drapeSizesOpen, setDrapeSizesOpen] = useState<false | { sizes?: SizeId[] }>(false);
  // NEW (body sizes stage 3): the sizes shown side by side in the 3D view, and a count that reloads them after Drape sizes….
  const [compareSizes, setCompareSizes] = useState<SizeId[] | null>(null), [compareRevision, setCompareRevision] = useState(0);
  // NEW (multi-pattern): Fit patterns: open, the patterns chosen for it (null until the user picks), and its avatar.
  const [lineupOpen, setLineupOpen] = useState(false), [lineupChoice, setLineupChoice] = useState<string[] | null>(null), [lineupSize, setLineupAvatar] = useState<'avatar' | SizeId>('avatar');
  const lineupChoiceRef = useRef(lineupChoice); lineupChoiceRef.current = lineupChoice;
  // NEW (multi-pattern): Drape patterns…, and a file to open that was saved on another avatar (with what to do once it is open).
  const [drapePatternsOpen, setDrapePatternsOpen] = useState<false | { ids: string[] }>(false);
  const [avatarChoice, setAvatarChoice] = useState<null | { project: DresserProject; after?: (id: string) => void }>(null);
  // NEW (multi-pattern): "Import pattern as new…" opens the import dialog set to a new pattern.
  const [importMode, setImportMode] = useState<ImportMode>('append');
  const [isImportOpen, setIsImportOpen] = useState(false), [isDownloadOpen, setIsDownloadOpen] = useState(false), [isInspectorOpen, setIsInspectorOpen] = useState(false);
  const [allowanceEdge, setAllowanceEdge] = useState<SelectedEdge | null>(null);
  // NEW (prints): which pieces face the body when worn, as the 3D view found them (the table shows the same print).
  const [printFaces, setPrintFaces] = useState<Record<string, boolean>>({});
  const [selectedEdges, setSelectedEdges] = useState<SelectedEdge[]>([]), [tool2D, setTool2D] = useState<Tool2D>('select');
  // NEW (sleeves): "Sew to several edges": the first selected edge is sewn to the rest, as one group.
  const [multiSew, setMultiSew] = useState<{ swap: boolean; start: number; offsets: number[] } | null>(null);
  // NEW: saved seam inspection is independent of the two edges being authored.
  const [selectedSeamId, setSelectedSeamId] = useState<string | null>(null);
  const [seamFocusRequest, setSeamFocusRequest] = useState(0);
  const [meshStats, setMeshStats] = useState<MeshStats>(EMPTY_STATS), [toast, setToast] = useState<Text | null>(null);
  const [saveState, setSaveState] = useState<'saving' | 'saved' | 'unavailable'>('saved');
  const [templatePending, setTemplatePending] = useState<string | null>(null);
  // NEW (body sizes): your adjusted sizes, kept in this browser. A body edit made while a size is active (a slider,
  // Back to chart values, or Undo/Redo of one) becomes that size's remembered version; opening a file does not.
  const [sizeMemory, setSizeMemoryState] = useState<SizeMemory>(loadSizeMemory), sizeMemoryRef = useRef(sizeMemory), sizeSync = useRef(false);
  const setSizeMemory = (next: SizeMemory) => { sizeMemoryRef.current = next; setSizeMemoryState(next); if (!storeSizeMemory(next)) notify(() => t('shell.sizeNotRemembered')); };
  const viewportRef = useRef<Viewport3DHandle | null>(null), openRef = useRef<HTMLInputElement>(null), toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // NEW: commit a buffered field before pointer selection changes the piece or edge it edits.
  const selectPiece = useCallback((id: string | null) => {
    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) focused.blur();
    setSelectedPieceId(id);
    setSelectedSeamId((current) => {
      const seam = projectRef.current.seamLinks.find((item) => item.id === current);
      return id && (seam?.fromPieceId === id || seam?.toPieceId === id) ? current : null;
    });
  }, []);
  const notify = useCallback((message: Text) => { if (toastTimer.current) clearTimeout(toastTimer.current); setToast(() => message); toastTimer.current = setTimeout(() => setToast(null), 5500); }, []);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);
  // NEW (i18n): the page's language, held here so that choosing another renders everything again in it (and the
  // memos that write words depend on it). The catalog loads first; when it cannot, nothing changes and a notice says
  // so. The worker is asked to keep that language's page and catalog for offline use, as at start-up (src/boot/boot.ts).
  // A choice superseded by a later one while its catalog loaded does nothing here, loaded or failed (switchLanguage).
  // Nothing is stored here: the autosave is as before.
  const [language, setLanguage] = useState<LocaleCode>(() => currentLocale().code);
  const chooseLanguage = async (code: LocaleCode) => {
    let applied: boolean;
    try { applied = await switchLanguage(code); } catch { notify(() => t('shell.languageLoadFailed')); return; }
    if (!applied) return;
    setLanguage(code);
    if (code !== 'en') void saveGroup(`lang-${code}`);
  };
  // UPDATED (multi-pattern): an edit of the shown pattern is split back into the workspace (an avatar edit reaches every
  // pattern) and is one step of the shared history; edits of one control in one pattern within 0.9 s merge.
  const commit = useCallback((update: DresserProject | ((previous: DresserProject) => DresserProject), group = '') => {
    setWorkspaceState((previous) => {
      const { history: past, activeTabId: tab } = previous, current = composeProject(past.present, tab);
      const next = typeof update === 'function' ? update(current) : update;
      const history = pushEdit(past, applyProjectEdit(past.present, tab, next), tab, group);
      return history === past ? previous : { ...previous, history };
    });
  }, []);
  // NEW (multi-pattern): each pattern keeps its selection, side filter, table tool and allowance edge while another is shown;
  // what belongs to an edit in progress (edges picked for sewing, a seam inspected, the starting-pattern question) is cleared.
  const tabUi = useRef(new Map<string, TabUi>()), uiRef = useRef<TabUi>({ selectedPieceId: null, patternFilter: 'ALL', tool2D: 'select', allowanceEdge: null });
  uiRef.current = { selectedPieceId, patternFilter, tool2D, allowanceEdge };
  const swapTabUi = (from: string, to: string) => {
    if (from === to) return;
    tabUi.current.set(from, uiRef.current);
    const saved = tabUi.current.get(to);
    setSelectedPieceId(saved?.selectedPieceId ?? null); setPatternFilter(saved?.patternFilter ?? 'ALL'); setTool2D(saved?.tool2D ?? 'select'); setAllowanceEdge(saved?.allowanceEdge ?? null);
    setSelectedEdges([]); setSelectedSeamId(null); setMultiSew(null); setTemplatePending(null); setPrintFaces({});
  };
  // UPDATED (multi-pattern): Undo and Redo first show the pattern they change; undoing a new tab shows its neighbour.
  const restoreStep = (step: { history: WorkspaceHistory; tabId: string } | null) => {
    if (!step) return;
    const { history: before, activeTabId: from } = stateRef.current, target = shownTab(step.history.present, step.tabId, from);
    if (step.history.present.avatar.body !== before.present.avatar.body) sizeSync.current = true;
    swapTabUi(from, target);
    setWorkspaceState({ history: step.history, activeTabId: target });
  };
  const undo = useCallback(() => { setIsSimulating(false); setSelectedEdges([]); setSelectedSeamId(null); restoreStep(undoEdit(stateRef.current.history)); }, []);
  const redo = useCallback(() => { setIsSimulating(false); setSelectedEdges([]); setSelectedSeamId(null); restoreStep(redoEdit(stateRef.current.history)); }, []);
  // NEW (multi-pattern): a pattern shown again follows the avatar, in the same update as the switch and with no Undo step
  // (as bodyArrangementReady does for the shown one), so the 3D view rebuilds once. A body still loading arranges it when ready.
  const arrangeTab = (past: WorkspaceHistory, id: string, context: BodyArrangementContext | null): WorkspaceHistory => {
    if (!context) return past;
    try {
      const composed = composeProject(past.present, id), pieces = arrangedForBody(composed, context);
      return pieces === composed.pieces ? past : { ...past, present: replaceTabDocument(past.present, id, { ...findTab(past.present, id).doc, pieces }) };
    } catch { return past; }
  };
  const [recording, setRecording] = useState(false), recordingRef = useRef(false); recordingRef.current = recording;
  const activateTab = useCallback((id: string) => {
    // A half-typed value is committed to the pattern it belongs to first.
    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) focused.blur();
    const from = stateRef.current.activeTabId;
    if (id === from || recordingRef.current || !stateRef.current.history.present.tabs.some((tab) => tab.id === id)) return;
    setIsSimulating(false); swapTabUi(from, id);
    const context = viewportRef.current?.getBodyArrangementContext() ?? null;
    setWorkspaceState((previous) => previous.history.present.tabs.some((tab) => tab.id === id) ? { history: arrangeTab(previous.history, id, context), activeTabId: id } : previous);
  }, []);
  /** NEW (multi-pattern): opens a pattern in a new tab after the shown one, as one Undo step, and shows it. Without `avatar`
   *  its body-aligned pieces follow the current avatar; with it, every pattern takes that avatar. Returns the new tab. */
  const openInNewTab = (doc: PatternDocument, avatar?: AvatarSettings): string => {
    const { history: past, activeTabId: from } = stateRef.current;
    if (past.present.tabs.length >= MAX_PATTERNS) throw new CatalogError(() => t('shell.tooManyPatterns', { max: MAX_PATTERNS }));
    const id = crypto.randomUUID();
    let next: DresserWorkspace = addTab(past.present, doc, from, id).workspace;
    if (avatar) next = { ...next, avatar };
    else { const context = viewportRef.current?.getBodyArrangementContext() ?? null; next = arrangeTab({ ...past, present: next }, id, context).present; }
    setIsSimulating(false); swapTabUi(from, id);
    setWorkspaceState({ history: pushEdit(past, next, from, '', Date.now(), id), activeTabId: id });
    return id;
  };
  const closeTabById = (id: string) => {
    const { history: past, activeTabId: active } = stateRef.current;
    if (recordingRef.current || past.present.tabs.length < 2) return;
    const closed = closeTab(past.present, id), shown = id === active ? closed.next : active;
    if (shown !== active) { setIsSimulating(false); swapTabUi(active, shown); }
    const context = shown !== active ? viewportRef.current?.getBodyArrangementContext() ?? null : null;
    // Undo brings the closed pattern back and shows it.
    setWorkspaceState({ history: arrangeTab(pushEdit(past, closed.workspace, id, '', Date.now(), shown), shown, context), activeTabId: shown });
    if (lineupChoiceRef.current?.includes(id)) setLineupChoice(lineupChoiceRef.current.filter((item) => item !== id));
  };
  useEffect(() => {
    if (!sizeSync.current) return;
    sizeSync.current = false;
    const { size } = project.body; if (!size) return;
    const next = rememberSize(sizeMemoryRef.current, size, shapeOf(project.body));
    if (JSON.stringify(next) !== JSON.stringify(sizeMemoryRef.current)) setSizeMemory(next);
  }, [project]);
  // UPDATED (multi-pattern): 0.7 s after a change, the patterns that changed and the list of open patterns are stored
  // (dresser.workspace.v1). The shown pattern also goes on being stored as the single-project autosave of earlier builds;
  // a workspace just migrated from it leaves it untouched until the first edit.
  const writtenRef = useRef(loaded.written), autosavedRef = useRef<DresserProject | null | undefined>(undefined);
  useEffect(() => {
    if (autosavedRef.current === undefined) autosavedRef.current = loaded.source === 'new' ? null : project;
    setSaveState('saving'); const timer = setTimeout(() => {
      const store = browserStore();
      if (!store) { setSaveState('unavailable'); return; }
      // ONLINE (bound 5): patterns held at start-up stay listed, and a held autosave is not written over.
      const stored = saveWorkspace(store, workspace, activeTabId, writtenRef.current, loaded.held);
      let ok = stored.ok;
      if (autosavedRef.current !== project && !loaded.held.includes(HELD_AUTOSAVE)) { try { store.setItem(AUTOSAVE_KEY, JSON.stringify(project)); autosavedRef.current = project; } catch { ok = false; } }
      setSaveState(ok ? 'saved' : 'unavailable');
      if (stored.ok === false) notify(() => t('shell.storageFull', { name: stored.failed }));
    }, 700);
    return () => clearTimeout(timer);
  }, [workspace, activeTabId]);
  // NEW (multi-pattern): stored patterns that could not be opened are named once.
  // ONLINE (bound 5): and set aside, to be downloaded or discarded from the panel below.
  // The copies are made first (during the first render), so the notice says where each pattern is now.
  const [setAside, setSetAside] = useState<SetAsidePattern[]>(() => { const store = browserStore(); try { return store ? setAsidePatterns(store, loaded) : []; } catch { return []; } });
  useEffect(() => { const note = notOpenedNote(loaded); if (note) notify(note); }, []);
  const downloadSetAside = (item: SetAsidePattern) => {
    // A stored pattern keeps the avatar in the workspace index; it is added back so the file opens like any project.
    let source = item.source;
    try { const doc: unknown = JSON.parse(source); if (typeof doc === 'object' && doc !== null && !('body' in doc)) source = JSON.stringify({ ...doc, ...stateRef.current.history.present.avatar }, null, 2); } catch { /* downloaded as stored */ }
    downloadFile(source, `${safeFilename(item.name)}-set-aside.dresser.json`, 'application/json');
  };
  const discardSetAsidePattern = (item: SetAsidePattern) => { const store = browserStore(); if (!store) return; discardSetAside(store, item.key); setSetAside(listSetAside(store)); };
  const save = useCallback(async () => {
    const current = projectRef.current;
    // NEW (prints): your own print image travels inside the file, so the .dresser.json works on its own.
    let source = JSON.stringify(current, null, 2), imageNote: MessageKey | null = null;
    const imageId = hasPrint(current.fabric.print) && current.fabric.print.kind === 'image' ? current.fabric.print.image?.id : undefined;
    if (imageId) {
      const images = await embedPrintImages([imageId]).catch(() => []);
      const withImages = JSON.stringify({ ...current, assets: { images } }, null, 2);
      if (!images.length) imageNote = 'shell.imageNotStored';
      else if (withImages.length > MAX_PROJECT_BYTES) imageNote = 'shell.imageTooLarge';
      else source = withImages;
    }
    downloadFile(source, `${safeFilename(current.name)}.dresser.json`, 'application/json');
    // ONLINE (bound 5): a held autosave (one that could not be opened or set aside) is not written over here either.
    if (!loaded.held.includes(HELD_AUTOSAVE)) { try { localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(current)); setSaveState('saved'); } catch { setSaveState('unavailable'); } }
    notify(() => t('shell.patternDownloaded', { note: imageNote ? t(imageNote) : '' }));
  }, [notify]);
  // NEW (prints): a local image becomes the print tile. It is stored in this browser only.
  const choosePrintImage = async (file: File) => {
    try {
      const image = await storePrintImage(file), fabric = projectRef.current.fabric;
      const base = fabric.print?.kind === 'image' ? fabric.print : defaultPrint('image', fabric.baseColor, fabric.print);
      commit({ ...projectRef.current, fabric: { ...fabric, print: { ...base, image } } });
    } catch (error: unknown) { notify(failure(error, () => t('shell.imageUnusable'))); }
  };
  const stop = useCallback(() => setIsSimulating(false), []);
  const toggleSimulation = useCallback(() => setIsSimulating((previous) => !previous), []);
  const startSimulation = useCallback(() => setIsSimulating(true), []);
  // NEW (12-11): trousers simulated with their legs sewn wrongly open at the front or back and fall; say so at each start.
  useEffect(() => {
    if (!isSimulating) return;
    const current = projectRef.current, problems = trouserSewingProblems(current.pieces, current.seamLinks);
    if (problems.length) notify(() => t('shell.trousersNotSewnYet', { problems: problems.join('; ') }));
  }, [isSimulating, notify]);
  const closeImport = useCallback(() => setIsImportOpen(false), []);
  const openImport = (mode: ImportMode = 'append') => { setIsSimulating(false); setImportMode(mode); setIsImportOpen(true); };
  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      // NEW: Save also works while editing; blur commits the buffered field before reading projectRef.
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); target.blur(); window.setTimeout(save, 0); return; }
      if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (isImportOpen || isDownloadOpen || templatePending || drapeSizesOpen || drapePatternsOpen || avatarChoice) return;
      // NEW (multi-pattern): Ctrl+Alt+PageDown / PageUp show the next / previous pattern (the browser keeps Ctrl+Tab and Ctrl+PageDown).
      if ((event.ctrlKey || event.metaKey) && event.altKey && (event.key === 'PageDown' || event.key === 'PageUp')) { event.preventDefault(); const state = stateRef.current; activateTab(neighbourTab(state.history.present, state.activeTabId, event.key === 'PageDown' ? 1 : -1)); return; }
      // NEW (body sizes stage 3): nothing simulates while sizes are compared. UPDATED (multi-pattern): or patterns.
      if ((compareSizes || lineupOpen) && event.code === 'Space') return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') { event.preventDefault(); if (event.shiftKey) redo(); else undo(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') { event.preventDefault(); redo(); }
      // NEW: Space activates the focused control; the simulation shortcut applies only outside controls.
      if (event.code === 'Space' && !target.closest('button, [role="button"], a[href]')) { event.preventDefault(); toggleSimulation(); }
      if (event.key === 'Escape') { setSelectedEdges([]); setSelectedSeamId(null); setTool2D('select'); setIsInspectorOpen(false); setMultiSew(null); }
    }; window.addEventListener('keydown', keydown); return () => window.removeEventListener('keydown', keydown);
  }, [save, undo, redo, toggleSimulation, isImportOpen, isDownloadOpen, templatePending, drapeSizesOpen, compareSizes, drapePatternsOpen, avatarChoice, lineupOpen, activateTab]);
  // NEW (multi-pattern): Fit patterns. The patterns in the lineup are the user's choice among the open ones (kept while
  // the page is open, not saved, not an Undo step); the lineup's avatar is the workspace avatar or a chart size.
  const male = project.body.model === 'male';
  const lineupAvatar = male ? 'avatar' : lineupSize;
  useEffect(() => { if (male) setCompareSizes(null); }, [male]);
  const tabOrder = workspace.tabs.map((tab) => tab.id), lineupIds = lineupPatterns(tabOrder, lineupChoice, activeTabId, LINEUP_MAX), lineupKey = lineupIds.join('|');
  /** A pattern on the lineup's avatar, built as the fitting room builds it, so a drape made in either is found by the other. */
  const patternFigure = (source: DresserWorkspace, tabId: string, size: 'avatar' | SizeId, memory: SizeMemory): FigureJob => {
    const composed = composeProject(source, tabId), avatar = source.avatar.body;
    const body = size === 'avatar' ? avatar : bodyWithShape(avatar, size, sizeShape(size, memory));
    return { id: tabId, label: composed.name, body, pose: composed.pose, openLegs: garmentOpensLegs(composed.pieces), arrange: (context) => arrangedForBody(composed, context), seamLinks: composed.seamLinks,
      fabric: composed.fabric, settings: composed.simulation, size: body.size ?? 'custom', pattern: composed.name };
  };
  // NEW (body sizes stage 3): each compared size is built as Drape sizes… builds it, so its remembered drape is found.
  // UPDATED (multi-pattern): sizes and patterns are both lists of figures.
  const compareRequest = useMemo<CompareRequest | null>(() => {
    if (compareSizes && !male) return { kind: 'sizes', memory: drapeMemory, figures: compareSizes.map((size) => ({ id: size, label: size, body: bodyWithShape(project.body, size, sizeShape(size, sizeMemory)), pose: project.pose, openLegs: garmentOpensLegs(project.pieces),
      arrange: (context: BodyArrangementContext) => arrangedForBody(project, context), seamLinks: project.seamLinks, fabric: project.fabric, settings: project.simulation, size })) };
    if (lineupOpen) return { kind: 'patterns', memory: drapeMemory, figures: lineupIds.map((id) => patternFigure(workspace, id, lineupAvatar, sizeMemory)) };
    return null;
  }, [compareSizes, compareRevision, project, sizeMemory, lineupOpen, lineupKey, lineupAvatar, workspace]);
  const lineupBody = lineupAvatar === 'avatar' ? workspace.avatar.body : bodyWithShape(workspace.avatar.body, lineupAvatar, sizeShape(lineupAvatar, sizeMemory));
  const lineup = useMemo<LineupControls | null>(() => !lineupOpen ? null : {
    patterns: workspace.tabs.map((tab) => ({ id: tab.id, name: tab.doc.name, color: fabricDot(tab.doc.fabric), fabric: tab.doc.fabric.name })),
    chosen: lineupIds, avatar: lineupAvatar,
    avatarOptions: [{ value: 'avatar', label: t('shell.thisAvatar', { body: workspace.avatar.body.size ? t('shell.sizeLower', { size: `${workspace.avatar.body.size}${isAdjusted(workspace.avatar.body.size, shapeOf(workspace.avatar.body)) ? '*' : ''}` }) : t('shell.custom') }) },
      ...(male ? [] : SIZE_IDS).map((id) => ({ value: id, label: t('shell.sizeUpper', { size: `${sizeLabel(id)}${sizeMemory[id] ? '*' : ''}` }) }))],
    onAvatar: (value) => setLineupAvatar(value as 'avatar' | SizeId),
    onChoose: (ids) => setLineupChoice(ids),
    onClose: () => setLineupOpen(false),
    lookupDraped: async (signal) => {
      const figures = await findDrapes(workspace.tabs.map((tab) => patternFigure(workspace, tab.id, lineupAvatar, sizeMemory)), { memory: drapeMemory, signal });
      if (!figures) return {};
      const draped = Object.fromEntries(figures.map((figure) => [figure.job.id, !!figure.drape])); disposeFigures(figures); return draped;
    },
  }, [lineupOpen, workspace, lineupKey, lineupAvatar, sizeMemory, language]);
  const openLineup = () => {
    if (workspace.tabs.length < 2) return;
    setIsSimulating(false); setCompareSizes(null); if (viewMode === '2d') setViewMode('split'); setLineupOpen(true);
  };
  const openCompare = () => {
    const base = SIZE_IDS.indexOf(project.body.size ?? nearestSize(project.body.measurements));
    setIsSimulating(false); setLineupOpen(false); if (viewMode === '2d') setViewMode('split');
    setCompareSizes([base - 1, base, base + 1].filter((index) => index >= 0 && index < SIZE_IDS.length).slice(0, COMPARE_MAX).map((index) => SIZE_IDS[index]));
  };
  // NEW: arrangement always uses the completed current mannequin, never a stale cached body.
  const requireBodyContext = (): BodyArrangementContext => {
    const context = viewportRef.current?.getBodyArrangementContext();
    if (!context) throw new CatalogError(() => t('shell.mannequinUpdating'));
    return context;
  };
  // NEW: anatomical reflow belongs to the triggering body edit, not a second Undo step.
  // NEW (trousers): how far the shown body's legs were opened for trousers (the Avatar panel's note).
  const [legsOpenedDeg, setLegsOpenedDeg] = useState(0);
  // NEW (trousers): the shown body, for the trouser measurements in Pieces.
  const [shownBody, setShownBody] = useState<BodyArrangementContext | null>(null);
  const trouserFit = useMemo(() => {
    const pattern = measureTrouserPattern(project.pieces, project.seamLinks);
    if (!pattern) return null;
    let body; try { body = shownBody?.trouserBody?.(); } catch { body = undefined; }
    return { size: pattern.size, rows: trouserFitRows(pattern, body, measurementSystem), measured: !!body };
  }, [project.pieces, project.seamLinks, shownBody, measurementSystem]);
  const bodyArrangementReady = (context: BodyArrangementContext, signature: string) => {
    const current = projectRef.current;
    if (signature !== bodyShapeKey(current)) return;
    setLegsOpenedDeg(context.legsOpenedDeg ?? 0);
    setShownBody(context);
    try {
      // UPDATED (body sizes stage 2): shared with Drape sizes…, so a size draped there matches the size chosen here.
      const pieces = arrangedForBody(current, context);
      if (pieces === current.pieces) return;
      // UPDATED (multi-pattern): the shown pattern only; the others follow when they are shown.
      const { history: seen, activeTabId: tab } = stateRef.current;
      setWorkspaceState((previous) => previous.history.present === seen.present && previous.activeTabId === tab
        ? { ...previous, history: { ...previous.history, present: applyProjectEdit(previous.history.present, tab, { ...current, pieces }) } } : previous);
      setIsSimulating(false);
    } catch (error: unknown) { notify(failure(error, () => t('shell.bodyChangeFailed'))); }
  };
  // UPDATED: explicit manual positioning opts out, while outline edits retain anatomical anchors.
  const updatePiece = (piece: PatternPiece, group?: string, resetSimulation = true) => {
    try {
      const current = projectRef.current, previous = current.pieces.find((item) => item.id === piece.id);
      const manuallyMoved = !!previous && (JSON.stringify(previous.placement3D) !== JSON.stringify(piece.placement3D) || previous.arrangement !== piece.arrangement);
      let next = replaceProjectPiece(current, manuallyMoved ? { ...piece, bodyAlignment: 'manual' } : piece);
      const validated = next.pieces.find((item) => item.id === piece.id)!;
      const finishedShapeChanged = !previous || JSON.stringify(getPatternOutlines(previous).stitch) !== JSON.stringify(getPatternOutlines(validated).stitch);
      const placementChanged = !previous || JSON.stringify(previous.placement3D) !== JSON.stringify(validated.placement3D) || previous.pinTop !== validated.pinTop || previous.arrangement !== validated.arrangement || previous.side !== validated.side || previous.limbFlip !== validated.limbFlip || previous.legFlip !== validated.legFlip;
      if (!manuallyMoved && isBodyAligned(validated) && (finishedShapeChanged || previous?.side !== validated.side || previous?.limbFlip !== validated.limbFlip || previous?.legFlip !== validated.legFlip)) {
        const context = viewportRef.current?.getBodyArrangementContext();
        if (context) next = { ...next, pieces: arrangePiecesOnBody(next.pieces, context, { targetIds: next.pieces.filter(isBodyAligned).map((item) => item.id), seams: next.seamLinks }).pieces };
      }
      if (resetSimulation && (finishedShapeChanged || placementChanged)) setIsSimulating(false);
      if (finishedShapeChanged) { setSelectedEdges([]); setSelectedSeamId(null); }
      commit(next, group);
    } catch (error: unknown) { notify(failure(error, () => t('shell.panelEditFailed'))); }
  };
  // NEW: focusing selects and reveals a piece without editing or rebuilding the project.
  const focusPiece = (id: string) => {
    setSelectedPieceId(id);
    if (viewMode === '2d') setViewMode('split');
    setPieceFocusRequest((previous) => ({ pieceId: id, sequence: (previous?.sequence ?? 0) + 1 }));
  };
  // UPDATED: ordinary copies and mirrored copies align the garment around the body by default.
  const createPlacedCopy = (id: string, axis: MirrorAxis | undefined, requested?: CopyPlacementOptions) => {
    const current = projectRef.current, source = current.pieces.find((piece) => piece.id === id); if (!source) return;
    const options: CopyPlacementOptions = requested ?? { ...DEFAULT_COPY_PLACEMENT, bodyAnchor: isBodyAligned(source) ? source.bodyAlignment as PlacementAnchor : 'upper-body' };
    if (current.pieces.length >= MAX_PIECES) { notify(() => t('shell.projectFull', { max: MAX_PIECES })); return; }
    try {
      let copy = axis ? createMirroredCopy(source, axis, crypto.randomUUID()) : createDuplicateCopy(source, crypto.randomUUID());
      // A new instance has no previous anatomical facing; the pair arranger chooses it.
      copy.bodyAlignment = undefined;
      copy = validatePiece(placePieceOnTable(copy, source, { direction: options.tableDirection, gapMm: options.tableGapMm, occupiedPieces: current.pieces }), current.pieces.length);
      let pieces: PatternPiece[];
      if (options.placement === 'auto-body') {
        // NEW: only the copied pair adopts this region; existing waist/hip panels keep their anchors.
        const anchor = options.bodyAnchor ?? (isBodyAligned(source) ? source.bodyAlignment as PlacementAnchor : 'upper-body');
        // NEW (sleeves): a copy of a sleeve goes round the other arm.
        const copyAnchor: PlacementAnchor = isLimbAnchor(anchor) ? (anchor === 'left-arm' ? 'right-arm' : 'left-arm') : anchor;
        // NEW (trousers): a copy of a trouser piece joins the legs; which leg comes from its seams and mirroring.
        const candidates = isLegAnchor(anchor) ? [...current.pieces, copy]
          : [...current.pieces.map((piece) => piece.id === id ? { ...piece, bodyAlignment: storedAnchor(anchor) } : piece), { ...copy, bodyAlignment: storedAnchor(copyAnchor) }];
        const arranged = isLegAnchor(anchor)
          ? arrangePiecesOnBody(candidates, requireBodyContext(), { targetIds: legPieceIds(candidates, [source.id, copy.id]), anchor: 'legs', seams: current.seamLinks })
          : isLimbAnchor(anchor)
          ? arrangePiecesOnBody(candidates, requireBodyContext(), { targetIds: [source.id, copy.id], seams: current.seamLinks })
          : arrangePiecesOnBody(candidates, requireBodyContext(), { preferredPair: [source.id, copy.id] });
        pieces = arranged.pieces.map((piece, index) => validatePiece(piece, index));
      } else if (options.placement === 'paired') {
        if (axis !== 'horizontal') throw new CatalogError(() => t('shell.pairNeedsMirror'));
        const arranged = arrangeMirroredPair(source, copy, { gapMm: options.gapMm });
        const updatedSource = validatePiece({ ...arranged.source, bodyAlignment: 'manual' }, 0);
        copy = validatePiece({ ...arranged.mirrored, bodyAlignment: 'manual' }, current.pieces.length);
        pieces = [...current.pieces.map((piece) => piece.id === id ? updatedSource : piece), copy];
      } else {
        copy = validatePiece({ ...placeCopiedPiece(copy, source, { mode: options.placement, gapMm: options.gapMm, bodyHeightCm: current.body.measurements.heightCm, occupiedPieces: current.pieces }), bodyAlignment: 'manual' }, current.pieces.length);
        pieces = [...current.pieces, copy];
      }
      commit({ ...current, templateId: 'custom', pieces });
      setIsSimulating(false); setSelectedPieceId(copy.id); setSelectedEdges([]); setSelectedSeamId(null); setAllowanceEdge(null); setActivePanel('pieces'); setTool2D('select'); setPatternFilter('ALL');
      if (viewMode === '2d') setViewMode('split');
      if (options.placement === 'auto-body') viewportRef.current?.showBodySide(source.side); else focusPiece(copy.id);
      notify(() => options.placement === 'auto-body' ? t('shell.copyAligned')
        : options.placement === 'paired' ? t('shell.copyPaired', { gap: options.gapMm })
        : options.placement === 'same' ? t('shell.copySame')
        : options.placement === 'mirror-body' ? t('shell.copyMirrorBody')
        : t('shell.copySeparated', { gap: options.gapMm }));
    } catch (error: unknown) { notify(failure(error, () => t('shell.copyFailed'))); }
  };
  // UPDATED: Duplicate → Flip keeps the pair around the body without another sideways displacement.
  const mirrorPiece = (id: string, axis: MirrorAxis, copy: boolean, options?: CopyPlacementOptions) => {
    if (copy) { createPlacedCopy(id, axis, options); return; }
    const current = projectRef.current, source = current.pieces.find((piece) => piece.id === id); if (!source) return;
    try {
      let piece = validatePiece(mirrorPatternPiece(source, axis), 0);
      const automatic = options?.placement !== 'same';
      if (automatic) {
        // Clear an exact duplicate's previous 3D turnover before classifying its newly reflected outline.
        piece = { ...piece, bodyAlignment: storedAnchor(options?.bodyAnchor ?? (isBodyAligned(source) ? source.bodyAlignment as PlacementAnchor : 'upper-body')), placement3D: { ...piece.placement3D, rotationDeg: [0, piece.side === 'front' ? 0 : 180, 0] } };
      } else piece = { ...piece, bodyAlignment: 'manual' };
      let pieces = current.pieces.map((item) => item.id === id ? piece : item);
      // NEW (trousers): a flipped trouser piece is wrapped round the legs again, with the rest of the trousers.
      if (automatic && (isLegAnchor(options?.bodyAnchor) || source.arrangement === 'leg')) {
        pieces = arrangePiecesOnBody(pieces, requireBodyContext(), { targetIds: legPieceIds(pieces, [id]), anchor: 'legs', seams: current.seamLinks }).pieces.map((item, index) => validatePiece(item, index));
      } else if (automatic) {
        const targetIds = pieces.filter((item) => item.id === id || (item.bodyAlignment !== 'manual' && item.arrangement === 'flat')).map((item) => item.id);
        pieces = arrangePiecesOnBody(pieces, requireBodyContext(), { targetIds }).pieces.map((item, index) => validatePiece(item, index));
      }
      commit({ ...current, templateId: 'custom', pieces });
      setIsSimulating(false); setSelectedPieceId(piece.id); setSelectedEdges([]); setSelectedSeamId(null); setAllowanceEdge(null); setActivePanel('pieces'); setTool2D('select');
      if (automatic) { if (viewMode === '2d') setViewMode('split'); viewportRef.current?.showBodySide(piece.side); }
      notify(() => automatic ? t('shell.flippedAligned') : t('shell.flippedManual'));
    } catch (error: unknown) { notify(failure(error, () => t('shell.mirrorFailed'))); }
  };
  // NEW: one explicit repair action for garments created with earlier placement defaults.
  const autoAlignBody = (anchor: PlacementAnchor = 'upper-body') => {
    const current = projectRef.current;
    try {
      // NEW (sleeves): an arm takes only the selected piece; Shoulders, Waist and Hips leave sleeves on their arms.
      // NEW (trousers): Left/Right leg takes the selected piece (and the pieces sewn to it as one leg); Legs and the body
      // anchors take every flat piece, the leg pieces among them going round the legs.
      const single = isLimbAnchor(anchor) || anchor === 'left-leg' || anchor === 'right-leg';
      const targetIds = single ? (selectedPieceId ? [selectedPieceId] : [])
        : current.pieces.filter((piece) => (piece.arrangement === 'flat' || piece.arrangement === 'leg' || piece.id === selectedPieceId) && !(piece.arrangement === 'limb' && piece.id !== selectedPieceId)).map((piece) => piece.id);
      if (!targetIds.length) throw new CatalogError(() => isLimbAnchor(anchor) ? t('shell.selectSleeve') : single ? t('shell.selectTrouserPiece') : t('shell.selectPieceToAlign'));
      const result = arrangePiecesOnBody(current.pieces, requireBodyContext(), { targetIds, anchor, seams: current.seamLinks, recogniseLegs: !isLimbAnchor(anchor), checkFloor: true });
      commit({ ...current, pieces: result.pieces.map((piece, index) => validatePiece(piece, index)) }); setIsSimulating(false);
      if (viewMode === '2d') setViewMode('split');
      viewportRef.current?.showBodySide(current.pieces.find((piece) => piece.id === selectedPieceId)?.side ?? 'front');
      const legs = result.pieces.filter((piece) => piece.arrangement === 'leg').length;
      // NEW (12-11): the message says what is not sewn as trousers yet, or that the legs are sewn.
      const problems = legs ? trouserSewingProblems(result.pieces, current.seamLinks) : [];
      notify(() => legs ? t('shell.trousersWrapped', { count: legs, rest: result.pieces.length > legs ? t('shell.trousersRest') : '', tail: problems.length ? t('shell.trousersNotSewn', { problems: problems.join('; ') }) : t('shell.trousersIfNotSewn') })
        : t('shell.garmentAligned'));
    } catch (error: unknown) { notify(failure(error, () => t('shell.alignFailed'))); }
  };
  const selectAllowanceEdge = (edge: SelectedEdge) => { selectPiece(edge.pieceId); setAllowanceEdge(edge); setActivePanel('pieces'); };
  const updatePoints = useCallback((id: string, points: Point2D[], holes?: Point2D[][]) => {
    const current = projectRef.current, piece = current.pieces.find((item) => item.id === id); if (!piece) return;
    // NEW (holes): a moved hole point arrives with the piece's holes.
    try { let next = replaceProjectPiece(current, { ...piece, points, ...(holes ? { holes } : {}) }); const context = viewportRef.current?.getBodyArrangementContext(); if (context && isBodyAligned(piece)) next = { ...next, pieces: arrangePiecesOnBody(next.pieces, context, { targetIds: next.pieces.filter(isBodyAligned).map((item) => item.id) }).pieces }; setIsSimulating(false); setSelectedEdges([]); setSelectedSeamId(null); commit(next); }
    catch (error: unknown) { notify(failure(error, () => t('shell.outlineUnusable'))); }
  }, [commit, notify]);
  // NEW (multi-pattern, D3): a pattern from a file or an example opens in a new tab. If it was saved on another avatar
  // (other measurements, breasts, pose or size; the look alone doesn't count), the user chooses which avatar to keep.
  const openProject = (next: DresserProject, after?: (id: string) => void) => {
    const current = projectRef.current;
    if (stateRef.current.history.present.tabs.length >= MAX_PATTERNS) throw new CatalogError(() => t('shell.tooManyPatterns', { max: MAX_PATTERNS }));
    if (bodyShapeKey(next) !== bodyShapeKey(current) || next.body.size !== current.body.size) { setAvatarChoice({ project: next, after }); return; }
    const id = openInNewTab(splitProject(next).doc); after?.(id);
  };
  const chooseAvatar = (choice: 'keep' | 'file') => {
    const pending = avatarChoice; setAvatarChoice(null); if (!pending) return;
    try {
      const parts = splitProject(pending.project), id = openInNewTab(parts.doc, choice === 'file' ? parts.avatar : undefined); pending.after?.(id);
      if (choice === 'file') notify(() => t('shell.avatarFromFile', { name: pending.project.name }));
    } catch (error: unknown) { notify(failure(error, () => t('shell.openFailed'))); }
  };
  const handleOpen = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > MAX_PROJECT_BYTES) throw new CatalogError(() => t('shell.fileTooLarge'));
      const source = await file.text(), next = parseProject(source);
      // NEW (prints): embedded print images go back into this browser's image store before the print is drawn.
      // ONLINE (bound 1): an embedded image over a limit is left out, and the notice says which and why.
      const images = await restoreEmbeddedImages(readEmbeddedImages(JSON.parse(source))).catch(() => ({ restored: 0, refused: [] as string[] }));
      // NEW (i18n): the notice is written when it is shown, which may be after the avatar choice, in a language chosen meanwhile.
      const { refused } = images;
      openProject(next, () => { setActivePanel('pieces'); notify(() => t('shell.openedInTab', { name: next.name, note: refused.length ? t('shell.imagesRefused', { refused: refused.join(' ') }) : '' })); });
    } catch (error: unknown) { notify(failure(error, () => t('shell.openFailedKept'))); }
    if (openRef.current) openRef.current.value = '';
  };
  const handleImport = (result: PatternImportResult, mode: ImportMode) => {
    try {
      const current = projectRef.current, existing = mode === 'append' ? current.pieces : [];
      if (existing.length + result.pieces.length > MAX_PIECES) throw new CatalogError(() => t('shell.importTooMany', { max: MAX_PIECES }));
      let cursor = existing.length ? Math.max(...existing.flatMap((piece) => piece.points.map((point) => point.x + (piece.layoutOffsetMm?.x ?? (piece.side === 'back' ? 1000 : 0))))) + 150 : 0;
      const timestamp = Date.now();
      // ONLINE (Stage 6 final review): an imported file's outline checks share one project budget, as an opened
      // project's do; both checks of each piece are paid from it.
      const outlineWork = projectOutlineWork();
      const imported = result.pieces.map((raw, index) => {
        const piece = validatePiece({ ...raw, id: `import-${timestamp}-${index}`, arrangement: 'flat', bodyAlignment: 'upper-body' }, index, outlineWork);
        checkProjectOutlineWork(outlineWork);
        if (polygonSelfIntersects(piece.points)) throw new CatalogError(() => t('shell.crossesItself', { name: piece.name }));
        const minX = Math.min(...piece.points.map((point) => point.x)), maxX = Math.max(...piece.points.map((point) => point.x));
        piece.layoutOffsetMm = { x: cursor - minX, y: 0 }; cursor += maxX - minX + 100;
        const placed = validatePiece(piece, index, outlineWork);
        checkProjectOutlineWork(outlineWork); return placed;
      });
      if (!imported.length) throw new CatalogError(() => t('shell.selectOutline'));
      const context = viewportRef.current?.getBodyArrangementContext();
      const combined = [...existing, ...imported];
      const pieces = context ? arrangePiecesOnBody(combined, context).pieces : combined;
      const name = result.sourceName.replace(/\.[^.]+$/, '');
      // NEW (multi-pattern): as a new pattern, in its own tab, with this pattern's fabric and settings.
      if (mode === 'new') openInNewTab({ ...splitProject(current).doc, name, templateId: 'custom', pieces, seamLinks: [] });
      else commit({ ...current, name: mode === 'replace' ? name : current.name, templateId: 'custom', pieces, seamLinks: mode === 'replace' ? [] : current.seamLinks });
      setIsImportOpen(false); setIsSimulating(false); setSelectedPieceId(imported[0].id); setActivePanel('pieces'); setPatternFilter('ALL'); setSelectedEdges([]); setSelectedSeamId(null); setViewMode('split');
      notify(() => t('shell.imported', { count: imported.length }));
    } catch (error: unknown) { notify(failure(error, () => t('shell.importFailed'))); }
  };
  const importMeasurements = (values: Partial<BodyMeasurements>) => {
    // UPDATED (body sizes): imported measurements are someone's own body, so the mannequin becomes Custom.
    const current = projectRef.current, body = sanitizeBodySettings({ ...current.body, size: undefined, measurements: { ...current.body.measurements, ...values } });
    const clamped = Object.entries(values).some(([key, value]) => Math.abs(body.measurements[key as keyof BodyMeasurements] - (value ?? 0)) > 0.02);
    commit({ ...current, body }); setActivePanel('avatar'); setIsSimulating(false);
    // UPDATED (multi-pattern): the avatar is every open pattern's.
    const count = stateRef.current.history.present.tabs.length, all = () => (count > 1 ? t('shell.appliesToAll', { count }) : '');
    notify(() => clamped ? t('shell.measurementsClamped', { all: all() }) : t('shell.measurementsApplied', { all: all() }));
  };
  // NEW (body sizes): one click puts the mannequin in another size (or back to Custom, your own body). Aligned pieces
  // follow it (bodyArrangementReady) and a simulated dress drapes again (Viewport3D); one Undo goes back.
  const chooseSize = (target: SizeId | undefined) => {
    const current = projectRef.current, body = current.body;
    if (target === body.size) return;
    const shape = target ? sizeShape(target, sizeMemoryRef.current) : current.customBody ?? shapeOf(body);
    // Leaving Custom keeps your own body in the project, so choosing Custom brings it back.
    commit({ ...current, body: bodyWithShape(body, target, shape), ...(body.size ? {} : { customBody: shapeOf(body) }) });
    const handPlaced = current.pieces.filter((piece) => !isBodyAligned(piece)).length;
    if (handPlaced) notify(() => t('shell.handPlaced', { count: handPlaced, target: target ? t('shell.sizeLower', { size: target }) : t('shell.thisBody') }));
  };
  const stepToSize = (direction: -1 | 1) => { const body = projectRef.current.body, next = stepSize(body.size, direction, body.measurements); if (next) chooseSize(next); };
  // NEW (body sizes): forget your adjustments to the active size and use its chart values again.
  const resetSizeToChart = () => {
    const current = projectRef.current, size = current.body.size; if (!size) return;
    sizeSync.current = true; commit({ ...current, body: bodyWithShape(current.body, size, chartShape(size)) });
  };
  // NEW (size resets): forget your adjustments to these sizes; if the mannequin wears one of them, it takes the chart
  // values too (one Undo brings that size's adjustment back; the others are only in this browser's memory).
  const resetSizes = (ids: SizeId[]) => {
    const current = projectRef.current, size = current.body.size;
    setSizeMemory(forgetSizes(sizeMemoryRef.current, ids));
    if (size && ids.includes(size) && isAdjusted(size, shapeOf(current.body))) commit({ ...current, body: bodyWithShape(current.body, size, chartShape(size)) });
    notify(() => ids.length === 1 ? t('shell.sizeReset', { size: ids[0] }) : t('shell.sizesReset', { count: ids.length }));
  };
  // NEW: repeated selection reveals the same row again even after the sidebar was scrolled away.
  const inspectSeam = useCallback((id: string | null) => {
    setSelectedSeamId(id);
    if (id) { setActivePanel('seams'); setSeamFocusRequest((request) => request + 1); }
  }, []);
  const inspectSeamFromSidebar = (id: string) => {
    const seam = projectRef.current.seamLinks.find((item) => item.id === id); if (!seam) return;
    selectPiece(seam.fromPieceId); inspectSeam(id); setPatternFilter('ALL');
    if (viewMode === '3d') setViewMode('split');
  };
  useEffect(() => {
    if (selectedSeamId && !project.seamLinks.some((seam) => seam.id === selectedSeamId)) setSelectedSeamId(null);
  }, [project.seamLinks, selectedSeamId]);
  const startSewing = (mode: 'two' | 'multi') => {
    setTool2D('seam'); setActivePanel('seams'); setPatternFilter('ALL');
    if (viewMode === '3d') setViewMode('split');
    setSelectedEdges([]); setSelectedSeamId(null);
    setMultiSew(mode === 'multi' ? { swap: false, start: 0, offsets: [] } : null);
  };
  const addEdge = (edge: SelectedEdge) => {
    setActivePanel('seams');
    setSelectedEdges(previous => {
      const matches = (item: SelectedEdge) => item.pieceId === edge.pieceId && item.edgeIndex === edge.edgeIndex;
      if (previous.some(matches)) return previous.filter(item => !matches(item));
      return !multiSew && previous.length >= 2 ? [edge] : [...previous, edge];
    });
    if (multiSew) setMultiSew(previous => previous ? { ...previous, offsets: [] } : null);
  };
  // NEW (sleeves): the plan for the multi mode, recomputed as edges and options change; nothing is sewn yet.
  const multiPlan = useMemo((): { plan?: MultiSewingPlan; error?: string } => {
    if (!multiSew || selectedEdges.length < 2) return {};
    try {
      const source = pathFromSelections(project.pieces, project.seamLinks, [selectedEdges[0]]);
      const target = pathFromSelections(project.pieces, project.seamLinks, selectedEdges.slice(1));
      return { plan: planMultiSewing(project.pieces, project.seamLinks, source, target, { swap: multiSew.swap || undefined, start: multiSew.start || undefined, splitOffsetsMm: multiSew.offsets }) };
    } catch (error: unknown) { return { error: error instanceof Error ? error.message : t('shell.cannotSewTogether') }; }
  }, [multiSew, selectedEdges, project.pieces, project.seamLinks, language]);
  // NEW (i18n): the picked edges as shown, their labels written in the page's language.
  const shownEdges = useMemo(() => selectedEdges.map(relabelled), [selectedEdges, language]);
  const followSewingOpening = () => {
    const first = selectedEdges[1];
    if (!multiSew || !first) { notify(() => t('shell.chooseEdgeFirst')); return; }
    try {
      const path = followOpening(project.pieces, project.seamLinks, first);
      setSelectedEdges([selectedEdges[0], ...path.parts.map((part) => labelledEdge({ pieceId: part.pieceId, edgeIndex: part.edges[0], edgeIndices: [...part.edges] }, 'shell.edgeLabel', { name: project.pieces.find((piece) => piece.id === part.pieceId)?.name ?? t('shell.pieceFallback'), length: part.lengthMm.toFixed(0) }))]);
      setMultiSew({ ...multiSew, offsets: [] });
      notify(() => path.parts.length > 1 ? t('shell.openingRuns', { count: path.parts.length, round: path.closed ? t('shell.allRound') : '' }) : t('shell.edgeNotSewn'));
    } catch (error: unknown) { notify(failure(error, () => t('shell.openingFailed'))); }
  };
  const createMultiSeam = () => {
    const plan = multiPlan.plan; if (!plan) return;
    try {
      const current = projectRef.current, group = crypto.randomUUID();
      const links = createMultiSewing(current.seamLinks, plan, group, () => crypto.randomUUID());
      commit({ ...current, seamLinks: [...current.seamLinks, ...links] }); setSelectedEdges([]); setSelectedSeamId(null); setShowSeams(true); setIsSimulating(false); setMultiSew(null);
      const gathered = plan.sections.some((section) => section.kind === 'gathered');
      notify(() => t('shell.multiSewn', { count: links.length, notches: plan.matches.length ? t('shell.notchesMatched', { count: plan.matches.length }) : '', gathering: gathered ? t('shell.withGathering') : '' }));
    } catch (error: unknown) { notify(failure(error, () => t('shell.sewFailed'))); }
  };
  // NEW: all assembly edits are atomic, undoable and share tested dart/chain validation.
  const createSeam = (reverse?: boolean) => {
    if (selectedEdges.length !== 2) return;
    try {
      const current = projectRef.current;
      // NEW (sleeves): notches on both edges are matched when they move the ease by 1 mm or more.
      const seam = withNotchMatches(current.pieces, createSewingConnection(current.pieces, current.seamLinks, selectedEdges[0], selectedEdges[1], reverse, crypto.randomUUID()));
      commit({ ...current, seamLinks: [...current.seamLinks, seam] }); setSelectedEdges([]); setSelectedSeamId(null); setShowSeams(true); setIsSimulating(false);
      notify(() => seam.kind === 'dart' ? t('shell.dartClosed') : t('shell.edgesConnected'));
    } catch (error: unknown) { notify(failure(error, () => t('shell.connectFailed'))); }
  };
  const previewDart = (pieceId: string, dartId: string) => {
    const current = projectRef.current, piece = current.pieces.find((item) => item.id === pieceId);
    if (!piece) return;
    const dart = analyzePatternTopology(piece, current.seamLinks).darts.find((item) => item.id === dartId); if (!dart) return;
    selectPiece(pieceId); setActivePanel('seams'); setTool2D('seam'); setMultiSew(null); setPatternFilter('ALL');
    if (viewMode === '3d') setViewMode('split');
    inspectSeam(dart.closed ? dart.seamId ?? null : null);
    setSelectedEdges(dart.closed ? [] : [
      labelledEdge({ pieceId, edgeIndex: dart.legA[0], edgeIndices: dart.legA, dartId }, 'shell.dartLegA'),
      labelledEdge({ pieceId, edgeIndex: dart.legB[0], edgeIndices: dart.legB, dartId }, 'shell.dartLegB'),
    ]);
  };
  const closeDart = (pieceId: string, dartId: string) => {
    try {
      const current = projectRef.current, seam = createDartConnection(current.pieces, current.seamLinks, pieceId, dartId, crypto.randomUUID());
      commit({ ...current, seamLinks: [...current.seamLinks, seam] }); setSelectedEdges([]); setSelectedSeamId(null); setSelectedPieceId(pieceId); setTool2D('seam'); setIsSimulating(false); setShowSeams(true);
      notify(() => t('shell.dartClosedTip'));
    } catch (error: unknown) { notify(failure(error, () => t('shell.dartFailed'))); }
  };
  const closeAllDarts = () => {
    try {
      const current = projectRef.current, seams = [...current.seamLinks]; let count = 0;
      for (const piece of current.pieces) for (const dart of analyzePatternTopology(piece, seams).darts) {
        if (!dart.closed) { seams.push(createDartConnection(current.pieces, seams, piece.id, dart.id, crypto.randomUUID())); count++; }
      }
      if (!count) return;
      commit({ ...current, seamLinks: seams }); setSelectedEdges([]); setSelectedSeamId(null); setTool2D('seam'); setIsSimulating(false); setShowSeams(true);
      notify(() => t('shell.dartsClosed', { count }));
    } catch (error: unknown) { notify(failure(error, () => t('shell.dartsFailed'))); }
  };
  // NEW (trousers): outseams, inseams, centre front and back in one step; one history entry, so Undo restores the old sewing.
  const sewTrousers = () => {
    try {
      const current = projectRef.current, plan = planTrouserSewing(current.pieces, current.seamLinks, () => crypto.randomUUID());
      commit({ ...current, seamLinks: plan.seams }); setSelectedEdges([]); setSelectedSeamId(null); setTool2D('seam'); setIsSimulating(false); setShowSeams(true);
      const uneven = plan.sewn.filter((seam) => Math.abs(seam.fromLengthMm - seam.toLengthMm) > 10);
      notify(() => t('shell.trousersSewn', { left: plan.legs.left.join(' + '), right: plan.legs.right.join(' + '), darts: plan.dartsClosed ? t('shell.trouserDarts', { count: plan.dartsClosed }) : '',
        replaced: plan.replaced ? t('shell.trouserReplaced', { count: plan.replaced }) : '', uneven: uneven.length ? t('shell.trouserUneven', { list: uneven.map((seam) => t('shell.lengthItem', { name: seam.name, length: Math.abs(seam.fromLengthMm - seam.toLengthMm).toFixed(0) })).join(', ') }) : '' }));
    } catch (error: unknown) { notify(failure(error, () => t('shell.trousersFailed'))); }
  };
  const deleteSeam = (id: string) => {
    const current = projectRef.current, members = seamGroup(current.seamLinks, id);
    // NEW (sleeves): a group (a sleeve sewn to several edges) is removed as a whole; Undo restores it.
    let result = { seams: current.seamLinks, removedCount: 0 };
    for (const member of members) { const step = removeSewingConnection(current.pieces, result.seams, member.id); result = { seams: step.seams, removedCount: result.removedCount + step.removedCount }; }
    if (members.length > 1) result.removedCount -= members.length - 1;
    commit({ ...current, seamLinks: result.seams }); setSelectedEdges([]); setSelectedSeamId(null); setIsSimulating(false);
    if (result.removedCount > 1) notify(() => t('shell.dartReopened', { count: result.removedCount - 1 }));
  };
  // UPDATED: the user chooses the partner explicitly when more than two copies exist.
  const arrangePair = (id: string, partnerId: string, gapMm: number) => {
    try {
      const current = projectRef.current, source = current.pieces.find((piece) => piece.id === id), partner = current.pieces.find((piece) => piece.id === partnerId);
      if (!source || !partner) throw new CatalogError(() => t('shell.selectHalves'));
      const result = arrangeMirroredPair(source, partner, { gapMm });
      const updated = [validatePiece({ ...result.source, bodyAlignment: 'manual' }, 0), validatePiece({ ...result.mirrored, bodyAlignment: 'manual' }, 1)];
      commit({ ...current, pieces: current.pieces.map((piece) => updated.find((item) => item.id === piece.id) ?? piece) });
      setIsSimulating(false); focusPiece(id);
      notify(() => t('shell.halvesArranged', { edge: result.centerEdges[0] + 1, gap: gapMm }));
    } catch (error: unknown) { notify(failure(error, () => t('shell.pairFailed'))); }
  };
  const placeRelative = (id: string, referenceId: string, direction: PlacementDirection, gapMm: number) => {
    try {
      const current = projectRef.current, piece = current.pieces.find((item) => item.id === id), reference = current.pieces.find((item) => item.id === referenceId);
      if (!piece || !reference) throw new CatalogError(() => t('shell.chooseReference'));
      const positioned = placePieceRelative(piece, reference, { direction, gapMm, bodyHeightCm: current.body.measurements.heightCm });
      commit(replaceProjectPiece(current, { ...positioned, bodyAlignment: 'manual' })); setIsSimulating(false); focusPiece(id);
      notify(() => t('shell.piecePositioned', { gap: gapMm, name: reference.name }));
    } catch (error: unknown) { notify(failure(error, () => t('shell.positionFailed'))); }
  };
  // NEW: even a wrapped preset is unfolded at its current centre before applying a precise nudge.
  const nudgePiece = (id: string, direction: PlacementDirection, distanceMm: number) => {
    try {
      const current = projectRef.current, source = current.pieces.find((piece) => piece.id === id); if (!source) return;
      if (!Number.isFinite(distanceMm) || distanceMm <= 0 || distanceMm > 1000) throw new CatalogError(() => t('shell.movementRange'));
      const axis = direction.startsWith('x-') ? 0 : direction.startsWith('y-') ? 1 : direction.startsWith('z-') ? 2 : -1;
      if (axis === -1 || (!direction.endsWith('-positive') && !direction.endsWith('-negative'))) throw new CatalogError(() => t('shell.movementDirection'));
      const delta: [number, number, number] = [0, 0, 0]; delta[axis] = distanceMm * (direction.endsWith('-positive') ? 1 : -1);
      commit(replaceProjectPiece(current, { ...translatePiecePlacement(source, delta, { bodyHeightCm: current.body.measurements.heightCm }), bodyAlignment: 'manual' }), `${id}-nudge-${direction}`); setIsSimulating(false);
    } catch (error: unknown) { notify(failure(error, () => t('shell.movementFailed'))); }
  };
  // NEW: front/back presets clear the actual mannequin surface while preserving lateral position and height.
  const placeBody = (id: string, side: PatternPiece['side']) => {
    try {
      const current = projectRef.current, source = current.pieces.find((piece) => piece.id === id); if (!source) return;
      const piece = translatePiecePlacement(source, [0, 0, 0], { bodyHeightCm: current.body.measurements.heightCm });
      const mannequin = viewportRef.current?.getExportSources().mannequinGroup;
      const bodyBounds = mannequin ? new Box3().setFromObject(mannequin) : null;
      const fallbackDepth = Math.max(current.body.measurements.bustCm, current.body.measurements.hipsCm) * 10 / (2 * Math.PI) + 80;
      const depth = bodyBounds && !bodyBounds.isEmpty() ? (side === 'front' ? bodyBounds.max.z * 1000 + 40 : bodyBounds.min.z * 1000 - 40) : (side === 'front' ? fallbackDepth : -fallbackDepth);
      const positioned: PatternPiece = { ...piece, side, arrangement: 'flat', placement3D: { positionMm: [piece.placement3D.positionMm[0], piece.placement3D.positionMm[1], depth], rotationDeg: [0, side === 'front' ? 0 : 180, 0], curvature: { ...piece.placement3D.curvature, amount: 0 } } };
      commit(replaceProjectPiece(current, { ...positioned, bodyAlignment: 'manual' })); setIsSimulating(false); focusPiece(id);
      notify(() => side === 'front' ? t('shell.placedFront') : t('shell.placedBack'));
    } catch (error: unknown) { notify(failure(error, () => t('shell.placementFailed'))); }
  };
  // UPDATED: keep the sewn and manual examples alongside the screenshot's automatic body arrangement.
  const loadExample = async (example: 'sewn' | 'placement' | 'automatic' = 'sewn') => {
    try {
      const file = example === 'automatic' ? 'sample-auto-body.dresser.json' : example === 'placement' ? 'sample-back-placement.dresser.json' : 'sample-dress.dresser.json';
      // ONLINE: the examples are published by the Vite build under content-hashed names. Stage 5: in Saver they wait
      // for the visitor's word, and the per-network request limit (429) is waited out.
      if (!(await allowDownload('examples'))) throw new DownloadDeclined('examples');
      const response = await appFetch(appAssetUrls().examples[file]); if (!response.ok) throw new CatalogError(() => t('shell.exampleMissing'));
      // UPDATED (multi-pattern): an example opens in a new tab, beside your patterns.
      const next = parseProject(await response.text());
      openProject(next, () => {
      setSelectedPieceId(next.pieces[example === 'automatic' ? 1 : 0].id); setSelectedEdges([]); setSelectedSeamId(null);
      setActivePanel(example === 'sewn' ? 'seams' : 'pieces'); setTool2D(example === 'sewn' ? 'seam' : 'select'); setPatternFilter('ALL'); setViewMode('split'); setShowSeams(example !== 'placement');
      if (example === 'placement') focusPiece(next.pieces[1].id);
      if (example === 'automatic') viewportRef.current?.showBodySide('back');
      notify(() => example === 'automatic' ? t('shell.exampleAutomatic') : example === 'placement' ? t('shell.examplePlacement') : t('shell.exampleSewn'));
      });
    } catch (error: unknown) { notify(failure(error, () => t('shell.exampleFailed'))); }
  };
  const addDraft = (points: Point2D[]) => {
    if (project.pieces.length >= MAX_PIECES) { notify(() => t('shell.projectFullDraft', { max: MAX_PIECES })); return false; }
    const minX = Math.min(...points.map((point) => point.x)), maxX = Math.max(...points.map((point) => point.x)), minY = Math.min(...points.map((point) => point.y)), maxY = Math.max(...points.map((point) => point.y));
    const center = (minX + maxX) / 2;
    try {
      // UPDATED (i18n, M2/M3, AC-2): a drawn piece's default name is stored in the project, its autosave and SVG, so it stays English.
      const piece = validatePiece({ id: crypto.randomUUID(), name: `Drafted piece ${project.pieces.length + 1}`, side: 'front', points: points.map((point) => ({ x: point.x - center, y: point.y - maxY + 1400 })), seamAllowanceMm: 10, color: '#a7bdb5', arrangement: 'flat', pinTop: true, layoutOffsetMm: { x: center, y: maxY - 1400 }, placement3D: { positionMm: [0, 1400 - (maxY - minY) / 2, 250], rotationDeg: [0, 0, 0], curvature: { axis: 'x', amount: 0 } } }, project.pieces.length);
      commit({ ...project, pieces: [...project.pieces, piece], templateId: 'custom' }); setSelectedPieceId(piece.id); setActivePanel('pieces'); return true;
    } catch (error: unknown) { notify(failure(error, () => t('shell.invalidOutline'))); return false; }
  };
  const exportSvg = () => { try { downloadFile(exportPatternSvg(project.pieces), `${safeFilename(project.name)}-1to1.svg`, 'image/svg+xml'); notify(() => t('shell.svgExported')); } catch (error: unknown) { notify(failure(error, () => t('shell.svgFailed'))); } };
  const inspect = () => { setIsSimulating(false); const source = viewportRef.current?.getExportSources(); if (source) setMeshStats(source.meshStats); setIsInspectorOpen(true); };
  const download = () => { setIsSimulating(false); setIsDownloadOpen(true); };
  // NEW (multi-pattern): the + menu: a starting pattern or a copy of the shown pattern, each in a new tab.
  const newPatternTab = (templateId: string) => {
    try { openInNewTab(splitProject(createProject(templateId)).doc); setActivePanel('pieces'); notify(() => t('shell.newPatternOpened')); }
    catch (error: unknown) { notify(failure(error, () => t('shell.openFailed'))); }
  };
  const duplicateShown = () => {
    try {
      const { history: past, activeTabId: from } = stateRef.current, copy = duplicateTab(past.present, from);
      setIsSimulating(false); swapTabUi(from, copy.id);
      setWorkspaceState({ history: pushEdit(past, copy.workspace, from, '', Date.now(), copy.id), activeTabId: copy.id });
      notify(() => t('shell.patternCopied'));
    } catch (error: unknown) { notify(failure(error, () => t('shell.copyPatternFailed'))); }
  };
  const toggleLineup = () => { if (lineupOpen) setLineupOpen(false); else openLineup(); };
  const cancelAvatarChoice = useCallback(() => setAvatarChoice(null), []);
  const tabInfos: TabInfo[] = workspace.tabs.map((tab) => ({ id: tab.id, name: tab.doc.name, color: fabricDot(tab.doc.fabric), pieces: tab.doc.pieces.length, fabric: tab.doc.fabric.name }));
  const lineupAvatarText = () => t('shell.lineupAvatar', { body: lineupBody.size ? t('shell.sizeLower', { size: `${lineupBody.size}${isAdjusted(lineupBody.size, shapeOf(lineupBody)) ? '*' : ''}` }) : t('shell.yourCustomBody'), pose: poseName(workspace.avatar.pose) });
  const stepNotes: Record<(typeof STEPS)[number]['id'], string> = {
    avatar: `${male ? t('body.male') : project.body.size ? t('shell.sizeUpper', { size: project.body.size }) : t('shell.custom')} · ${poseName(project.pose)}`,
    pieces: t('shell.pieceCount', { count: project.pieces.length }),
    seams: project.seamLinks.length ? t('shell.sewnCount', { count: project.seamLinks.length }) : t('shell.notSewn'),
    fabric: project.fabric.name, drape: t(DRAPE_NOTES[drapeState]), export: t('shell.exportNote'),
  };
  const showRoom = () => { if (viewMode === '2d') setViewMode('split'); };
  // One line that says what to do next, from the state of the work. UPDATED (i18n): `id` names the action, `action` is
  // its label in the page's language, so where the action already is in view is decided by the id, not by the words.
  type NextAction = 'import' | 'sewing' | 'export' | 'pause' | 'simulate' | 'resume';
  const nextStep: { text: string; where?: string; id?: NextAction; action?: string; run?: () => void } = !project.pieces.length ? { text: t('shell.nextAddPattern'), id: 'import', action: t('shell.importPattern'), run: () => openImport() }
    : !project.seamLinks.length ? { text: t('shell.nextSew'), id: 'sewing', action: t('shell.openSewing'), run: () => setActivePanel('seams') }
    : drapeState === 'unavailable' ? { text: t('shell.nextUnavailable'), id: 'export', action: t('shell.openExport'), run: () => setActivePanel('export') }
    : drapeState === 'loading' ? { text: t('shell.nextLoading') }
    : drapeState === 'running' ? { text: t('shell.nextRunning'), id: 'pause', action: t('shell.pause'), run: stop }
    : drapeState === 'ready' ? { text: t('shell.nextReady'), where: t('shell.nextReadyWhere'), id: 'simulate', action: t('shell.simulate'), run: () => { showRoom(); startSimulation(); } }
    : drapeState === 'paused' ? { text: t('shell.nextPaused'), id: 'resume', action: t('shell.resume'), run: () => { showRoom(); startSimulation(); } }
    : { text: t('shell.nextDraped'), id: 'export', action: t('shell.openExport'), run: () => setActivePanel('export') };
  // The note shows its own button only where the same action is not already in view (the dock under the avatar, or the open panel). On a narrow screen an open panel lies over the dock, so the styles show the button there again.
  const nextInView = !nextStep.id || (nextStep.id === 'simulate' || nextStep.id === 'resume' || nextStep.id === 'pause' ? viewMode !== '2d' && !compareSizes : nextStep.id === 'sewing' ? activePanel === 'seams' : nextStep.id === 'export' && activePanel === 'export');
  const nextText = nextStep.where && nextInView ? `${nextStep.text} ${nextStep.where}` : nextStep.text;

  return <div className="dresser-app">
    <header className="workspace-header"><div className="brand"><div className="brand-mark"><BrandMark/></div><strong>Dresser Studio</strong></div>
      {/* UPDATED (multi-pattern): the open patterns as tabs (a dropdown when crowded); the shown tab is the pattern's name. */}
      <PatternTabs tabs={tabInfos} activeId={activeTabId} onActivate={activateTab} onClose={closeTabById} onRename={(name) => commit({ ...projectRef.current, name }, 'project-name')}
        templates={GARMENT_TEMPLATES.map((template) => ({ id: template.id, name: templateLabel(template.name) }))} onNew={newPatternTab} onOpenFile={() => openRef.current?.click()} onImportAsNew={() => openImport('new')} onDuplicate={duplicateShown}
        onSideBySide={workspace.tabs.length > 1 ? toggleLineup : undefined} sideBySide={lineupOpen} lockedReason={recording ? t('shell.recordingLock') : null}
        status={<span className={`save-status ${saveState}`}>{saveState === 'saved' ? <Check size={11}/> : null}{saveState === 'saved' ? t('shell.savedHere') : saveState === 'saving' ? t('shell.saving') : t('shell.downloadBackup')}</span>}/>
      <div className="header-tools"><button className="icon-button" title={t('shell.undoTitle')} onClick={undo} disabled={!history.past.length}><Undo2 size={16}/></button><button className="icon-button" title={t('shell.redoTitle')} onClick={redo} disabled={!history.future.length}><Redo2 size={16}/></button><span className="tool-divider"/><div className="view-switch" aria-label={t('shell.viewLabel')}>{([{ id: '3d', text: '3D' }, { id: 'split', text: t('shell.splitView') }, { id: '2d', text: '2D' }] as const).map((view) => <button key={view.id} aria-pressed={viewMode === view.id} className={viewMode === view.id ? 'selected' : ''} onClick={() => setViewMode(view.id)}>{view.text}</button>)}</div></div>
      <div className="header-actions"><button className="button ghost compact" onClick={() => openRef.current?.click()} title={t('shell.openTitle')}><FolderOpen size={15}/><span>{t('shell.open')}</span></button><button className="button ghost compact" onClick={save} title={t('shell.saveTitle')}><Save size={15}/><span>{t('shell.savePattern')}</span></button><span className="tool-divider"/><button className="button secondary" title={t('shell.export3dTitle')} onClick={download}><Download size={15}/><span>{t('shell.export3d')}</span></button><button className="button primary" title={t('shell.importTitle')} onClick={() => openImport()}><Upload size={15}/><span>{t('shell.importPattern')}</span></button></div>
      {/* NEW (i18n): the language list; choosing a language switches it in place. */}
      <LanguageSelect onChoose={chooseLanguage}/>
      <input ref={openRef} type="file" accept=".json,.dresser" hidden aria-label={t('shell.openFileLabel')} onChange={(event) => { void handleOpen(event.target.files?.[0]); }}/>
    </header>
    <div className="workspace-main"><div className="workspace-side"><nav className="workspace-rail" aria-label={t('shell.stepsLabel')}>
        {STEPS.map(({ id, label }, index) => <button key={id} data-step={id} className={activePanel === id ? 'selected' : ''} aria-pressed={activePanel === id} onClick={() => setActivePanel((current) => current === id ? null : id)}><span className="step-number">{index + 1}</span><span className="step-name">{t(label)}</span><span className="step-note">{stepNotes[id]}</span></button>)}
        <button data-step="help" className={`rail-guide ${activePanel === 'help' ? 'selected' : ''}`} aria-pressed={activePanel === 'help'} onClick={() => setActivePanel((current) => current === 'help' ? null : 'help')}><span className="step-number guide"><CircleHelp size={20}/></span><span className="step-name">{t('shell.guide')}</span><span className="step-note">{t('shell.guideNote')}</span></button>
      </nav>
      <div className={`next-step ${activePanel ? 'panel-open' : ''}`} role="status"><strong>{t('shell.next')}</strong><p title={activePanel ? nextStep.text : nextText}>{nextStep.text}{nextStep.where && nextInView && <span className="next-where"> {nextStep.where}</span>}</p>{nextStep.action && <button className={`button ${nextInView ? 'in-view' : ''}`} onClick={nextStep.run}>{nextStep.action}</button>}</div></div>
      {activePanel && <aside className="workspace-panel"><button className="panel-close icon-button" title={t('shell.closePanel')} onClick={() => setActivePanel(null)}><X size={15}/></button><div className="panel-scroll">
        {activePanel === 'avatar' && <BodyPanel measurementSystem={measurementSystem} onMeasurementSystemChange={changeMeasurementSystem} body={project.body} sizeMemory={sizeMemory} onChooseSize={chooseSize} onResetSize={resetSizeToChart} onResetSizes={resetSizes} onDrapeSizes={() => { setIsSimulating(false); setDrapeSizesOpen({}); }} comparing={!!compareSizes} onCompareSizes={() => compareSizes ? setCompareSizes(null) : openCompare()} patternCount={workspace.tabs.length} fittingPatterns={lineupOpen} onFitPatterns={toggleLineup} legsOpenedDeg={legsOpenedDeg} onChange={(body, group) => { sizeSync.current = body.model === project.body.model; commit({ ...project, body }, group); }} appearance={project.appearance} onAppearanceChange={(appearance, group) => commit({ ...project, appearance }, group)} onImportMeasurements={() => openImport()} visible={showMannequin} onVisibility={() => setShowMannequin((value) => !value)}/>}
        {activePanel === 'fabric' && <FabricPanel onChoosePrintImage={choosePrintImage} fabric={project.fabric} onFabricChange={(fabric, group) => commit({ ...project, fabric }, group)}/>}
        {activePanel === 'pieces' && <PiecesPanel measurementSystem={measurementSystem} startControl={<label className="field-label">{t('shell.startingPattern')}<select aria-label={t('shell.templateLabel')} value={project.templateId} onChange={(event) => setTemplatePending(event.target.value)}>{project.templateId === 'custom' && <option value="custom">{t('shell.customProject')}</option>}{GARMENT_TEMPLATES.map((template) => <option value={template.id} key={template.id}>{template.name.replace("WOMEN'S ", '').toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase())}</option>)}</select></label>} trouserFit={trouserFit} onAutoAlign={autoAlignBody} onNudge={nudgePiece} onArrangePair={arrangePair} onPlaceRelative={placeRelative} onPlaceBody={placeBody} onFocusPiece={focusPiece} allowanceEdgeIndex={allowanceEdge?.pieceId === selectedPieceId ? allowanceEdge.edgeIndex : 0} onAllowanceEdgeChange={(edgeIndex) => { if (selectedPieceId) { selectPiece(selectedPieceId); setAllowanceEdge({ pieceId: selectedPieceId, edgeIndex }); } }} onStartAllowance={() => { setTool2D('allowance'); if (viewMode === '3d') setViewMode('split'); }} onMirror={mirrorPiece} pieces={project.pieces} selectedId={selectedPieceId} onSelect={selectPiece} onUpdate={updatePiece} onImport={() => openImport()} onDelete={(id) => { commit({ ...project, pieces: project.pieces.filter((piece) => piece.id !== id), seamLinks: project.seamLinks.filter((seam) => seam.fromPieceId !== id && seam.toPieceId !== id) }); setIsSimulating(false); setSelectedPieceId(null); setSelectedEdges([]); setSelectedSeamId(null); }} onDuplicate={(id, options) => createPlacedCopy(id, undefined, options)}/>}
        {activePanel === 'seams' && <SeamsPanel selectedSeamId={selectedSeamId} selectionRequest={seamFocusRequest} onSelectSeam={inspectSeamFromSidebar} onCloseDart={closeDart} onPreviewDart={previewDart} onCloseAllDarts={closeAllDarts} onSewTrousers={sewTrousers} pieces={project.pieces} seams={project.seamLinks} selectedEdges={shownEdges} sewingActive={tool2D === 'seam'} onStart={() => startSewing('two')} onCreate={createSeam} onDelete={deleteSeam} onReverse={(id) => {
          setIsSimulating(false);
          // NEW (sleeves): a group is swapped as a whole, its splits and matches planned again.
          const group = project.seamLinks.find((seam) => seam.id === id)?.group;
          if (group) { try { commit({ ...project, seamLinks: swapGroup(project.pieces, project.seamLinks, group) }); } catch (error: unknown) { notify(failure(error, () => t('shell.swapFailed'))); } return; }
          commit({ ...project, seamLinks: project.seamLinks.map((seam) => seam.id === id ? { ...seam, reverse: !seam.reverse } : seam) });
        }}
        multi={multiSew ? { ...multiSew, ...multiPlan } : null}
        onMultiToggle={() => startSewing(multiSew && tool2D === 'seam' ? 'two' : 'multi')}
        onMultiFollow={followSewingOpening}
        onMultiOption={(change) => { if (multiSew) setMultiSew({ ...multiSew, ...change }); }}
        onMultiCreate={createMultiSeam}/>}
        {activePanel === 'drape' && <DrapePanel state={drapeState} onToggle={() => { showRoom(); toggleSimulation(); }} settings={project.simulation} onSettingsChange={(simulation) => commit({ ...project, simulation }, 'simulation-settings')} showSeams={showSeams} onSeamsChange={() => setShowSeams((value) => !value)}/>}
        {activePanel === 'export' && <ExportPanel onExport3D={download} onExportSvg={exportSvg} onSave={() => { void save(); }} onInspect={inspect} vertices={meshStats.vertices}/>}
        {activePanel === 'help' && <HelpPanel onLoadExample={() => { void loadExample(); }} onLoadPlacementExample={() => { void loadExample('placement'); }} onLoadAutomaticExample={() => { void loadExample('automatic'); }}/>}
      </div></aside>}
      <main className={`workspace-canvases view-${viewMode}`}>
        <div className={`canvas-pane fitting-pane ${viewMode === '2d' ? 'pane-hidden' : ''}`}><div className="pane-bar"><h2>{t('shell.fittingRoom')}</h2><label className="pane-select"><select aria-label={t('shell.poseLabel')} value={project.pose} onChange={(event) => { setIsSimulating(false); commit({ ...project, pose: event.target.value as PoseType }); }}>{(Object.keys(POSE_LABELS) as PoseType[]).map((pose) => <option key={pose} value={pose}>{poseName(pose)}</option>)}</select><ChevronDown size={13}/></label>
          {/* The mannequin's clothing size, with steps to the next smaller or larger size. */}
          {male ? <button className="button secondary compact" onClick={() => setActivePanel('avatar')}>{t('body.male')} · {formatBodyLength(project.body.measurements.heightCm, measurementSystem, 0)} {measurementUnit(measurementSystem)}</button> : <div className="size-stepper"><button className="icon-button" title={project.body.size ? t('shell.smallerSizeTitle') : t('shell.nearestSize')} aria-label={t('shell.smallerSize')} disabled={project.body.size === SIZE_IDS[0]} onClick={() => stepToSize(-1)}><Chevron left/></button><label className="pane-select"><select aria-label={t('shell.sizeLabel')} title={t('shell.sizeTitle')} value={project.body.size ?? 'custom'} onChange={(event) => chooseSize(event.target.value === 'custom' ? undefined : event.target.value as SizeId)}><option value="custom">{t('shell.customBody')}</option>{SIZE_CHART.map(({ id }) => <option key={id} value={id}>{t('shell.sizeUpper', { size: sizeLabel(id) }) + (sizeMemory[id] ? t('shell.adjusted') : '')}</option>)}</select><ChevronDown size={13}/></label><button className="icon-button" title={project.body.size ? t('shell.largerSizeTitle') : t('shell.nearestSize')} aria-label={t('shell.largerSize')} disabled={project.body.size === SIZE_IDS[SIZE_IDS.length - 1]} onClick={() => stepToSize(1)}><Chevron/></button></div>}</div>
          <Viewport3D measurementSystem={measurementSystem} onDrapeStateChange={setDrapeState} onEngineNote={(note) => setEngineNote(() => note)} onBodyArrangementReady={bodyArrangementReady} onAutoAlign={() => autoAlignBody()} focusRequest={pieceFocusRequest} onFocusPiece={focusPiece} onArrangePiece={(id) => { selectPiece(id); setActivePanel('pieces'); }} isVisible={viewMode !== '2d'} ref={viewportRef} pieces={project.pieces} selectedPieceId={selectedPieceId} onSelectPiece={selectPiece} fabric={project.fabric} pose={project.pose} body={project.body} appearance={project.appearance} settings={project.simulation} showMannequin={showMannequin} showSeams={showSeams} seamLinks={project.seamLinks} isSimulating={isSimulating} onToggleSimulation={toggleSimulation} onStopSimulation={stop} onStartSimulation={startSimulation} onOpenPrints={() => { setActivePanel('fabric'); setPrintsRequest((request) => request + 1); }} onGenerateModel={inspect} onStatsUpdate={setMeshStats} onNotify={notify} onPrintFacesChange={setPrintFaces}
          compare={compareRequest} onCompareChange={setCompareSizes} onDrapeMissing={(ids) => { setIsSimulating(false); if (compareRequest?.kind === 'patterns') setDrapePatternsOpen({ ids }); else setDrapeSizesOpen({ sizes: ids as SizeId[] }); }}
          documentKey={activeTabId} onRecordingChange={setRecording} lineup={lineup} onEditFigure={(id) => { setLineupOpen(false); activateTab(id); }}/></div>
        <div className={`canvas-pane pattern-pane ${viewMode === '3d' ? 'pane-hidden' : ''}`}><div className="pane-bar"><h2>{t('shell.patternTable')}</h2><span>{t('shell.tableCount', { count: project.pieces.length })}</span><div className="pane-bar-end"><select className="pattern-filter" aria-label={t('shell.sideFilterLabel')} value={patternFilter} onChange={(event) => setPatternFilter(event.target.value)}><option value="ALL">{t('shell.allPieces')}</option><option value="front">{t('shell.frontOnly')}</option><option value="back">{t('shell.backOnly')}</option></select></div></div>
          <PatternEditor2D documentKey={activeTabId} fabric={project.fabric} printFaces={printFaces} onUpdatePrintOffset={(id, offset) => { const piece = project.pieces.find((item) => item.id === id); if (piece) updatePiece({ ...piece, printOffsetMm: offset }, `${id}-print-offset`, false); }} selectedSeamId={selectedSeamId} onSeamSelect={inspectSeam} allowanceEdge={allowanceEdge} onAllowanceEdgeSelect={selectAllowanceEdge} onMirrorPiece={mirrorPiece} keyboardEnabled={!isImportOpen && !isDownloadOpen && !templatePending && viewMode !== '3d'} pieces={project.pieces} selectedPieceId={selectedPieceId} onSelectPiece={selectPiece} onUpdatePiecePoints={updatePoints} onUpdatePieceLayout={(id, offset) => { const piece = project.pieces.find((item) => item.id === id); if (piece) updatePiece({ ...piece, layoutOffsetMm: offset }, undefined, false); }} onCreatePiece={addDraft} multiSewing={!!multiSew} sewActionDisabled={!!multiSew && !multiPlan.plan} onSewEdges={() => { if (multiSew) createMultiSeam(); else createSeam(); }} onUpdateNotches={(id, notches) => { const piece = project.pieces.find((item) => item.id === id); if (piece) updatePiece({ ...piece, notches }, `${id}-notches`, false); }} patternFilter={patternFilter} seamLinks={project.seamLinks} selectedEdges={shownEdges} onEdgeSelect={(edge, label) => addEdge(label ? labelledEdge(edge, label.key, label.params) : edge)} tool={tool2D} onToolChange={(tool) => { setTool2D(tool); if (tool === 'seam') setActivePanel('seams'); if (tool === 'allowance') setActivePanel('pieces'); }} onNotify={notify}/>
          <div className="sheet-key" aria-label={t('shell.keyLabel')}><span><i className="ink-sample"/>{t('shell.keyFront')}</span><span><i className="ink-sample back"/>{t('shell.keyBack')}</span><span><i className="line-sample"/>{t('shell.keyCut')}</span><span><i className="line-sample stitch"/>{t('shell.keyStitch')}</span><span><i className="allowance-sample"/>{t('shell.keyAllowance')}</span><span><i className="line-sample link"/>{t('shell.keyLink')}</span><span><svg className="grain-sample" width="8" height="14" viewBox="0 0 8 14" aria-hidden="true"><path d="M4 1.5v11M1.2 4.3 4 1.5l2.8 2.8M1.2 9.7 4 12.5l2.8-2.8" fill="none" stroke="currentColor" strokeWidth="1.2"/></svg>{t('shell.keyGrain')}</span><span><i className="line-sample trace"/>{t('shell.keySelected')}</span></div></div>
      </main>
      <ModelInspectorPanel isOpen={isInspectorOpen} onClose={() => setIsInspectorOpen(false)} templateName={project.name} pieces={project.pieces} selectedPieceId={selectedPieceId} onSelectPiece={selectPiece} stats={meshStats} onOpenDownloadModal={download}/>
    </div>
    {/* UPDATED (i18n, M2/M3, AC-7): each item's words in a span of their own, so that a strip too short for them ends them with an ellipsis inside the item (App.css). */}
    <footer className="workspace-footer"><span className="footer-wide"><span className="status-dot"/><span className="footer-text">{t('shell.privateWorkspace')}</span></span>{workspace.tabs.length > 1 && <span><span className="footer-text">{t('shell.patternsOpen', { count: workspace.tabs.length })}</span></span>}<span><span className="footer-text">{t('shell.patternPieces', { count: project.pieces.length })}</span></span><span><span className="footer-text">{t('shell.sewingLinks', { count: project.seamLinks.length })}</span></span><button onClick={inspect} title={t('shell.inspectTitle')}><Box size={13}/><span className="footer-text">{t('shell.clothVertices', { count: meshStats.vertices, vertices: currentLocale().code === 'en' ? meshStats.vertices.toLocaleString() : formatNumber(meshStats.vertices) })}</span></button>{engineNote && <span className="nedo-engine-status footer-engine" role="status" title={t('shell.engineTitle')}><span className="footer-text">{textOf(engineNote)}</span></span>}<span className="footer-usage"><UsageIndicator/></span><span className="footer-end"><span className="footer-text">{t('shell.footerUnits')}</span></span></footer>
    <PatternImportModal measurementSystem={measurementSystem} isOpen={isImportOpen} onClose={closeImport} onImport={handleImport} onMeasurements={importMeasurements} initialMode={importMode}/>
    <DownloadModelModal isOpen={isDownloadOpen} onClose={() => setIsDownloadOpen(false)} templateName={project.name} templateId={safeFilename(project.name)} fabric={project.fabric} shadingMode="fabric" baseStats={meshStats} getExportSources={(keepMotion) => viewportRef.current?.getExportSources(keepMotion) ?? { garmentMeshes: [], mannequinGroup: null, meshStats, simState: null }} getMotionExport={() => viewportRef.current?.getMotionExport() ?? null} renderMotionVideo={(width, height, onProgress) => viewportRef.current ? viewportRef.current.renderMotionVideo(width, height, onProgress) : Promise.reject(new Error(t('shell.viewNotReady')))} onExportPatternJson={save} onNotify={notify}/>
    {drapeSizesOpen && <DrapeSizesDialog project={project} sizeMemory={sizeMemory} arrange={arrangedForBody} preselect={drapeSizesOpen.sizes} onClose={(draped) => {
      setDrapeSizesOpen(false);
      if (!draped.length) return;
      if (compareSizes) setCompareRevision((value) => value + 1);
      viewportRef.current?.recallDrape();
      notify(() => t('shell.sizesDraped', { count: draped.length, sizes: draped.join(', ') }));
    }}/>}
    {/* NEW (multi-pattern): Drape patterns… on the lineup's avatar. The figures are taken from the workspace when Drape is pressed. */}
    {drapePatternsOpen && <DrapePatternsDialog patterns={tabInfos} preselect={drapePatternsOpen.ids} avatarLabel={lineupAvatarText()}
      figures={(ids) => ids.map((id) => patternFigure(stateRef.current.history.present, id, lineupAvatar, sizeMemoryRef.current))} onClose={(draped) => {
      setDrapePatternsOpen(false);
      if (!draped.length) return;
      setCompareRevision((value) => value + 1);
      if (draped.includes(stateRef.current.activeTabId) && lineupAvatar === 'avatar') viewportRef.current?.recallDrape();
      notify(() => draped.length === 1 ? t('shell.onePatternDraped', { avatar: lineupAvatarText() }) : t('shell.patternsDraped', { count: draped.length, avatar: lineupAvatarText() }));
    }}/>}
    {avatarChoice && <AvatarChoiceDialog name={avatarChoice.project.name} current={avatarLabel(project.body, project.pose, measurementSystem)} file={avatarLabel(avatarChoice.project.body, avatarChoice.project.pose, measurementSystem)} patternCount={workspace.tabs.length} onChoose={chooseAvatar} onCancel={cancelAvatarChoice}/>}
    {templatePending && <div className="dialog-backdrop"><div role="dialog" aria-modal="true" aria-label={t('shell.changeStartLabel')} className="confirm-dialog"><RotateCcw size={24}/><h2>{t('shell.loadStartTitle')}</h2><p>{t('shell.loadStartText')}</p><div className="button-pair"><button className="button secondary" onClick={() => setTemplatePending(null)}>{t('shell.cancel')}</button><button className="button primary" onClick={() => { const next = createProject(templatePending); next.body = project.body; if (project.customBody) next.customBody = project.customBody; next.pose = project.pose; next.appearance = project.appearance; commit(next); setIsSimulating(false); setSelectedPieceId(null); setSelectedEdges([]); setSelectedSeamId(null); setTemplatePending(null); }}>{t('shell.loadPattern')}</button></div></div></div>}
    {setAside.length > 0 && <section aria-label={t('shell.setAsideLabel')} className="set-aside-panel">
      <h2>{setAside.length === 1 ? t('shell.setAsideOne') : t('shell.setAsideMany', { count: setAside.length })}</h2>
      <p>{t('shell.setAsideText')}</p>
      <ul>{setAside.map((item) => <li key={item.key}><strong>{item.name}</strong>{item.reason && <span>{item.reason}</span>}
        <div><button className="button secondary" onClick={() => downloadSetAside(item)}>{t('shell.download')}</button><button className="button secondary" onClick={() => discardSetAsidePattern(item)}>{t('shell.discard')}</button></div></li>)}</ul>
    </section>}
    <LimitsBanners/>
    {toast && <div role="status" className="workspace-toast"><Check size={16}/><span>{textOf(toast)}</span><button aria-label={t('shell.dismissMessage')} onClick={() => setToast(null)}><X size={14}/></button></div>}
  </div>;
}
export default App;
