# usage: regions.sh variant.mjs drape.f32 [quality]
LIMIT=100000 YMIN=0 node fold.mjs "$1" "$2" "${3:-balanced}" 25 2>/dev/null | node -e "
const l=require('fs').readFileSync(0,'utf8').trim().split('\n').slice(1).map(JSON.parse).filter(o=>o.piece==='dress-front');
const reg={armL:o=>o.uv[0]<-100&&o.uv[0]>-200&&o.uv[1]>1285, armR:o=>o.uv[0]>100&&o.uv[0]<200&&o.uv[1]>1285, underbustL:o=>o.uv[0]<-90&&o.uv[0]>-190&&o.uv[1]>1090&&o.uv[1]<1230, underbustR:o=>o.uv[0]>90&&o.uv[0]<190&&o.uv[1]>1090&&o.uv[1]<1230};
console.log(Object.entries(reg).map(([k,f])=>k+' '+Math.max(0,...l.filter(f).map(o=>o.deg))).join('  '));"
