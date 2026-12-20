// UPDATED: inspect actual cloth geometry and pattern dimensions; no disconnected rig controls.
import React from 'react';
import { Info, Download, X } from 'lucide-react';
import type { MeshStats, PatternPiece } from '../types/garment';
import { computePolygonMetrics } from '../physics/clothMesh';
import { getPatternOutlines } from '../project/seamAllowance';
// NEW (i18n, M2): the inspector's words in the page's language (inspector.*); numbers keep their formatting, names stay as stored.
import { t } from '../i18n/index';
import type { MessageKey } from '../i18n/index';

interface ModelInspectorPanelProps {
  isOpen: boolean;
  onClose: () => void;
  templateName: string;
  pieces: PatternPiece[];
  selectedPieceId: string | null;
  onSelectPiece: (id: string) => void;
  stats: MeshStats;
  onOpenDownloadModal: () => void;
}

export const ModelInspectorPanel: React.FC<ModelInspectorPanelProps> = ({ isOpen, onClose, templateName, pieces, selectedPieceId, onSelectPiece, stats, onOpenDownloadModal }) => {
  if (!isOpen) return null;
  const selectedPiece = pieces.find((piece) => piece.id === selectedPieceId);
  // NEW: separate source cutting geometry from the finished surface used for draping.
  const outlines = selectedPiece ? getPatternOutlines(selectedPiece) : null;
  const cutMetrics = outlines ? computePolygonMetrics(outlines.cut) : null;
  const metrics = outlines ? computePolygonMetrics(outlines.stitch) : null;
  const values: Array<[MessageKey, string]> = [
    ['inspector.meshes', stats.objects.toLocaleString()],
    ['inspector.vertices', stats.vertices.toLocaleString()],
    ['inspector.triangles', stats.triangles.toLocaleString()],
    ['inspector.edges', stats.edges.toLocaleString()],
    ['inspector.area', `${(stats.areaMm2 / 1e6).toFixed(3)} m²`],
    ['inspector.length', `${Math.round(stats.perimeterMm).toLocaleString()} mm`],
  ];
  // NEW (i18n, M2): the selected piece's seam allowance, one sentence per mode (an unset mode reads as before).
  const allowance = (piece: PatternPiece) => piece.seamAllowanceMode === 'none' ? t('inspector.allowanceNone')
    : t(piece.seamAllowanceMode === 'outside' ? 'inspector.allowanceOutside' : piece.seamAllowanceMode === 'inside' ? 'inspector.allowanceInside' : 'inspector.allowanceUnset', { mm: piece.seamAllowanceMm });
  return <aside className="workspace-panel" aria-label={t('inspector.title')} style={{ borderRight: 0, borderLeft: '1px solid var(--line)', zIndex: 30, right: 0, left: 'auto' }}>
    <button className="panel-close icon-button" title={t('inspector.close')} onClick={onClose}><X size={16}/></button>
    <div className="panel-scroll">
      <div className="panel-heading"><h2>{t('inspector.title')}</h2></div>
      <p className="panel-intro">{t('inspector.intro', { name: templateName })}</p>
      <div className="piece-list">{pieces.map((piece, index) => <button key={piece.id} className={`piece-row ${piece.id === selectedPieceId ? 'selected' : ''}`} onClick={() => onSelectPiece(piece.id)}><span className="piece-number">{String(index + 1).padStart(2, '0')}</span><span><strong>{piece.name}</strong><small>{t(piece.side === 'back' ? 'inspector.backPoints' : 'inspector.frontPoints', { count: piece.points.length })}</small></span></button>)}</div>
      <div className="panel-section"><h3>{t('inspector.garment')}</h3><dl style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '10px 12px', margin: 0 }}>{values.map(([key, value]) => <React.Fragment key={key}><dt style={{ color: 'var(--muted)' }}>{t(key)}</dt><dd style={{ margin: 0, fontVariantNumeric: 'tabular-nums', textAlign: 'right' }}>{value}</dd></React.Fragment>)}</dl></div>
      {selectedPiece && metrics && cutMetrics && <div className="panel-section"><h3>{selectedPiece.name}</h3><p className="fine-print">{t('inspector.cutSize', { width: cutMetrics.widthMm.toFixed(1), height: cutMetrics.heightMm.toFixed(1) })}<br/>{t('inspector.stitchSize', { width: metrics.widthMm.toFixed(1), height: metrics.heightMm.toFixed(1) })}<br/>{t('inspector.finishedArea', { area: (metrics.areaMm2 / 1e6).toFixed(3) })}<br/>{allowance(selectedPiece)}</p><p className="fine-print">{t('inspector.finishedNote')}</p></div>}
      <p className="info-note"><Info size={15}/>{t('inspector.exportNote')}</p>
      <button className="button primary full" onClick={onOpenDownloadModal}><Download size={15}/>{t('inspector.export')}</button>
    </div>
  </aside>;
};
