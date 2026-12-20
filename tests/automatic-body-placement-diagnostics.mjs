// NEW: export a reproducible comparison using the real authored body and initial cloth meshes.
// This measures initial arrangement, not a browser screenshot or a simulated fit.
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { sampleSourceModule } from './sample-fixture.mjs';
const meshPath = process.argv[2];
if (!meshPath) throw new Error('Provide an output JSON path for the full diagnostic meshes.');
const body = await sampleSourceModule('../src/mannequin/mannequin.ts');
const { createBodyArrangementContext, arrangePiecesOnBody, analyseBodyPattern } = await sampleSourceModule('../src/project/bodyArrangement.ts');
const { createClothSimulationState, mapPatternPointToInitial3D } = await sampleSourceModule('../src/physics/clothMesh.ts');
const { getPatternOutlines } = await sampleSourceModule('../src/project/seamAllowance.ts');
const assets = body.parseMannequinAssets(JSON.parse(await readFile(new URL('../assets/models/makehuman-female.json',import.meta.url),'utf8')));
const baseline = JSON.parse(await readFile(new URL('./fixtures/body-placement-v1_4.json',import.meta.url),'utf8'));
const garment = JSON.parse(await readFile(new URL('../examples/sample-dress.dresser.json',import.meta.url),'utf8'));
const sourceSvg = await readFile(new URL('../examples/sample-pattern.svg',import.meta.url));
const seamLinks = garment.seamLinks.filter(seam=>seam.kind==='dart');
assert.equal(seamLinks.length,4);
const allBounds = (state,meta) => {
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
 for(let vertex=meta.startVertex;vertex<meta.startVertex+meta.vertexCount;vertex++) for(let axis=0;axis<3;axis++){
  const value=state.positions[vertex*3+axis]*1000;min[axis]=Math.min(min[axis],value);max[axis]=Math.max(max[axis],value);
 }
 return {min,max};
};
function measurements(pieces,state,collider){
 const contact={x:0,y:0,z:0,nx:0,ny:0,nz:0};let inside=0,maxCorrection=0;
 for(let i=0;i<state.vertexCount;i++){
  const x=state.positions[i*3],y=state.positions[i*3+1],z=state.positions[i*3+2];
  if(collider.project(x,y,z,0,contact)){inside++;maxCorrection=Math.max(maxCorrection,Math.hypot(contact.x-x,contact.y-y,contact.z-z)*1000);}
 }
 assert.ok(state.positions.every(Number.isFinite));
 return { vertices:state.vertexCount,triangles:state.pieceMetas.reduce((n,p)=>n+p.indices.length/3,0),simulatedSeconds:state.simTime,bodyContact:{testedVertices:state.vertexCount,insideVertices:inside,maxCorrectionMm:maxCorrection,marginMm:0,scope:'Every initial cloth vertex against the actual production body collider; finite samples do not establish continuous clearance.'},
 pieces:pieces.map((piece,i)=>{const a=analyseBodyPattern(piece),outlines=getPatternOutlines(piece);const reference=a.centerEdges.length?outlines.stitchEdges[a.centerEdges[0]]:null;const centerReference=reference?mapPatternPointToInitial3D({...piece,points:outlines.stitch},{x:(reference.a.x+reference.b.x)/2,y:(reference.a.y+reference.b.y)/2}).map(v=>v*1000):null;
 return {id:piece.id,name:piece.name,sourcePointCount:piece.points.length,widthMm:a.widthMm,heightMm:a.heightMm,positionMm:piece.placement3D.positionMm,rotationDeg:piece.placement3D.rotationDeg,boundsMm:allBounds(state,state.pieceMetas[i]),centerReferenceMm:centerReference};})};
}
const cases=[];let raw;
for(const heightCm of [150,170,195]){
 const settings={...structuredClone(body.DEFAULT_BODY_SETTINGS),measurements:{...body.DEFAULT_BODY_SETTINGS.measurements,heightCm}};
 const geometry=body.createMannequinGeometry(assets,settings,'T-pose'),collider=body.buildBodyCollider(geometry),context=createBodyArrangementContext(geometry);
 const beforePieces=structuredClone(baseline.pieces),arranged=arrangePiecesOnBody(beforePieces,context,{preferredPair:['sample-back','sample-back-mirrored']}),afterPieces=arranged.pieces;
 for(let i=0;i<beforePieces.length;i++){assert.deepEqual(afterPieces[i].points,beforePieces[i].points);assert.deepEqual(afterPieces[i].layoutOffsetMm,beforePieces[i].layoutOffsetMm);}
 const makeState=pieces=>createClothSimulationState(pieces,seamLinks,garment.fabric,26,{bodyCollider:collider,bodyHeightCm:heightCm,quality:'balanced',windStrength:0});
 const beforeState=makeState(beforePieces),afterState=makeState(afterPieces);
 const before=measurements(beforePieces,beforeState,collider),after=measurements(afterPieces,afterState,collider);
 assert.equal(after.bodyContact.insideVertices,0,'automatic initial mesh must not start inside the mannequin');
 const centre=after.pieces.slice(1).map(piece=>piece.centerReferenceMm[0]).sort((a,b)=>a-b);
 assert.ok(Math.abs(centre[0]+2)<1e-6&&Math.abs(centre[1]-2)<1e-6);
 const top=context.neckYmm+10;
 for(const piece of after.pieces)assert.ok(Math.abs(piece.boundsMm.max[1]-top)<0.001);
 const item={heightCm,pose:'T-pose',neckYmm:context.neckYmm,upperAnchorYmm:top,before,after,assignments:arranged.assignments};cases.push(item);
 if(heightCm===170){
  const cloth=state=>({positions:Array.from(state.positions),pieces:state.pieceMetas.map(meta=>({id:meta.pieceId,name:meta.pieceName,startVertex:meta.startVertex,indices:meta.indices}))});
  raw={description:'Numerical initial arrangement — not an app screenshot',metrics:item,body:{positions:Array.from(geometry.getAttribute('position').array),indices:Array.from(geometry.getIndex().array)},before:cloth(beforeState),after:cloth(afterState)};
 }
 geometry.dispose();
}
const report={description:'Numerical initial arrangement — not an app screenshot',version:'1.5.0',sourceSvg:'examples/sample-pattern.svg',sourceSvgSha256:createHash('sha256').update(sourceSvg).digest('hex'),baseline:{version:baseline.version,sourceModule:baseline.sourceModule,sourceModuleSha256:baseline.sourceModuleSha256,fixture:'tests/fixtures/body-placement-v1_4.json'},cuttingGeometry:'Original SVG front Outline 1 and half back Outline 3 plus its horizontal mirror; no rescaling or vertex changes.',seams:{count:seamLinks.length,description:'The four existing dart connections are retained. The capture is at t=0 before advancing simulation.'},cases,limitations:'Flat initial arrangement and sampled collider checks; not a draped fit, continuous collision proof, or live browser rendering.'};
await writeFile(new URL('../docs/verification/automatic-body-placement.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
await writeFile(meshPath,JSON.stringify(raw));
console.log(JSON.stringify({caseCount:cases.length,heightsCm:cases.map(c=>c.heightCm),insideAfter:cases.map(c=>c.after.bodyContact.insideVertices),defaultBody:cases[1].after.pieces.map(p=>({id:p.id,position:p.positionMm,centreReference:p.centerReferenceMm})),rawMesh:meshPath},null,2));
