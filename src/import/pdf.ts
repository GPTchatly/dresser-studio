// NEW: Local PDF.js page previews, exact point-to-mm conversion, and bounded vector extraction.
// This parser matches pinned PDF.js DrawOPS. Extraction precedes render (which caches Path2D).
import { getDocument, GlobalWorkerOptions, OPS } from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Point2D } from '../types/garment';
import type { ImportContour, ImportPreview } from './types';
import { MAX_CONTOURS, MAX_FILE_BYTES, MAX_PDF_IMAGE_PIXELS, MAX_PDF_PAGE_PATH_POINTS } from './types';
import { bounds, cleanOutline, cubicPoints, signedArea } from './geometry';
import { attachNotches, NOTCH_MAX_MM } from './notches';
import { appAssetUrls, fetchPacked } from '../assets/registry';
import { readImageHeader } from '../fabric/imageHeader';

// ONLINE: the pdf.js worker (1.2 MB) is published as gzip parts under the 600 KB file cap and unpacked once per
// page into a blob: address, the first time a PDF is opened. pdf.js then starts one worker per document from it
// and ends that worker when the document is closed, so a file that keeps its worker busy is stopped by closing it.
// A test harness may set workerSrc instead.
let workerReady: Promise<void> | null = null;
function ensurePdfWorker(): Promise<void> {
  if (GlobalWorkerOptions.workerPort || GlobalWorkerOptions.workerSrc) return Promise.resolve();
  workerReady ??= (async () => {
    const code = await fetchPacked(appAssetUrls().pdfWorkerParts, 'The PDF reader could not be loaded.');
    GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([code as Uint8Array<ArrayBuffer>], { type: 'text/javascript' }));
  })().catch((error: unknown) => { workerReady = null; throw error; });
  return workerReady;
}
/** Absolute in a browser (the worker runs from a blob: address, where a path cannot be resolved). */
function pdfAssetBase(): string {
  const base = appAssetUrls().pdfAssetBase;
  return typeof location === 'undefined' ? base : new URL(base, location.href).href;
}
type Matrix=[number,number,number,number,number,number];
const IDENTITY:Matrix=[1,0,0,1,0,0];
function multiply(a:Matrix,b:Matrix):Matrix{return [a[0]*b[0]+a[2]*b[1],a[1]*b[0]+a[3]*b[1],a[0]*b[2]+a[2]*b[3],a[1]*b[2]+a[3]*b[3],a[0]*b[4]+a[2]*b[5]+a[4],a[1]*b[4]+a[3]*b[5]+a[5]];}
function transform(p:Point2D,m:Matrix):Point2D{return {x:p.x*m[0]+p.y*m[2]+m[4],y:p.x*m[1]+p.y*m[3]+m[5]};}
function asNumbers(value:unknown):number[]|null {
  if(Array.isArray(value)&&value.every(v=>typeof v==='number'))return value;
  if(value instanceof Float32Array||value instanceof Float64Array)return Array.from(value);
  return null;
}
function asMatrix(value:unknown):Matrix|undefined {const n=asNumbers(value);return n&&n.length===6&&n.every(Number.isFinite)?n as Matrix:undefined;}

type ExtractedContours=ReturnType<typeof extractPdfContours>;
/** ONLINE (bound 2): `imageNote`: why this PDF's page images are left out, when they are. */
export interface PdfImportSession {document:PDFDocumentProxy;sourceName:string;vectorCache:Map<number,ExtractedContours>;destroy:()=>Promise<void>;
  imageNote?:string|null}
export interface PdfImageCheck {largest:{width:number;height:number}|null;unchecked:number}
/** ONLINE (bound 2): the note shown when page images are left out, or null when they are read. */
export function pdfImageNote(check:PdfImageCheck):string|null{
  const {largest}=check;
  if(largest&&largest.width*largest.height>MAX_PDF_IMAGE_PIXELS)return `This PDF has an embedded image of ${largest.width.toLocaleString('en')} × ${largest.height.toLocaleString('en')} pixels. Images above ${MAX_PDF_IMAGE_PIXELS/1_000_000} megapixels are not read, so this PDF's page images are left out; vector outlines are read as usual.`;
  if(check.unchecked)return 'This PDF has an embedded image whose size cannot be checked before it is read, so this PDF\'s page images are left out; vector outlines are read as usual.';
  return null;
}
const PDF_NAME_CHAR='[^\\s/<>\\[\\]()%{}]';
/** A size key (pdf.js reads /W before /Width, /H before /Height) whose value is not an array or a name. */
const sizeKey=(long:string,short:string)=>new RegExp(`\\/(?:${long}|${short})(?!${PDF_NAME_CHAR})(?=\\s*[^\\s\\[/])`,'g');
const WIDTH_KEY=sizeKey('Width','W'),HEIGHT_KEY=sizeKey('Height','H');
/** The same key with a plain positive integer value (not a reference such as 50 0 R). */
const sizeValue=(long:string,short:string)=>new RegExp(`\\/(?:${long}|${short})(?!${PDF_NAME_CHAR})\\s+(\\d+)(?:\\.0*)?(?![\\d.])(?!\\s+\\d+\\s+R)`,'g');
const WIDTH_VALUE=sizeValue('Width','W'),HEIGHT_VALUE=sizeValue('Height','H');
const largestValue=(pattern:RegExp,text:string)=>{let largest=0,count=0;for(const match of text.matchAll(pattern)){count++;largest=Math.max(largest,Number(match[1]));}return {largest,count};};
const keyCount=(pattern:RegExp,text:string)=>[...text.matchAll(pattern)].length;
/** A name spelt with # escapes (/Wid#74h is /Width), which the patterns above would not see. */
const ESCAPED_NAME=new RegExp(`\\/${PDF_NAME_CHAR}*#[0-9A-Fa-f]{2}`);
const FILTER_KEY=new RegExp(`\\/(?:Filter|F)(?!${PDF_NAME_CHAR})`,'g');
/** A filter value written as one name, or as an array of names and nothing else. */
const FILTER_VALUE=new RegExp(`\\/(?:Filter|F)(?!${PDF_NAME_CHAR})\\s*(\\/${PDF_NAME_CHAR}+|\\[(?:\\s*\\/${PDF_NAME_CHAR}+)*\\s*\\])`,'g');
const NAME=new RegExp(`\\/(${PDF_NAME_CHAR}+)`,'g');
/** The size a JPEG 2000 codestream states: its JP2 header box, or the SIZ marker of a bare codestream. */
function jpxSize(data:Uint8Array):{width:number;height:number}|null{
  const u32=(at:number)=>((data[at]<<24)>>>0)+(data[at+1]<<16)+(data[at+2]<<8)+data[at+3];
  if(data.length>=24&&data[0]===0xff&&data[1]===0x4f&&data[2]===0xff&&data[3]===0x51)return {width:u32(8)-u32(16),height:u32(12)-u32(20)};
  for(let at=0;at+12<=data.length;){
    const length=u32(at),type=String.fromCharCode(data[at+4],data[at+5],data[at+6],data[at+7]);
    if(type==='ihdr')return {width:u32(at+12),height:u32(at+8)};
    if(type==='jp2h'){at+=8;continue;}
    if(length<8)return null;
    at+=length;
  }
  return null;
}
/**
 * ONLINE (bound 2): every image size this PDF can make pdf.js allocate, read from its bytes before pdf.js opens it.
 * pdf.js's own limit (maxImageSize) checks only an image's own Width and Height, while it sizes the decoded image by
 * its soft mask or mask as well, and decodes JPEG and JPEG 2000 data at the size their own headers state. So this
 * reads the stated size of every stream that has one (images, soft masks, masks) and the header of every JPEG and
 * JPEG 2000 stream. A size it cannot read (given by reference, behind a filter, JBIG2, a name spelt with # escapes)
 * counts as unchecked. A stream is never stored inside an object stream, so every stream dictionary is in the file
 * as written. One pass over the file, each stream dictionary read once: linear in the file's size.
 * Limits: this reads files as real tools write them; it is not a PDF parser. A file crafted against it (size keys
 * hidden inside strings or comments, inline JPEG images in compressed content streams, a Flate stream that inflates
 * to gigabytes) can still make pdf.js exhaust the tab's memory. The tab then stops; nothing is sent anywhere and the
 * stored work is kept. A real budget needs a limit inside pdf.js or a separate process.
 */
export function checkPdfImages(bytes:Uint8Array):PdfImageCheck{
  const text=new TextDecoder('latin1').decode(bytes);
  let largest:{width:number;height:number}|null=null,unchecked=0,boundary=0;
  const consider=(width:number,height:number)=>{if(!largest||width*height>largest.width*largest.height)largest={width,height};};
  for(const token of text.matchAll(/endstream|stream|\bobj\b/g)){
    const at=token.index;
    if(token[0]!=='stream'){boundary=at+token[0].length;continue;}
    const dictionary=text.slice(boundary,at);
    boundary=at+6;
    const widthKeys=keyCount(WIDTH_KEY,dictionary),heightKeys=keyCount(HEIGHT_KEY,dictionary);
    if(!widthKeys&&!heightKeys){if(ESCAPED_NAME.test(dictionary))unchecked++;continue;}
    const width=largestValue(WIDTH_VALUE,dictionary),height=largestValue(HEIGHT_VALUE,dictionary);
    if(width.count!==widthKeys||height.count!==heightKeys||!width.count||!height.count||ESCAPED_NAME.test(dictionary)){unchecked++;continue;}
    consider(width.largest,height.largest);
    // pdf.js reads the filter from /F before /Filter. Every value must be a name or an array of names only; a
    // reference (or an array holding one) is resolved by pdf.js but not here, so it counts as unchecked.
    const filterKeys=keyCount(FILTER_KEY,dictionary);
    if(!filterKeys)continue;
    const values=[...dictionary.matchAll(FILTER_VALUE)].map(match=>match[1]);
    if(values.length!==filterKeys){unchecked++;continue;}
    const names=values.flatMap(value=>[...value.matchAll(NAME)].map(match=>match[1]));
    const coded=names.filter(name=>/^(?:DCTDecode|DCT|JPXDecode|JBIG2Decode)$/.test(name));
    if(!coded.length)continue;
    if(names.length!==1||coded[0]==='JBIG2Decode'){unchecked++;continue;}
    // The data starts on the line after the keyword, as pdf.js reads it (the rest of the keyword's line is skipped).
    let start=at+6;
    while(start<text.length&&text[start]!=='\r'&&text[start]!=='\n')start++;
    if(text[start]==='\r')start++;
    if(text[start]==='\n')start++;
    const data=bytes.subarray(start,Math.min(bytes.length,start+4*1024*1024));
    const header=coded[0]==='JPXDecode'?jpxSize(data):readImageHeader(data);
    if(!header||header.width<1||header.height<1){unchecked++;continue;}
    consider(header.width,header.height);
  }
  return {largest,unchecked};
}
export async function openPdf(file:File):Promise<PdfImportSession>{
  if(file.size>MAX_FILE_BYTES)throw new Error('PDF files must be smaller than 40 MB.');
  await ensurePdfWorker();
  const assetBase=pdfAssetBase(),bytes=new Uint8Array(await file.arrayBuffer());
  const imageNote=pdfImageNote(checkPdfImages(bytes));
  // ONLINE (opened-file bound 2): a PDF with an image above 16 megapixels, or one whose size cannot be
  // checked, is read without its images (maxImageSize 0 leaves every image out, inline ones included); pdf.js keeps
  // its own 16-megapixel limit for the rest. Leniently, as before: pdf.js's strict mode stops reading the page at a
  // refused image and loses the outlines after it.
  // Only the document API is used: no PDF viewer, scripting manager or annotation layer.
  const task=getDocument({data:bytes,disableWorkerRendering:true,useSystemFonts:true,maxImageSize:imageNote?0:MAX_PDF_IMAGE_PIXELS,
    standardFontDataUrl:`${assetBase}standard_fonts/`,cMapUrl:`${assetBase}cmaps/`,cMapPacked:true,wasmUrl:`${assetBase}wasm/`});
  try {
    const document=await task.promise;
    if(document.numPages>500)throw new Error('This PDF contains more than 500 pages. Export the pattern pages separately.');
    return {document,sourceName:file.name,vectorCache:new Map(),destroy:()=>task.destroy(),imageNote};
  }catch(error){
    await task.destroy();
    if(error instanceof Error&&/password/i.test(error.name+' '+error.message))throw new Error('This PDF is password protected. Open it in your PDF app and save an unlocked copy.');
    throw error;
  }
}

export function extractPdfContours(fnArray:number[],argsArray:unknown[][],viewportMatrix:Matrix,widthMm:number,heightMm:number,pageNumber:number) {
  let ctm:Matrix=[...IDENTITY];const stack:Matrix[]=[];
  const contours:ImportContour[]=[];let openPaths=0,unreadable=0,seenClip=false,pagePoints=0;
  const notes:string[]=[];
  const signatures=new Set<string>();
  const mmPerPoint=25.4/72;
  // NEW (sleeves): short open strokes may be notches; matched to outlines once the page is read.
  const strokes:Point2D[][]=[];
  const add=(raw:Point2D[],closed:boolean)=>{
    if(raw.length>=2&&raw.length<=4&&!closed){
      const mm=raw.map(p=>{const out=transform(transform(p,ctm),viewportMatrix);return {x:out.x*mmPerPoint,y:out.y*mmPerPoint};});
      const length=mm.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p.x-mm[i].x,p.y-mm[i].y),0);
      if(length<=NOTCH_MAX_MM*2&&Math.hypot(mm[0].x-mm.at(-1)!.x,mm[0].y-mm.at(-1)!.y)>0.1)strokes.push(mm);
    }
    if(raw.length<3)return;
    if(!closed&&Math.hypot(raw[0].x-raw.at(-1)!.x,raw[0].y-raw.at(-1)!.y)>0.1){openPaths++;return;}
    if(contours.length>=MAX_CONTOURS)return;
    let points:Point2D[];
    try{points=cleanOutline(raw.map(p=>{const out=transform(transform(p,ctm),viewportMatrix);return {x:out.x*mmPerPoint,y:out.y*mmPerPoint};}));}
    catch{unreadable++;return;}
    const b=bounds(points),area=Math.abs(signedArea(points));
    if(points.length<3||area<4||b.maxX<0||b.maxY<0||b.minX>widthMm||b.minY>heightMm)return;
    const signature=[b.minX,b.minY,b.width,b.height,area].map(v=>Math.round(v*10)).join(':');
    if(signatures.has(signature))return;signatures.add(signature);
    const frame=b.width>=widthMm*0.94&&b.height>=heightMm*0.94;
    const outside=b.minX<-.5||b.minY<-.5||b.maxX>widthMm+.5||b.maxY>heightMm+.5;
    contours.push({id:`pdf-${pageNumber}-${contours.length}`,name:`Page ${pageNumber} · Outline ${contours.length+1}`,points,sourcePage:pageNumber,
      recommended:!frame&&!outside&&area>=500&&Math.min(b.width,b.height)>=15,frame,
      note:frame?'Possible page border — excluded by default':outside?'Extends outside page — check clipping':area<500?'Small shape — check before selecting':undefined});
  };
  for(let i=0;i<fnArray.length;i++){
    const op=fnArray[i],args=argsArray[i]??[];
    if(op===OPS.save){stack.push([...ctm]);continue;}
    if(op===OPS.restore){ctm=stack.pop()??[...IDENTITY];continue;}
    if(op===OPS.transform){const matrix=asMatrix(args);if(matrix)ctm=multiply(ctm,matrix);continue;}
    if(op===OPS.paintFormXObjectBegin){stack.push([...ctm]);const matrix=asMatrix(args[0]);if(matrix)ctm=multiply(ctm,matrix);continue;}
    if(op===OPS.paintFormXObjectEnd){ctm=stack.pop()??[...IDENTITY];continue;}
    if(op===OPS.beginGroup){
      stack.push([...ctm]);const group=args[0];
      if(group&&typeof group==='object'&&'matrix' in group){const matrix=asMatrix(group.matrix);if(matrix)ctm=multiply(ctm,matrix);}continue;
    }
    if(op===OPS.endGroup){ctm=stack.pop()??[...IDENTITY];continue;}
    if(op===OPS.clip||op===OPS.eoClip){seenClip=true;continue;}
    if(op!==OPS.constructPath)continue;
    const paint=args[0];
    if(paint===OPS.clip||paint===OPS.eoClip||paint===OPS.endPath){seenClip=true;continue;}
    const data=Array.isArray(args[1])?asNumbers(args[1][0]):null;
    if(!data){unreadable++;continue;}
    if(data.length>500_000){unreadable++;continue;}
    // ONLINE (Stage 6 review, F3): a page of many paths is held to MAX_PDF_PAGE_PATH_POINTS points.
    if(pagePoints>MAX_PDF_PAGE_PATH_POINTS){
      notes.push(`This page has more than ${MAX_PDF_PAGE_PATH_POINTS.toLocaleString('en')} path points; the paths after them were not read. Use tracing for outlines that are missing.`);
      break;
    }
    const fill=paint===OPS.fill||paint===OPS.eoFill||paint===OPS.fillStroke||paint===OPS.eoFillStroke||paint===OPS.closeFillStroke||paint===OPS.closeEOFillStroke;
    const closePaint=fill||paint===OPS.closeStroke;
    let points:Point2D[]=[];let cursor:Point2D={x:0,y:0};let isClosed=false;
    const finish=()=>{pagePoints+=points.length;add(points,isClosed||closePaint);points=[];isClosed=false;};
    for(let k=0;k<data.length;){
      const cmd=data[k++];
      if(cmd===0){finish();cursor={x:data[k++],y:data[k++]};points.push(cursor);}
      else if(cmd===1){cursor={x:data[k++],y:data[k++]};points.push(cursor);}
      else if(cmd===2){
        const a={x:data[k++],y:data[k++]},b={x:data[k++],y:data[k++]},end={x:data[k++],y:data[k++]};
        points.push(...cubicPoints(cursor,a,b,end,32));cursor=end;
      }else if(cmd===3){
        const control={x:data[k++],y:data[k++]},end={x:data[k++],y:data[k++]};
        const a={x:cursor.x+(control.x-cursor.x)*2/3,y:cursor.y+(control.y-cursor.y)*2/3};
        const b={x:end.x+(control.x-end.x)*2/3,y:end.y+(control.y-end.y)*2/3};
        points.push(...cubicPoints(cursor,a,b,end,24));cursor=end;
      }else if(cmd===4){isClosed=true;if(points.length)cursor=points[0];finish();}
      else {unreadable++;points=[];break;}
      if(points.length>100_000){unreadable++;points=[];break;}
    }
    finish();
  }
  const notchStrokes=attachNotches(contours,strokes,notes);
  openPaths=Math.max(0,openPaths-notchStrokes);
  return {contours,openPaths,unreadable,seenClip,notes};
}

export async function previewPdfPage(session:PdfImportSession,pageNumber:number):Promise<ImportPreview>{
  const page=await session.document.getPage(pageNumber);
  const original=page.getViewport({scale:1});
  const widthMm=original.width*25.4/72,heightMm=original.height*25.4/72;
  if(widthMm>20000||heightMm>20000)throw new Error('The PDF page is larger than 20 metres. Check document scale.');
  let extracted=session.vectorCache.get(pageNumber);
  if(!extracted){
    const operations=await page.getOperatorList();
    extracted=extractPdfContours(operations.fnArray,operations.argsArray as unknown[][],original.transform as Matrix,widthMm,heightMm,pageNumber);
    session.vectorCache.set(pageNumber,extracted);
  }
  const scale=Math.min(2,1600/Math.max(original.width,original.height),Math.sqrt(4_000_000/(original.width*original.height)));
  const viewport=page.getViewport({scale});
  const canvas=document.createElement('canvas');canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('A canvas context could not be created for the PDF preview.');
  await page.render({canvas,canvasContext:ctx,viewport,background:'#ffffff'}).promise;
  const imageUrl=canvas.toDataURL('image/png');canvas.width=0;canvas.height=0;
  const warnings:string[]=[...(session.imageNote?[session.imageNote]:[]),'Select one intended size and either its cut line or stitch line. PDF labels, page borders, and overlapping size outlines are not automatically identified. Each page is imported separately; tiled pages are not joined automatically.'];
  if(!extracted.contours.length)warnings.push('No closed vector outlines were found. Use “Trace outline”, click around the outer boundary, then “Finish trace”. The page image stays available as your reference.');
  const notchTotal=extracted.contours.reduce((sum,c)=>sum+(c.notches?.length??0),0);
  if(notchTotal)warnings.push(`${notchTotal} notches were found. They are imported with their pieces and can be matched when sewing.`);
  warnings.push(...extracted.notes);
  if(extracted.openPaths)warnings.push(`${extracted.openPaths} open vector paths were omitted. Use tracing for boundaries made from disconnected segments.`);
  if(extracted.unreadable)warnings.push(`${extracted.unreadable} path operations could not be extracted; the page image and tracing remain available.`);
  if(extracted.seenClip)warnings.push('The PDF uses clipping. Extracted paths retain their original geometry; check the visible page preview before selecting them.');
  if(extracted.contours.length>=MAX_CONTOURS)warnings.push(`Showing the first ${MAX_CONTOURS} contours. Export a single size/layer if necessary.`);
  return {sourceName:session.sourceName,format:'pdf',contours:extracted.contours,warnings,widthMm,heightMm,imageUrl,pageNumber,pageCount:session.document.numPages};
}
