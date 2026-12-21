// NEW: Review-first, local pattern import with PDF pages, scale calibration, vector selection and tracing.
import { useEffect, useRef, useState } from 'react';
import './PatternImportModal.css';
import type { ChangeEvent, PointerEvent } from 'react';
import { X, Upload, FileText, AlertTriangle, Check, Plus, Ruler, Undo2, PenTool, ZoomIn, ZoomOut, LoaderCircle } from 'lucide-react';
import type { BodyMeasurements, Point2D } from '../types/garment';
import { BODY_CONTROL_RANGES } from '../types/mannequin';
import { formatBodyLength, measurementUnit, type MeasurementSystem } from '../data/measurementUnits';
import { bounds, cleanOutline, contourToPiece, isSimplePolygon, nestContours, NESTING_SKIPPED_NOTE, signedArea } from '../import/geometry';
import type { ContourNestingMap } from '../import/geometry';
import { parseMeasurements, parseNativePattern } from '../import/native';
import { parseSvg } from '../import/svg';
import { allowDownload, DownloadDeclined } from '../limits/downloads';
import type { PdfImportSession } from '../import/pdf';
import type { ContourNesting, ImportContour, ImportPreview, PatternImportResult } from '../import/types';
import { MAX_FILE_BYTES, MAX_XML_BYTES, MAX_POINTS_PER_CONTOUR } from '../import/types';
import { t, textOf } from '../i18n/index';
import type { Text } from '../i18n/index';

export interface PatternImportModalProps {
  isOpen: boolean;
  measurementSystem?: MeasurementSystem;
  onClose: () => void;
  onImport: (result: PatternImportResult, mode: ImportMode) => void;
  onMeasurements?: (values: Partial<BodyMeasurements>) => void;
  /** NEW (multi-pattern): where the pieces go when the dialog opens ("Import pattern as new…" opens it with 'new'). */
  initialMode?: ImportMode;
}
/** UPDATED (multi-pattern): into the open pattern, replacing its pieces, or as a new pattern in its own tab. */
export type ImportMode = 'append' | 'replace' | 'new';
const ACCEPT='.pdf,.svg,.val,.sm2d,.vit,.smis,.vst,.smms';
const isMeasurement=(name:string)=>/\.(vit|smis|vst|smms)$/i.test(name);
// NEW (i18n, M2/M3): a refusal the dialog raises itself keeps the function that writes its words (App's CatalogError), so
// it reads in the page's language of the moment; a declined download is written again; an import module's message stays
// as written (M4).
class CatalogError extends Error {
  readonly text:()=>string;
  constructor(text:()=>string){super(text());this.text=text;}
}
const errorText=(error:unknown):Text=>error instanceof CatalogError?error.text:error instanceof DownloadDeclined?()=>new DownloadDeclined(error.group).message
  :error instanceof Error?error.message:()=>t('importer.unreadable');
/** NEW (i18n, M2/M3): previews recalculated with companion measurements, whose note the dialog writes in the page's language. */
const recalculated=new WeakSet<ImportPreview>();
// NEW (holes): native drafts list explicit pieces that may overlap in draft space, so only drawings
// (SVG, PDF and traces) are nested by geometry.
// ONLINE (bound 3): nesting is bounded work, done once per preview and kept, not again on every render.
const nestingCache=new WeakMap<ImportPreview,ContourNestingMap>();
const nestingOf=(preview:ImportPreview|null):ContourNestingMap=>{
  if(!preview||(preview.format!=='svg'&&preview.format!=='pdf'))return new Map<string,ContourNesting>();
  let nesting=nestingCache.get(preview);
  if(!nesting){nesting=nestContours(preview.contours);nestingCache.set(preview,nesting);}
  return nesting;
};

export function PatternImportModal({isOpen,onClose,onImport,onMeasurements,measurementSystem='metric',initialMode='append'}:PatternImportModalProps) {
  const [preview,setPreview]=useState<ImportPreview|null>(null);
  const [measurementPreview,setMeasurementPreview]=useState<ImportPreview|null>(null);
  const [selected,setSelected]=useState<Set<string>>(new Set());
  const [sideById,setSideById]=useState<Record<string,'front'|'back'>>({});
  const [names,setNames]=useState<Record<string,string>>({});
  const [scale,setScale]=useState(1);
  const [mode,setMode]=useState<ImportMode>(initialMode);
  useEffect(()=>{if(isOpen)setMode(initialMode);},[isOpen,initialMode]);
  const [pinTop,setPinTop]=useState(true);
  // NEW (holes): outlines inside a piece go with that piece by default; each can be imported on its own instead.
  const [keepNested,setKeepNested]=useState(true);
  const [roleById,setRoleById]=useState<Record<string,'hole'|'piece'>>({});
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<Text>('');
  const [trace,setTrace]=useState<Point2D[]>([]);
  const [interaction,setInteraction]=useState<'select'|'trace'|'calibrate'>('select');
  const [calibration,setCalibration]=useState<Point2D[]>([]);
  const [knownLength,setKnownLength]=useState(100);
  const [zoom,setZoom]=useState(1);
  const [referenceOpacity,setReferenceOpacity]=useState(0.85);
  const inputRef=useRef<HTMLInputElement>(null);
  const measurementsInputRef=useRef<HTMLInputElement>(null);
  const dialogRef=useRef<HTMLDivElement>(null);
  const svgRef=useRef<SVGSVGElement>(null);
  const sessionRef=useRef<PdfImportSession|null>(null);
  const variablesRef=useRef<Record<string,number>>({});
  const nativeRef=useRef<{text:string;name:string}|null>(null);
  const generation=useRef(0);
  const originalFocus=useRef<HTMLElement|null>(null);
  const closeRef=useRef(onClose);closeRef.current=onClose;

  const discardSession=()=>{
    const session=sessionRef.current;sessionRef.current=null;
    if(session)void session.destroy().catch(()=>undefined);
  };
  const adoptPreview=(next:ImportPreview)=>{
    const nested=nestingOf(next);
    setPreview(next);setSelected(new Set(next.contours.filter(c=>c.recommended||nested.get(c.id)?.kind==='hole').map(c=>c.id)));setRoleById({});
    setTrace([]);setCalibration([]);setInteraction('select');setZoom(1);setScale(1);setNames({});setSideById({});
  };

  useEffect(()=>{
    if(!isOpen){
      generation.current++;discardSession();setPreview(null);setMeasurementPreview(null);setBusy(false);setError('');
      variablesRef.current={};nativeRef.current=null;return;
    }
    originalFocus.current=document.activeElement instanceof HTMLElement?document.activeElement:null;
    const timer=window.setTimeout(()=>dialogRef.current?.focus(),0);
    const key=(event:KeyboardEvent)=>{
      if(event.key==='Escape'){event.preventDefault();closeRef.current();}
      if(event.key==='Tab'&&dialogRef.current){
        const targets=Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex="0"]'));
        const first=targets[0],last=targets.at(-1);
        if(event.shiftKey&&(document.activeElement===first||document.activeElement===dialogRef.current)){event.preventDefault();last?.focus();}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
      }
    };
    window.addEventListener('keydown',key);
    return ()=>{window.clearTimeout(timer);window.removeEventListener('keydown',key);originalFocus.current?.focus();};
  },[isOpen]);
  useEffect(()=>()=>{generation.current++;discardSession();},[]);

  async function handleFiles(files:File[]){
    if(!files.length)return;
    const ticket=++generation.current;
    setBusy(true);setError('');
    try{
      if(files.some(f=>f.size>MAX_FILE_BYTES))throw new CatalogError(()=>t('importer.fileTooLarge'));
      if(files.some(f=>!f.name.toLowerCase().endsWith('.pdf')&&f.size>MAX_XML_BYTES))throw new CatalogError(()=>t('importer.xmlTooLarge'));
      const patterns=files.filter(f=>!isMeasurement(f.name));
      if(patterns.length>1)throw new CatalogError(()=>t('importer.onePattern'));
      let measured:ImportPreview|null=null;
      for(const file of files.filter(f=>isMeasurement(f.name))){
        measured=parseMeasurements(await file.text(),file.name);
        variablesRef.current={...variablesRef.current,...measured.nativeVariables};
      }
      if(ticket!==generation.current)return;
      if(measured)setMeasurementPreview(measured);
      const file=patterns[0];
      if(!file){
        if(nativeRef.current){
          const next=parseNativePattern(nativeRef.current.text,nativeRef.current.name,variablesRef.current);
          recalculated.add(next);adoptPreview(next);
        }else if(measured)adoptPreview(measured);
        return;
      }
      discardSession();nativeRef.current=null;
      const ext=file.name.split('.').at(-1)?.toLowerCase();
      if(ext==='pdf'){
        // ONLINE (Stage 5): the PDF reader is a download of its own; in Saver it waits for the visitor's word.
        if(!(await allowDownload('pdf')))throw new DownloadDeclined('pdf');
        const {openPdf,previewPdfPage}=await import('../import/pdf');
        const session=await openPdf(file);
        if(ticket!==generation.current){await session.destroy();return;}
        sessionRef.current=session;
        const next=await previewPdfPage(session,1);
        if(ticket===generation.current)adoptPreview(next);
      }else if(ext==='svg'){
        const text=await file.text();if(ticket===generation.current)adoptPreview(parseSvg(text,file.name));
      }
      else if(ext==='val'||ext==='sm2d'){
        const text=await file.text();if(ticket!==generation.current)return;nativeRef.current={text,name:file.name};
        adoptPreview(parseNativePattern(text,file.name,variablesRef.current));
      }else throw new CatalogError(()=>t('importer.unsupported'));
    }catch(caught){if(ticket===generation.current)setError(()=>errorText(caught));}
    finally{if(ticket===generation.current)setBusy(false);}
  }
  const fileChanged=(event:ChangeEvent<HTMLInputElement>)=>{void handleFiles(Array.from(event.target.files??[]));event.target.value='';};
  async function choosePage(page:number){
    if(!sessionRef.current)return;
    const ticket=++generation.current;setBusy(true);setError('');
    try{
      const {previewPdfPage}=await import('../import/pdf');
      const next=await previewPdfPage(sessionRef.current,page);
      if(ticket===generation.current)adoptPreview(next);
    }catch(caught){if(ticket===generation.current)setError(()=>errorText(caught));}
    finally{if(ticket===generation.current)setBusy(false);}
  }
  const toggle=(id:string)=>setSelected(previous=>{const next=new Set(previous);if(next.has(id))next.delete(id);else next.add(id);return next;});
  const selectedContours=preview?.contours.filter(c=>selected.has(c.id))??[];
  // NEW (holes): recomputed when a trace adds an outline. Each selected inner outline joins the
  // innermost selected piece that contains it; one without a selected owner is left out.
  const nesting=nestingOf(preview);
  const roleOf=(c:ImportContour):'hole'|'piece'=>nesting.get(c.id)?.kind!=='hole'?'piece':roleById[c.id]??(keepNested?'hole':'piece');
  const pieceContours=selectedContours.filter(c=>roleOf(c)==='piece');
  const ownerOf=(c:ImportContour)=>nesting.get(c.id)?.parentIds.find(id=>pieceContours.some(piece=>piece.id===id));
  const holesOf=(piece:ImportContour)=>selectedContours.filter(c=>roleOf(c)==='hole'&&ownerOf(c)===piece.id);
  const nameOf=(id:string)=>{const c=preview?.contours.find(item=>item.id===id);return c?names[c.id]?.trim()||c.name:id;};
  const hasNested=[...nesting.values()].some(n=>n.kind==='hole');
  const allPoints=preview?.contours.flatMap(c=>c.points)??[];
  const outlineBounds=bounds(allPoints);
  const pageBounds=preview?.format==='pdf'?{minX:0,minY:0,width:preview.widthMm,height:preview.heightMm}:outlineBounds;
  const margin=preview?.format==='pdf'?0:Math.max(pageBounds.width,pageBounds.height)*0.035;
  const vb={x:pageBounds.minX-margin,y:pageBounds.minY-margin,w:Math.max(1,pageBounds.width+margin*2),h:Math.max(1,pageBounds.height+margin*2)};
  const stroke=Math.max(vb.w,vb.h)/650;

  function pointFromEvent(event:PointerEvent<SVGSVGElement>):Point2D|null {
    const svg=svgRef.current,matrix=svg?.getScreenCTM();if(!svg||!matrix)return null;
    const point=svg.createSVGPoint();point.x=event.clientX;point.y=event.clientY;
    const transformed=point.matrixTransform(matrix.inverse());return {x:transformed.x,y:transformed.y};
  }
  function previewClicked(event:PointerEvent<SVGSVGElement>){
    if(interaction==='select'||busy)return;
    const point=pointFromEvent(event);if(!point)return;
    if(interaction==='trace'){
      if(trace.length>=MAX_POINTS_PER_CONTOUR){setError(()=>()=>t('importer.traceLimit',{max:MAX_POINTS_PER_CONTOUR}));return;}
      setTrace(previous=>[...previous,point]);
    }else setCalibration(previous=>previous.length>=2?[point]:[...previous,point]);
  }
  function finishTrace(){
    if(!preview)return;
    const points=cleanOutline(trace);
    if(points.length<3||Math.abs(signedArea(points))<4){setError(()=>()=>t('importer.traceTooSmall'));return;}
    if(!isSimplePolygon(points)){setError(()=>()=>t('importer.traceCrosses'));return;}
    const id=`trace-${Date.now()}`;
    const contour:ImportContour={id,name:`Traced piece ${preview.contours.filter(c=>c.id.startsWith('trace-')).length+1}`,points,recommended:true,sourcePage:preview.pageNumber};
    // NEW (i18n, M2/M3): a traced outline edits the same draft, so a recalculation note stays with it.
    const next={...preview,contours:[...preview.contours,contour]};if(recalculated.has(preview))recalculated.add(next);
    setPreview(next);setSelected(prev=>new Set([...prev,id]));
    setTrace([]);setInteraction('select');setError('');
  }
  const measuredLength=calibration.length===2?Math.hypot(calibration[1].x-calibration[0].x,calibration[1].y-calibration[0].y):0;
  function applyCalibration(){
    const next=knownLength/measuredLength;
    if(!(next>0&&next<=100)){setError(()=>()=>t('importer.calibrationInvalid'));return;}
    setScale(Number(next.toFixed(6)));setInteraction('select');setError('');
  }
  function acceptImport(){
    if(!preview)return;
    try{
      if(!pieceContours.length)throw new CatalogError(()=>t('importer.selectOutline'));
      if(pieceContours.length>40)throw new CatalogError(()=>t('importer.tooManyPieces'));
      const pieces=pieceContours.map((c,index)=>contourToPiece({...c,name:names[c.id]?.trim()||c.name},index,scale,sideById[c.id]??'front',pinTop,holesOf(c)));
      // NEW: the workspace closes only after accepting the import, preserving failed previews/traces.
      onImport({pieces,warnings:preview.warnings,sourceName:preview.sourceName},mode);
    }catch(caught){setError(()=>errorText(caught));}
  }
  function applyMeasurements(){
    const measured=measurementPreview??(preview?.format==='measurements'?preview:null);
    if(!measured?.measurementValues||!onMeasurements)return;
    onMeasurements(measured.measurementValues);
    if(preview?.format==='measurements')onClose();
  }
  const measurementValues=(measurementPreview??(preview?.format==='measurements'?preview:null))?.measurementValues;
  const hasMeasurements=measurementValues&&Object.keys(measurementValues).length>0;
  if(!isOpen)return null;

  return <div className="pi-backdrop fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/45 p-3 sm:p-6" onPointerDown={e=>{if(e.target===e.currentTarget&&!busy)onClose();}}>
    <div ref={dialogRef} data-testid="pattern-import-modal" role="dialog" aria-modal="true" aria-labelledby="pattern-import-title" tabIndex={-1}
      className="pi-dialog flex h-[min(90vh,900px)] w-full max-w-[1320px] flex-col overflow-hidden rounded-2xl bg-white shadow-2xl outline-none">
      <header className="pi-header flex items-start justify-between border-b border-slate-200 px-5 py-4 shrink-0">
        <div><h2 id="pattern-import-title" className="text-lg font-semibold text-slate-900">{t('importer.title')}</h2>
          <p className="mt-1 text-xs text-slate-500">{t('importer.intro')}</p></div>
        <button type="button" onClick={onClose} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label={t('importer.close')}><X size={20}/></button>
      </header>
      <input ref={inputRef} type="file" accept={ACCEPT} multiple onChange={fileChanged} className="hidden" aria-label={t('importer.filesLabel')}/>
      <input ref={measurementsInputRef} type="file" accept=".vit,.smis,.vst,.smms" multiple onChange={fileChanged} className="hidden" aria-label={t('importer.measurementFilesLabel')}/>
      <div className="pi-toolbar flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3 shrink-0">
        <button type="button" disabled={busy} onClick={()=>inputRef.current?.click()} className="flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"><Upload size={15}/> {t('importer.chooseFiles')}</button>
        <button type="button" disabled={busy} onClick={()=>measurementsInputRef.current?.click()} className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-50"><Plus size={14}/> {t('importer.addMeasurements')}</button>
        <span className="text-[11px] text-slate-500">PDF · SVG · VAL · SM2D · VIT · SMIS · VST · SMMS</span>
        {busy&&<span role="status" className="ml-auto flex items-center gap-2 text-xs text-emerald-700"><LoaderCircle className="animate-spin" size={15}/> {t('importer.reading')}</span>}
      </div>
      {error&&<div role="alert" className="pi-error flex items-start gap-2 border-b border-red-200 bg-red-50 px-5 py-3 text-xs text-red-800"><AlertTriangle size={15} className="mt-0.5 shrink-0"/>{textOf(error)}</div>}
      {!preview?<div className="pi-empty flex min-h-0 flex-1 items-center justify-center p-8" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();void handleFiles(Array.from(e.dataTransfer.files));}}>
        <button type="button" onClick={()=>inputRef.current?.click()} disabled={busy} className="pi-dropzone flex max-w-xl flex-col items-center rounded-2xl border-2 border-dashed border-emerald-200 bg-emerald-50/40 px-10 py-14 text-center hover:bg-emerald-50">
          <FileText size={42} className="mb-4 text-emerald-600"/><strong className="text-base text-slate-800">{t('importer.dropTitle')}</strong>
          <span className="mt-3 text-sm leading-6 text-slate-600">{t('importer.dropText')}</span>
          <span className="mt-4 text-xs text-slate-500">{t('importer.dropLimits')}</span>
        </button>
      </div>:<div className="pi-main flex min-h-0 flex-1 flex-col md:flex-row">
        <section className="pi-preview flex min-h-[220px] min-w-0 flex-1 flex-col bg-slate-100">
          <div className="pi-preview-toolbar flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2">
            <span className="max-w-[200px] truncate text-xs font-semibold text-slate-700" title={preview.sourceName}>{preview.sourceName}</span>
            {preview.pageCount&&<label className="flex items-center gap-1 text-xs text-slate-600">{t('importer.page')}
              <select aria-label={t('importer.pdfPage')} value={preview.pageNumber} disabled={busy} onChange={e=>void choosePage(Number(e.target.value))} className="rounded border border-slate-300 px-2 py-1">
                {Array.from({length:preview.pageCount},(_,i)=><option key={i} value={i+1}>{i+1} / {preview.pageCount}</option>)}
              </select>
            </label>}
            {preview.format!=='measurements'&&<div className="ml-auto flex items-center gap-1">
              <button type="button" title={t('importer.zoomOut')} aria-label={t('importer.zoomOutLabel')} onClick={()=>setZoom(z=>Math.max(1,z/1.35))} className="rounded p-1.5 hover:bg-slate-100"><ZoomOut size={15}/></button>
              <span className="w-9 text-center text-[10px] text-slate-500">{Math.round(zoom*100)}%</span>
              <button type="button" title={t('importer.zoomIn')} aria-label={t('importer.zoomInLabel')} onClick={()=>setZoom(z=>Math.min(6,z*1.35))} className="rounded p-1.5 hover:bg-slate-100"><ZoomIn size={15}/></button>
            </div>}
          </div>
          {preview.format!=='measurements'&&<div className="pi-preview-toolbar flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-4 py-2">
            <button type="button" disabled={busy} onClick={()=>{setInteraction(interaction==='trace'?'select':'trace');setCalibration([]);}}
              className={`flex items-center gap-1 rounded px-2 py-1.5 text-[11px] ${interaction==='trace'?'bg-emerald-100 text-emerald-800':'border border-slate-200 text-slate-700'}`}><PenTool size={13}/> {t('importer.traceOutline')}</button>
            <button type="button" disabled={busy} onClick={()=>{setInteraction(interaction==='calibrate'?'select':'calibrate');setCalibration([]);}}
              className={`flex items-center gap-1 rounded px-2 py-1.5 text-[11px] ${interaction==='calibrate'?'bg-indigo-100 text-indigo-800':'border border-slate-200 text-slate-700'}`}><Ruler size={13}/> {t('importer.calibrate')}</button>
            {interaction==='trace'&&<><button type="button" onClick={()=>setTrace(t=>t.slice(0,-1))} disabled={!trace.length} aria-label={t('importer.undoPoint')} className="rounded p-1.5 text-slate-600 disabled:opacity-30"><Undo2 size={14}/></button>
              <button type="button" onClick={finishTrace} disabled={trace.length<3} className="rounded bg-emerald-600 px-2 py-1.5 text-[11px] text-white disabled:opacity-40">{t('importer.finishTraceCount',{finish:t('importer.finishTrace'),points:trace.length})}</button>
              <button type="button" onClick={()=>{setTrace([]);setInteraction('select');}} className="text-[11px] text-slate-500">{t('shell.cancel')}</button></>}
            {preview.imageUrl&&<label className="ml-auto flex items-center gap-1 text-[10px] text-slate-500">{t('importer.reference')}<input type="range" min="0" max="1" step="0.05" value={referenceOpacity} onChange={e=>setReferenceOpacity(Number(e.target.value))} className="w-16 accent-emerald-600" aria-label={t('importer.referenceOpacity')}/></label>}
          </div>}
          {interaction==='trace'&&<p className="bg-emerald-50 px-4 py-2 text-[11px] text-emerald-800">{t('importer.traceHint')}</p>}
          {interaction==='calibrate'&&<div className="flex flex-wrap items-center gap-2 bg-indigo-50 px-4 py-2 text-[11px] text-indigo-800">
            <span>{calibration.length<2?t('importer.calibrateHint'):t('importer.measured',{length:measuredLength.toFixed(2)})}</span>
            <label className="flex items-center gap-1">{t('importer.actualLength')}<input aria-label={t('importer.calibrationLength')} type="number" min="1" max="5000" value={knownLength} onChange={e=>setKnownLength(Number(e.target.value))} className="w-16 rounded border border-indigo-200 bg-white px-1.5 py-1"/>mm</label>
            <button type="button" disabled={calibration.length<2||knownLength<=0} onClick={applyCalibration} className="rounded bg-indigo-600 px-2 py-1 text-white disabled:opacity-40">{t('importer.applyScale')}</button>
          </div>}
          <div className="pi-canvas-scroll relative min-h-0 flex-1 overflow-auto p-4">
            {preview.format==='measurements'?<div className="mx-auto max-w-xl rounded-xl bg-white p-5 shadow-sm"><h3 className="mb-3 text-sm font-semibold text-slate-800">{t('importer.measurementValues', { unit: measurementUnit(measurementSystem) })}</h3>
              <table className="w-full text-left text-xs"><thead><tr className="border-b text-slate-500"><th className="py-2">{t('importer.sourceIdentifier')}</th><th>{measurementUnit(measurementSystem)}</th><th>{t('importer.bodyControl')}</th></tr></thead><tbody>
                {preview.measurementRows?.map(row=><tr key={row.name} className="border-b border-slate-100"><td className="py-2">{row.name}</td><td>{formatBodyLength(row.value, measurementSystem, 2)}</td><td className="text-emerald-700">{row.mappedTo?t(BODY_CONTROL_RANGES[row.mappedTo].labelKey):t('importer.draftVariableOnly')}</td></tr>)}
              </tbody></table></div>:<svg ref={svgRef} aria-label={t('importer.previewLabel')} role="img" viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} onPointerDown={previewClicked}
                style={{width:`${zoom*100}%`,minHeight:240,aspectRatio:`${vb.w} / ${vb.h}`,cursor:interaction==='select'?'default':'crosshair',touchAction:'pan-x pan-y'}} className="block bg-white shadow-sm">
                {preview.imageUrl&&<image href={preview.imageUrl} x="0" y="0" width={preview.widthMm} height={preview.heightMm} opacity={referenceOpacity} pointerEvents="none"/>}
                {[...preview.contours].sort((a,b)=>Number(roleOf(a)==='hole')-Number(roleOf(b)==='hole')).map(c=>{const hole=roleOf(c)==='hole'&&selected.has(c.id);return <polygon key={c.id} points={c.points.map(p=>`${p.x},${p.y}`).join(' ')}
                  fill={hole?'rgba(255,255,255,0.85)':selected.has(c.id)?'rgba(16,185,129,0.12)':'rgba(148,163,184,0.03)'} stroke={hole?'#b45309':selected.has(c.id)?'#059669':'#94a3b8'} strokeWidth={selected.has(c.id)?stroke*1.4:stroke*.7} strokeDasharray={hole?`${stroke*4} ${stroke*2}`:undefined}
                  onPointerDown={e=>{if(interaction==='select'){e.stopPropagation();toggle(c.id);}}} style={{cursor:interaction==='select'?'pointer':'inherit'}}><title>{!hole?names[c.id]||c.name:ownerOf(c)?t('importer.holeIn',{name:names[c.id]||c.name,owner:nameOf(ownerOf(c)!)}):t('importer.holeInUnselected',{name:names[c.id]||c.name})}</title></polygon>;})}
                {trace.length>0&&<><polyline points={trace.map(p=>`${p.x},${p.y}`).join(' ')} fill="none" stroke="#e11d48" strokeWidth={stroke*1.5} pointerEvents="none"/>
                  {trace.map((p,i)=><circle key={i} cx={p.x} cy={p.y} r={stroke*2.5} fill={i===0?'#059669':'#e11d48'} pointerEvents="none"/>)}</>}
                {calibration.length>0&&<><polyline points={calibration.map(p=>`${p.x},${p.y}`).join(' ')} stroke="#4f46e5" strokeWidth={stroke*1.7} fill="none" pointerEvents="none"/>
                  {calibration.map((p,i)=><circle key={i} cx={p.x} cy={p.y} r={stroke*3} fill="#4f46e5" pointerEvents="none"/>)}</>}
              </svg>}
          </div>
          {preview.format==='pdf'&&<div className="px-4 pb-2 text-[10px] text-slate-500">{t('importer.pageSize',{width:(preview.widthMm*scale).toFixed(1),height:(preview.heightMm*scale).toFixed(1)})}</div>}
        </section>
        <aside className="pi-sidebar flex w-full shrink-0 flex-col overflow-y-auto border-l border-slate-200 bg-white md:w-[330px]">
          {preview.format!=='measurements'&&<>
            <div className="space-y-3 border-b border-slate-200 p-4">
              <div className="flex items-center justify-between"><label htmlFor="import-scale" className="text-xs font-medium text-slate-700">{t('importer.scale')}</label><div className="flex items-center gap-1"><input id="import-scale" type="number" min="0.001" max="100" step="0.01" value={scale} onChange={e=>setScale(Number(e.target.value))} className="w-20 rounded border border-slate-300 px-2 py-1 text-right text-xs"/><span className="text-xs text-slate-500">×</span></div></div>
              <p className="text-[10px] leading-4 text-slate-500">{t('importer.scaleNote')}</p>
              <label className="flex items-start gap-2 text-[11px] text-slate-600"><input type="checkbox" checked={pinTop} onChange={e=>setPinTop(e.target.checked)} className="mt-0.5 accent-emerald-600"/><span>{t('importer.pinTop')}</span></label>
              <p className="text-[10px] leading-4 text-slate-500">{t('importer.flatNote')}</p>
              {hasNested&&<label className="flex items-start gap-2 text-[11px] text-slate-600"><input type="checkbox" aria-label={t('importer.keepNestedLabel')} checked={keepNested} onChange={e=>{setKeepNested(e.target.checked);setRoleById({});}} className="mt-0.5 accent-emerald-600"/><span>{t('importer.keepNested')}</span></label>}
            </div>
            <div className="flex items-center justify-between px-4 py-3"><h3 className="text-xs font-semibold text-slate-800">{t('importer.outlines',{selected:selectedContours.length,total:preview.contours.length})}{selectedContours.length!==pieceContours.length&&<span className="pi-count-note">{t('importer.pieceNote',{count:pieceContours.length})}</span>}</h3><div className="flex gap-2 text-[10px] text-emerald-700"><button type="button" onClick={()=>setSelected(new Set(preview.contours.map(c=>c.id)))}>{t('importer.all')}</button><button type="button" onClick={()=>setSelected(new Set())}>{t('importer.none')}</button></div></div>
            <div className="pi-contours max-h-[300px] overflow-y-auto px-3 pb-3">
              {preview.contours.length===0&&<p className="p-2 text-xs leading-5 text-slate-500">{t('importer.noOutlines')}</p>}
              {preview.contours.map(c=>{const b=bounds(c.points);return <div key={c.id} className={`mb-2 rounded-lg border p-2.5 ${selected.has(c.id)?'border-emerald-200 bg-emerald-50/50':'border-slate-200'}`}>
                <div className="flex items-start gap-2"><input type="checkbox" checked={selected.has(c.id)} onChange={()=>toggle(c.id)} aria-label={t('importer.select',{name:c.name})} className="mt-1 accent-emerald-600"/>
                  <div className="min-w-0 flex-1"><input aria-label={t('importer.nameFor',{name:c.name})} value={names[c.id]??c.name} onChange={e=>setNames({...names,[c.id]:e.target.value})} className="w-full border-0 bg-transparent text-xs font-medium text-slate-800 outline-none" maxLength={100}/>
                    <p className="mt-1 text-[10px] tabular-nums text-slate-500">{t('importer.contourSize',{width:(b.width*scale).toFixed(1),height:(b.height*scale).toFixed(1),count:c.points.length})}</p>
                    {c.note&&roleOf(c)==='piece'&&<p className="mt-1 text-[10px] text-amber-700">{c.note}</p>}
                    {nesting.get(c.id)?.kind==='parallel'&&<p className="mt-1 text-[10px] text-amber-700">{t('importer.parallel',{name:nameOf(nesting.get(c.id)!.parentIds[0])})}</p>}
                    {nesting.get(c.id)?.kind==='hole'&&<><select aria-label={t('importer.useOf',{name:c.name})} value={roleOf(c)} onChange={e=>setRoleById({...roleById,[c.id]:e.target.value as 'hole'|'piece'})} className="pi-role">
                      <option value="hole">{t('importer.partOf',{name:nameOf(nesting.get(c.id)!.parentIds[0])})}</option><option value="piece">{t('importer.separate')}</option></select>
                      {roleOf(c)==='hole'&&selected.has(c.id)&&!ownerOf(c)&&<p className="mt-1 text-[10px] text-amber-700">{t('importer.selectOwner',{name:nameOf(nesting.get(c.id)!.parentIds[0])})}</p>}</>}
                  </div>
                  {roleOf(c)==='piece'&&<select aria-label={t('importer.sideFor',{name:c.name})} value={sideById[c.id]??'front'} onChange={e=>setSideById({...sideById,[c.id]:e.target.value as 'front'|'back'})} className="rounded border border-slate-200 bg-white px-1 py-1 text-[10px]"><option value="front">{t('importer.front')}</option><option value="back">{t('importer.back')}</option></select>}
                </div></div>;})}
            </div>
          </>}
          {hasMeasurements&&<div className="mx-3 mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3"><h3 className="text-xs font-semibold text-emerald-900">{t('importer.measurementsReady')}</h3>
            <p className="mt-1 text-[11px] leading-5 text-emerald-800">{Object.entries(measurementValues).map(([key,value])=>t('importer.measurementValue',{label:t(BODY_CONTROL_RANGES[key as keyof BodyMeasurements].labelKey),value:formatBodyLength(value!, measurementSystem),unit:measurementUnit(measurementSystem)})).join(' · ')}</p>
            <button type="button" onClick={applyMeasurements} className="mt-2 flex items-center gap-1 rounded bg-emerald-700 px-3 py-1.5 text-[11px] font-medium text-white"><Check size={12}/> {t('importer.applyMeasurements')}</button>
          </div>}
          {(preview.warnings.length>0||nesting.skipped||recalculated.has(preview))&&<div className="border-t border-slate-200 px-4 py-3"><h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-amber-800"><AlertTriangle size={14}/> {t('importer.notes')}</h3>
            <ul className="space-y-2 text-[11px] leading-5 text-slate-600">{[...(nesting.skipped?[NESTING_SKIPPED_NOTE]:[]),...(recalculated.has(preview)?[t('importer.recalculated')]:[]),...preview.warnings].map((warning,i)=><li key={i}>{warning}</li>)}</ul>
          </div>}
        </aside>
      </div>}
      <footer className="pi-footer flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-white px-5 py-3 shrink-0">
        <div className="flex items-center gap-2 text-xs text-slate-600"><label htmlFor="import-mode">{t('importer.addPieces')}</label><select id="import-mode" value={mode} onChange={e=>setMode(e.target.value as ImportMode)} className="rounded border border-slate-300 px-2 py-1.5"><option value="append">{t('importer.modeAppend')}</option><option value="replace">{t('importer.modeReplace')}</option><option value="new">{t('importer.modeNew')}</option></select>
          {mode==='replace'&&<span className="text-[10px] text-amber-700">{t('importer.replaceNote')}</span>}</div>
        <div className="flex items-center gap-2"><button type="button" onClick={onClose} className="rounded-lg border border-slate-300 px-4 py-2 text-xs text-slate-600">{t('shell.cancel')}</button>
          <button type="button" onClick={acceptImport} disabled={busy||!pieceContours.length||!Number.isFinite(scale)||scale<=0||interaction==='trace'} className="flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"><Check size={15}/> {t('importer.importPieces',{count:pieceContours.length})}</button>
        </div>
      </footer>
    </div>
  </div>;
}
