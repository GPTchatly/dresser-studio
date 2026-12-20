// NEW: Import closed SVG outlines with explicit physical-unit/viewBox conversion and user review.
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js';
import type { ImportContour, ImportPreview } from './types';
import { MAX_CONTOURS } from './types';
import { bounds, cleanOutline, signedArea } from './geometry';
import { parseXml } from './native';
import { attachNotches, NOTCH_MAX_MM } from './notches';

/**
 * ONLINE (opened-file bound 3): coordinates of path geometry the file expands to, counted through
 * every `<use>` reference before SVGLoader builds anything. A small file can repeat one large path many times.
 */
export const SVG_MAX_PATH_COORDINATES = 1_500_000;
const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
function countNumbers(text: string | null): number {
  if (!text) return 0;
  let count = 0;
  NUMBER.lastIndex = 0;
  while (NUMBER.exec(text)) count++;
  return count;
}

export function svgLengthToMm(value: string | null): number | undefined {
  if(!value)return undefined;
  const match=/^\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)\s*(mm|cm|in|pt|pc|px)?\s*$/i.exec(value);
  if(!match)return undefined;
  const scales:Record<string,number>={mm:1,cm:10,in:25.4,pt:25.4/72,pc:25.4/6,px:25.4/96};
  const number=Number(match[1])*scales[(match[2]??'px').toLowerCase()];
  return number>0&&Number.isFinite(number)?number:undefined;
}

export function parseSvg(text: string, sourceName: string): ImportPreview {
  const doc=parseXml(text),root=doc.documentElement;
  if(root.localName!=='svg')throw new Error('Expected an SVG document.');
  const warnings:string[]=[];
  if(doc.querySelector('clipPath, mask, filter, image, text'))warnings.push('Text, raster images, clipping, masks, and filters are not pattern boundaries. Check the extracted outlines against your original SVG.');
  // ONLINE (Stage 6 review, F6): SVGLoader files a style sheet's rules under their selectors in a plain object, so a
  // rule for "__proto__" would write to Object.prototype. Style sheets are not read at all: only attributes and style=""
  // attributes are. A shape hidden only through a style-sheet rule (visibility:hidden or opacity:0) is read as an outline.
  if(doc.querySelector('style'))warnings.push('Style sheets (<style>) are not read; colours, visibility and opacity come from each shape\'s own attributes. Shapes hidden only by a style sheet are shown as outlines: check the list before importing.');
  // Source XML is only parsed as data; scripts/foreign objects/external references are never mounted in the page.
  doc.querySelectorAll('script, foreignObject, image, text, filter, mask, clipPath, style').forEach(el=>el.remove());
  // ONLINE (review of Stage 1): a <use> is followed exactly as SVGLoader follows it: xlink:href (any prefix) before
  // href, and the id looked up inside the nearest enclosing <svg> (its viewportElement), not in the whole document.
  const XLINK='http://www.w3.org/1999/xlink';
  const hrefOf=(element:Element)=>element.getAttributeNS(XLINK,'href')||element.getAttribute('href')||'';
  doc.querySelectorAll('use').forEach(el=>{if(!hrefOf(el).startsWith('#'))el.remove();});
  // The ids inside each <svg>, first in tree order (SVGSVGElement.getElementById), gathered once per <svg>. Nesting
  // deeper than the visit below allows is refused there, so at most 129 of these lists are gathered.
  const ids=new Map<Node,Map<string,Element>>();
  const resolve=(use:Element):Element|null=>{
    let viewport=use.parentNode;
    while(viewport&&viewport.nodeType===1&&(viewport as Element).localName!=='svg')viewport=viewport.parentNode;
    if(!viewport||viewport.nodeType!==1)return null;
    let own=ids.get(viewport);
    if(!own){
      const found=new Map<string,Element>(),pending=Array.from((viewport as Element).children).reverse();
      for(let element=pending.pop();element;element=pending.pop()){
        const id=element.getAttribute('id');
        if(id!==null&&!found.has(id))found.set(id,element);
        for(const child of Array.from(element.children).reverse())pending.push(child);
      }
      ids.set(viewport,own=found);
    }
    return own.get(hrefOf(use).slice(1))??null;
  };
  // Bound reference expansion before SVGLoader follows <use> nodes recursively.
  let expandedNodes=0,coordinates=0;
  // ONLINE (bound 3): each element's own geometry is counted once and added at every place it is used.
  const geometry=new Map<Element,number>();
  const coordinatesOf=(element:Element)=>{
    let count=geometry.get(element);
    if(count===undefined){
      const name=element.localName;
      count=name==='path'?countNumbers(element.getAttribute('d')):name==='polygon'||name==='polyline'?countNumbers(element.getAttribute('points'))
        :name==='rect'||name==='circle'||name==='ellipse'||name==='line'?8:0;
      geometry.set(element,count);
    }
    return count;
  };
  // `drawn`: SVGLoader draws what lies inside <defs> only where a <use> places it, so only that is counted.
  const visit=(element:Element,chain:Set<Element>,depth:number,drawn=true)=>{
    if(depth>128||++expandedNodes>50_000)throw new Error('SVG references or nesting are too complex. Flatten the SVG in the source application.');
    if(chain.has(element))throw new Error('Circular SVG references are not accepted. Flatten the SVG first.');
    if(drawn)coordinates+=coordinatesOf(element);
    if(coordinates>SVG_MAX_PATH_COORDINATES)throw new Error(`This SVG expands to more than ${SVG_MAX_PATH_COORDINATES.toLocaleString('en')} path coordinates, counting every <use> reference. Flatten or simplify it in the source application, or export only the pieces you need.`);
    const next=new Set(chain);next.add(element);
    if(element.localName==='use'){
      const target=resolve(element);if(target)visit(target,next,depth+1,drawn);
    }
    const childrenDrawn=drawn&&element.localName!=='defs';
    for(const child of Array.from(element.children))visit(child,next,depth+1,childrenDrawn);
  };
  visit(root,new Set(),0);
  const vb=(root.getAttribute('viewBox')??'').trim().split(/[\s,]+/).map(Number);
  const validViewBox=vb.length===4&&vb.every(Number.isFinite)&&vb[2]>0&&vb[3]>0;
  const physicalW=svgLengthToMm(root.getAttribute('width')),physicalH=svgLengthToMm(root.getAttribute('height'));
  const widthMm=physicalW??(validViewBox?(physicalH?physicalH*vb[2]/vb[3]:vb[2]*25.4/96):0);
  const heightMm=physicalH??(validViewBox?(physicalW?physicalW*vb[3]/vb[2]:vb[3]*25.4/96):0);
  let sx=25.4/96,sy=sx,tx=0,ty=0;
  if(validViewBox){
    sx=widthMm/vb[2];sy=heightMm/vb[3];
    const aspect=root.getAttribute('preserveAspectRatio')??'xMidYMid meet';
    if(!aspect.includes('none')){
      const scale=aspect.includes('slice')?Math.max(sx,sy):Math.min(sx,sy);
      const freeX=widthMm-vb[2]*scale,freeY=heightMm-vb[3]*scale;
      tx=aspect.includes('xMin')?0:aspect.includes('xMax')?freeX:freeX/2;
      ty=aspect.includes('YMin')?0:aspect.includes('YMax')?freeY:freeY/2;
      sx=scale;sy=scale;
    }
    tx-=vb[0]*sx;ty-=vb[1]*sy;
  }
  if(!physicalW||!physicalH)warnings.push('The SVG lacks complete physical page dimensions. Unitless values are treated as CSS pixels (96 dpi); check the displayed dimensions or adjust the import scale.');
  if(doc.querySelectorAll('svg').length>1)warnings.push('Nested SVG viewports may use additional scaling. Verify all outline dimensions before importing.');
  const loader=new SVGLoader();loader.defaultDPI=96;loader.defaultUnit='px';
  const parsed=loader.parse(new XMLSerializer().serializeToString(doc));
  const contours:ImportContour[]=[];
  let openCount=0,discarded=0,compound=false;
  // NEW (sleeves): short open strokes may be notches; they are matched to outlines after the loop.
  const strokes:Array<Array<{x:number;y:number}>>=[];
  for(const path of parsed.paths){
    if(path.subPaths.length>1)compound=true;
    const node=path.userData?.node as Element|undefined;
    const style=path.userData?.style as {display?:string;visibility?:string;opacity?:number}|undefined;
    if(style?.display==='none'||style?.visibility==='hidden'||style?.opacity===0)continue;
    for(const sub of path.subPaths){
      if(sub.curves.length>20_000)throw new Error('An SVG path is too complex. Simplify the source curve.');
      const sampled=sub.getPoints(Math.max(2,Math.min(32,Math.floor(20_000/Math.max(1,sub.curves.length)))));
      const first=sampled[0],last=sampled[sampled.length-1];
      const closed=sampled.length>=3&&(sub.autoClose||Math.hypot(first.x-last.x,first.y-last.y)<0.05);
      if(!closed){
        const mm=sampled.map(p=>({x:p.x*sx+tx,y:p.y*sy+ty}));
        const length=mm.slice(1).reduce((sum,p,i)=>sum+Math.hypot(p.x-mm[i].x,p.y-mm[i].y),0);
        if(mm.length>=2&&mm.length<=4&&length<=NOTCH_MAX_MM*2)strokes.push(mm);
        if(sampled.length>=3)openCount++;
        continue;
      }
      const points=cleanOutline(sampled.map(p=>({x:p.x*sx+tx,y:p.y*sy+ty})));
      const b=bounds(points),area=Math.abs(signedArea(points));
      if(points.length<3||area<4){discarded++;continue;}
      const isFrame=widthMm>0&&heightMm>0&&b.width>=widthMm*0.94&&b.height>=heightMm*0.94;
      const name=node?.getAttribute('inkscape:label')||node?.getAttribute('data-name')||node?.getAttribute('id')||`Outline ${contours.length+1}`;
      contours.push({id:`svg-${contours.length}`,name,points,recommended:!isFrame&&area>=500&&Math.min(b.width,b.height)>=15,frame:isFrame,
        note:isFrame?'Possible page border — excluded by default':area<500?'Small shape — check before selecting':undefined});
      if(contours.length>=MAX_CONTOURS)break;
    }
    if(contours.length>=MAX_CONTOURS){warnings.push(`Only the first ${MAX_CONTOURS} closed outlines are shown. Export the required size/layer separately.`);break;}
  }
  // NEW (sleeves): notches; a stroke that is a notch no longer counts as an omitted open path.
  const notchStrokes=attachNotches(contours,strokes,warnings);
  const notchTotal=contours.reduce((sum,c)=>sum+(c.notches?.length??0),0);
  if(notchTotal)warnings.push(`${notchTotal} notches were found on ${contours.filter(c=>c.notches?.length).length} outlines. They are imported with their pieces and can be matched when sewing.`);
  openCount=Math.max(0,openCount-notchStrokes);
  // NEW (holes): outlines inside a piece are matched to it in the import dialog, whatever path they came from.
  if(compound)warnings.push('Compound SVG subpaths are read as separate outlines. Outlines lying inside a piece are imported as its holes or fisheye darts unless you choose to import them separately.');
  if(openCount)warnings.push(`${openCount} open paths were omitted. Export closed piece outlines, or use a PDF reference and trace the outside edge.`);
  if(discarded)warnings.push(`${discarded} shapes smaller than 4 mm² were omitted.`);
  if(contours.length===0)warnings.push('No closed outlines were found. Export actual pattern pieces as closed SVG paths.');
  const allBounds=bounds(contours.flatMap(c=>c.points));
  return {sourceName,format:'svg',contours,warnings,widthMm:widthMm||allBounds.width,heightMm:heightMm||allBounds.height};
}
