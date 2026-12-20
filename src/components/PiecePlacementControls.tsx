// UPDATED: automatic anatomical placement is primary; manual arrangement and table layout remain independent.
import { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, Plus } from 'lucide-react';
import type { PatternPiece } from '../types/garment';
import type { MirrorAxis } from '../project/patternTransforms';
import { isHorizontalMirroredPair } from '../project/patternArrangement';
import { DEFAULT_COPY_PLACEMENT } from '../project/placementActions';
import type { PlacementAnchor, CopyPlacementMode, CopyPlacementOptions, PlacementDirection, TableCopyDirection } from '../project/placementActions';
import { t } from '../i18n/index';
import type { MessageKey } from '../i18n/index';

export interface PiecePlacementControlsProps {
  pieces: PatternPiece[];
  piece: PatternPiece;
  onUpdate: (piece: PatternPiece, group?: string) => void;
  onAutoAlign: (anchor: PlacementAnchor) => void;
  onDuplicate: (id: string, options: CopyPlacementOptions) => void;
  onMirror: (id: string, axis: MirrorAxis, copy: boolean, options?: CopyPlacementOptions) => void;
  onArrangePair: (id: string, partnerId: string, gapMm: number) => void;
  onPlaceRelative: (id: string, referenceId: string, direction: PlacementDirection, gapMm: number) => void;
  onPlaceBody: (id: string, side: PatternPiece['side']) => void;
  onNudge: (id: string, direction: PlacementDirection, distanceMm: number) => void;
  onFocusPiece: (id: string) => void;
}

// UPDATED (i18n, M2/M3): each direction's words are catalog keys: its name, its nudge button's label and its place
// relative to the source of a copy.
const DIRECTIONS: ReadonlyArray<{ value: PlacementDirection; labelKey: MessageKey; moveKey: MessageKey; sourceKey: MessageKey; axis: 0 | 1 | 2; sign: 1 | -1 }> = [
  { value: 'x-positive', labelKey: 'placement.bodyLeft', moveKey: 'placement.moveBodyLeft', sourceKey: 'placement.bodyLeftOfSource', axis: 0, sign: 1 },
  { value: 'x-negative', labelKey: 'placement.bodyRight', moveKey: 'placement.moveBodyRight', sourceKey: 'placement.bodyRightOfSource', axis: 0, sign: -1 },
  { value: 'y-positive', labelKey: 'placement.up', moveKey: 'placement.moveUp', sourceKey: 'placement.aboveSource', axis: 1, sign: 1 },
  { value: 'y-negative', labelKey: 'placement.down', moveKey: 'placement.moveDown', sourceKey: 'placement.belowSource', axis: 1, sign: -1 },
  { value: 'z-positive', labelKey: 'placement.towardFront', moveKey: 'placement.moveTowardFront', sourceKey: 'placement.towardFrontOfSource', axis: 2, sign: 1 },
  { value: 'z-negative', labelKey: 'placement.towardBack', moveKey: 'placement.moveTowardBack', sourceKey: 'placement.towardBackOfSource', axis: 2, sign: -1 },
];

type CopyKind = 'duplicate' | 'mirror-horizontal' | 'mirror-vertical';

// NEW: commit a complete numeric draft on blur or Enter; Escape restores the saved value.
export function PlacementNumberInput({ label, value, min, max, step = 1, disabled = false, onChange }: {
  label: string; value: number; min: number; max: number; step?: number; disabled?: boolean; onChange: (value: number) => void;
}) {
  const displayed = String(Number(value.toFixed(2)));
  const [draft, setDraft] = useState(displayed);
  useEffect(() => setDraft(displayed), [displayed]);
  const apply = () => {
    if (disabled || draft === displayed) return;
    const parsed = Number(draft);
    setDraft(displayed);
    if (!draft.trim() || !Number.isFinite(parsed)) return;
    const next = Math.max(min, Math.min(max, parsed));
    if (next !== value) onChange(next);
  };
  return <input type="number" aria-label={label} value={draft} min={min} max={max} step={step} disabled={disabled}
    onChange={(event) => setDraft(event.target.value)} onBlur={apply}
    onKeyDown={(event) => {
      if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setDraft(displayed); }
    }}/>;
}

export function PiecePlacementControls({ pieces, piece, onUpdate, onDuplicate, onMirror, onArrangePair, onPlaceRelative, onPlaceBody, onNudge, onFocusPiece, onAutoAlign }: PiecePlacementControlsProps) {
  const alternatives = useMemo(() => pieces.filter((candidate) => candidate.id !== piece.id), [pieces, piece.id]);
  const partners = useMemo(() => alternatives.filter((candidate) => isHorizontalMirroredPair(piece, candidate)), [alternatives, piece]);
  const [referenceId, setReferenceId] = useState(() => partners[0]?.id ?? alternatives[0]?.id ?? '');
  const [direction, setDirection] = useState<PlacementDirection>('x-positive');
  const [relativeGap, setRelativeGap] = useState(40);
  const [nudgeMm, setNudgeMm] = useState(25);
  const [copyKind, setCopyKind] = useState<CopyKind>('duplicate');
  const [realignAfterFlip, setRealignAfterFlip] = useState(true);
  // NEW: reuse a saved automatic anchor when this piece is selected again.
  const [copyOptions, setCopyOptions] = useState<CopyPlacementOptions>(() => ({ ...DEFAULT_COPY_PLACEMENT, bodyAnchor: piece.bodyAlignment && piece.bodyAlignment !== 'manual' ? piece.bodyAlignment : DEFAULT_COPY_PLACEMENT.bodyAnchor }));
  useEffect(() => {
    const anchor = piece.bodyAlignment;
    if (anchor && anchor !== 'manual') setCopyOptions((current) => ({ ...current, bodyAnchor: anchor }));
  }, [piece.id, piece.bodyAlignment]);
  // NEW: changing selection starts from a matching partner, never the selected piece itself.
  useEffect(() => { setReferenceId(partners[0]?.id ?? alternatives[0]?.id ?? ''); }, [piece.id]);
  const reference = alternatives.find((candidate) => candidate.id === referenceId) ?? partners[0] ?? alternatives[0];
  const canArrangePair = !!reference && isHorizontalMirroredPair(piece, reference);
  const bodyAnchor = copyOptions.bodyAnchor ?? 'upper-body';
  const copyGapEnabled = copyOptions.placement !== 'auto-body' && copyOptions.placement !== 'same' && copyOptions.placement !== 'mirror-body';
  const updateCopyOption = <Key extends keyof CopyPlacementOptions>(key: Key, value: CopyPlacementOptions[Key]) => setCopyOptions((current) => ({ ...current, [key]: value }));
  const changeCopyKind = (kind: CopyKind) => {
    setCopyKind(kind);
    // NEW: centring two halves is only meaningful for a left/right reflected copy.
    if (kind !== 'mirror-horizontal' && copyOptions.placement === 'paired') updateCopyOption('placement', 'auto-body');
  };
  const updatePlacement = (kind: 'positionMm' | 'rotationDeg', index: number, value: number) => {
    const values: [number, number, number] = [...piece.placement3D[kind]];
    const limit = kind === 'positionMm' ? 9000 : 360;
    values[index] = Math.max(-limit, Math.min(limit, value));
    if (values[index] === piece.placement3D[kind][index]) return;
    onUpdate({ ...piece, arrangement: 'flat', placement3D: { ...piece.placement3D, [kind]: values } }, `${piece.id}-${kind}-${index}`);
  };
  // NEW: flipping keeps its cut geometry change but realigns the garment unless explicitly overridden.
  const flipPiece = (axis: MirrorAxis) => onMirror(piece.id, axis, false, {
    ...copyOptions, bodyAnchor, placement: realignAfterFlip ? 'auto-body' : 'same',
  });
  const createCopy = () => {
    const options = { ...copyOptions, bodyAnchor };
    if (copyKind === 'duplicate') onDuplicate(piece.id, options);
    else onMirror(piece.id, copyKind === 'mirror-horizontal' ? 'horizontal' : 'vertical', true, options);
  };

  return <div className="piece-placement-controls">
    <section className="piece-arrangement" aria-label={t('placement.arrangementLabel')}>
      <div className="placement-section-heading"><h3>{t('placement.position')}</h3><button type="button" className="button ghost compact" onClick={() => onFocusPiece(piece.id)}>{t('placement.find')}</button></div>
      <div className="automatic-body-placement">
        <p className="fine-print">{t('placement.alignNote')}</p>
        <label className="field-label">{t('placement.alignAt')}<select aria-label={t('placement.anchorLabel')} value={bodyAnchor} onChange={(event) => updateCopyOption('bodyAnchor', event.target.value as PlacementAnchor)}><option value="upper-body">{t('placement.anchorShoulders')}</option><option value="waist">{t('placement.anchorWaist')}</option><option value="hips">{t('placement.anchorHips')}</option><option value="left-arm">{t('placement.anchorLeftArm')}</option><option value="right-arm">{t('placement.anchorRightArm')}</option><option value="legs">{t('placement.anchorLegs')}</option><option value="left-leg">{t('placement.anchorLeftLeg')}</option><option value="right-leg">{t('placement.anchorRightLeg')}</option></select></label>
        <button type="button" className="button primary full" onClick={() => onAutoAlign(bodyAnchor)}>{bodyAnchor === 'left-arm' || bodyAnchor === 'right-arm' ? t('placement.wrapArm') : bodyAnchor === 'left-leg' || bodyAnchor === 'right-leg' ? t('placement.wrapLeg') : bodyAnchor === 'legs' ? t('placement.putOnLegs') : t('placement.alignGarment')}</button>
        {(bodyAnchor === 'left-arm' || bodyAnchor === 'right-arm') && <p className="fine-print">{t(bodyAnchor === 'left-arm' ? 'placement.sleeveNoteLeft' : 'placement.sleeveNoteRight')}</p>}
        {/* NEW (trousers): where trouser pieces go, and which edge of a leg piece is its inner (crotch) side. */}
        {bodyAnchor === 'legs' && <p className="fine-print">{t('placement.legsNote')}</p>}
        {(bodyAnchor === 'left-leg' || bodyAnchor === 'right-leg') && <p className="fine-print">{t(bodyAnchor === 'left-leg' ? 'placement.legNoteLeft' : 'placement.legNoteRight')}</p>}
        {piece.arrangement === 'leg' && <label className="toggle-row">{t('placement.turnLeg')}<input type="checkbox" aria-label={t('placement.turnLegLabel')} checked={piece.legFlip ?? false} onChange={(event) => onUpdate({ ...piece, legFlip: event.target.checked })}/></label>}
        {piece.arrangement === 'limb' && <label className="toggle-row">{t('placement.turnSleeve')}<input type="checkbox" aria-label={t('placement.turnSleeve')} checked={piece.limbFlip ?? false} onChange={(event) => onUpdate({ ...piece, limbFlip: event.target.checked })}/></label>}
        <p className="fine-print">{t('placement.autoNote')}</p>
      </div>
      <details className="placement-details manual-placement-details"><summary>{t('placement.manual')}</summary>
      <p className="fine-print">{t('placement.manualNote')}</p>
      <div className="button-pair placement-body-actions"><button type="button" className="button secondary compact" onClick={() => onPlaceBody(piece.id, 'front')}>{t('placement.placeFront')}</button><button type="button" className="button secondary compact" onClick={() => onPlaceBody(piece.id, 'back')}>{t('placement.placeBack')}</button></div>
      {alternatives.length > 0 && <div className="relative-placement">
        <label className="field-label">{t('placement.relativeTo')}<select aria-label={t('placement.referenceLabel')} value={reference?.id ?? ''} onChange={(event) => setReferenceId(event.target.value)}>{alternatives.map((candidate) => <option value={candidate.id} key={candidate.id}>{partners.some((partner) => partner.id === candidate.id) ? t('placement.mirroredPartner', { name: candidate.name }) : candidate.name}</option>)}</select></label>
        <div className="field-grid placement-gap-grid"><label className="field-label">{t('placement.direction')}<select aria-label={t('placement.directionLabel')} value={direction} onChange={(event) => setDirection(event.target.value as PlacementDirection)}>{DIRECTIONS.map((item) => <option key={item.value} value={item.value}>{t(item.labelKey)}</option>)}</select></label><label className="field-label">{t('placement.gap')}<PlacementNumberInput label={t('placement.gapLabel')} value={relativeGap} min={0} max={1000} step={5} onChange={setRelativeGap}/></label></div>
        <button type="button" className="button secondary full" disabled={!reference} onClick={() => { if (reference) onPlaceRelative(piece.id, reference.id, direction, relativeGap); }}>{t('placement.moveSelected')}</button>
        {canArrangePair && <><button type="button" className="button primary full" onClick={() => { if (reference) onArrangePair(piece.id, reference.id, relativeGap); }}>{t('placement.arrangePair')}</button><p className="fine-print">{t('placement.arrangePairNote')}</p></>}
      </div>}
      <details className="placement-details">
        <summary>{t('placement.fine')}</summary>
        <label className="field-label placement-nudge-step">{t('placement.moveBy')}<select aria-label={t('placement.nudgeLabel')} value={nudgeMm} onChange={(event) => setNudgeMm(Number(event.target.value))}><option value={10}>{t('placement.distance', { distance: 10 })}</option><option value={25}>{t('placement.distance', { distance: 25 })}</option><option value={50}>{t('placement.distance', { distance: 50 })}</option><option value={100}>{t('placement.distance', { distance: 100 })}</option></select></label>
        <div className="placement-nudge-grid" aria-label={t('placement.nudgeGrid')}>{DIRECTIONS.map((item) => <button type="button" className="button secondary compact" key={item.value} aria-label={t(item.moveKey, { distance: nudgeMm })} onClick={() => onNudge(piece.id, item.value, nudgeMm)}>{t(item.labelKey)}</button>)}</div>
        <p className="fine-print">{t('placement.axesNote')}</p>
        <div className="field-grid three">{['X', 'Y', 'Z'].map((axis, index) => <label className="field-label" key={axis}>{t('placement.axis', { axis })}<PlacementNumberInput label={t('placement.axisLabel', { axis })} step={10} min={-9000} max={9000} value={piece.placement3D.positionMm[index]} onChange={(value) => updatePlacement('positionMm', index, value)}/></label>)}</div>
        <div className="field-grid three">{['X', 'Y', 'Z'].map((axis, index) => <label className="field-label" key={axis}>{t('placement.rotate', { axis })}<PlacementNumberInput label={t('placement.rotationLabel', { axis })} step={5} min={-360} max={360} value={piece.placement3D.rotationDeg[index]} onChange={(value) => updatePlacement('rotationDeg', index, value)}/></label>)}</div>
      </details>
      </details>
      <p className="fine-print placement-reset-note">{t('placement.resetNote')}</p>
    </section>

    <section className="piece-copy-controls" aria-label={t('placement.copyLabel')}>
      <h3>{t('placement.copyMirror')}</h3>
      <label className="field-label">{t('placement.copyType')}<select aria-label={t('placement.copyType')} value={copyKind} onChange={(event) => changeCopyKind(event.target.value as CopyKind)}><option value="duplicate">{t('placement.duplicate')}</option><option value="mirror-horizontal">{t('placement.mirrorLeftRight')}</option><option value="mirror-vertical">{t('placement.mirrorTopBottom')}</option></select></label>
      <label className="field-label">{t('placement.newCopy')}<select aria-label={t('placement.copyPlacementLabel')} value={copyOptions.placement} onChange={(event) => updateCopyOption('placement', event.target.value as CopyPlacementMode)}><option value="auto-body">{t('placement.alignAuto')}</option>{DIRECTIONS.map((item) => <option value={item.value} key={item.value}>{t(item.sourceKey)}</option>)}<option value="mirror-body">{t('placement.reflect')}</option>{copyKind === 'mirror-horizontal' && <option value="paired">{t('placement.centrePair')}</option>}<option value="same">{t('placement.samePosition')}</option></select></label>
      {copyOptions.placement === 'auto-body' && <p className="fine-print placement-choice-note">{t(copyKind === 'duplicate' ? 'placement.autoCopyNoteDuplicate' : 'placement.autoCopyNote')}</p>}
      {copyGapEnabled && <label className="field-label">{copyOptions.placement === 'paired' ? t('placement.centreGap') : t('placement.minGap')}<PlacementNumberInput label={t('placement.copyGapLabel')} min={0} max={1000} step={5} value={copyOptions.gapMm} onChange={(value) => updateCopyOption('gapMm', value)}/></label>}
      {copyOptions.placement === 'paired' && <p className="fine-print placement-choice-note">{t('placement.pairedNote')}</p>}
      {copyOptions.placement === 'mirror-body' && <p className="fine-print placement-choice-note">{t(Math.abs(piece.placement3D.positionMm[0]) < 0.1 ? 'placement.reflectNoteCentred' : 'placement.reflectNote')}</p>}
      {copyOptions.placement === 'same' && <p className="fine-print placement-choice-note">{t('placement.sameNote')}</p>}
      <details className="placement-details copy-table-details"><summary>{t('placement.copyTable')}</summary><div className="field-grid placement-gap-grid"><label className="field-label">{t('placement.tableDirection')}<select aria-label={t('placement.tableDirectionLabel')} value={copyOptions.tableDirection} onChange={(event) => updateCopyOption('tableDirection', event.target.value as TableCopyDirection)}><option value="right">{t('placement.rightOfSource')}</option><option value="left">{t('placement.leftOfSource')}</option><option value="above">{t('placement.aboveSource')}</option><option value="below">{t('placement.belowSource')}</option></select></label><label className="field-label">{t('placement.tableGap')}<PlacementNumberInput label={t('placement.tableGapLabel')} min={0} max={1000} step={5} value={copyOptions.tableGapMm} onChange={(value) => updateCopyOption('tableGapMm', value)}/></label></div><p className="fine-print">{t('placement.tableNote')}</p></details>
      <button type="button" className="button primary full" onClick={createCopy}><Plus size={14}/>{copyKind === 'duplicate' ? t('placement.duplicatePiece') : t('placement.createMirrored')}</button>
      <details className="placement-details shape-mirror-details"><summary>{t('placement.flip')}</summary><label className="toggle-row">{t('placement.realign')}<input type="checkbox" aria-label={t('placement.realign')} checked={realignAfterFlip} onChange={(event) => setRealignAfterFlip(event.target.checked)}/></label><div className="button-pair"><button type="button" className="button secondary compact" onClick={() => flipPiece('horizontal')}><ArrowRightLeft size={14}/>{t('placement.flipLeftRight')}</button><button type="button" className="button secondary compact" onClick={() => flipPiece('vertical')}><ArrowRightLeft size={14} style={{ transform: 'rotate(90deg)' }}/>{t('placement.flipTopBottom')}</button></div><p className="fine-print">{t(realignAfterFlip ? 'placement.flipNoteRealign' : 'placement.flipNoteKeep')}</p></details>
    </section>
  </div>;
}
