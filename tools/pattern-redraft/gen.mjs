// Parametric draft of the default camisole maxi dress (pattern y = body height in mm at the side, x from CF/CB).
// Front: side bust darts made by pivoting the underarm block about the bust point; open, lowered armholes;
// straps set in from the shoulder edge and cut to the measured path. Back: camisole bodice + flared skirt halves
// with waist darts and a swayback CB. Exports build(params) -> { pieces, seamLinks, info }.
const r1 = (v) => Math.round(v * 10) / 10;
const P = (x, y) => ({ x: r1(x), y: r1(y) });
const rot = (p, c, deg) => { const a = deg * Math.PI / 180, dx = p.x - c.x, dy = p.y - c.y; return { x: c.x + dx * Math.cos(a) - dy * Math.sin(a), y: c.y + dx * Math.sin(a) + dy * Math.cos(a) }; };
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const polyLen = (pts) => pts.slice(1).reduce((s, p, i) => s + dist(p, pts[i]), 0);
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
// quadratic Bezier samples between a and b with control c (excluding a, including b)
const curve = (a, c, b, n) => Array.from({ length: n }, (_, i) => { const t = (i + 1) / n; return { x: (1 - t) ** 2 * a.x + 2 * (1 - t) * t * c.x + t * t * b.x, y: (1 - t) ** 2 * a.y + 2 * (1 - t) * t * c.y + t * t * b.y }; });

export const DEFAULTS = {
  // front
  cfTop: 1272, necklineCtl: [52, 1292],
  apex: [112, 1240], pivotDeg: 22, dartTipBack: 32, dartY: 1222, bustHalf: 276, sideTopAbove: 26,
  strapIn: 94, strapW: 32, strapTopAboveApex: 111,
  frontWaist: 216, frontHighHip: 220, frontHip: 258, frontKnee: 318, frontHem: 405, hemY: 205, hemRise: 12,
  // back
  backTop: 1252, backStrapIn: 96, backStrapY: 1272, backSideTop: 1249, backBust: 214, backWaist: 172,
  skirtDart: 36, skirtDartX: 92, skirtDartTip: 965, swayback: 12, backHighHip: 212, backHip: 265, backKnee: 322, backHem: 412,
  // straps
  strapLen: 338, strapX: 100, strapArcY: 1418,
  waistY: 1095, highHipY: 1000, hipY: 860, kneeY: 500,
  frontSideExtra: [], backSideExtra: [], // extra side-seam points between high hip and hip, [x, y], top to bottom
};

export function build(params = {}) {
  const p = { ...DEFAULTS, ...params };
  const info = {};
  const A = { x: p.apex[0], y: p.apex[1] };
  // ---- front, right half (x >= 0), base layout (dart closed) ----
  const S1 = { x: p.strapIn, y: A.y + p.strapTopAboveApex }, S2 = { x: p.strapIn + p.strapW, y: S1.y };
  const B0 = { x: p.bustHalf, y: p.dartY };                       // side seam at the dart line
  const U0 = { x: p.bustHalf - 3, y: p.dartY + p.sideTopAbove };  // side top (underarm point), dart closed
  // pivot the underarm block about the bust point: opens the side dart, closes the underarm gape
  const U = rot(U0, A, p.pivotDeg), DU = rot(B0, A, p.pivotDeg), DL = { ...B0 };
  // dart tip: shortened from the apex toward the dart mouth midpoint
  const mid = lerp(DU, DL, 0.5), tdir = { x: mid.x - A.x, y: mid.y - A.y }, tl = Math.hypot(tdir.x, tdir.y);
  const DT = { x: A.x + tdir.x / tl * p.dartTipBack, y: A.y + tdir.y / tl * p.dartTipBack };
  info.dartIntake = dist(DU, DL); info.dartLegs = [dist(DT, DU), dist(DT, DL)];
  // underarm scoop from S2 to U: control below the chord
  // armCtl [t, drop]: the control sits t of the way from S2 to U and `drop` mm below the lower end, so the armhole
  // falls steeply from the strap down the side of the bust instead of leaving it sideways (no wing over the armpit).
  const uaCtl = p.armCtl ? { x: S2.x + (U.x - S2.x) * p.armCtl[0], y: Math.min(S2.y, U.y) - p.armCtl[1] }
    : { x: S2.x + (U.x - S2.x) * 0.55, y: Math.min(S2.y, U.y) + (Math.abs(S2.y - U.y)) * 0.15 - 6 };
  const underarm = curve(S2, uaCtl, U, p.armSamples ?? 4);
  info.underarm = polyLen([S2, ...underarm]);
  const N0 = { x: 0, y: p.cfTop };
  const neck = curve(N0, { x: p.necklineCtl[0], y: p.necklineCtl[1] }, S1, 3);
  info.neckline = polyLen([N0, ...neck]);
  const W = { x: p.frontWaist, y: p.waistY }, HH = { x: p.frontHighHip, y: p.highHipY }, H = { x: p.frontHip, y: p.hipY }, K = { x: p.frontKnee, y: p.kneeY };
  const FX = p.frontSideExtra.map(([x, y]) => ({ x, y }));
  const Hm = { x: p.frontHem, y: p.hemY + p.hemRise }, Hmid = { x: p.frontHem * 0.5, y: p.hemY + 1 }, C = { x: 0, y: p.hemY };
  // right half in clockwise order from CF top
  const frontRight = [N0, ...neck.slice(0, -1), S1, S2, ...underarm.slice(0, -1), U, DU, DT, DL, W, HH, ...FX, H, K, Hm, Hmid, C].map((q) => P(q.x, q.y));
  const mirror = (pts) => pts.map((q) => P(-q.x, q.y));
  const frontPts = [...frontRight, ...mirror(frontRight.slice(1, -1)).reverse()];
  const fi = (q) => frontPts.findIndex((t) => t.x === r1(q.x) && t.y === r1(q.y));
  const fim = (q) => frontPts.findIndex((t) => t.x === r1(-q.x) && t.y === r1(q.y));
  info.frontSideUpper = dist(U, DU) + dist(DL, W);
  info.frontSideLower = polyLen([W, HH, ...FX, H, K, Hm]);

  // ---- back bodice, right half ----
  const BB0 = { x: 0, y: p.backTop }, BS1 = { x: p.backStrapIn, y: p.backStrapY }, BS2 = { x: p.backStrapIn + p.strapW, y: p.backStrapY };
  // back side top height chosen so the back side seam equals the front's (dart excluded)
  const BWt = { x: p.backWaist, y: p.waistY };
  const needed = info.frontSideUpper, bx = p.backBust - p.backWaist;
  const BU = { x: p.backBust, y: p.waistY + Math.sqrt(Math.max(0, needed * needed - bx * bx)) };
  info.backSideTop = BU.y;
  const bneck = curve(BB0, { x: p.backStrapIn * 0.55, y: p.backTop + 2 }, BS1, 2);
  const bua = curve(BS2, { x: BS2.x + (BU.x - BS2.x) * 0.5, y: Math.min(BS2.y, BU.y) - 4 }, BU, 3);
  info.backUnderarm = polyLen([BS2, ...bua]);
  const BWc = { x: 0, y: p.waistY };
  const backRight = [BB0, ...bneck.slice(0, -1), BS1, BS2, ...bua.slice(0, -1), BU, BWt, BWc].map((q) => P(q.x, q.y));
  const backPts = [...backRight, ...mirror(backRight.slice(1, -1)).reverse()];
  const bi = (q) => backPts.findIndex((t) => t.x === r1(q.x) && t.y === r1(q.y));
  const bim = (q) => backPts.findIndex((t) => t.x === r1(-q.x) && t.y === r1(q.y));

  // ---- back skirt, right half piece (x >= 0) ----
  const K0 = { x: 0, y: p.waistY - p.swayback };
  const sideW = { x: p.backWaist + p.skirtDart, y: p.waistY };
  const m1x = p.skirtDartX - p.skirtDart / 2, m2x = p.skirtDartX + p.skirtDart / 2;
  const wy = (x) => K0.y + (sideW.y - K0.y) * Math.min(1, x / (sideW.x * 0.6)); // swayback blends out by 60% of the waist
  const M1 = { x: m1x, y: wy(m1x) }, M2 = { x: m2x, y: wy(m2x) }, MT = { x: p.skirtDartX, y: p.skirtDartTip };
  if (p.trueDarts) { // equal dart legs: both mouth points at the mean leg length from the tip, along their own legs
    const L = (dist(MT, M1) + dist(MT, M2)) / 2;
    for (const M of [M1, M2]) { const d = dist(MT, M); M.x = MT.x + (M.x - MT.x) * L / d; M.y = MT.y + (M.y - MT.y) * L / d; }
  }
  const bHH = { x: p.backHighHip, y: p.highHipY }, bH = { x: p.backHip, y: p.hipY }, bK = { x: p.backKnee, y: p.kneeY };
  let BX = p.backSideExtra.map(([x, y]) => ({ x, y }));
  // walk the seams notch to notch: every back side corner that shares a level with a front corner (high hip, seat, hip,
  // knee) is moved up/down so its seam length from the waist equals the front's; corners between them move with the next one.
  info.hipNotchMismatch = polyLen([sideW, bHH, ...BX, bH]) - polyLen([W, HH, ...FX, H]);
  if (p.walkSeams) {
    const front = [W, HH, ...FX, H, K], back = [sideW, bHH, ...BX, bH, bK];
    const fCum = front.map((_, i) => polyLen(front.slice(0, i + 1)));
    const partner = back.map((q, i) => (i === 0 ? 0 : front.findIndex((f) => Math.abs(f.y - q.y) < 0.5)));
    for (let pass = 0; pass < 40; pass++) {
      let worst = 0;
      for (let j = 1; j < back.length; j++) {
        if (partner[j] < 0) continue;
        const err = polyLen(back.slice(0, j + 1)) - fCum[partner[j]];
        worst = Math.max(worst, Math.abs(err));
        // move this corner (and the unpartnered corners just above it, proportionally) by err
        let i = j - 1; while (i > 0 && partner[i] < 0) i--;
        for (let k = i + 1; k <= j; k++) back[k].y += err * (k - i) / (j - i);
      }
      if (worst < 0.01) break;
    }
    info.backHipY = bH.y; info.backCornersY = back.map((q) => q.y);
  }
  // back hem side height equalises the side seam with the front's lower side seam
  const lowerFixed = polyLen([sideW, bHH, ...BX, bH, bK]);
  const rest = info.frontSideLower - lowerFixed; // remaining length K->hem
  const dxh = p.backHem - bK.x, dyh = Math.sqrt(Math.max(1, rest * rest - dxh * dxh));
  const bHm = { x: p.backHem, y: bK.y - dyh };
  info.backHemSideY = bHm.y;
  const bHmid = { x: p.backHem * 0.5, y: p.hemY + 1 }, bC = { x: 0, y: p.hemY };
  const skirtRight = [K0, M1, MT, M2, sideW, bHH, ...BX, bH, bK, bHm, bHmid, bC].map((q) => P(q.x, q.y));
  const skirtLeft = [P(-sideW.x, sideW.y), P(-M2.x, M2.y), P(-MT.x, MT.y), P(-M1.x, M1.y), P(K0.x, K0.y), P(bC.x, bC.y), P(-bHmid.x, bHmid.y), P(-bHm.x, bHm.y), P(-bK.x, bK.y), P(-bH.x, bH.y), ...BX.slice().reverse().map((q) => P(-q.x, q.y)), P(-bHH.x, bHH.y)];
  info.skirtWaist = dist(K0, M1) + dist(M2, sideW);
  info.bodiceWaistHalf = p.backWaist;

  // ---- straps ----
  // straps drawn in the garment's frame: the front end sits at the front strap edge's height, the strap rising from it
  const sTop = S1.y + p.strapLen;
  const strap = (x0) => [P(x0, sTop), P(x0 + p.strapW, sTop), P(x0 + p.strapW, S1.y), P(x0, S1.y)];
  const leftStrap = strap(-(p.strapX + p.strapW)), rightStrap = strap(p.strapX);

  const pieces = [
    { id: 'dress-front', name: 'Dress front', side: 'front', seamAllowanceMm: 10, color: '#ffffff', symmetry: true, points: frontPts,
      placement3D: { positionMm: [0, 770, 160], rotationDeg: [0, 0, 0], curvature: { axis: 'x', amount: 0.22 } } },
    { id: 'left-strap', name: 'Left strap', side: 'front', seamAllowanceMm: 6, color: '#ffffff', points: leftStrap,
      placement3D: { positionMm: [-(p.strapX + p.strapW / 2), p.strapArcY, 0], rotationDeg: [0, 0, 0], curvature: { axis: 'y', amount: 0.05 } } },
    { id: 'right-strap', name: 'Right strap', side: 'front', seamAllowanceMm: 6, color: '#ffffff', points: rightStrap,
      placement3D: { positionMm: [p.strapX + p.strapW / 2, p.strapArcY, 0], rotationDeg: [0, 0, 0], curvature: { axis: 'y', amount: 0.05 } } },
    { id: 'back-bodice', name: 'Back bodice', side: 'back', seamAllowanceMm: 10, color: '#ffffff', symmetry: true, points: backPts,
      placement3D: { positionMm: [0, 1175, -140], rotationDeg: [0, 180, 0], curvature: { axis: 'x', amount: -0.2 } } },
    { id: 'left-back-skirt', name: 'Left back skirt', side: 'back', seamAllowanceMm: 10, color: '#ffffff', points: skirtLeft,
      placement3D: { positionMm: [-120, 650, -160], rotationDeg: [0, 180, 0], curvature: { axis: 'x', amount: -0.18 } } },
    { id: 'right-back-skirt', name: 'Right back skirt', side: 'back', seamAllowanceMm: 10, color: '#ffffff', points: skirtRight,
      placement3D: { positionMm: [120, 650, -160], rotationDeg: [0, 180, 0], curvature: { axis: 'x', amount: -0.18 } } },
  ];
  // edge index helpers
  const edgesBetween = (pts, from, to) => { const out = []; for (let i = from; i !== to; i = (i + 1) % pts.length) out.push(i); return out; };
  const fe = (a, b) => edgesBetween(frontPts, fi(a), fi(b));          // right side, contour order
  const fem = (a, b) => edgesBetween(frontPts, fim(a), fim(b));       // left side: a, b given as right-half points, contour runs bottom->top
  const one = (list) => ({ fromEdge: list[0] });
  // front darts (right: legs DU->DT and DT->DL; left mirrored: DL'->DT' and DT'->DU')
  const fDartR = [fi(DU), fi(DT)], fDartL = [fim(DL), fim(DT)];
  const sideR = [fi(U), fi(DL), ...fe(DL, W).slice(1)]; // U->DU, DL->W
  const sideRupper = [fi(U), ...fe(DL, W)];
  const sideL = [...fem(W, DL), fim(DU)];               // W'->DL', DU'->U'
  const skirtSideR = fe(W, Hm), skirtSideL = fem(Hm, W);
  const sR = (q) => skirtRight.findIndex((t) => t.x === r1(q.x) && t.y === r1(q.y));
  const sL = (q) => skirtLeft.findIndex((t) => t.x === r1(q.x) && t.y === r1(q.y));
  const seamLinks = [
    { id: 'strap-l-front', fromPieceId: 'left-strap', toPieceId: 'dress-front', fromEdge: 2, toEdge: fim(S2), reverse: true, color: '#b69464' },
    { id: 'strap-l-back', fromPieceId: 'left-strap', toPieceId: 'back-bodice', fromEdge: 0, toEdge: bim(BS2), color: '#b69464' },
    { id: 'strap-r-front', fromPieceId: 'right-strap', toPieceId: 'dress-front', fromEdge: 2, toEdge: fi(S1), reverse: true, color: '#b69464' },
    { id: 'strap-r-back', fromPieceId: 'right-strap', toPieceId: 'back-bodice', fromEdge: 0, toEdge: bi(BS1), color: '#b69464' },
    { id: 'front-dart-r', fromPieceId: 'dress-front', toPieceId: 'dress-front', fromEdge: fDartR[0], toEdge: fDartR[1], fromEdges: [fDartR[0]], toEdges: [fDartR[1]], kind: 'dart', reverse: true, color: '#cf8c4e' },
    { id: 'front-dart-l', fromPieceId: 'dress-front', toPieceId: 'dress-front', fromEdge: fDartL[0], toEdge: fDartL[1], fromEdges: [fDartL[0]], toEdges: [fDartL[1]], kind: 'dart', reverse: true, color: '#cf8c4e' },
    { id: 'bodice-r-side', fromPieceId: 'dress-front', toPieceId: 'back-bodice', fromEdge: sideRupper[0], toEdge: bi(BU), fromEdges: sideRupper, toEdges: [bi(BU)], kind: 'seam', color: '#497f78' },
    { id: 'bodice-l-side', fromPieceId: 'dress-front', toPieceId: 'back-bodice', fromEdge: sideL[0], toEdge: bim(BWt), fromEdges: sideL, toEdges: [bim(BWt)], kind: 'seam', color: '#497f78' },
    { id: 'skirt-dart-r', fromPieceId: 'right-back-skirt', toPieceId: 'right-back-skirt', fromEdge: sR(M1), toEdge: sR(MT), fromEdges: [sR(M1)], toEdges: [sR(MT)], kind: 'dart', reverse: true, color: '#cf8c4e' },
    { id: 'skirt-dart-l', fromPieceId: 'left-back-skirt', toPieceId: 'left-back-skirt', fromEdge: sL({ x: -M2.x, y: M2.y }), toEdge: sL({ x: -MT.x, y: MT.y }), fromEdges: [sL({ x: -M2.x, y: M2.y })], toEdges: [sL({ x: -MT.x, y: MT.y })], kind: 'dart', reverse: true, color: '#cf8c4e' },
    { id: 'skirt-r-side', fromPieceId: 'dress-front', toPieceId: 'right-back-skirt', fromEdge: skirtSideR[0], toEdge: sR(sideW), fromEdges: skirtSideR, toEdges: edgesBetween(skirtRight, sR(sideW), sR(bHm)), kind: 'seam', color: '#497f78' },
    { id: 'skirt-l-side', fromPieceId: 'dress-front', toPieceId: 'left-back-skirt', fromEdge: skirtSideL[0], toEdge: sL({ x: -bHm.x, y: bHm.y }), fromEdges: skirtSideL, toEdges: edgesBetween(skirtLeft, sL({ x: -bHm.x, y: bHm.y }), 0), kind: 'seam', color: '#497f78' },
    { id: 'back-waist-r', fromPieceId: 'back-bodice', toPieceId: 'right-back-skirt', fromEdge: bi(BWt), toEdge: sR(K0), fromEdges: [bi(BWt)], toEdges: [sR(K0), sR(M2)], reverse: true, kind: 'seam', color: '#8b78af' },
    { id: 'back-waist-l', fromPieceId: 'back-bodice', toPieceId: 'left-back-skirt', fromEdge: bi(BWc), toEdge: sL({ x: -sideW.x, y: sideW.y }), fromEdges: [bi(BWc)], toEdges: [sL({ x: -sideW.x, y: sideW.y }), sL({ x: -M1.x, y: M1.y })], reverse: true, kind: 'seam', color: '#8b78af' },
    { id: 'back-center', fromPieceId: 'left-back-skirt', toPieceId: 'right-back-skirt', fromEdge: sL(K0), toEdge: sR(bC), reverse: true, color: '#8b78af' },
  ];
  info.front = frontPts.length; info.back = backPts.length;
  const both = (pts) => [pts.map((q) => P(q.x, q.y)), pts.map((q) => P(-q.x, q.y))];
  const edges = {
    'front neckline': { piece: 'dress-front', lines: both([N0, ...neck]) },
    'front underarm': { piece: 'dress-front', lines: both([S2, ...underarm]) },
    'back top': { piece: 'back-bodice', lines: both([BB0, ...bneck]) },
    'back underarm': { piece: 'back-bodice', lines: both([BS2, ...bua]) },
    'side seam (right)': { piece: 'dress-front', trace: true, lines: [[U, DU].map((q) => P(q.x, q.y)), [DL, W, HH, ...FX, H, K, Hm].map((q) => P(q.x, q.y))] },
  };
  return { pieces, seamLinks, info, edges, frontPts, backPts, skirtRight, skirtLeft };
}
