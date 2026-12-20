// UPDATED: current-shape static exports with truthful format capabilities and independent snapshots,
// and (NEW) an open motion recording as an animated GLB or an MP4 video.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { X, Download, FileCode2, Info } from 'lucide-react';
import type { ExportDensity, ExportFormat, ExportModelOptions, FabricPreset, MeshStats, TexturePlacement, TextureSize, ViewportShadingMode } from '../types/garment';
import { hasPrint } from '../fabric/prints';
import { getPrintTile } from '../fabric/printImages';
import { buildExportSceneGroup, buildMotionExportScene, computeGroupStats, disposeExportSceneGroup, exportGroupToFBXAscii, exportGroupToGLB, motionExportTimes, triggerBrowserDownload } from '../export/modelExporter';
import type { MotionExportSource } from '../export/modelExporter';
import type { ClothSimulationState } from '../physics/clothMesh';
import type { MotionId } from '../motion/motion';
import { t } from '../i18n/index';
import type { MessageKey, Text } from '../i18n/index';

interface DownloadModelModalProps {
  isOpen: boolean;
  onClose: () => void;
  templateName: string;
  templateId: string;
  fabric: FabricPreset;
  shadingMode: ViewportShadingMode;
  baseStats: MeshStats;
  getExportSources: (keepMotion?: boolean) => { garmentMeshes: THREE.Mesh[]; mannequinGroup: THREE.Group | null; meshStats: MeshStats; simState: ClothSimulationState | null };
  getMotionExport: () => MotionExportSource | null;
  renderMotionVideo: (width: number, height: number, onProgress?: (fraction: number) => void) => Promise<Uint8Array>;
  onExportPatternJson: () => void;
  onNotify: (message: Text) => void;
}

type ExportContent = 'drape' | 'motion' | 'video';
const VIDEO_SIZES = { '720p': [1280, 720], '1080p': [1920, 1080] } as const;
type VideoSize = keyof typeof VIDEO_SIZES;
/** NEW (i18n, M2/M3): a recorded motion as a sentence names it; the clip keeps its English label for the file name. */
const MOTION_OBJECTS: Record<MotionId, MessageKey> = { walk: 'download.walk' };
/** NEW (i18n, M2/M3): a failure the dialog raises itself keeps the function that writes its words (App's CatalogError). */
class CatalogError extends Error {
  readonly text: () => string;
  constructor(text: () => string) { super(text()); this.text = text; }
}

export const DownloadModelModal: React.FC<DownloadModelModalProps> = ({ isOpen, onClose, templateName, templateId, fabric, shadingMode, baseStats, getExportSources, getMotionExport, renderMotionVideo, onExportPatternJson, onNotify }) => {
  const [options, setOptions] = useState<ExportModelOptions>({ type: 'Static', density: 'Low Poly', format: 'GLB', solidify: false, includeMannequin: false, includeMaxDistance: false, includeTextures: true, texturePlacement: 'In model', textureSize: 1024 });
  const [isExporting, setIsExporting] = useState(false), [bodyTriangles, setBodyTriangles] = useState(0);
  // NEW: what the dialog exports. A recorded motion can be exported while it is open in playback.
  const [content, setContent] = useState<ExportContent>('drape'), [videoSize, setVideoSize] = useState<VideoSize>('1080p'), [progress, setProgress] = useState<number | null>(null);
  const [motion, setMotion] = useState<{ id: MotionId; label: string; frames: number; seconds: number; vertices: number } | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onClose, getExportSources, getMotionExport, isExporting }); callbacks.current = { onClose, getExportSources, getMotionExport, isExporting };
  useEffect(() => {
    if (!isOpen) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const source = callbacks.current.getExportSources(true);
    setBodyTriangles(source.mannequinGroup ? computeGroupStats(source.mannequinGroup).triangles : 0);
    const recorded = callbacks.current.getMotionExport();
    const frames = recorded ? motionExportTimes(recorded.clip).length : 0;
    setMotion(recorded ? { id: recorded.clip.id, label: recorded.clip.label, frames, seconds: (frames - 1) / 30, vertices: recorded.recording.vertexCount } : null);
    setContent(recorded ? 'motion' : 'drape'); setProgress(null);
    if (recorded) setOptions((previous) => ({ ...previous, includeMannequin: true }));
    dialogRef.current?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !callbacks.current.isExporting) { event.preventDefault(); callbacks.current.onClose(); }
      if (event.key !== 'Tab' || !dialogRef.current) return;
      const controls = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex="0"]'));
      const first = controls[0], last = controls.at(-1);
      if (!first || !last) { event.preventDefault(); return; }
      if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', keydown);
    return () => { window.removeEventListener('keydown', keydown); previousFocus?.focus(); };
  }, [isOpen]);
  const estimatedTriangles = useMemo(() => {
    const density = options.density === 'Low Poly' ? 1 : options.density === 'Medium Poly' ? 4 : 16;
    return baseStats.triangles * density * (options.solidify ? 2 : 1) + (options.includeMannequin ? bodyTriangles : 0);
  }, [baseStats.triangles, options.density, options.solidify, options.includeMannequin, bodyTriangles]);
  const slug = templateName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || templateId || 'dresser';
  const density = options.density === 'Low Poly' ? 'current' : options.density === 'Medium Poly' ? 'subdiv-1' : 'subdiv-2';
  const motionSlug = (motion?.label ?? 'motion').toLowerCase().replace(/[^a-z0-9]+/g, '-');
  const filename = content === 'motion' ? `${slug}_${motionSlug}.glb` : content === 'video' ? `${slug}_${motionSlug}_${videoSize}.mp4` : `${slug}_static_${density}.${options.format.toLowerCase()}`;
  const motionMegabytes = motion ? Math.max(1, Math.round(motion.frames * motion.vertices * 24 / 1e6)) : 0;
  // NEW (i18n, M2/M3): the recorded motion as a sentence names it, in the page's language.
  const motionName = (): string => motion ? t(MOTION_OBJECTS[motion.id]) : t('download.motion');
  const handleDownload = async () => {
    setIsExporting(true);
    let snapshot: THREE.Group | null = null;
    try {
      if (content === 'video') {
        const [width, height] = VIDEO_SIZES[videoSize];
        setProgress(0);
        triggerBrowserDownload(await renderMotionVideo(width, height, setProgress) as Uint8Array<ArrayBuffer>, filename, 'video/mp4');
        onNotify(() => t('download.exportedVideo', { file: filename, seconds: motion?.seconds.toFixed(1) ?? '', width, height }));
        onClose(); return;
      }
      // NEW (prints): the print tile at the export size, your own image included.
      const printTile = options.includeTextures && shadingMode === 'fabric' && hasPrint(fabric.print) ? (await getPrintTile(fabric.print, options.textureSize)).canvas : null;
      if (content === 'motion') {
        const source = getMotionExport();
        if (!source) throw new CatalogError(() => t('download.recordingClosed'));
        const result = buildMotionExportScene(source, fabric, shadingMode, { ...options, format: 'GLB', density: 'Low Poly', solidify: false }, printTile);
        snapshot = result.group;
        const sidecar = result.separateTextureCanvas ? await new Promise<Blob>((resolve, reject) => result.separateTextureCanvas?.toBlob((blob) => blob ? resolve(blob) : reject(new CatalogError(() => t('download.textureFailed'))), 'image/png')) : null;
        triggerBrowserDownload(await exportGroupToGLB(result.group, result.animations), filename, 'model/gltf-binary');
        if (sidecar) triggerBrowserDownload(sidecar, `${slug}_fabric_${options.textureSize}.png`, 'image/png');
        onNotify(() => t('download.exportedMotion', { file: filename, seconds: motion?.seconds.toFixed(1) ?? '', motion: motionName(), count: motion?.frames ?? 0 }));
        onClose(); return;
      }
      const sources = getExportSources();
      const result = buildExportSceneGroup(sources.garmentMeshes, sources.mannequinGroup, fabric, shadingMode, options, sources.simState, printTile);
      snapshot = result.group;
      // NEW: prepare the optional sidecar before triggering either download.
      const sidecar = result.separateTextureCanvas ? await new Promise<Blob>((resolve, reject) => result.separateTextureCanvas?.toBlob((blob) => blob ? resolve(blob) : reject(new CatalogError(() => t('download.textureFailed'))), 'image/png')) : null;
      if (options.format === 'GLB') triggerBrowserDownload(await exportGroupToGLB(result.group), filename, 'model/gltf-binary');
      else triggerBrowserDownload(exportGroupToFBXAscii(result.group, templateName), filename, 'application/octet-stream');
      if (sidecar) triggerBrowserDownload(sidecar, `${slug}_fabric_${options.textureSize}.png`, 'image/png');
      const triangles = result.stats.triangles;
      onNotify(() => t(sidecar ? 'download.exportedModelPng' : 'download.exportedModel', { file: filename, count: triangles, triangles: triangles.toLocaleString() }));
      onClose();
    } catch (failure: unknown) { onNotify(() => t('download.failed', { reason: failure instanceof CatalogError ? failure.text() : failure instanceof Error ? failure.message : t('download.unknownError') })); }
    finally { if (snapshot) disposeExportSceneGroup(snapshot); setIsExporting(false); setProgress(null); }
  };
  if (!isOpen) return null;
  return <div className="dialog-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget && !isExporting) onClose(); }}>
    <div className="confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="export-title" tabIndex={-1} ref={dialogRef} style={{ width: 540, maxWidth: '100%', maxHeight: '90dvh', overflowY: 'auto', textAlign: 'left' }}>
      <div className="panel-heading"><h2 id="export-title">{t('download.title')}</h2><button className="icon-button" onClick={onClose} disabled={isExporting} aria-label={t('download.close')}><X size={18}/></button></div>
      <p className="panel-intro">{content === 'drape' ? t('download.introDrape', { name: templateName }) : content === 'motion' ? t('download.introMotion', { name: templateName, motion: motionName() }) : t('download.introVideo', { name: templateName, motion: motionName() })}</p>
      <fieldset disabled={isExporting} style={{ border: 0, padding: 0, margin: 0 }}>
        <label className="field-label">{t('download.what')}<select aria-label={t('download.what')} value={content} onChange={(event) => setContent(event.target.value as ExportContent)}>
          <option value="drape">{t('download.optionDrape')}</option>
          <option value="motion" disabled={!motion}>{motion ? t('download.optionMotion', { motion: motionName() }) : t('download.optionMotionNone')}</option>
          <option value="video" disabled={!motion}>{motion ? t('download.optionVideo', { motion: motionName() }) : t('download.optionVideoNone')}</option>
        </select></label>
        {content === 'video' ? <div className="panel-section"><h3>{t('download.video')}</h3>
          <label className="field-label">{t('download.size')}<select aria-label={t('download.videoSize')} value={videoSize} onChange={(event) => setVideoSize(event.target.value as VideoSize)}><option value="720p">1280 × 720</option><option value="1080p">1920 × 1080</option></select></label>
          <p className="fine-print">{t('download.videoNote')}</p>
        </div> : <>
        <div className="field-grid">
          <label className="field-label">{t('download.format')}<select aria-label={t('download.formatLabel')} disabled={content === 'motion'} value={content === 'motion' ? 'GLB' : options.format} onChange={(event) => { const format = event.target.value as ExportFormat; setOptions((previous) => ({ ...previous, format, texturePlacement: format === 'FBX' ? 'Separate' : previous.texturePlacement })); }}><option value="GLB">{t('download.formatGlb')}</option><option value="FBX">{t('download.formatFbx')}</option></select></label>
          <label className="field-label">{t('download.density')}<select aria-label={t('download.densityLabel')} disabled={content === 'motion'} value={content === 'motion' ? 'Low Poly' : options.density} onChange={(event) => setOptions((previous) => ({ ...previous, density: event.target.value as ExportDensity }))}><option value="Low Poly">{t('download.densityLow')}</option><option value="Medium Poly">{t('download.densityMedium')}</option><option value="High Poly">{t('download.densityHigh')}</option></select></label>
        </div>
        <div className="panel-section"><h3>{t('download.geometry')}</h3>
          <label className="toggle-row">{t('download.includeMannequin')}<input type="checkbox" checked={options.includeMannequin} onChange={(event) => setOptions((previous) => ({ ...previous, includeMannequin: event.target.checked }))}/></label>
          <label className="toggle-row">{t('download.thickness')}<input type="checkbox" disabled={content === 'motion'} checked={content !== 'motion' && options.solidify} onChange={(event) => setOptions((previous) => ({ ...previous, solidify: event.target.checked }))}/></label>
          <p className="fine-print">{content === 'motion' ? t('download.geometryNoteMotion') : t('download.geometryNote')}</p>
        </div>
        <div className="panel-section"><h3>{t('download.texture')}</h3>
          <label className="toggle-row">{hasPrint(fabric.print) ? t('download.includePrint') : t('download.includeTexture')}<input type="checkbox" checked={options.includeTextures} onChange={(event) => setOptions((previous) => ({ ...previous, includeTextures: event.target.checked }))}/></label>
          <div className="field-grid">
            <label className="field-label">{t('download.delivery')}<select aria-label={t('download.deliveryLabel')} disabled={!options.includeTextures || options.format === 'FBX'} value={options.texturePlacement} onChange={(event) => setOptions((previous) => ({ ...previous, texturePlacement: event.target.value as TexturePlacement }))}><option value="In model">{t('download.embedded')}</option><option value="Separate">{t('download.separate')}</option></select></label>
            <label className="field-label">{t('download.textureSize')}<select aria-label={t('download.textureSize')} disabled={!options.includeTextures} value={options.textureSize} onChange={(event) => setOptions((previous) => ({ ...previous, textureSize: Number(event.target.value) as TextureSize }))}><option value={512}>512 px</option><option value={1024}>1024 px</option><option value={2048}>2048 px</option></select></label>
          </div>
          {options.format === 'FBX' && <p className="fine-print">{t('download.fbxNote')}</p>}
          {(options.format === 'GLB' || content === 'motion') && options.includeTextures && options.texturePlacement === 'Separate' && <p className="fine-print">{t('download.separateNote')}</p>}
        </div>
        </>}
      </fieldset>
      <p className="info-note"><Info size={15}/>{content === 'drape' ? t('download.infoDrape')
        : content === 'motion' ? t('download.infoMotion')
        : t('download.infoVideo')}</p>
      <div style={{ border: '1px solid var(--line)', padding: 12, borderRadius: 7, marginBottom: 15, overflowWrap: 'anywhere' }}><strong>{filename}</strong><p className="fine-print" style={{ marginBottom: 0 }}>{content === 'drape' ? t(options.solidify ? 'download.trianglesAtLeast' : 'download.trianglesAbout', { count: estimatedTriangles, triangles: estimatedTriangles.toLocaleString(), body: options.includeMannequin ? t('download.bodyIncluded') : t('download.clothOnly') })
        : content === 'motion' ? t('download.motionSummary', { seconds: motion?.seconds.toFixed(1) ?? '', count: motion?.frames ?? 0, megabytes: motionMegabytes, body: options.includeMannequin ? t('download.movingBody') : t('download.clothOnly') })
        : t('download.videoSummary', { seconds: motion?.seconds.toFixed(1) ?? '', count: motion?.frames ?? 0, size: VIDEO_SIZES[videoSize].join(' × ') })}</p></div>
      <div className="button-pair"><button className="button primary" onClick={() => { void handleDownload(); }} disabled={isExporting}><Download size={15}/>{isExporting ? (progress === null ? t('download.preparing') : t('download.rendering', { percent: Math.round(progress * 100) })) : content === 'video' ? t('download.downloadVideo') : t('download.downloadModel')}</button><button className="button secondary" onClick={onExportPatternJson} disabled={isExporting}><FileCode2 size={15}/>{t('download.saveJson')}</button></div>
    </div>
  </div>;
};
