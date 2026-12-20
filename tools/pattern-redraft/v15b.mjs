import { build } from './gen.mjs';
const r = build({"strapLen":300,"strapW":38,"strapIn":86,"backStrapIn":76,"bustHalf":270,"pivotDeg":36,"frontSideExtra":[[223,900]],"frontHip":238,"frontKnee":306,"frontHem":392,"backHighHip":217,"backSideExtra":[[234,950],[259,900]],"backHip":269,"backKnee":339,"backHem":425,"walkSeams":true,"trueDarts":true,"armCtl":[0.03,13],"armSamples":5});
export const { pieces, seamLinks, info, edges } = r;
