// NEW: independent numerical enclosure and repeated-copy review of production helpers.
import { writeFile } from 'node:fs/promises';
import { sampleSourceModule } from './sample-fixture.mjs';
const { getPiecePlacementBoundsMm, createDuplicateCopy, placeCopiedPiece } = await sampleSourceModule('../src/project/patternPlacement.ts');
const { getPatternOutlines } = await sampleSourceModule('../src/project/seamAllowance.ts');
const { mapPatternPointToInitial3D } = await sampleSourceModule('../src/physics/clothMesh.ts');
let seed = 930459, probes = 0, accepted = 0, rejectedAllowance = 0, maxEscapeMm = 0;
const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 4294967296; };
const inside = (p, points) => { let result = false; for(let i=0,j=points.length-1;i<points.length;j=i++){ const a=points[i],b=points[j]; if((a.y>p.y)!==(b.y>p.y)&&p.x<(b.x-a.x)*(p.y-a.y)/(b.y-a.y)+a.x) result=!result; } return result; };
for(let sample=0;sample<160;sample++){
  const width=40+random()*700,height=50+random()*1200;
  const piece={id:`test-${sample}`,name:'Review',side:'back',arrangement:'flat',color:'#ffffff',seamAllowanceMm:5+random()*15,seamAllowanceMode:['none','outside','inside'][sample%3],
    points:sample%2?[{x:0,y:0},{x:width,y:0},{x:width,y:height},{x:width*.6,y:height},{x:width*.3,y:height*.4},{x:0,y:height}]:[{x:0,y:0},{x:width,y:0},{x:width,y:height},{x:0,y:height}],
    placement3D:{positionMm:[random()*1000-500,random()*2000,random()*1000-500],rotationDeg:[random()*720-360,random()*720-360,random()*720-360],curvature:{axis:sample%2?'x':'y',amount:random()*3-1.5}}};
  const outlines=getPatternOutlines(piece); if(outlines.error){rejectedAllowance++;continue;}
  const bounds=getPiecePlacementBoundsMm(piece), mappedPiece={...piece,points:outlines.stitch}; accepted++;
  const probe=p=>{const values=mapPatternPointToInitial3D(mappedPiece,p).map(v=>v*1000);probes++;values.forEach((v,a)=>{maxEscapeMm=Math.max(maxEscapeMm,bounds.min[a]-v,v-bounds.max[a]);});};
  for(const polygon of [outlines.cut,outlines.stitch]){
    for(let i=0;i<polygon.length;i++){const a=polygon[i],b=polygon[(i+1)%polygon.length];for(let j=0;j<=80;j++)probe({x:a.x+(b.x-a.x)*j/80,y:a.y+(b.y-a.y)*j/80});}
    const xs=polygon.map(p=>p.x),ys=polygon.map(p=>p.y),minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
    for(let x=0;x<=20;x++)for(let y=0;y<=20;y++){const p={x:minX+(maxX-minX)*x/20,y:minY+(maxY-minY)*y/20};if(inside(p,polygon))probe(p);}
  }
}
if(maxEscapeMm>1e-6)throw Error(`Bounds escape ${maxEscapeMm} mm`);
const base={id:'copy-base',name:'Copy',side:'back',arrangement:'flat',color:'#ffffff',seamAllowanceMm:0,seamAllowanceMode:'none',points:[{x:-100,y:0},{x:100,y:0},{x:100,y:300},{x:-100,y:300}],placement3D:{positionMm:[0,1000,-260],rotationDeg:[0,180,0],curvature:{axis:'x',amount:0}}};
const repeated=[];
for(const mode of ['x-positive','x-negative','y-positive','y-negative','z-positive','z-negative'])for(const gapMm of [0,40]){
  const pieces=[base];
  for(let i=0;i<8;i++)pieces.push(placeCopiedPiece(createDuplicateCopy(base,`copy-${mode}-${gapMm}-${i}`),base,{mode,gapMm,occupiedPieces:pieces}));
  const axis=mode.startsWith('x')?0:mode.startsWith('y')?1:2,sign=mode.endsWith('positive')?1:-1;
  const bounds=pieces.map(p=>getPiecePlacementBoundsMm(p));
  let minGap=Infinity;
  for(let i=1;i<bounds.length;i++)for(let j=0;j<i;j++){const distance=sign>0?bounds[i].min[axis]-bounds[j].max[axis]:bounds[j].min[axis]-bounds[i].max[axis];minGap=Math.min(minGap,distance);}
  if(minGap<gapMm-1e-6)throw Error(`Copy overlap ${mode}, ${gapMm}: ${minGap}`);
  repeated.push({mode,gapMm,minGapMm:minGap,positions:pieces.map(p=>p.placement3D.positionMm)});
}
const report={acceptedCases:accepted,rejectedAllowanceCases:rejectedAllowance,probes,maxEscapeMm,repeatedCopies:repeated};
await writeFile(new URL('../docs/verification/placement-properties.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
console.log(JSON.stringify({acceptedCases:accepted,rejectedAllowanceCases:rejectedAllowance,probes,maxEscapeMm,repeatedCopyScenarios:repeated.length}));
