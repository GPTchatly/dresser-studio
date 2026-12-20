// NEW: Browser-level regression tests exercise real DOMParser, SVGLoader and PDF.js, including physical scale.
import { evaluateExpression } from '../../src/import/expression';
import { bounds, contourToPiece, isSimplePolygon } from '../../src/import/geometry';
import { parseMeasurements, parseNativePattern, parseXml } from '../../src/import/native';
import { parseSvg } from '../../src/import/svg';
import { checkPdfImages, openPdf, pdfImageNote, previewPdfPage } from '../../src/import/pdf';

/** ONLINE: an A4 page with a black grey-scale image of `width` x `height` pixels and a 100 x 200 mm rectangle, built in memory. */
const deflate=async(size:number)=>new Uint8Array(await new Response(new Blob([new Uint8Array(size)]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
// ONLINE (review of Stage 1): `mask` gives the image a soft mask of that size; pdf.js sizes the decoded image by it.
async function pdfWithImage(width:number,height:number,mask?:{width:number;height:number}):Promise<Uint8Array>{
  const image=await deflate(width*height);
  const content='q 200 0 0 160 300 600 cm /Im1 Do Q 0 0 0 RG 1 w 100 100 283.465 566.929 re S';
  const chunks:Uint8Array[]=[],offsets:number[]=[];let length=0;
  const push=(part:string|Uint8Array)=>{const bytes=typeof part==='string'?new TextEncoder().encode(part):part;chunks.push(bytes);length+=bytes.length;};
  const object=(n:number,...body:(string|Uint8Array)[])=>{offsets[n]=length;push(`${n} 0 obj\n`);body.forEach(push);push('\nendobj\n');};
  push('%PDF-1.4\n');
  object(1,'<< /Type /Catalog /Pages 2 0 R >>');
  object(2,'<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  object(3,'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.276 841.89] /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>');
  object(4,`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
  object(5,`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 8 ${mask?'/SMask 6 0 R ':''}/Filter /FlateDecode /Length ${image.length} >>\nstream\n`,image,'\nendstream');
  const objects=[1,2,3,4,5];
  if(mask){
    const data=await deflate(mask.width*mask.height);
    // Padded, as a file may be, so that its size keys lie far from the start of the object.
    object(6,`<<${' '.repeat(9000)}/Width ${mask.width} /Height ${mask.height} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>\nstream\n`,data,'\nendstream');
    objects.push(6);
  }
  const xref=length;
  push(`xref\n0 ${objects.length+1}\n0000000000 65535 f \n${objects.map(n=>`${String(offsets[n]).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out=new Uint8Array(length);let at=0;for(const chunk of chunks){out.set(chunk,at);at+=chunk.length;}
  return out;
}

export interface ImportTestResult {name:string;passed:boolean;detail?:string}
export async function runImportTests():Promise<ImportTestResult[]> {
  const results:ImportTestResult[]=[];
  const assert=(condition:unknown,message:string)=>{if(!condition)throw new Error(message);};
  const near=(a:number,b:number,tolerance=.1)=>assert(Math.abs(a-b)<tolerance,`Expected ${b}, got ${a}`);
  const test=async(name:string,fn:()=>void|Promise<void>)=>{
    try{await fn();results.push({name,passed:true});}
    catch(error){results.push({name,passed:false,detail:error instanceof Error?error.message:String(error)});}
  };
  const load=async(path:string)=>{const response=await fetch(path);if(!response.ok)throw new Error(`Fixture not found: ${path}`);return response;};
  await test('Formula grammar: precedence, powers, signed values and referenced measurements',()=>{
    near(evaluateExpression('-2^2 + sqrt(81) + bust_circ / 4',{bust_circ:92}),28);
    near(evaluateExpression('2^3^2'),512);near(evaluateExpression('cos(60)*20'),10);
  });
  await test('Formula grammar rejects code, unknown identifiers and non-finite arithmetic',()=>{
    for(const text of ['globalThis.alert(1)','constructor(1)','missing/2','1/0','x=>1','Math.sqrt(4)']){
      let failed=false;try{evaluateExpression(text);}catch{failed=true;}assert(failed,`Accepted ${text}`);
    }
  });
  await test('XML rejects DTDs/entities and malformed documents',()=>{
    for(const text of ['<!DOCTYPE x [<!ENTITY file SYSTEM "file:///etc/passwd">]><x>&file;</x>','<pattern><broken></pattern>']){
      let failed=false;try{parseXml(text);}catch{failed=true;}assert(failed,'Unsafe/malformed XML was accepted');
    }
  });
  const measurements=parseMeasurements(await (await load('/examples/demo-measurements.smis')).text(),'demo-measurements.smis');
  await test('SeamlyMe maps official identifiers and preserves auxiliary formula values',()=>{
    near(measurements.measurementValues?.bustCm??0,92);
    near(measurements.measurementValues?.underbustCm??0,78);
    near(measurements.nativeVariables?.['@half_bust']??0,460);
  });
  await test('Measurement inches convert exactly to centimetres',()=>{
    const p=parseMeasurements('<vit><unit>in</unit><body-measurements><m name="waist_circ" value="30"/></body-measurements></vit>','inch.vit');
    near(p.measurementValues?.waistCm??0,76.2,.001);
  });
  await test('Multisize base values are disclosed without pretending to apply grading',()=>{
    const p=parseMeasurements('<smms><unit>cm</unit><body-measurements><m name="bust_circ" base="90" size_increase="4" height_increase="0"/></body-measurements></smms>','base.smms');
    near(p.measurementValues?.bustCm??0,90);assert(p.warnings.some(w=>w.includes('base-size')),'Missing base-size warning');
  });
  for(const extension of ['val','sm2d']){
    await test(`Native ${extension}: formulas, modeling references, cubic boundary and exact dimensions`,async()=>{
      const p=parseNativePattern(await(await load(`/examples/demo-pattern.${extension}`)).text(),`demo.${extension}`,measurements.nativeVariables);
      assert(p.contours.length===1,JSON.stringify(p.warnings));
      const b=bounds(p.contours[0].points);near(b.width,250);near(b.height,600);
      assert(p.contours[0].points.length>6,'Cubic curve was reduced to a straight edge');
      near(p.contours[0].seamAllowanceMm??0,10);
    });
  }
  await test('Missing companion measurements skip dependent native pieces, with named explanation',async()=>{
    const p=parseNativePattern(await(await load('/examples/demo-pattern.val')).text(),'without-measurements.val');
    assert(p.contours.length===0,'Guessed a missing measurement');assert(p.warnings.some(w=>w.includes('bust_circ')),'No named missing formula');
  });
  await test('Unsupported native constructions are reported; partial piece is never invented',async()=>{
    const p=parseNativePattern(await(await load('/tests/import/unsupported.val')).text(),'unsupported.val');
    assert(p.contours.length===0,'Imported incomplete geometry');assert(p.warnings.some(w=>w.includes('Unsupported')),'No warning');
  });
  await test('SVG viewBox and nested transforms preserve mm and ignore page borders by default',async()=>{
    const p=parseSvg(await(await load('/tests/import/unit-scale.svg')).text(),'units.svg');
    assert(p.contours.length===1,'Expected one path');const b=bounds(p.contours[0].points);
    near(b.width,100);near(b.height,200);near(b.minX,10);near(b.minY,20);
    const demo=parseSvg(await(await load('/examples/two-panel-pattern.svg')).text(),'demo.svg');
    assert(demo.contours.filter(c=>c.recommended).length===2,'Page border was selected or panel omitted');
    for(const c of demo.contours.filter(c=>c.recommended)){const b=bounds(c.points);near(b.width,175);near(b.height,550);}
  });
  await test('Import scaling preserves shape, rejects crossing outlines and records explicit anchors',()=>{
    const contour={id:'a',name:'test',points:[{x:0,y:0},{x:100,y:0},{x:100,y:200},{x:0,y:200}],recommended:true};
    const p=contourToPiece(contour,0,1.5,'back',true);
    const b=bounds(p.points);near(b.width,150);near(b.height,300);near(b.maxY,1450);
    assert(p.arrangement==='flat'&&p.pinTop===true&&p.side==='back','Import metadata missing');
    assert(!isSimplePolygon([{x:0,y:0},{x:100,y:100},{x:0,y:100},{x:100,y:0}]),'Crossing outline accepted');
    near(bounds(contourToPiece(contour,0,20,'front',false).points).height,4000);
    let oversizedRejected=false;try{contourToPiece(contour,0,20.01,'front',false);}catch{oversizedRejected=true;}
    assert(oversizedRejected,'An imported panel exceeded the shared 4 metre project limit');
  });
  await test('PDF.js real vector import: page scale, graphics transforms and revisiting cached pages',async()=>{
    const response=await load('/examples/vector-pattern.pdf');
    const session=await openPdf(new File([await response.blob()],'vector.pdf',{type:'application/pdf'}));
    try{
      const one=await previewPdfPage(session,1);near(one.widthMm,210);near(one.heightMm,297);
      const c=one.contours.find(c=>Math.abs(bounds(c.points).width-100)<.1&&Math.abs(bounds(c.points).height-200)<.1);
      assert(c,'100 x 200 mm panel not extracted');
      const two=await previewPdfPage(session,2);assert(two.contours.some(c=>{const b=bounds(c.points);return Math.abs(b.width-100)<.1&&Math.abs(b.height-200)<.1;}),'Transformed rectangle dimensions incorrect');
      const again=await previewPdfPage(session,1);assert(again.contours.length===one.contours.length,'Page revisit lost vector paths');
    }finally{await session.destroy();}
  });
  // ONLINE (opened-file bound 2): an embedded image above 16 megapixels is left out of the page image
  // with a note, and the page's vectors are read as usual; an image of exactly 16 megapixels still opens.
  await test('PDF with an embedded image above 16 megapixels: the image is left out with a note, vectors still read',async()=>{
    const note=pdfImageNote({largest:{width:5000,height:4000},unchecked:0})!;
    assert(note.startsWith('This PDF has an embedded image of 5,000 × 4,000 pixels. Images above 16 megapixels'),note);
    const maskNote=pdfImageNote({largest:{width:6000,height:6000},unchecked:0})!;
    for(const [width,height,mask,expected] of [[5000,4000,undefined,note],[4000,4000,undefined,null],[1,1,{width:6000,height:6000},maskNote]] as const){
      const session=await openPdf(new File([await pdfWithImage(width,height,mask)],'image.pdf',{type:'application/pdf'}));
      try{
        const page=await previewPdfPage(session,1);
        const shown=page.warnings.find(w=>w.startsWith('This PDF has an embedded image'))??null;
        assert(shown===expected,`${width} x ${height}${mask?' with a soft mask':''}: note ${JSON.stringify(shown)}`);
        assert(page.imageUrl?.startsWith('data:image/png'),'Missing PDF page image');
        assert(page.contours.some(c=>Math.abs(bounds(c.points).width-100)<.1&&Math.abs(bounds(c.points).height-200)<.1),'100 x 200 mm panel not extracted');
      }finally{await session.destroy();}
    }
  });
  // ONLINE (review of Stage 1): what the byte scan sees, and that it stays linear in the file's size.
  await test('PDF image scan: masks, codestream headers, unreadable sizes, and linear time',()=>{
    const scan=(text:string|Uint8Array)=>checkPdfImages(typeof text==='string'?new TextEncoder().encode(text):text);
    const same=(a:unknown,b:unknown,what:string)=>assert(JSON.stringify(a)===JSON.stringify(b),`${what}: ${JSON.stringify(a)}`);
    same(scan('5 0 obj << /Subtype /Image /Width 50 0 R /Height 9000 >> stream\nx\nendstream'),{largest:null,unchecked:1},'size by reference');
    same(scan('5 0 obj << /Wid#74h 100000 /Height 9000 >> stream\nx\nendstream'),{largest:null,unchecked:1},'escaped name');
    same(scan('5 0 obj << /W 100 /H 200 >> stream\nx\nendstream'),{largest:{width:100,height:200},unchecked:0},'short keys');
    same(scan('9 0 obj << /Type /XRef /W [1 2 1] /Size 4 >> stream\nx\nendstream'),{largest:null,unchecked:0},'cross-reference stream');
    same(scan('9 0 obj << /Width 1 /Height 1 /Filter [/FlateDecode /DCTDecode] >> stream\nx\nendstream'),{largest:{width:1,height:1},unchecked:1},'compressed JPEG');
    const jpeg=new Uint8Array([0xff,0xd8,0xff,0xc0,0,17,8,0x4e,0x20,0x4e,0x20,3,1,0x22,0,2,0x11,1,3,0x11,1,0xff,0xd9]);
    const dct=new Uint8Array([...new TextEncoder().encode('7 0 obj << /Width 10 /Height 10 /Filter /DCTDecode >> stream\r\n'),...jpeg,...new TextEncoder().encode('\nendstream')]);
    same(scan(dct),{largest:{width:20000,height:20000},unchecked:0},'JPEG header larger than its dictionary');
    // pdf.js reads /F before /Filter; a filter given by reference, or an array holding one, cannot be read here.
    const withFilter=(filter:string)=>new Uint8Array([...new TextEncoder().encode(`7 0 obj << /Width 10 /Height 10 ${filter} >> stream\n`),...jpeg,...new TextEncoder().encode('\nendstream')]);
    same(scan(withFilter('/F /DCT')),{largest:{width:20000,height:20000},unchecked:0},'abbreviated filter key');
    same(scan(withFilter('/Filter 12 0 R')),{largest:{width:10,height:10},unchecked:1},'filter by reference');
    same(scan(withFilter('/Filter [/FlateDecode 12 0 R]')),{largest:{width:10,height:10},unchecked:1},'filter array holding a reference');
    const siz=new Uint8Array(24);siz.set([0xff,0x4f,0xff,0x51,0,41,0,0, 0,0,0x75,0x30, 0,0,0x75,0x30, 0,0,0,0, 0,0,0,0]);
    const jpx=new Uint8Array([...new TextEncoder().encode('8 0 obj << /Width 1 /Height 1 /Filter /JPXDecode >> stream\n'),...siz,...new TextEncoder().encode('\nendstream')]);
    same(scan(jpx),{largest:{width:30000,height:30000},unchecked:0},'JPEG 2000 codestream larger than its dictionary');
    same(scan('3 0 obj << /Width 1 /Height 1 /Filter /JBIG2Decode >> stream\nx\nendstream'),{largest:{width:1,height:1},unchecked:1},'JBIG2');
    const started=performance.now();
    scan('1 0 obj '+'/Subtype/Image /Width 1 '.repeat(100_000)+' stream'.repeat(50_000));
    const seconds=(performance.now()-started)/1000;
    assert(seconds<2,`A 3.6 MB hostile file took ${seconds.toFixed(1)} s to scan`);
  });
  await test('Scanned PDF provides a page image and an honest tracing fallback',async()=>{
    const response=await load('/examples/scanned-pattern.pdf');
    const session=await openPdf(new File([await response.blob()],'scan.pdf',{type:'application/pdf'}));
    try{
      const p=await previewPdfPage(session,1);assert(p.imageUrl?.startsWith('data:image/png'),'Missing PDF image');
      assert(p.contours.length===0,'Raster was misrepresented as editable vectors');assert(p.warnings.some(w=>w.includes('Trace outline')),'No tracing guidance');
    }finally{await session.destroy();}
  });
  return results;
}
