// NEW: working avatar, fabric, panel, seam and help controls for the tailoring workspace.
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { RotateCcw, Plus, Trash2, Upload, ArrowRightLeft, Link2, Info, Download, X, Play, Pause } from 'lucide-react';
import type { DrapeState } from './Viewport3D';
import type { BodyMeasurements, BodySettings, BreastShape, SimulationSettings } from '../types/mannequin';
import { BODY_CONTROL_RANGES, resetBody, sanitizeBodySettings, switchBodyModel } from '../types/mannequin';
import type { FabricPreset, FabricPrint, PatternPiece, Point2D, PrintKind, SeamLink } from '../types/garment';
import { createPrintCanvas, defaultPrint, hasPrint, kindInfo, MAX_REPEAT_MM, MIN_REPEAT_MM, MOTIF_LAYOUT_KEYS, MOTIF_LAYOUTS, MOTIF_SHAPE_KEYS, MOTIF_SHAPES, PRINT_COLOUR_KEYS, PRINT_KINDS, TARTAN_SETTS, tileAspect } from '../fabric/prints';
import { embedPrintImages, IMAGE_TYPES, loadPrintImage, printImageEvents, readEmbeddedImages, restoreEmbeddedImages } from '../fabric/printImages';
import { addToLibrary, designKey, LIBRARY_FORMAT, libraryImageIds, loadLibrary, mergeLibrary, PRINT_DESIGNS, readLibraryFile, storeLibrary } from '../fabric/printLibrary';
import type { PrintDesign, SavedPrint } from '../fabric/printLibrary';
import { FABRIC_PRESETS } from '../data/templates';
import { chartSize, isExtendedSize, SIZE_CHART, sizeEquivalents, sizeLabel } from '../data/sizeChart';
import type { SizeId } from '../data/sizeChart';
import { formatBodyLength, fromCentimetres, measurementUnit, toCentimetres, type MeasurementSystem } from '../data/measurementUnits';
import { isAdjusted, shapeOf, sizeChanges } from '../project/bodySizes';
import type { SizeMemory } from '../project/bodySizes';
import { computePolygonMetrics } from '../physics/clothMesh';
import { textileProperties } from '../physics/fabricPhysics';
import { withoutTextile } from '../project/project';
import { seamMismatch } from '../project/patternGeometry';
import { analyzePatternTopology, seamEdgeIndices, sewingEdgeLength } from '../project/sewingTopology';
import { suggestSeamReversal } from '../project/sewingOperations';
import { gatheredCrotchPieces, trouserLegPieces, trouserSewingProblems } from '../project/trouserSewing';
import { TROUSER_HIP_EASE_CM } from '../project/trouserFit';
import type { TrouserFitRow } from '../project/trouserFit';
import type { MultiSewingPlan } from '../project/multiSewing';
import type { PatternEdgeSelection } from '../project/sewingOperations';
import { PiecePlacementControls } from './PiecePlacementControls';
import type { PiecePlacementControlsProps } from './PiecePlacementControls';
import { getPatternOutlines } from '../project/seamAllowance';
import { edgeName, pieceEdgeCount, pieceVertices } from '../project/pieceLoops';
import { EYE_OPENING_KEYS, eyeOpeningLabel, IRIS_PRESETS, SKIN_SHADES } from '../appearance/appearance';
import type { AppearanceSettings } from '../appearance/appearance';
import { HAIR_FOLLOWS_BODY, HAIR_STYLE_KEYS, HAIR_STYLE_OPTIONS, HAIR_STYLES } from '../appearance/hair/guides';
import { HAIR_COLORS } from '../appearance/hair/look';
// NEW (i18n, M2/M3): every panel's words in the page's language (body.*, look.*, fabric.*, prints.*, pieces.*, seams.*,
// drape.*, export.*, help.*, and the shell's step, size, Custom, drape and button words). Names stored in a project or a
// print library stay as stored.
import { t, textOf } from '../i18n/index';
import type { MessageKey, Text } from '../i18n/index';

// NEW: sewing selection can cover a complete curve or a boundary joined across closed darts.
export type SelectedEdge = PatternEdgeSelection;

// NEW: keep a numeric draft while typing; validate on blur/Enter so multi-digit sizes are editable.
function NumericInput({ label, value, min, max, step = 1, onChange }: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (value: number) => void;
}) {
  const displayed = String(Number(value.toFixed(2)));
  const [draft, setDraft] = useState(displayed);
  useEffect(() => setDraft(displayed), [displayed]);
  const apply = () => {
    if (draft === displayed) return;
    const parsed = Number(draft);
    if (!draft.trim() || !Number.isFinite(parsed)) { setDraft(displayed); return; }
    const next = Math.max(min, Math.min(max, parsed));
    // NEW: if the parent rejects an edit, keep displaying the accepted project value.
    setDraft(displayed);
    if (next !== value) onChange(next);
  };
  return <input type="number" aria-label={label} value={draft} min={min} max={max} step={step}
    onChange={(event) => setDraft(event.target.value)} onBlur={apply}
    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } if (event.key === 'Escape') { event.preventDefault(); setDraft(displayed); } }}/>;
}

// NEW: validate a complete piece name after typing, preserving ordinary spaces between words.
function PieceNameInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const apply = () => { const next = draft.trim() || value; setDraft(value); if (next !== value) onChange(next); };
  return <input aria-label={t('pieces.nameLabel')} value={draft} maxLength={100} onChange={(event) => setDraft(event.target.value)} onBlur={apply}
    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); } if (event.key === 'Escape') { event.preventDefault(); setDraft(value); } }}/>;
}

export function NumberControl({ label, value, min, max, step = 1, unit = 'cm', onChange }: {
  label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (value: number) => void;
}) {
  return <label className="number-control">
    <span className="number-control-row"><span>{label}</span><span className="number-entry"><NumericInput label={t('body.valueLabel', { label })} value={value} min={min} max={max} step={step} onChange={onChange}/><span>{unit}</span></span></span>
    <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(event) => onChange(event.target.valueAsNumber)} />
  </label>;
}

// NEW (i18n, M2/M3): each control's name and the words at the two ends of its slider, as catalog keys.
const BREAST_FIELDS: { key: keyof BreastShape; nameKey: MessageKey; leftKey: MessageKey; rightKey: MessageKey }[] = [
  { key: 'projection', nameKey: 'body.projection', leftKey: 'body.projectionShallow', rightKey: 'body.projectionProjected' },
  { key: 'fullness', nameKey: 'body.fullness', leftKey: 'body.fullnessLower', rightKey: 'body.fullnessUpper' },
  { key: 'lift', nameKey: 'body.lift', leftKey: 'body.liftLower', rightKey: 'body.liftHigher' },
  { key: 'spacing', nameKey: 'body.spacing', leftKey: 'body.spacingCloser', rightKey: 'body.spacingWider' },
  { key: 'firmness', nameKey: 'body.firmness', leftKey: 'body.firmnessSofter', rightKey: 'body.firmnessFirmer' },
];

/** A section of a panel that opens and folds. Folded, it shows its title and a word about what is inside. */
function Fold({ title, hint, open = false, className = '', children }: { title: ReactNode; hint?: ReactNode; open?: boolean; className?: string; children: ReactNode }) {
  return <details className={`panel-section ${className}`} open={open}><summary>{title}{hint !== undefined && <span className="subtle">{hint}</span>}</summary><div className="fold-body">{children}</div></details>;
}

export function BodyPanel({ body, onChange, onImportMeasurements, onVisibility, visible, appearance, onAppearanceChange, sizeMemory, onChooseSize, onResetSize, onResetSizes, onDrapeSizes, comparing, onCompareSizes, patternCount = 1, fittingPatterns, onFitPatterns, legsOpenedDeg = 0, measurementSystem = 'metric', onMeasurementSystemChange }: {
  body: BodySettings; onChange: (body: BodySettings, group?: string) => void; onImportMeasurements: () => void; onVisibility: () => void; visible: boolean;
  /** NEW (trousers): how far the shown body's legs were opened at the hip for the trousers on it, in degrees. */
  legsOpenedDeg?: number;
  measurementSystem?: MeasurementSystem; onMeasurementSystemChange?: (system: MeasurementSystem) => void;
  /** NEW (body sizes): the adjusted sizes in this browser; choose a size (undefined = Custom); go back to the chart values. */
  sizeMemory: SizeMemory; onChooseSize: (size: SizeId | undefined) => void; onResetSize: () => void; onResetSizes: (sizes: SizeId[]) => void;
  /** NEW (body sizes stage 2): opens Drape sizes…. */
  onDrapeSizes: () => void;
  /** NEW (body sizes stage 3): Compare sizes is open; the button opens or leaves it. */
  comparing?: boolean; onCompareSizes?: () => void;
  /** NEW (multi-pattern): how many patterns are open (they all share this avatar); Fit patterns is open; the button opens or leaves it. */
  patternCount?: number; fittingPatterns?: boolean; onFitPatterns?: () => void;
  /** NEW (appearance): finish of the surface; its colour stays Surface colour. */
  appearance: AppearanceSettings; onAppearanceChange: (appearance: AppearanceSettings, group?: string) => void;
}) {
  const male = body.model === 'male';
  const unit = measurementUnit(measurementSystem);
  const display = (value: number) => formatBodyLength(value, measurementSystem, 0);
  const measureLabel = (key: keyof BodyMeasurements) => male && key === 'bustCm' ? t('body.chest')
    : male && key === 'underbustCm' ? t('body.lowerChest') : t(BODY_CONTROL_RANGES[key].labelKey);
  const updateMeasure = (key: keyof BodyMeasurements, value: number) => onChange(sanitizeBodySettings({ ...body, measurements: { ...body.measurements, [key]: value } }), `body-${key}`);
  return <>
    <div className="panel-heading"><h2>{t('shell.stepAvatar')}</h2><button className="icon-button" title={t('body.resetTitle')} onClick={() => onChange(resetBody(body))}><RotateCcw size={16}/></button></div>
    <div className="view-switch mannequin-switch" role="group" aria-label={t('body.model')}>
      {(['female', 'male'] as const).map(model => {
        const selected = model === (body.model ?? 'female');
        return <button key={model} type="button" className={selected ? 'selected' : ''} aria-pressed={selected}
          onClick={() => { if (!selected) onChange(switchBodyModel(body, model)); }}>{model === 'male' ? t('body.male') : t('body.female')}</button>;
      })}
    </div>
    <div className="toggle-row measurement-system"><span>{t('body.units')}</span><div className="view-switch" role="group" aria-label={t('body.units')}>
      {(['metric', 'imperial'] as const).map(system => <button key={system} type="button" className={system === measurementSystem ? 'selected' : ''} aria-pressed={system === measurementSystem} onClick={() => onMeasurementSystemChange?.(system)}>{t(system === 'metric' ? 'body.metric' : 'body.imperial')}</button>)}
    </div></div>
    <p className="panel-intro">{male ? t('body.maleIntro') : t('body.intro')}</p>
    {male && patternCount > 1 && <p className="fine-print avatar-shared">{t('body.sharedBy', { count: patternCount })}</p>}
    {!male && <SizeChooser measurementSystem={measurementSystem} body={body} sizeMemory={sizeMemory} onChooseSize={onChooseSize} onResetSize={onResetSize} onResetSizes={onResetSizes} patternCount={patternCount}/>}
    <div className="body-summary"><span>{display(body.measurements.heightCm)}<small>{t('body.summaryHeight', { unit })}</small></span><span>{display(body.measurements.bustCm)}<small>{t(male ? 'body.summaryChest' : 'body.summaryBust', { unit })}</small></span><span>{display(body.measurements.hipsCm)}<small>{t('body.summaryHips', { unit })}</small></span></div>
    {legsOpenedDeg > 0 && <p className="fine-print legs-opened-note">{t('body.legsOpened', { degrees: legsOpenedDeg.toFixed(1) })}</p>}
    <Fold title={t('body.measurements')} hint={unit}>
      {(Object.keys(BODY_CONTROL_RANGES) as (keyof BodyMeasurements)[]).map((key) => <NumberControl key={key} label={measureLabel(key)} unit={unit} step={measurementSystem === 'imperial' ? 0.1 : 1} value={fromCentimetres(body.measurements[key], measurementSystem)} min={fromCentimetres(BODY_CONTROL_RANGES[key].min, measurementSystem)} max={fromCentimetres(BODY_CONTROL_RANGES[key].max, measurementSystem)} onChange={(value) => updateMeasure(key, toCentimetres(value, measurementSystem))} />)}
    </Fold>
    {!male && <Fold title={t('body.breastShape')} hint={t('body.breastControls', { count: BREAST_FIELDS.length })}>
      <p className="fine-print">{t('body.breastNote')}</p>
      {BREAST_FIELDS.map(({ key, nameKey, leftKey, rightKey }) => <label className="shape-control" key={key}><span>{t(nameKey)}<output>{Math.round(body.breasts[key] * 100)}</output></span><input type="range" aria-label={t(nameKey)} min={key === 'firmness' ? 0 : -1} max={1} step={0.05} value={body.breasts[key]} onChange={(event) => onChange({ ...body, breasts: { ...body.breasts, [key]: event.target.valueAsNumber } }, `breasts-${key}`)}/><small><span>{t(leftKey)}</span><span>{t(rightKey)}</span></small></label>)}
    </Fold>}
    <Fold title={t('look.title')} hint={t('look.hint')}><label className="toggle-row">{t('look.showMannequin')}<input type="checkbox" checked={visible} onChange={onVisibility}/></label><label className="toggle-row">{t('look.measurementGuides')}<input type="checkbox" checked={body.showMeasurements} onChange={(event) => onChange({ ...body, showMeasurements: event.target.checked }, 'body-display')}/></label><label className="toggle-row">{t('look.surfaceColour')}<input type="color" aria-label={t('look.mannequinColour')} value={body.color} onChange={(event) => onChange({ ...body, color: event.target.value }, 'body-colour')}/></label>
      {/* NEW (appearance step 2): skin shades are quick picks for Surface colour; the finish decides how it is drawn. */}
      <div className="skin-shades" role="group" aria-label={t('look.skinShades')}>{SKIN_SHADES.map((shade, index) => <button key={shade} type="button" className={`skin-shade ${body.color.toLowerCase() === shade ? 'selected' : ''}`} style={{ background: shade }} title={t('look.shade', { number: index + 1 })} aria-label={t('look.skinShade', { number: index + 1 })} aria-pressed={body.color.toLowerCase() === shade} onClick={() => onChange({ ...body, color: shade }, 'body-colour')}/>)}</div>
      <div className="toggle-row">{t('look.finish')}<div className="view-switch finish-switch" role="group" aria-label={t('look.finishLabel')}>{(['mannequin', 'skin'] as const).map((finish) => <button key={finish} type="button" className={appearance.skin.finish === finish ? 'selected' : ''} aria-pressed={appearance.skin.finish === finish} onClick={() => onAppearanceChange({ ...appearance, skin: { finish } }, 'appearance-finish')}>{finish === 'mannequin' ? t('look.finishMannequin') : t('look.finishSkin')}</button>)}</div></div>
      <p className="fine-print">{t('look.skinNote')}</p>
      {/* NEW (appearance step 3): eyes. Like the finish, they change the look only. */}
      <div className="toggle-row">{t('look.eyes')}<div className="view-switch finish-switch" role="group" aria-label={t('look.eyeStyle')}>{(['blank', 'realistic'] as const).map((style) => <button key={style} type="button" className={appearance.eyes.style === style ? 'selected' : ''} aria-pressed={appearance.eyes.style === style} onClick={() => onAppearanceChange({ ...appearance, eyes: { ...appearance.eyes, style } }, 'appearance-eyes')}>{style === 'blank' ? t('look.eyesBlank') : t('look.eyesRealistic')}</button>)}</div></div>
      {appearance.eyes.style === 'realistic' && <>
        <div className="iris-swatches" role="group" aria-label={t('look.irisColours')}>{IRIS_PRESETS.map(({ nameKey, color }) => <button key={color} type="button" className={`skin-shade ${appearance.eyes.iris === color ? 'selected' : ''}`} style={{ background: color }} title={t(nameKey)} aria-label={t('look.irisNamed', { name: t(nameKey) })} aria-pressed={appearance.eyes.iris === color} onClick={() => onAppearanceChange({ ...appearance, eyes: { ...appearance.eyes, iris: color } }, 'appearance-iris')}/>)}<input type="color" aria-label={t('look.irisColour')} title={t('look.anyIrisColour')} value={appearance.eyes.iris} onChange={(event) => onAppearanceChange({ ...appearance, eyes: { ...appearance.eyes, iris: event.target.value.toLowerCase() } }, 'appearance-iris')}/></div>
        <label className="shape-control"><span>{t('look.eyeOpening')}<output>{t(EYE_OPENING_KEYS[eyeOpeningLabel(appearance.eyes.openness)])}</output></span><input type="range" aria-label={t('look.eyeOpening')} min={0} max={1} step={0.05} value={appearance.eyes.openness} onChange={(event) => onAppearanceChange({ ...appearance, eyes: { ...appearance.eyes, openness: event.target.valueAsNumber } }, 'appearance-eye-opening')}/><small><span>{t('look.eyeClosed')}</span><span>{t('look.eyeWide')}</span></small></label>
      </>}
      <HairControls appearance={appearance} onAppearanceChange={onAppearanceChange}/></Fold>
    <Fold title={t('body.compare')} hint={male ? undefined : t('body.compareHint')}><SizeTools onDrapeSizes={male ? undefined : onDrapeSizes} comparing={comparing} onCompareSizes={male ? undefined : onCompareSizes} patternCount={patternCount} fittingPatterns={fittingPatterns} onFitPatterns={onFitPatterns}/></Fold>
    <button className="button secondary full" onClick={onImportMeasurements}><Upload size={15}/>{t('body.importMeasurements')}</button>
    <p className="fine-print">{t('body.meshNote')} <a href="https://static.makehumancommunity.org/mpfb/faq/build_other_chargen.html" target="_blank" rel="noreferrer">{t('body.modelSource')}</a></p>
  </>;
}

// NEW (body sizes): Custom and the chart sizes, the active size's chart values, and Back to chart values.
function SizeChooser({ body, sizeMemory, onChooseSize, onResetSize, onResetSizes, patternCount = 1, measurementSystem }: { measurementSystem: MeasurementSystem; body: BodySettings; sizeMemory: SizeMemory; onChooseSize: (size: SizeId | undefined) => void; onResetSize: () => void; onResetSizes: (sizes: SizeId[]) => void; patternCount?: number }) {
  const size = body.size, chart = size ? chartSize(size).measurements : null, adjusted = !!size && isAdjusted(size, shapeOf(body));
  const display = (value: number) => formatBodyLength(value, measurementSystem);
  // NEW (size resets): every size you adjusted, each with its own reset, and one reset for all (asked once more first).
  const adjustedSizes = SIZE_CHART.filter(({ id }) => sizeMemory[id]).map(({ id }) => id), [confirmAll, setConfirmAll] = useState(false);
  useEffect(() => { if (adjustedSizes.length < 2) setConfirmAll(false); }, [adjustedSizes.length]);
  return <div className="size-chooser">
    <div className="size-chips" role="group" aria-label={t('shell.sizeLabel')}>
      <button type="button" className={`size-chip custom ${size ? '' : 'selected'}`} aria-pressed={!size} title={t('body.customTitle')} onClick={() => onChooseSize(undefined)}>{t('shell.custom')}</button>
      {SIZE_CHART.map(({ id }) => <button type="button" key={id} className={`size-chip ${size === id ? 'selected' : ''} ${sizeMemory[id] ? 'adjusted' : ''}`} aria-pressed={size === id} title={sizeMemory[id] ? t('body.sizeAdjustedTitle', { size: sizeLabel(id) }) : t('shell.sizeUpper', { size: sizeLabel(id) })} onClick={() => onChooseSize(id)}>{id}</button>)}
    </div>
    {/* NEW (multi-pattern): one avatar for every open pattern. */}
    {patternCount > 1 && <p className="fine-print avatar-shared">{t('body.sharedBy', { count: patternCount })}</p>}
    {size && chart ? <div className="size-note">
      <div className="size-note-title"><strong>{t('shell.sizeUpper', { size: sizeLabel(size) })}</strong>{adjusted && <span className="size-badge">{t('body.adjustedBadge')}</span>}<small>{sizeEquivalents(size)}</small></div>
      <small>{t('body.chart', { bust: display(chart.bustCm), underbust: display(chart.underbustCm), waist: display(chart.waistCm), hips: display(chart.hipsCm), height: display(chart.heightCm), unit: measurementUnit(measurementSystem) })}</small>
      {adjusted && <button type="button" className="button secondary full" onClick={onResetSize}><RotateCcw size={13}/>{t('body.backToChart')}</button>}
      <p className="fine-print">{t(isExtendedSize(size) ? 'body.extendedChartNote' : 'body.chartNote')}</p>
    </div> : <p className="fine-print size-note-custom">{t('body.customNote')}</p>}
    {adjustedSizes.length > 0 && <div className="adjusted-sizes">
      <div className="adjusted-sizes-title"><strong>{t('body.adjustedSizes')}</strong>
        {adjustedSizes.length > 1 && !confirmAll && <button type="button" className="button ghost compact" title={t('body.resetAllTitle')} onClick={() => setConfirmAll(true)}><RotateCcw size={12}/>{t('body.resetAll')}</button>}</div>
      {confirmAll && <div className="adjusted-sizes-confirm" role="alert"><span>{t('body.resetAllConfirm', { count: adjustedSizes.length })}</span>
        <button type="button" className="button secondary compact" onClick={() => { setConfirmAll(false); onResetSizes(adjustedSizes); }}>{t('body.resetAll')}</button>
        <button type="button" className="button ghost compact" onClick={() => setConfirmAll(false)}>{t('body.keep')}</button></div>}
      <ul>{adjustedSizes.map((id) => <li key={id} className={size === id ? 'current' : ''}><strong>{id}</strong><span>{sizeChanges(id, sizeMemory[id]!, measurementSystem).join(' · ')}</span>
        <button type="button" className="icon-button" title={t('body.resetSizeTitle', { size: id })} aria-label={t('body.resetSize', { size: id })} onClick={() => onResetSizes([id])}><RotateCcw size={13}/></button></li>)}</ul>
    </div>}
  </div>;
}

// Draping a run of sizes, and the side-by-side views of sizes and of patterns.
function SizeTools({ onDrapeSizes, comparing, onCompareSizes, patternCount = 1, fittingPatterns, onFitPatterns }: { onDrapeSizes?: () => void; comparing?: boolean; onCompareSizes?: () => void; patternCount?: number; fittingPatterns?: boolean; onFitPatterns?: () => void }) {
  return <>
    {onDrapeSizes && <button type="button" className="button secondary full" title={t('body.drapeSizesTitle')} onClick={onDrapeSizes}>{t('body.drapeSizes')}</button>}
    {onCompareSizes && <button type="button" className={`button secondary full compare-sizes-button ${comparing ? 'active' : ''}`} aria-pressed={!!comparing} title={t('body.compareSizesTitle')} onClick={onCompareSizes}>{comparing ? t('body.backToFitting') : t('body.compareSizes')}</button>}
    {onFitPatterns && <button type="button" className={`button secondary full compare-sizes-button fit-patterns-button ${fittingPatterns ? 'active' : ''}`} aria-pressed={!!fittingPatterns} disabled={patternCount < 2 && !fittingPatterns}
      title={patternCount < 2 ? t('body.fitNeedsTwo') : t('body.fitPatternsTitle')} onClick={onFitPatterns}>{fittingPatterns ? t('body.backToFitting') : t('body.fitPatterns')}</button>}
    {onDrapeSizes && <p className="fine-print">{t('body.drapeSizesNote')}</p>}
  </>;
}

// NEW (appearance step 5): hair style, colour and shape. Like the eyes, it changes the look only.
function HairControls({ appearance, onAppearanceChange }: { appearance: AppearanceSettings; onAppearanceChange: (appearance: AppearanceSettings, group?: string) => void }) {
  const hair = appearance.hair, options = HAIR_STYLE_OPTIONS[hair.style];
  const set = (next: Partial<AppearanceSettings['hair']>, group: string) => onAppearanceChange({ ...appearance, hair: { ...hair, ...next } }, group);
  const bun = hair.style === 'top-bun';
  return <>
    <label className="field-label">{t('look.hair')}<select aria-label={t('look.hairStyle')} value={hair.style} onChange={(event) => set({ style: event.target.value as AppearanceSettings['hair']['style'] }, 'appearance-hair-style')}>{HAIR_STYLES.map((style) => <option key={style} value={style}>{t(HAIR_STYLE_KEYS[style])}</option>)}</select></label>
    {options && <>
      <div className="iris-swatches hair-swatches" role="group" aria-label={t('look.hairColours')}>{HAIR_COLORS.map(({ nameKey, color }) => <button key={color} type="button" className={`skin-shade ${hair.color === color ? 'selected' : ''}`} style={{ background: color }} title={t(nameKey)} aria-label={t('look.hairNamed', { name: t(nameKey) })} aria-pressed={hair.color === color} onClick={() => set({ color }, 'appearance-hair-colour')}/>)}<input type="color" aria-label={t('look.hairColour')} title={t('look.anyHairColour')} value={hair.color} onChange={(event) => set({ color: event.target.value.toLowerCase() }, 'appearance-hair-colour')}/></div>
      <label className="shape-control"><span>{t(options.lengthKey)}<output>{Math.round(hair.length * 100)}</output></span><input type="range" aria-label={t(options.lengthKey)} min={0} max={1} step={0.05} value={hair.length} onChange={(event) => set({ length: event.target.valueAsNumber }, 'appearance-hair-length')}/><small><span>{bun ? t('look.smaller') : t('look.shorter')}</span><span>{bun ? t('look.larger') : t('look.longer')}</span></small></label>
      <label className="shape-control"><span>{t('look.volume')}<output>{Math.round(hair.volume * 100)}</output></span><input type="range" aria-label={t('look.hairVolume')} min={0} max={1} step={0.05} value={hair.volume} onChange={(event) => set({ volume: event.target.valueAsNumber }, 'appearance-hair-volume')}/><small><span>{t('look.sleek')}</span><span>{t('look.full')}</span></small></label>
      {options.part && <div className="toggle-row">{t('look.part')}<div className="view-switch finish-switch" role="group" aria-label={t('look.hairPart')}>{(['left', 'centre', 'right'] as const).map((part) => <button key={part} type="button" className={hair.part === part ? 'selected' : ''} aria-pressed={hair.part === part} onClick={() => set({ part }, 'appearance-hair-part')}>{part === 'centre' ? t('look.partCentre') : part === 'left' ? t('look.partLeft') : t('look.partRight')}</button>)}</div></div>}
      {options.fringe && <label className="toggle-row">{t('look.fringe')}<input type="checkbox" checked={hair.fringe} onChange={(event) => set({ fringe: event.target.checked }, 'appearance-hair-fringe')}/></label>}
      <p className="fine-print">{HAIR_FOLLOWS_BODY.has(hair.style) ? t('look.hairRests') : t('look.hairDrawn')}</p>
    </>}
  </>;
}

// NEW (prints, §5): a repeating print over the fabric colour. It changes only the look; the drape is kept.
function PrintControls({ fabric, onFabricChange, onChooseImage }: { fabric: FabricPreset; onFabricChange: (fabric: FabricPreset, group?: string) => void; onChooseImage: (file: File) => void }) {
  const print = hasPrint(fabric.print) ? fabric.print : null, info = print ? kindInfo(print.kind) : undefined;
  const set = (next: Partial<FabricPrint>, group?: string) => print && onFabricChange({ ...fabric, print: { ...print, ...next } }, group);
  const param = (key: string, value: number, group?: string) => print && set({ params: { ...print.params, [key]: value } }, group);
  const colour = (index: number, value: string) => {
    if (!print) return;
    const colors = print.colors.slice(); colors[index] = value;
    // The ground is the fabric colour: both change together.
    onFabricChange({ ...fabric, ...(index === 0 ? { baseColor: value } : {}), print: { ...print, colors } }, `print-colour-${index}`);
  };
  const choose = (kind: PrintKind) => onFabricChange(kind === 'none' ? (({ print: _print, ...rest }) => rest)(fabric) : { ...fabric, print: defaultPrint(kind, fabric.baseColor, fabric.print) });
  const apply = (design: PrintDesign) => onFabricChange({ ...fabric, baseColor: design.print.colors[0], print: structuredClone(design.print) });
  return <div className="panel-section" id="fabric-prints"><h3>{t('prints.title')}</h3>
    <PrintLibrary current={print} onApply={apply}/>
    <label className="field-label">{t('prints.print')}<select aria-label={t('prints.fabricPrint')} value={print?.kind ?? 'none'} onChange={(event) => choose(event.target.value as PrintKind)}>
      <option value="none">{t('prints.none')}</option>{PRINT_KINDS.map((item) => <option key={item.kind} value={item.kind}>{t(item.labelKey)}</option>)}
    </select></label>
    {print && info && <>
      {print.kind === 'image' && <label className="button secondary full print-image-button"><Upload size={14}/>{print.image ? t('prints.imageName', { name: print.image.name }) : t('prints.chooseImage')}
        <input type="file" aria-label={t('prints.printImage')} accept={IMAGE_TYPES.join(',')} hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) onChooseImage(file); event.target.value = ''; }}/></label>}
      {/* NEW (i18n, M2/M3): a named colour shows its name and its control's label from the catalog; any further colour is numbered. */}
      <div className="print-colours" role="group" aria-label={t('prints.colours')}>{print.colors.map((value, index) => { const keys = index < info.colorNames.length ? PRINT_COLOUR_KEYS[info.colorNames[index]] : null; return <label key={index} className="print-colour">
        <input type="color" aria-label={keys ? t(keys.labelKey) : t('prints.colourNumberLabel', { number: index + 1 })} value={value} onChange={(event) => colour(index, event.target.value)}/><small>{keys ? t(keys.nameKey) : t('prints.colourNumber', { number: index + 1 })}</small></label>; })}
        {print.kind === 'stripes' && print.colors.length < 4 && <button className="icon-button" title={t('prints.addStripe')} aria-label={t('prints.addStripe')} onClick={() => set({ colors: [...print.colors, print.colors[print.colors.length - 1]] })}><Plus size={14}/></button>}
        {print.kind === 'stripes' && print.colors.length > 2 && <button className="icon-button" title={t('prints.removeStripe')} aria-label={t('prints.removeStripe')} onClick={() => set({ colors: print.colors.slice(0, -1) })}><Trash2 size={14}/></button>}
      </div>
      <NumberControl label={t('prints.repeat')} unit="mm" min={MIN_REPEAT_MM} max={MAX_REPEAT_MM} value={print.repeatMm} onChange={(value) => set({ repeatMm: value }, 'print-repeat')}/>
      <NumberControl label={t('prints.angle')} unit="°" min={-180} max={180} value={print.angleDeg} onChange={(value) => set({ angleDeg: value }, 'print-angle')}/>
      <div className="angle-shortcuts" role="group" aria-label={t('prints.angleShortcuts')}>{[0, 45, 90].map((angle) => <button key={angle} className={`button ghost compact ${print.angleDeg === angle ? 'active' : ''}`} onClick={() => set({ angleDeg: angle })}>{angle === 45 ? t('prints.bias') : `${angle}°`}</button>)}</div>
      {print.kind === 'stripes' && <NumberControl label={t('prints.groundStripe')} unit="%" min={5} max={95} value={Math.round((print.params.ratio ?? 0.5) * 100)} onChange={(value) => param('ratio', value / 100, 'print-ratio')}/>}
      {print.kind === 'polka' && <><NumberControl label={t('prints.dotSize')} unit="%" min={5} max={48} value={Math.round((print.params.dot ?? 0.3) * 100)} onChange={(value) => param('dot', value / 100, 'print-dot')}/>
        <label className="toggle-row">{t('prints.halfDrop')}<input type="checkbox" checked={!!print.params.halfDrop} onChange={(event) => param('halfDrop', event.target.checked ? 1 : 0)}/></label></>}
      {print.kind === 'tartan' && <label className="field-label">{t('prints.sett')}<select aria-label={t('prints.tartanSett')} value={print.params.sett ?? 0} onChange={(event) => param('sett', Number(event.target.value))}>{TARTAN_SETTS.map((sett, index) => <option key={sett.name} value={index}>{t(sett.nameKey)}</option>)}</select></label>}
      {print.kind === 'floral' && <><NumberControl label={t('prints.motifDensity')} unit="%" min={10} max={100} value={Math.round((print.params.density ?? 0.6) * 100)} onChange={(value) => param('density', value / 100, 'print-density')}/>
        <button className="button secondary full" onClick={() => param('seed', ((print.params.seed ?? 7) + 1) % 10000)}><RotateCcw size={14}/>{t('prints.newArrangement')}</button></>}
      {/* NEW (custom prints): settings of the new kinds. */}
      {print.kind === 'chevron' && <><NumberControl label={t('prints.zigzagDepth')} unit="%" min={5} max={50} value={Math.round((print.params.depth ?? 0.25) * 100)} onChange={(value) => param('depth', value / 100, 'print-depth')}/>
        <NumberControl label={t('prints.groundStripe')} unit="%" min={5} max={95} value={Math.round((print.params.ratio ?? 0.5) * 100)} onChange={(value) => param('ratio', value / 100, 'print-ratio')}/></>}
      {(print.kind === 'argyle' || print.kind === 'windowpane') && <NumberControl label={t('prints.lineWidth')} unit="%" min={1} max={20} step={0.5} value={Math.round((print.params.line ?? 0.03) * 1000) / 10} onChange={(value) => param('line', value / 100, 'print-line')}/>}
      {print.kind === 'herringbone' && <label className="toggle-row">{t('prints.brokenTwill')}<input type="checkbox" checked={!!print.params.broken} onChange={(event) => param('broken', event.target.checked ? 1 : 0)}/></label>}
      {print.kind === 'animal' && <><NumberControl label={t('prints.spotDensity')} unit="%" min={10} max={100} value={Math.round((print.params.density ?? 0.35) * 100)} onChange={(value) => param('density', value / 100, 'print-density')}/>
        <button className="button secondary full" onClick={() => param('seed', ((print.params.seed ?? 3) + 1) % 10000)}><RotateCcw size={14}/>{t('prints.newArrangement')}</button></>}
      {print.kind === 'motif' && <MotifControls print={print} param={param}/>}
      <p className="fine-print">{t(print.kind === 'image' ? 'prints.grainNoteImage' : 'prints.grainNote')}</p>
    </>}
  </div>;
}

// NEW (custom prints): the print designer's settings.
function MotifControls({ print, param }: { print: FabricPrint; param: (key: string, value: number, group?: string) => void }) {
  const p = print.params;
  return <>
    <div className="field-grid">
      <label className="field-label">{t('prints.shape')}<select aria-label={t('prints.motifShape')} value={p.shape ?? 0} onChange={(event) => param('shape', Number(event.target.value))}>{MOTIF_SHAPES.map((name, index) => <option key={name} value={index}>{t(MOTIF_SHAPE_KEYS[name])}</option>)}</select></label>
      <label className="field-label">{t('prints.layout')}<select aria-label={t('prints.motifLayout')} value={p.layout ?? 0} onChange={(event) => param('layout', Number(event.target.value))}>{MOTIF_LAYOUTS.map((name, index) => <option key={name} value={index}>{t(MOTIF_LAYOUT_KEYS[name])}</option>)}</select></label>
    </div>
    <NumberControl label={t('prints.motifSize')} unit="%" min={10} max={100} value={Math.round((p.size ?? 0.6) * 100)} onChange={(value) => param('size', value / 100, 'print-size')}/>
    <NumberControl label={t('prints.motifTurn')} unit="°" min={0} max={359} value={p.turn ?? 0} onChange={(value) => param('turn', value, 'print-turn')}/>
    <NumberControl label={t('prints.outline')} unit="%" min={0} max={40} value={Math.round((p.outline ?? 0) * 100)} onChange={(value) => param('outline', value / 100, 'print-outline')}/>
    <label className="toggle-row">{t('prints.alternate')}<input type="checkbox" checked={!!p.alt} onChange={(event) => param('alt', event.target.checked ? 1 : 0)}/></label>
    {(p.layout ?? 0) === 3 && <button className="button secondary full" onClick={() => param('seed', ((p.seed ?? 1) + 1) % 10000)}><RotateCcw size={14}/>{t('prints.newArrangement')}</button>}
    <p className="fine-print">{t('prints.motifNote')}</p>
  </>;
}

/** A swatch shows 6 × 6 cm of fabric, so repeats compare at a glance. */
const SWATCH_MM = 60, SWATCH_PX = 88;
const swatchTiles = new Map<string, Promise<HTMLCanvasElement>>();
function swatchTile(print: FabricPrint, size: number): Promise<HTMLCanvasElement> {
  const key = `${size}:${designKey(print)}`;
  let tile = swatchTiles.get(key);
  if (!tile) {
    tile = (async () => {
      const image = print.kind === 'image' && print.image ? await loadPrintImage(print.image.id) : null;
      await new Promise((resolve) => setTimeout(resolve, 0)); // let the panel paint between swatches
      return createPrintCanvas(print, size, image);
    })();
    swatchTiles.set(key, tile);
    if (swatchTiles.size > 160) swatchTiles.delete(swatchTiles.keys().next().value!);
  }
  return tile;
}
function PrintSwatch({ print }: { print: FabricPrint }) {
  const ref = useRef<HTMLCanvasElement>(null), [revision, setRevision] = useState(0);
  useEffect(() => { const changed = () => setRevision((value) => value + 1); printImageEvents.addEventListener('change', changed); return () => printImageEvents.removeEventListener('change', changed); }, []);
  useEffect(() => {
    let live = true;
    const tileSize = Math.max(8, Math.min(256, Math.round(SWATCH_PX * print.repeatMm / SWATCH_MM)));
    void swatchTile(print, tileSize).then((tile) => {
      const canvas = ref.current, ctx = canvas?.getContext('2d'); if (!live || !canvas || !ctx) return;
      const pattern = ctx.createPattern(tile, 'repeat'); if (!pattern) return;
      const centre = SWATCH_PX / 2;
      pattern.setTransform(new DOMMatrix().translate(centre, centre).rotate(-print.angleDeg).translate(-centre, -centre).scale(1, tileAspect(print)));
      ctx.fillStyle = pattern; ctx.fillRect(0, 0, SWATCH_PX, SWATCH_PX);
    });
    return () => { live = false; };
  }, [print, revision]);
  return <canvas ref={ref} width={SWATCH_PX} height={SWATCH_PX} aria-hidden="true"/>;
}

/** Ready-made designs and My prints: click a swatch to apply it. My prints stay in this browser. */
function PrintLibrary({ current, onApply }: { current: FabricPrint | null; onApply: (design: PrintDesign) => void }) {
  // NEW (i18n, M2/M3): the message is a Text, written from the catalog when shown, so it follows a language switch. A
  // saved print's default name (the kind's English label, or 'My print') is stored in the library and stays English.
  const [library, setLibrary] = useState<SavedPrint[]>(() => loadLibrary()), [name, setName] = useState(''), [message, setMessage] = useState<Text>('');
  const importRef = useRef<HTMLInputElement>(null), currentKey = current ? designKey(current) : '';
  const keep = (next: SavedPrint[], note: () => string) => { setLibrary(next); const text: Text = storeLibrary(next) ? note : () => t('prints.storeRefused'); setMessage(() => text); };
  const save = () => {
    if (!current) return;
    const label = name.trim() || kindInfo(current.kind)?.label.replace(/ \(.*\)$/, '') || 'My print';
    keep(addToLibrary(library, label, current), () => t('prints.saved', { name: label })); setName('');
  };
  const exportLibrary = async () => {
    const images = await embedPrintImages(libraryImageIds(library));
    const blob = new Blob([JSON.stringify({ format: LIBRARY_FORMAT, version: 1, prints: library, assets: { images } })], { type: 'application/json' });
    const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = 'my-prints.json'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10000); setMessage(() => () => t('prints.exported', { count: library.length }));
  };
  const importLibrary = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > 16 * 1024 * 1024) throw new Error('too large');
      const data: unknown = JSON.parse(await file.text()), incoming = readLibraryFile(data);
      if (!incoming.length) { setMessage(() => () => t('prints.noneFound')); return; }
      // ONLINE (bound 1): an image over a limit is left out and named in the message.
      const images = await restoreEmbeddedImages(readEmbeddedImages(data));
      const merged = mergeLibrary(library, incoming);
      // NEW (i18n, M2/M3): the refused images' notes come from src/fabric/printImages.ts and stay as written (M4).
      keep(merged.library, () => t('prints.imported', { count: merged.added, skipped: merged.added < incoming.length ? t('prints.importSkipped', { count: incoming.length - merged.added }) : '', refused: images.refused.length ? ` ${images.refused.join(' ')}` : '' }));
    } catch { setMessage(() => () => t('prints.unreadable')); }
  };
  const swatch = (design: PrintDesign, saved: boolean) => <div key={design.id} className={`print-swatch ${designKey(design.print) === currentKey ? 'selected' : ''}`}>
    <button title={design.name} aria-label={t('prints.apply', { name: design.name })} onClick={() => onApply(design)}><PrintSwatch print={design.print}/></button>
    {saved && <button className="print-swatch-delete" title={t('prints.deleteTitle', { name: design.name })} aria-label={t('prints.deleteLabel', { name: design.name })} onClick={() => keep(library.filter((entry) => entry.id !== design.id), () => t('prints.deleted', { name: design.name }))}><X size={10}/></button>}
  </div>;
  return <div className="print-library">
    <span className="print-library-label">{t('prints.readyMade')}</span>
    <div className="print-swatches" role="group" aria-label={t('prints.readyMadeLabel')}>{PRINT_DESIGNS.map((design) => swatch(design, false))}</div>
    <span className="print-library-label">{t('prints.myPrints')} <small>{library.length ? t('prints.savedHere', { count: library.length }) : ''}</small></span>
    {library.length ? <div className="print-swatches" role="group" aria-label={t('prints.myPrints')}>{library.map((design) => swatch(design, true))}</div>
      : <p className="fine-print">{t('prints.emptyNote')}</p>}
    {current && <div className="print-save"><input aria-label={t('prints.nameLabel')} placeholder={t('prints.namePlaceholder')} maxLength={40} value={name} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') save(); }}/><button className="button secondary compact" onClick={save}><Plus size={13}/>{t('prints.save')}</button></div>}
    <div className="print-library-actions">
      <button className="button ghost compact" disabled={!library.length} onClick={() => { void exportLibrary(); }}><Download size={13}/>{t('prints.export')}</button>
      <button className="button ghost compact" onClick={() => importRef.current?.click()}><Upload size={13}/>{t('prints.import')}</button>
      <input ref={importRef} type="file" accept=".json,application/json" hidden aria-label={t('prints.importLabel')} onChange={(event) => { void importLibrary(event.target.files?.[0]); event.target.value = ''; }}/>
    </div>
    {message && <p className="fine-print print-library-message" role="status">{textOf(message)}</p>}
  </div>;
}

export function FabricPanel({ fabric, onFabricChange, onChoosePrintImage }: {
  fabric: FabricPreset; onFabricChange: (fabric: FabricPreset, group?: string) => void;
  onChoosePrintImage: (file: File) => void;
}) {
  return <>
    <div className="panel-heading"><h2>{t('shell.stepFabric')}</h2></div>
    <p className="panel-intro">{t('fabric.intro')}</p>
    <div className="fabric-presets">{FABRIC_PRESETS.map((preset) => <button key={preset.id} className={`fabric-card ${fabric.id === preset.id ? 'selected' : ''}`} onClick={() => onFabricChange({ ...withoutTextile(preset), baseColor: fabric.baseColor, ...(fabric.print ? { print: fabric.print } : {}), ...(fabric.physics ? { physics: fabric.physics } : {}) })}><span className="fabric-swatch" style={{ backgroundColor: preset.baseColor }}/><span><strong>{preset.name}</strong><small>{preset.weightGsm} g/m²</small></span>{fabric.id === preset.id && <span className="selection-dot"/>}</button>)}</div>
    <Fold title={t('fabric.material')} hint={`${fabric.weightGsm} g/m²`} open>
      {/* NEW (fabric model 2): classic is the physics of earlier projects; woven / knit adds threads along the grainline. */}
      <label className="field-label">{t('fabric.physics')}<select aria-label={t('fabric.physicsLabel')} value={fabric.physics ?? 'classic'} onChange={(event) => onFabricChange({ ...fabric, physics: event.target.value === 'textile' ? 'textile' : 'classic' }, 'fabric-physics')}><option value="classic">{t('fabric.classic')}</option><option value="textile">{t('fabric.textile')}</option></select></label>
      {fabric.physics === 'textile' && <p className="fine-print">{t(textileProperties(fabric).kind === 'knit' ? 'fabric.knitNote' : 'fabric.wovenNote')}</p>}
      <label className="toggle-row">{t('fabric.colour')}<input type="color" aria-label={t('fabric.colour')} value={fabric.baseColor} onChange={(event) => onFabricChange({ ...fabric, baseColor: event.target.value, ...(fabric.print ? { print: { ...fabric.print, colors: [event.target.value, ...fabric.print.colors.slice(1)] } } : {}) }, 'fabric-colour')}/></label>
      <NumberControl label={t('fabric.weight')} unit="g/m²" min={40} max={600} step={10} value={fabric.weightGsm} onChange={(value) => onFabricChange({ ...fabric, weightGsm: value }, 'fabric-weight')}/>
      <NumberControl label={t('fabric.stiffness')} unit="%" min={0} max={100} value={fabric.drapeStiffness * 100} onChange={(value) => onFabricChange({ ...fabric, drapeStiffness: value / 100 }, 'fabric-stiffness')}/>
      <NumberControl label={t('fabric.roughness')} unit="%" min={0} max={100} value={fabric.roughness * 100} onChange={(value) => onFabricChange({ ...fabric, roughness: value / 100 }, 'fabric-roughness')}/>
    </Fold>
    <PrintControls fabric={fabric} onFabricChange={onFabricChange} onChooseImage={onChoosePrintImage}/>
  </>;
}

// NEW (i18n, M2/M3): each drape state's title and note, as catalog keys; a title the shell shows too is the shell's key.
const DRAPE_TEXT: Record<DrapeState, [MessageKey, MessageKey]> = {
  unavailable: ['shell.drapeUnavailable', 'drape.unavailableNote'],
  loading: ['shell.drapeLoading', 'drape.loadingNote'],
  ready: ['drape.ready', 'drape.readyNote'],
  running: ['drape.running', 'drape.runningNote'],
  paused: ['shell.drapePaused', 'drape.pausedNote'],
  settled: ['shell.drapeSettled', 'drape.settledNote'],
};
// NEW (i18n, M2/M3): the fitting room's tools, each named by its own label there, and what it does.
const DRAPE_TOOLS: [MessageKey, MessageKey][] = [
  ['viewport.toolGrab', 'drape.grabNote'], ['viewport.toolPin', 'drape.pinNote'], ['viewport.reset', 'drape.resetNote'],
  ['viewport.align', 'drape.alignNote'], ['viewport.walk', 'drape.walkNote'], ['viewport.stretchButton', 'drape.stretchNote'],
];
/** The Drape step: the state of the drape, its settings, and what the tools of the fitting room do. */
export function DrapePanel({ state, onToggle, settings, onSettingsChange, showSeams, onSeamsChange }: {
  state: DrapeState; onToggle: () => void; settings: SimulationSettings; onSettingsChange: (settings: SimulationSettings) => void; showSeams: boolean; onSeamsChange: () => void;
}) {
  return <>
    <div className="panel-heading"><h2>{t('shell.stepDrape')}</h2></div>
    <p className="panel-intro">{t('drape.intro')}</p>
    <div className="drape-state" role="status"><div><strong>{t(DRAPE_TEXT[state][0])}</strong><small>{t(DRAPE_TEXT[state][1])}</small></div>
      <button type="button" className="button primary" disabled={state === 'unavailable' || state === 'loading'} onClick={onToggle}>{state === 'running' ? <Pause size={15}/> : <Play size={15}/>}{state === 'running' ? t('shell.pause') : state === 'ready' ? t('shell.simulate') : t('shell.resume')}</button></div>
    <Fold title={t('drape.settings')} hint={settings.quality === 'preview' ? t('drape.preview') : settings.quality === 'precise' ? t('drape.precise') : t('drape.balanced')} open>
          <label className="field-label">{t('drape.quality')}<select aria-label={t('drape.qualityLabel')} value={settings.quality} onChange={(event) => onSettingsChange({ ...settings, quality: event.target.value as SimulationSettings['quality'] })}><option value="preview">{t('drape.optionPreview')}</option><option value="balanced">{t('drape.optionBalanced')}</option><option value="precise">{t('drape.optionPrecise')}</option></select></label>
      <NumberControl label={t('drape.wind')} unit="%" min={0} max={100} value={settings.windStrength * 50} onChange={(value) => onSettingsChange({ ...settings, windStrength: value / 50 })}/>
      <label className="toggle-row">{t('drape.autoPause')}<input type="checkbox" checked={settings.autoPause} onChange={(event) => onSettingsChange({ ...settings, autoPause: event.target.checked })}/></label><label className="toggle-row">{t('drape.showGuides')}<input type="checkbox" checked={showSeams} onChange={onSeamsChange}/></label>
      <p className="info-note"><Info size={15}/>{t('drape.engineNote')}</p>
    </Fold>
    <Fold title={t('drape.tools')} hint={t('drape.toolCount', { count: DRAPE_TOOLS.length })}>
      <dl className="tool-key">{DRAPE_TOOLS.map(([name, note]) => <Fragment key={name}><dt>{t(name)}</dt><dd>{t(note)}</dd></Fragment>)}</dl>
    </Fold>
  </>;
}

/** The Export step: every way out of the browser, in one list. */
export function ExportPanel({ onExport3D, onExportSvg, onSave, onInspect, vertices }: { onExport3D: () => void; onExportSvg: () => void; onSave: () => void; onInspect: () => void; vertices: number }) {
  return <>
    <div className="panel-heading"><h2>{t('shell.stepExport')}</h2></div>
    <p className="panel-intro">{t('export.intro')}</p>
    <ul className="export-list">
      <li><strong>{t('export.model')}</strong><small>{t('export.modelNote')}</small><button type="button" className="button primary compact" onClick={onExport3D}>{t('export.choose')}</button></li>
      <li><strong>{t('export.svg')}</strong><small>{t('export.svgNote')}</small><button type="button" className="button secondary compact" onClick={onExportSvg}>{t('export.svgButton')}</button></li>
      <li><strong>{t('export.file')}</strong><small>{t('export.fileNote')}</small><button type="button" className="button secondary compact" onClick={onSave}>{t('export.saveFile')}</button></li>
      <li><strong>{t('export.mesh')}</strong><small>{t('export.meshNote', { count: vertices, vertices: vertices.toLocaleString() })}</small><button type="button" className="button secondary compact" onClick={onInspect}>{t('export.inspect')}</button></li>
    </ul>
  </>;
}

// NEW: geometric sewing margins, including explicit existing-cut interpretation and per-edge hems.
function AllowanceControls({ piece, edgeIndex, onEdgeChange, onPick, onUpdate }: {
  piece: PatternPiece; edgeIndex: number; onEdgeChange: (edge: number) => void; onPick: () => void;
  onUpdate: (piece: PatternPiece, group?: string) => void;
}) {
  // NEW (holes): hole edges follow the outline's; they default to no allowance.
  const edgeCount = pieceEdgeCount(piece), inherited = (index: number) => index < piece.points.length ? piece.seamAllowanceMm : 0;
  const mode = piece.seamAllowanceMode ?? 'none', edge = Math.max(0, Math.min(edgeCount - 1, edgeIndex));
  const custom = piece.seamAllowanceOverridesMm?.[edge] ?? null;
  const outlines = getPatternOutlines(piece), cut = computePolygonMetrics(outlines.cut), stitch = computePolygonMetrics(outlines.stitch);
  const setEdgeWidth = (width: number | null) => {
    const values = Array.from({ length: edgeCount }, (_, index) => piece.seamAllowanceOverridesMm?.[index] ?? null); values[edge] = width;
    onUpdate({ ...piece, seamAllowanceOverridesMm: values }, `${piece.id}-allowance-edge-${edge}`);
  };
  return <section className="allowance-controls">
    <label className="field-label">{t('pieces.interpret')}<select aria-label={t('pieces.allowanceMode')} value={mode} onChange={(event) => onUpdate({ ...piece, seamAllowanceMode: event.target.value as PatternPiece['seamAllowanceMode'] })}>
      <option value="none">{t('pieces.modeNone')}</option><option value="outside">{t('pieces.modeOutside')}</option><option value="inside">{t('pieces.modeInside')}</option>
    </select></label>
    <p className="fine-print">{mode === 'outside' ? t('pieces.outsideNote') : mode === 'inside' ? t('pieces.insideNote') : t('pieces.noneNote')}</p>
    <fieldset className="allowance-fields">
      <label className="field-label">{t('pieces.defaultAllowance')}<NumericInput label={t('pieces.defaultAllowanceLabel')} value={piece.seamAllowanceMm} min={0} max={100} onChange={(value) => onUpdate({ ...piece, seamAllowanceMm: value }, `${piece.id}-allowance-default`)}/></label>
      <div className="allowance-presets">{[5, 10, 15, 20].map((width) => <button key={width} className="button secondary compact" onClick={() => onUpdate({ ...piece, seamAllowanceMm: width })}>{width} mm</button>)}</div>
      <div className="allowance-edge-heading"><h4>{t('pieces.edgeAllowance')}</h4><button className="button ghost compact" onClick={onPick}>{t('pieces.pickOnCanvas')}</button></div>
      <label className="field-label">{t('pieces.edge')}<select aria-label={t('pieces.allowanceEdge')} value={edge} onChange={(event) => onEdgeChange(Number(event.target.value))}>{Array.from({ length: edgeCount }, (_, index) => <option key={index} value={index}>{t('pieces.edgeOption', { edge: index < piece.points.length ? t('pieces.edgeNumber', { number: index + 1 }) : t('pieces.holeEdge', { name: edgeName(piece, index) }), width: (piece.seamAllowanceOverridesMm?.[index] ?? inherited(index)).toFixed(1), default: piece.seamAllowanceOverridesMm?.[index] == null ? t('pieces.edgeDefault') : '' })}</option>)}</select></label>
      <label className="toggle-row">{t('pieces.customWidth', { number: edge + 1 })}<input type="checkbox" aria-label={t('pieces.customWidthLabel')} checked={custom !== null} onChange={(event) => setEdgeWidth(event.target.checked ? piece.seamAllowanceMm : null)}/></label>
      {custom !== null && <label className="field-label">{t('pieces.edgeWidth', { number: edge + 1 })}<NumericInput key={`${piece.id}:${edge}`} label={t('pieces.edgeWidthLabel')} value={custom} min={0} max={100} onChange={setEdgeWidth}/></label>}
      <div className="button-pair"><button className="button secondary compact" onClick={() => setEdgeWidth(0)}>{t('pieces.foldEdge')}</button><button className="button secondary compact" onClick={() => setEdgeWidth(30)}>{t('pieces.hem')}</button></div>
      {piece.seamAllowanceOverridesMm?.some((width) => width !== null) && <button className="button ghost compact full" onClick={() => onUpdate({ ...piece, seamAllowanceOverridesMm: undefined })}>{t('pieces.resetEdges')}</button>}
    </fieldset>
    <div className="allowance-dimensions"><span>{t('pieces.cutSize')}<strong>{cut.widthMm.toFixed(1)} × {cut.heightMm.toFixed(1)} mm</strong></span><span>{t('pieces.finishedSize')}<strong>{stitch.widthMm.toFixed(1)} × {stitch.heightMm.toFixed(1)} mm</strong></span><span>{t('pieces.extraFabric')}<strong>{Math.max(0, (cut.areaMm2 - stitch.areaMm2) / 1e6).toFixed(4)} m²</strong></span></div>
    <p className="fine-print">{t('pieces.allowanceNote')}</p>
  </section>;
}

// UPDATED: the selected-piece panel exposes arrangement before the detailed allowance controls.
export function PiecesPanel({ pieces, selectedId, onSelect, onUpdate, onDelete, onDuplicate, onImport, onMirror, allowanceEdgeIndex, onAllowanceEdgeChange, onStartAllowance, onArrangePair, onPlaceRelative, onPlaceBody, onFocusPiece, onNudge, onAutoAlign, trouserFit = null, startControl, measurementSystem = 'metric' }: {
  measurementSystem?: MeasurementSystem;
  onMirror: PiecePlacementControlsProps['onMirror']; onArrangePair: PiecePlacementControlsProps['onArrangePair'];
  onAutoAlign: PiecePlacementControlsProps['onAutoAlign']; onNudge: PiecePlacementControlsProps['onNudge']; onPlaceRelative: PiecePlacementControlsProps['onPlaceRelative']; onPlaceBody: PiecePlacementControlsProps['onPlaceBody']; onFocusPiece: PiecePlacementControlsProps['onFocusPiece'];
  allowanceEdgeIndex: number; onAllowanceEdgeChange: (edge: number) => void; onStartAllowance: () => void;
  pieces: PatternPiece[]; selectedId: string | null; onSelect: (id: string) => void; onUpdate: (piece: PatternPiece, group?: string) => void; onDelete: (id: string) => void; onDuplicate: PiecePlacementControlsProps['onDuplicate']; onImport: () => void;
  /** The starting-pattern chooser, shown above the list. */
  startControl?: ReactNode;
  /** NEW (trousers): the pattern against the shown body, when the garment is a pair of trousers. */
  trouserFit?: { size: string; rows: TrouserFitRow[]; measured: boolean } | null;
}) {
  const piece = pieces.find((item) => item.id === selectedId);
  const metrics = piece ? computePolygonMetrics(piece.points) : null;
  // NEW (holes): the shown area is the material, without the holes.
  if (piece && metrics) for (const hole of piece.holes ?? []) metrics.areaMm2 = Math.max(0, metrics.areaMm2 - computePolygonMetrics(hole).areaMm2);
  const resize = (axis: 'x' | 'y', target: number) => {
    if (!piece || !metrics) return;
    const old = axis === 'x' ? metrics.widthMm : metrics.heightMm;
    const center = piece.points.reduce((sum, point) => sum + point[axis], 0) / piece.points.length;
    const scale = (point: Point2D): Point2D => ({ ...point, [axis]: center + (point[axis] - center) * target / old });
    // NEW (holes): holes scale with the outline about the same centre.
    onUpdate({ ...piece, points: piece.points.map(scale), ...(piece.holes ? { holes: piece.holes.map((hole) => hole.map(scale)) } : {}) }, `${piece.id}-size-${axis}`);
  };
  return <>
    <div className="panel-heading"><h2>{t('shell.stepPieces')}</h2><button className="icon-button" title={t('shell.importPattern')} onClick={onImport}><Plus size={19}/></button></div>
    {startControl}
    <div className="piece-list">{pieces.map((item, index) => <button key={item.id} className={`piece-row ${item.id === selectedId ? 'selected' : ''}`} onClick={() => onSelect(item.id)}><span className={`piece-number ${item.side === 'back' ? 'back' : ''}`}>{index + 1}</span><span><strong>{item.name}</strong><small>{t('pieces.rowSummary', { side: item.side === 'back' ? t('pieces.back') : t('pieces.front'), count: pieceVertices(item).length, holes: item.holes?.length ? t('pieces.holeCount', { count: item.holes.length }) : '' })}</small></span></button>)}</div>
    {/* NEW (i18n, M2/M3): the rows come from src/project/trouserFit.ts and stay as written (M4). */}
    {trouserFit && <Fold title={t('pieces.trouserFit')} hint={measurementUnit(measurementSystem)} className="trouser-fit" open>
      <table><thead><tr><th/><th>{t('pieces.fitPattern')}</th><th>{t('pieces.fitBody')}</th><th>{t('pieces.fitEase')}</th></tr></thead>
        <tbody>{trouserFit.rows.map((row) => <tr key={row.label} title={row.title}><th>{row.label}</th><td>{row.pattern}</td><td>{row.body}</td><td>{row.ease}</td></tr>)}</tbody></table>
      <p className="fine-print">{t(trouserFit.measured ? 'pieces.fitNoteMeasured' : 'pieces.fitNoteWaiting', { size: trouserFit.size, ease: formatBodyLength(TROUSER_HIP_EASE_CM, measurementSystem), unit: measurementUnit(measurementSystem) })}</p>
    </Fold>}
    {!piece && <p className="info-note">{t('pieces.selectHint')}</p>}
    {piece && metrics && <Fragment key={piece.id}>
      <Fold title={t('pieces.selected')} hint={`${Math.round(metrics.widthMm)} × ${Math.round(metrics.heightMm)} mm`} open>
      <label className="field-label">{t('pieces.name')}<PieceNameInput key={piece.id} value={piece.name} onChange={(name) => onUpdate({ ...piece, name }, `${piece.id}-name`)}/></label>
      <div className="field-grid"><label className="field-label">{t('pieces.side')}<select value={piece.side} aria-label={t('pieces.sideLabel')} onChange={(event) => onUpdate({ ...piece, side: event.target.value as PatternPiece['side'] })}><option value="front">{t('pieces.front')}</option><option value="back">{t('pieces.back')}</option></select></label></div>
      <div className="field-grid"><label className="field-label">{t('pieces.width')}<NumericInput label={t('pieces.widthLabel')} min={1} max={4000} value={metrics.widthMm} onChange={(value) => resize('x', value)}/></label><label className="field-label">{t('pieces.height')}<NumericInput label={t('pieces.heightLabel')} min={1} max={4000} value={metrics.heightMm} onChange={(value) => resize('y', value)}/></label></div>
      <p className="fine-print">{t('pieces.dimensionsNote', { area: (metrics.areaMm2 / 1e6).toFixed(3), perimeter: Math.round(metrics.perimeterMm) })}</p>
      <label className="toggle-row">{t('pieces.upperSupport')}<input type="checkbox" checked={piece.pinTop ?? false} onChange={(event) => onUpdate({ ...piece, pinTop: event.target.checked })}/></label><p className="fine-print">{t('pieces.upperSupportNote')}</p>
      </Fold>
      <Fold title={t('pieces.grainPrint')} hint={`${piece.grainDeg ?? 0}°`}>
      <div className="field-grid"><label className="field-label">{t('pieces.grainline')}<NumericInput label={t('pieces.grainAngle')} min={-180} max={180} value={piece.grainDeg ?? 0} onChange={(value) => onUpdate({ ...piece, grainDeg: value }, `${piece.id}-grain`)}/></label>
        <label className="field-label">{t('pieces.printSide')}<select aria-label={t('pieces.printSide')} value={piece.printFace ?? 'auto'} onChange={(event) => onUpdate({ ...piece, printFace: event.target.value as NonNullable<PatternPiece['printFace']> })}><option value="auto">{t('pieces.printAuto')}</option><option value="as-drawn">{t('pieces.printAsDrawn')}</option><option value="mirrored">{t('pieces.printMirrored')}</option></select></label></div>
      <div className="angle-shortcuts" role="group" aria-label={t('pieces.grainShortcuts')}>{[0, 45, 90].map((angle) => <button key={angle} className={`button ghost compact ${(piece.grainDeg ?? 0) === angle ? 'active' : ''}`} onClick={() => onUpdate({ ...piece, grainDeg: angle })}>{angle === 45 ? t('pieces.bias') : `${angle}°`}</button>)}
        {piece.printOffsetMm && <button className="button ghost compact" onClick={() => { const { printOffsetMm: _offset, ...rest } = piece; onUpdate(rest); }}>{t('pieces.resetPrint')}</button>}</div>
      <p className="fine-print">{t('pieces.grainNote')}</p>
      </Fold>
      <Fold title={t('pieces.arrangement')} hint={t('pieces.arrangementHint')} open>
      <PiecePlacementControls onAutoAlign={onAutoAlign} onNudge={onNudge} key={piece.id} pieces={pieces} piece={piece} onUpdate={onUpdate} onDuplicate={onDuplicate} onMirror={onMirror} onArrangePair={onArrangePair} onPlaceRelative={onPlaceRelative} onPlaceBody={onPlaceBody} onFocusPiece={onFocusPiece}/>
      </Fold>
      <Fold title={t('shell.keyAllowance')} hint={piece.seamAllowanceMode === 'outside' || piece.seamAllowanceMode === 'inside' ? `${piece.seamAllowanceMm} mm` : t('pieces.allowanceNone')}>
      <AllowanceControls piece={piece} edgeIndex={allowanceEdgeIndex} onEdgeChange={onAllowanceEdgeChange} onPick={onStartAllowance} onUpdate={onUpdate}/>
      </Fold>
      <button className="button danger full" disabled={pieces.length <= 1} onClick={() => onDelete(piece.id)}><Trash2 size={14}/>{t('pieces.delete')}</button>
    </Fragment>}
    <button className="button secondary full" onClick={onImport}><Upload size={15}/>{t('pieces.importAnother')}</button>
  </>;
}

// UPDATED: show recognized darts and complete assembled boundaries before creating a sewing link.
/** NEW (sleeves): the state of "Sew to several edges", with its plan or the reason there is none. */
export interface MultiSewingState { swap: boolean; start: number; offsets: number[]; plan?: MultiSewingPlan; error?: string }
export function SeamsPanel({ pieces, seams, selectedEdges, selectedSeamId, selectionRequest, onSelectSeam, onStart, onCreate, onDelete, onReverse, onCloseDart, onPreviewDart, onCloseAllDarts, onSewTrousers, sewingActive = false, multi = null, onMultiToggle, onMultiFollow, onMultiOption, onMultiCreate }: {
  pieces: PatternPiece[]; seams: SeamLink[]; selectedEdges: SelectedEdge[]; onStart: () => void;
  selectedSeamId: string | null; selectionRequest: number; onSelectSeam: (id: string) => void;
  onCreate: (reverse?: boolean) => void; onDelete: (id: string) => void; onReverse: (id: string) => void;
  onCloseDart: (pieceId: string, dartId: string) => void; onPreviewDart: (pieceId: string, dartId: string) => void; onCloseAllDarts: () => void;
  /** NEW (trousers): sews the four leg pieces' outseams, inseams, centre front and centre back. */
  onSewTrousers?: () => void;
  sewingActive?: boolean; multi?: MultiSewingState | null; onMultiToggle?: () => void; onMultiFollow?: () => void;
  onMultiOption?: (change: Partial<Pick<MultiSewingState, 'swap' | 'start' | 'offsets'>>) => void; onMultiCreate?: () => void;
}) {
  // NEW: only scroll the requested connection into view; preserve keyboard focus and the pattern view.
  const connectionRows = useRef(new Map<string, HTMLDivElement>());
  useEffect(() => {
    if (selectedSeamId) connectionRows.current.get(selectedSeamId)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedSeamId, selectionRequest]);
  const topology = useMemo(() => pieces.map((piece) => ({ piece, topology: analyzePatternTopology(piece, seams) })), [pieces, seams]);
  const darts = topology.flatMap(({ piece, topology: analysis }) => analysis.darts.map((dart, index) => ({ piece, dart, number: index + 1 })));
  const openCount = darts.filter(({ dart }) => !dart.closed).length;
  // NEW (trousers): the helper is offered when the garment has trouser-leg pieces.
  const legCount = useMemo(() => trouserLegPieces(pieces).length, [pieces]);
  const gathered = useMemo(() => legCount ? gatheredCrotchPieces(pieces, seams) : [], [legCount, pieces, seams]);
  // NEW (12-11): what keeps the leg pieces from being sewn as trousers (an open centre front, a back crotch sewn to a front).
  const trouserProblems = useMemo(() => legCount ? trouserSewingProblems(pieces, seams) : [], [legCount, pieces, seams]);
  const selected = selectedEdges.map((edge) => { const piece = pieces.find((item) => item.id === edge.pieceId); return { ...edge, piece, length: piece ? sewingEdgeLength(piece, edge.edgeIndices ?? [edge.edgeIndex]) : 0 }; });
  const autoReverse = selectedEdges.length === 2 ? suggestSeamReversal(pieces, selectedEdges[0], selectedEdges[1]) : false;
  // NEW: a recognized dart has fixed tip-to-tip correspondence, so do not offer an ineffective endpoint swap.
  const sameSegments = (a: number[], b: number[]) => a.length === b.length && a.every((edge) => b.includes(edge));
  const selectedDart = selectedEdges.length === 2 && darts.some(({ piece, dart }) => {
    if (selectedEdges.some((edge) => edge.pieceId !== piece.id)) return false;
    const a = selectedEdges[0].edgeIndices ?? [selectedEdges[0].edgeIndex], b = selectedEdges[1].edgeIndices ?? [selectedEdges[1].edgeIndex];
    return (sameSegments(a, dart.legA) && sameSegments(b, dart.legB)) || (sameSegments(a, dart.legB) && sameSegments(b, dart.legA));
  });
  // NEW (holes): hole edges read "H1·E2".
  const edgeLabel = (indices: number[], piece?: PatternPiece) => { const name = piece ? edgeName(piece, indices[0] ?? 0) : `E${(indices[0] ?? 0) + 1}`; return indices.length > 1 ? t('seams.edgeSegments', { name, count: indices.length }) : name; };
  // NEW (i18n, M2/M3): edge and dart names (E1, H1·E2, D1), the multi-sewing sections, warnings and errors, and the trouser
  // problems come from src/project/ and stay as written (M4); only the sentences around them are the catalog's.
  return <>
    <div className="panel-heading"><h2>{t('shell.stepSeams')}</h2></div>
    <p className="panel-intro">{t('seams.intro')}</p>
    <section className="panel-section sewing-mode-panel">
      <div className="sewing-mode-actions">
        <button type="button" className="button primary full sewing-mode" aria-pressed={sewingActive && !multi} onClick={onStart}><Link2 size={15}/>{t('seams.joinTwo')}</button>
        <button type="button" className="button primary full sewing-mode" aria-pressed={sewingActive && !!multi} onClick={onMultiToggle} title={multi && sewingActive ? t('seams.multiCancel') : t('seams.multi')}><Link2 size={15}/>{t('seams.multi')}</button>
      </div>
      {!multi && <>
      <div className="seam-selection">{[0, 1].map((index) => <div key={index}><span className="step-dot">{index + 1}</span><span>{selected[index]?.piece ? <><strong>{selected[index].piece?.name}</strong><small>{selected[index].label ?? edgeLabel(selected[index].edgeIndices ?? [selected[index].edgeIndex], selected[index].piece)} · {selected[index].length.toFixed(1)} mm</small></> : t('seams.clickEdge')}</span></div>)}</div>
      {selected.length === 2 && <><p className={Math.abs(selected[0].length - selected[1].length) > 10 ? 'warning-note' : 'info-note'}>{t('seams.lengthDifference', { difference: Math.abs(selected[0].length - selected[1].length).toFixed(1) })}</p><div className="button-pair"><button className="button primary" onClick={() => onCreate()}>{selectedDart ? t('seams.closeDart') : t('seams.sewEdges')}</button>{!selectedDart && <button className="button secondary" onClick={() => onCreate(!autoReverse)} title={t('seams.swapTitle')}><ArrowRightLeft size={14}/>{t('seams.swapAndSew')}</button>}</div><p className="fine-print">{t('seams.endpointsNote')}</p></>}
      <p className="fine-print">{t('seams.clickNote')}</p>
      </>}
      {multi && <>
        {selected.length === 0 && <p className="fine-print">{t('seams.multiNote')}</p>}
        <div className="seam-selection">{selected.length === 0 ? <div><span className="step-dot">1</span><span>{t('seams.multiFirst')}</span></div> : selected.map((edge, index) => <div key={`${edge.pieceId}-${edge.edgeIndex}-${index}`}><span className="step-dot">{index === 0 ? '1' : '→'}</span><span><strong>{edge.piece?.name}</strong><small>{edge.label ?? edgeLabel(edge.edgeIndices ?? [edge.edgeIndex], edge.piece)} · {edge.length.toFixed(1)} mm</small></span></div>)}</div>
        {selected.length === 1 && <p className="fine-print">{t('seams.multiNext')}</p>}
        {/* NEW (i18n, M2/M3): the button reads as the label the note above names (seams.followOpening). */}
        {selected.length >= 2 && <button className="button secondary full" onClick={onMultiFollow}>{t('seams.followFrom', { follow: t('seams.followOpening'), name: selected[1].piece?.name ?? '' })}</button>}
        {multi.error && <p className="warning-note">{multi.error}</p>}
        {multi.plan && <>
          <p className="info-note">{t('seams.planSummary', { from: multi.plan.fromLengthMm.toFixed(1), to: multi.plan.toLengthMm.toFixed(1), ease: `${(multi.plan.fromLengthMm - multi.plan.toLengthMm) >= 0 ? '+' : ''}${(multi.plan.fromLengthMm - multi.plan.toLengthMm).toFixed(1)}`, notches: multi.plan.matches.length ? t('seams.planNotches', { count: multi.plan.matches.length }) : '', count: multi.plan.links.length })}</p>
          <ul className="fine-print multi-sections">{multi.plan.sections.map((section, index) => <li key={index} className={section.kind === 'gathered' || section.kind === 'stretched' ? 'warning-note' : undefined}>{section.label}</li>)}</ul>
          {multi.plan.splitsMm.map((split, index) => <div key={index} className="button-pair"><span className="fine-print">{t('seams.split', { number: index + 1, position: split.toFixed(1) })}</span><button className="button secondary compact" onClick={() => onMultiOption?.({ offsets: Object.assign([...multi.offsets], { [index]: (multi.offsets[index] ?? 0) - 5 }) })}>−5 mm</button><button className="button secondary compact" onClick={() => onMultiOption?.({ offsets: Object.assign([...multi.offsets], { [index]: (multi.offsets[index] ?? 0) + 5 }) })}>+5 mm</button></div>)}
          {multi.plan.warnings.map((warning) => <p key={warning} className="warning-note">{warning}</p>)}
          <div className="button-pair"><button className="button secondary" onClick={() => onMultiOption?.({ swap: !multi.swap, offsets: [] })}><ArrowRightLeft size={14}/>{t('seams.swapEnds')}</button><button className="button secondary" onClick={() => onMultiOption?.({ start: multi.start + 1, offsets: [] })}>{t('seams.nextStart')}</button></div>
          <button className="button primary full" onClick={onMultiCreate}>{t('seams.sewGroup')}</button>
        </>}
      </>}
    </section>
    <Fold title={t('seams.darts')} hint={darts.length ? t('seams.dartsOpen', { count: openCount, total: darts.length }) : t('seams.dartsNone')} open={openCount > 0}>
      {darts.length === 0 && <p className="fine-print">{t('seams.noDarts')}</p>}
      {darts.map(({ piece, dart, number }) => <div key={dart.id} className={`dart-card ${dart.closed ? 'closed' : ''} ${dart.seamId === selectedSeamId ? 'selected' : ''}`}>
        <button className="dart-locate" aria-pressed={Boolean(dart.seamId && dart.seamId === selectedSeamId)} onClick={() => onPreviewDart(piece.id, dart.id)} title={t('seams.locateDart')}><strong>{piece.name} · D{number}</strong><small>{t('seams.dartSize', { intake: dart.intakeMm.toFixed(1), depth: dart.depthMm.toFixed(1) })}</small><span>{dart.shape === 'fisheye' ? (dart.closed ? t('seams.fisheyeClosed') : t('seams.fisheyeOpen')) : dart.closed ? t('seams.dartJoined') : t('seams.dartOpen')}</span></button>
        {dart.closed ? <button className="button secondary compact" onClick={() => { if (dart.seamId) onDelete(dart.seamId); }}>{t('seams.reopen')}</button> : <button className="button primary compact" onClick={() => onCloseDart(piece.id, dart.id)}>{t('seams.closeDart')}</button>}
      </div>)}
      {openCount > 1 && <button className="button secondary full" onClick={onCloseAllDarts}>{t('seams.closeAll', { count: openCount })}</button>}
    </Fold>
    {legCount > 0 && onSewTrousers && <Fold title={t('seams.trousers')} open>
      <button className="button primary full" onClick={onSewTrousers}><Link2 size={15}/>{t('seams.sewTrousers')}</button>
      <p className="fine-print">{t('seams.trousersNote')}</p>
      {trouserProblems.length > 0 && <p className="warning-note">{t('seams.trousersProblems', { problems: trouserProblems.join('; ') })}</p>}
      {gathered.length > 0 && <p className="warning-note">{t('seams.crotchGathered', { names: gathered.join(', ') })}</p>}
    </Fold>}
    <Fold title={t('seams.connections')} hint={seams.length} open>{seams.length === 0 && <p className="fine-print">{t('seams.noSeams')}</p>}{seams.map((seam, seamIndex) => {
      // NEW (sleeves): a group (one edge sewn to several) is one row; Swap and Remove act on all of it.
      const members = seam.group ? seams.filter((item) => item.group === seam.group) : [seam];
      if (seam.group && seams.findIndex((item) => item.group === seam.group) !== seamIndex) return null;
      const from = pieces.find((piece) => piece.id === seam.fromPieceId), to = pieces.find((piece) => piece.id === seam.toPieceId), mismatch = members.length > 1 ? null : seamMismatch(seam, pieces);
      const targets = [...new Set(members.map((item) => pieces.find((piece) => piece.id === item.toPieceId)?.name ?? '?'))].join(' + ');
      const isDart = seam.kind === 'dart' || darts.some(({ dart }) => dart.seamId === seam.id);
      const inspected = members.some((item) => item.id === selectedSeamId);
      // NEW: the locate button and edit actions are siblings, keeping keyboard and pointer behavior clear.
      // UPDATED (i18n, M2/M3, AC-6): a single connection's line is one catalog message, plain or reversed, with the edge
      // names as {from} and {to}, so a language orders the ends and places the reversal itself.
      return <div key={seam.id} data-seam-id={seam.id} ref={(element) => { for (const item of members) { if (element) connectionRows.current.set(item.id, element); else connectionRows.current.delete(item.id); } }} className={`seam-card ${inspected ? 'selected' : ''}`}>
        <button type="button" className="seam-locate" aria-pressed={inspected} title={t('seams.highlightTitle')} onClick={() => onSelectSeam(seam.id)}>
          {inspected && <span className="seam-selected-label">{t('seams.selectedConnection')}</span>}
          <strong>{isDart ? t('seams.dartRow', { name: String(from?.name) }) : members.length > 1 ? `${from?.name} ↔ ${targets}` : `${from?.name} ↔ ${to?.name}`}</strong><small>{members.length > 1 ? t('seams.groupRow', { edge: edgeLabel(seamEdgeIndices(seam, 'from'), from), count: members.length, notches: members.some((item) => item.matches?.length) ? t('seams.groupNotches') : '', gathered: members.some((item) => item.detail === 'fine') ? t('seams.groupGathered') : '' }) : seam.fromEdge === undefined ? t('seams.templateSewing') : t(seam.reverse && !isDart ? 'seams.connectionReversed' : 'seams.connection', { from: edgeLabel(seamEdgeIndices(seam, 'from'), from), to: edgeLabel(seamEdgeIndices(seam, 'to'), to) })}{mismatch !== null ? ` · Δ ${mismatch.toFixed(1)} mm` : ''}</small>
        </button><div className="seam-actions">{seam.fromEdge !== undefined && !isDart && <button className="icon-button" title={members.length > 1 ? t('seams.swapGroupTitle') : t('seams.swapEndpoints')} aria-label={t('seams.swapEndpoints')} onClick={() => onReverse(seam.id)}><ArrowRightLeft size={13}/></button>}<button className="icon-button" title={isDart ? t('seams.reopenDartTitle') : members.length > 1 ? t('seams.removeGroup') : t('seams.removeSeam')} aria-label={isDart ? t('seams.reopenDart') : t('seams.removeSeam')} onClick={() => onDelete(seam.id)}><Trash2 size={13}/></button></div>
      </div>;
    })}</Fold>
    <p className="fine-print">{t('seams.reopenNote')}</p>
  </>;
}

// NEW (i18n, M2/M3): the six steps, each titled as its step reads, and the shortcuts with what they do, as catalog keys.
const HELP_STEPS: [MessageKey, MessageKey][] = [
  ['help.avatarTitle', 'help.avatarText'], ['help.patternTitle', 'help.patternText'], ['help.sewingTitle', 'help.sewingText'],
  ['help.fabricTitle', 'help.fabricText'], ['help.drapeTitle', 'help.drapeText'], ['help.exportTitle', 'help.exportText'],
];
const SHORTCUTS: [MessageKey, MessageKey][] = [
  ['help.keySpace', 'help.keySpaceNote'], ['help.keySave', 'help.keySaveNote'], ['help.keyUndo', 'help.keyUndoNote'], ['help.keyRedo', 'help.keyRedoNote'],
  ['help.keyEscape', 'help.keyEscapeNote'], ['help.keyWheel', 'help.keyWheelNote'], ['help.keyPan', 'help.keyPanNote'],
];
// UPDATED: the automatic example matches the latest screenshot without replacing the earlier examples.
export function HelpPanel({ onLoadExample, onLoadPlacementExample, onLoadAutomaticExample }: { onLoadExample: () => void; onLoadPlacementExample: () => void; onLoadAutomaticExample: () => void }) {
  return <><div className="panel-heading"><h2>{t('shell.guide')}</h2></div>
    <p className="panel-intro">{t('help.intro')}</p>
    <Fold title={t('help.steps')} open><ol className="help-steps">
      {HELP_STEPS.map(([title, text]) => <li key={title}><strong>{t(title)}</strong> {t(text)}</li>)}
    </ol></Fold>
    <Fold title={t('help.examples')} hint={t('help.exampleCount', { count: 3 })} open>
    <button className="button primary full" onClick={onLoadAutomaticExample}>{t('help.exampleAutomatic')}</button><p className="fine-print">{t('help.exampleAutomaticNote')}</p>
    <button className="button secondary full" onClick={onLoadPlacementExample}>{t('help.examplePlacement')}</button><p className="fine-print">{t('help.examplePlacementNote')}</p>
    <button className="button secondary full" onClick={onLoadExample}>{t('help.exampleSample')}</button><p className="fine-print">{t('help.exampleSampleNote')}</p>
    </Fold>
    <Fold title={t('help.shortcuts')} hint={t('help.shortcutsHint')}><dl className="shortcut-list">{SHORTCUTS.map(([key, note]) => <Fragment key={key}><dt>{t(key)}</dt><dd>{t(note)}</dd></Fragment>)}</dl></Fold>
    <Fold title={t('help.expect')} hint={t('help.expectHint')}><p className="fine-print">{t('help.expectLimits')}</p><p className="fine-print">{t('help.expectPrivacy')}</p><p className="fine-print">{t('help.expectModel')}</p></Fold>
  </>;
}
