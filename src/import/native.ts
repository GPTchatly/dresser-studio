// NEW: Conservative Valentina/Seamly XML interchange with explicit, non-executable formula evaluation.
// This imports a documented subset of draft operations; unsupported dependent pieces are never guessed.
import type { BodyMeasurements, Point2D } from '../types/garment';
import type { ImportContour, ImportPreview } from './types';
import { MAX_CONTOURS, MAX_XML_BYTES } from './types';
import { bounds, cleanOutline, cubicPoints, signedArea } from './geometry';
import { evaluateExpression, FORMULA_TRY_STEPS, FormulaBudgetError, spendFormulaSteps } from './expression';
import type { FormulaWork } from './expression';

/**
 * ONLINE (Stage 6 review, F4): a point name longer than this refuses the draft, and so do more distinct Line_ and
 * AngleLine_ variables than this; only the point pairs those variables name are measured.
 */
export const MAX_POINT_NAME_LENGTH = 100;
export const MAX_LINE_VARIABLES = 10_000;

export function parseXml(text: string): XMLDocument {
  if (text.length > MAX_XML_BYTES) throw new Error('XML/SVG files must be smaller than 10 MB.');
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('XML declarations with external entities or a DOCTYPE are not accepted.');
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('The file is not well-formed XML. Re-export it from its authoring app.');
  if (doc.getElementsByTagName('*').length > 30_000) throw new Error('The XML file contains too many elements. Export only the required pieces.');
  return doc;
}

export function unitToMm(unit: string) {
  switch(unit.toLowerCase().trim()) {
    case 'mm': return 1;
    case 'cm': return 10;
    case 'in': case 'inch': case 'inches': return 25.4;
    default: throw new Error(`Unsupported or missing units: ${unit || '(none)'}. Use mm, cm, or inches.`);
  }
}

export const MEASUREMENT_MAPPING: Record<string, keyof BodyMeasurements> = {
  height: 'heightCm', height_total: 'heightCm',
  bust_circ: 'bustCm', lowbust_circ: 'underbustCm', underbust_circ: 'underbustCm',
  waist_circ:'waistCm', hip_circ:'hipsCm',
  shoulder_tip_to_shoulder_tip_f:'shoulderWidthCm',
  leg_crotch_to_floor:'inseamCm', arm_upper_circ:'upperArmCm', leg_thigh_upper_circ:'thighCm',
};

export function parseMeasurements(text: string, sourceName: string): ImportPreview {
  const doc=parseXml(text), root=doc.documentElement.localName;
  if (!['vit','smis','vst','smms'].includes(root)) throw new Error('Expected a Valentina/Seamly measurement XML file (.vit, .smis, .vst, .smms).');
  const factor=unitToMm(doc.querySelector('unit')?.textContent ?? '');
  const isMultisize=root==='vst'||root==='smms';
  const warnings:string[]=[];
  if(isMultisize) warnings.push('Multisize table: only the stored base-size measurements are loaded. Height/size grading increments are not applied. For another size, export an individual .vit/.smis file first.');
  const nodes=Array.from(doc.querySelectorAll('body-measurements > m'));
  if(!nodes.length)throw new Error('This measurement file contains no body-measurements.');
  const values:Record<string,number>=Object.create(null) as Record<string,number>;
  const seen=new Set<string>();
  for(const node of nodes){
    const name=node.getAttribute('name') ?? '';
    if(!name||seen.has(name))throw new Error(`Missing or duplicate measurement identifier: ${name}`);
    seen.add(name);
  }
  let pending=[...nodes];
  const work:FormulaWork={done:0}; // ONLINE (F4): every try of every formula counts; past the budget the file is refused
  for(let pass=0;pending.length&&pass<100;pass++){
    const next:Element[]=[];
    for(const node of pending){
      const name=node.getAttribute('name')!;
      spendFormulaSteps(work,FORMULA_TRY_STEPS);
      try{values[name]=evaluateExpression(node.getAttribute(isMultisize?'base':'value')??'',values,work);}
      catch(error){if(error instanceof FormulaBudgetError)throw error;next.push(node);}
    }
    if(next.length===pending.length)break;
    pending=next;
  }
  if(pending.length)warnings.push(`Unresolved measurement formulas: ${pending.map(n=>n.getAttribute('name')).slice(0,20).join(', ')}${pending.length>20?'…':''}.`);
  const nativeVariables:Record<string,number>=Object.create(null) as Record<string,number>;
  const measurementValues:Partial<BodyMeasurements>={};
  const rows:Array<{name:string;value:number;mappedTo?:keyof BodyMeasurements}>=[];
  for(const [name,value] of Object.entries(values)){
    nativeVariables[name]=value*factor;
    // ONLINE (F5): only the mapping's own names; "constructor" or "__proto__" in a file maps to nothing.
    const key=Object.hasOwn(MEASUREMENT_MAPPING,name)?MEASUREMENT_MAPPING[name]:undefined;
    rows.push({name,value:value*factor/10,mappedTo:key});
    if(key&&value>0)measurementValues[key]=value*factor/10;
  }
  if(!Object.keys(measurementValues).length)warnings.push('No recognized positive body measurements match the mannequin controls. Resolved measurements can still be used by a companion pattern draft.');
  if(rows.some(r=>!r.mappedTo))warnings.push('Unmapped measurements remain available to native draft formulas; only the named matching body controls are changed.');
  return {sourceName,format:'measurements',contours:[],warnings,widthMm:1,heightMm:1,
    measurementValues,nativeVariables,measurementRows:rows};
}

type NativeObject={kind:'point';points:[Point2D]}|{kind:'curve';points:Point2D[]};
const errorMessage=(error:unknown)=>error instanceof Error?error.message:String(error);

export function parseNativePattern(text: string, sourceName: string, measurementsMm: Record<string,number>={}): ImportPreview {
  const doc=parseXml(text);
  if(doc.documentElement.localName!=='pattern')throw new Error('Expected a native Valentina/Seamly <pattern> document.');
  const unit=doc.querySelector('unit')?.textContent??'', factor=unitToMm(unit);
  const warnings:string[]=[];
  const variables:Record<string,number>=Object.create(null) as Record<string,number>;
  for(const [name,mm] of Object.entries(measurementsMm)) variables[name]=mm/factor;
  const objects=new Map<string,NativeObject>();
  const pointNames=new Map<string,string>();
  const neededLineVariables=new Set(text.match(/(?:AngleLine|Line)_[#@\p{L}\p{N}_]+/gu)??[]);
  const errors=new Map<string,string>();
  const calculations=Array.from(doc.querySelectorAll('calculation > *, modeling > *'));
  if(calculations.length>5000)throw new Error('This draft exceeds 5,000 construction objects. Export the finished pieces as SVG.');
  const ids=new Set<string>();
  for(const el of calculations){const id=el.getAttribute('id');if(id){if(ids.has(id))throw new Error(`The draft contains a duplicate object ID: ${id}`);ids.add(id);}}
  // ONLINE (Stage 6 review, F4): bounded names, and an index of the point pairs that Line_/AngleLine_ variables name.
  // A variable's two names are found by splitting it at each underscore, as names may contain underscores themselves.
  const pointElementNames=new Set<string>();
  for(const el of calculations){
    const name=el.localName==='point'?el.getAttribute('name'):null;if(!name)continue;
    if(name.length>MAX_POINT_NAME_LENGTH)throw new Error(`Point names may be at most ${MAX_POINT_NAME_LENGTH} characters; this draft has one of ${name.length.toLocaleString('en')}. Rename it in Valentina/Seamly and save again.`);
    pointElementNames.add(name);
  }
  if(neededLineVariables.size>MAX_LINE_VARIABLES)throw new Error(`This draft refers to ${neededLineVariables.size.toLocaleString('en')} different Line_ and AngleLine_ variables; at most ${MAX_LINE_VARIABLES.toLocaleString('en')} are read. Export the finished pieces as SVG.`);
  const linePartners=new Map<string,Set<string>>();
  const pair=(a:string,b:string)=>{const set=linePartners.get(a);if(set)set.add(b);else linePartners.set(a,new Set([b]));};
  for(const key of neededLineVariables){
    const names=key.slice(key.startsWith('AngleLine_')?10:5);
    if(names.length>2*MAX_POINT_NAME_LENGTH+1)continue;
    for(let at=names.indexOf('_');at>=0;at=names.indexOf('_',at+1)){
      const a=names.slice(0,at),b=names.slice(at+1);
      if(pointElementNames.has(a)&&pointElementNames.has(b)){pair(a,b);pair(b,a);}
    }
  }
  const work:FormulaWork={done:0};
  // ONLINE (F4): formulas read the variables in place; `CurrentLength` is set for the one formula that uses it.
  const formula=(el:Element,attr:string,extra?:{CurrentLength:number})=>{
    if(!extra)return evaluateExpression(el.getAttribute(attr)??'',variables,work);
    const had=Object.hasOwn(variables,'CurrentLength'),previous=variables.CurrentLength;
    variables.CurrentLength=extra.CurrentLength;
    try{return evaluateExpression(el.getAttribute(attr)??'',variables,work);}
    finally{if(had)variables.CurrentLength=previous;else delete variables.CurrentLength;}
  };
  const point=(id:string|null):Point2D=>{
    const o=objects.get(id??'');if(!o||o.kind!=='point')throw new Error(`Unresolved point ${id}`);return o.points[0];
  };
  const pointAttr=(el:Element,attr:string)=>point(el.getAttribute(attr));
  const polar=(origin:Point2D,length:number,angle:number):Point2D=>({x:origin.x+Math.cos(angle*Math.PI/180)*length,y:origin.y-Math.sin(angle*Math.PI/180)*length});
  // ONLINE (F4): the named points made so far, by name and in the order they were made.
  const namedIds=new Map<string,string[]>(),madeAt=new Map<string,number>();
  const registerPoint=(el:Element,p:Point2D)=>{
    if(!Number.isFinite(p.x)||!Number.isFinite(p.y))throw new Error('Invalid point coordinate');
    const id=el.getAttribute('id')!;objects.set(id,{kind:'point',points:[p]});
    const name=el.getAttribute('name');
    if(name){
      pointNames.set(id,name);
      // Native formulas may refer to a line between any already constructed named points.
      // ONLINE (F4): only points whose names a Line_/AngleLine_ variable pairs with this one, and of several points with
      // one name only the last made (it wrote last before), taken in the order they were made: the same values as before.
      const partners:string[]=[];
      for(const other of linePartners.get(name)??[]){const made=namedIds.get(other);if(made)partners.push(made[made.length-1]);}
      partners.sort((a,b)=>madeAt.get(a)!-madeAt.get(b)!);
      spendFormulaSteps(work,8*partners.length);
      if(!madeAt.has(id)){madeAt.set(id,madeAt.size);const made=namedIds.get(name);if(made)made.push(id);else namedIds.set(name,[id]);}
      for(const otherId of partners){
        const otherName=pointNames.get(otherId)!;
        if(otherId===id)continue;const q=point(otherId);
        const distance=Math.hypot(p.x-q.x,p.y-q.y);
        for(const key of [`Line_${otherName}_${name}`,`Line_${name}_${otherName}`])if(neededLineVariables.has(key))variables[key]=distance;
        const angle=(Math.atan2(q.y-p.y,p.x-q.x)*180/Math.PI+360)%360;
        const forward=`AngleLine_${otherName}_${name}`,reverse=`AngleLine_${name}_${otherName}`;
        if(neededLineVariables.has(forward))variables[forward]=angle;
        if(neededLineVariables.has(reverse))variables[reverse]=(angle+180)%360;
      }
    }
  };
  const registerCurve=(el:Element,curve:Point2D[])=>{
    if(curve.length<2)throw new Error('Empty curve');
    objects.set(el.getAttribute('id')!,{kind:'curve',points:curve});
    let length=0;for(let i=1;i<curve.length;i++)length+=Math.hypot(curve[i].x-curve[i-1].x,curve[i].y-curve[i-1].y);
    if(el.localName==='spline'){
      const a=pointNames.get(el.getAttribute('point1')??''),b=pointNames.get(el.getAttribute('point4')??'');
      if(a&&b){variables[`Spl_${a}_${b}`]=length;variables[`Spl_${b}_${a}`]=length;}
    }
  };
  const solve=(el:Element)=>{
    const type=el.getAttribute('type')??'', id=el.getAttribute('id')??'';
    if(!id)return;
    const reference=el.getAttribute('idObject');
    if(reference&&['modeling','modelingSpline','modelingPath','modelingArc','modelingElArc'].includes(type)){
      const source=objects.get(reference);if(!source)throw new Error(`Unresolved modeling reference ${reference}`);
      objects.set(id,source);return;
    }
    if(el.localName==='point'){
      switch(type){
        case 'single':registerPoint(el,{x:formula(el,'x'),y:formula(el,'y')});return;
        case 'endLine':registerPoint(el,polar(pointAttr(el,'basePoint'),formula(el,'length'),formula(el,'angle')));return;
        case 'alongLine':{
          const a=pointAttr(el,'firstPoint'),b=pointAttr(el,'secondPoint'),length=Math.hypot(b.x-a.x,b.y-a.y);
          if(length<1e-8)throw new Error('Zero-length source line');
          const target=formula(el,'length',{CurrentLength:length}),ratio=target/length;
          registerPoint(el,{x:a.x+(b.x-a.x)*ratio,y:a.y+(b.y-a.y)*ratio});return;
        }
        case 'pointOfIntersection':{
          const a=pointAttr(el,'firstPoint'),b=pointAttr(el,'secondPoint');registerPoint(el,{x:a.x,y:b.y});return;
        }
        case 'lineIntersect':{
          const a=pointAttr(el,'p1Line1'),b=pointAttr(el,'p2Line1'),c=pointAttr(el,'p1Line2'),d=pointAttr(el,'p2Line2');
          const dx=b.x-a.x,dy=b.y-a.y,ex=d.x-c.x,ey=d.y-c.y,den=dx*ey-dy*ex;
          if(Math.abs(den)<1e-10)throw new Error('Parallel construction lines');
          const t=((c.x-a.x)*ey-(c.y-a.y)*ex)/den;registerPoint(el,{x:a.x+t*dx,y:a.y+t*dy});return;
        }
        default:throw new Error(`Unsupported point operation ${type}`);
      }
    }
    if(el.localName==='line'){
      pointAttr(el,'firstPoint');pointAttr(el,'secondPoint');return;
    }
    if(el.localName==='spline'&&type==='simpleInteractive'){
      const a=pointAttr(el,'point1'),d=pointAttr(el,'point4');
      const b=polar(a,formula(el,'length1'),formula(el,'angle1'));
      const c=polar(d,formula(el,'length2'),formula(el,'angle2'));
      registerCurve(el,[a,...cubicPoints(a,b,c,d,48)]);return;
    }
    if(el.localName==='arc'&&type==='simple'){
      const center=pointAttr(el,'center'),radius=formula(el,'radius'),a1=formula(el,'angle1'),a2=formula(el,'angle2');
      if(radius<=0)throw new Error('Invalid arc radius');
      let sweep=(a2-a1+720)%360;if(sweep===0&&Math.abs(a2-a1)>=359.99)sweep=360;
      const count=Math.max(8,Math.min(200,Math.ceil(sweep/4)));
      const curve=Array.from({length:count+1},(_,i)=>polar(center,radius,a1+sweep*i/count));
      registerCurve(el,curve);
      const name=pointNames.get(el.getAttribute('center')??'');if(name){variables[`RadiusArc_${name}_${id}`]=radius;variables[`Arc_${name}_${id}`]=radius*sweep*Math.PI/180;}
      return;
    }
    throw new Error(`Unsupported ${el.localName} operation ${type||'(unknown)'}`);
  };
  const increments=Array.from(doc.querySelectorAll('increments > increment, variables > variable, previewCalculations > increment, customMeasurements > m'));
  let pending=[...calculations],pendingIncrements=[...increments];
  for(let pass=0;(pending.length||pendingIncrements.length)&&pass<100;pass++){
    let progressed=0;
    pendingIncrements=pendingIncrements.filter(el=>{
      const name=el.getAttribute('name');if(!name)return false;
      spendFormulaSteps(work,FORMULA_TRY_STEPS);
      try{variables[name]=formula(el,el.hasAttribute('formula')?'formula':'value');progressed++;return false;}
      catch(error){if(error instanceof FormulaBudgetError)throw error;errors.set(`variable ${name}`,errorMessage(error));return true;}
    });
    pending=pending.filter(el=>{
      spendFormulaSteps(work,FORMULA_TRY_STEPS);
      try{solve(el);errors.delete(el.getAttribute('id')??'');progressed++;return false;}
      catch(error){if(error instanceof FormulaBudgetError)throw error;errors.set(el.getAttribute('id')??'',errorMessage(error));return true;}
    });
    if(!progressed)break;
  }
  const contourEls=Array.from(doc.querySelectorAll('details > detail, pieces > piece'));
  if(!contourEls.length)warnings.push('No finished pattern pieces were found. In Valentina/Seamly, create pieces from the draft, then save again or export them as SVG.');
  const contours:ImportContour[]=[];
  for(const el of contourEls){
    const name=el.getAttribute('name')||`Piece ${contours.length+1}`;
    const nodes=Array.from(el.querySelectorAll(':scope > nodes > node, :scope > node'));
    const points:Point2D[]=[];
    let failure='';
    for(const node of nodes){
      if(node.getAttribute('excluded')==='true'||node.getAttribute('excluded')==='1')continue;
      const id=node.getAttribute('idObject')??'',object=objects.get(id);
      if(!object){failure=`object ${id}: ${errors.get(id)??'unresolved dependency'}`;break;}
      const seq=(node.getAttribute('reverse')==='1'||node.getAttribute('reverse')==='true')?[...object.points].reverse():object.points;
      points.push(...seq);
    }
    if(failure){warnings.push(`Skipped “${name}” — ${failure}. Export this piece as SVG for full-fidelity geometry.`);continue;}
    const outline=cleanOutline(points.map(p=>({x:p.x*factor,y:p.y*factor})));
    if(outline.length<3||Math.abs(signedArea(outline))<1){warnings.push(`Skipped “${name}” — no usable closed boundary.`);continue;}
    let allowance=10;
    try{if(el.hasAttribute('width'))allowance=formula(el,'width')*factor;}catch(error){if(error instanceof FormulaBudgetError)throw error;warnings.push(`“${name}”: unresolved seam-allowance formula; using 10 mm.`);}
    contours.push({id:`native-${el.getAttribute('id')??contours.length}`,name,points:outline,recommended:true,seamAllowanceMm:Math.max(0,Math.min(100,allowance))});
    if(contours.length>=MAX_CONTOURS){warnings.push(`Only the first ${MAX_CONTOURS} pieces are shown. Split the document to import more.`);break;}
  }
  if(pending.length){
    const summary=pending.slice(0,12).map(el=>`${el.getAttribute('name')??el.getAttribute('id')}: ${errors.get(el.getAttribute('id')??'')}`).join('; ');
    warnings.push(`${pending.length} construction objects could not be resolved. ${summary}${pending.length>12?'…':''}`);
  }
  if(pendingIncrements.length)warnings.push(`Unresolved variables: ${pendingIncrements.map(el=>el.getAttribute('name')).slice(0,20).join(', ')}.`);
  const linked=doc.querySelector('measurements')?.textContent?.trim();
  if(linked&&!Object.keys(measurementsMm).length)warnings.push(`This draft refers to “${linked}”. Select the matching .vit/.smis file together with the draft, or load it using “Add measurements”. External files are never fetched automatically.`);
  warnings.push('Native import creates fixed outlines in millimetres. Original parametric relationships, notches, labels, internal lines, and variable seam allowances are not retained. Inspect the preview against the original draft.');
  const b=bounds(contours.flatMap(c=>c.points));
  return {sourceName,format:'native',contours,warnings,widthMm:Math.max(1,b.width),heightMm:Math.max(1,b.height)};
}
