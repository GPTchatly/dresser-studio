import type { FabricPreset, GarmentTemplate } from '../types/garment';

export const FABRIC_PRESETS: FabricPreset[] = [
  {
    id: 'silk-charmeuse',
    name: 'Silk Charmeuse 19mm',
    baseColor: '#f8fafc',
    roughness: 0.35,
    metallic: 0.05,
    weightGsm: 82,
    drapeStiffness: 0.25,
    // NEW (fabric model 2): constants for "Woven / knit" physics (docs/PHYSICS.md "Fabric model 2").
    textile: { kind: 'woven', referenceStiffness: 0.25, bendingRigidity: 1.5e-6, shearModulus: 15, warpStiffness: 41, weftStiffness: 35, compression: 0.5, friction: 0.35, clothFriction: 0.25 },
  },
  {
    id: 'jersey-180',
    name: 'Cotton Jersey 180gsm',
    baseColor: '#ffffff',
    roughness: 0.82,
    metallic: 0.0,
    weightGsm: 180,
    drapeStiffness: 0.55,
    textile: { kind: 'knit', referenceStiffness: 0.55, bendingRigidity: 5e-6, shearModulus: 12, warpStiffness: 185, weftStiffness: 30, compression: 0.5, friction: 0.6, clothFriction: 0.6 },
  },
  {
    id: 'linen-220',
    name: 'Washed Linen 220gsm',
    baseColor: '#f5f0e6',
    roughness: 0.9,
    metallic: 0.0,
    weightGsm: 220,
    drapeStiffness: 0.72,
    textile: { kind: 'woven', referenceStiffness: 0.72, bendingRigidity: 2.8e-5, shearModulus: 60, warpStiffness: 133, weftStiffness: 115, compression: 0.5, friction: 0.5, clothFriction: 0.5 },
  },
  {
    id: 'satin-emerald',
    name: 'Emerald Satin',
    baseColor: '#10b981',
    roughness: 0.28,
    metallic: 0.08,
    weightGsm: 110,
    drapeStiffness: 0.3,
    textile: { kind: 'woven', referenceStiffness: 0.3, bendingRigidity: 6e-6, shearModulus: 25, warpStiffness: 77, weftStiffness: 66, compression: 0.5, friction: 0.3, clothFriction: 0.2 },
  },
];

// NEW: Demo cuts are sized for the default 170 cm, 92/72/98 cm female mannequin.
// Every sewing link identifies actual polygon edges. Imported patterns are never resized.
export const GARMENT_TEMPLATES: GarmentTemplate[] = [
  {
    id: 'long-dress-1', templateNumber: '1',
    name: 'LONG SUMMER SILK DRESS', category: 'Dresses', audience: 'women', fabric: FABRIC_PRESETS[0],
    // ONLINE (default pattern): drafted on the default mannequin's measured body. The old cut had no shaping, so it
    // bulged at the side seams, and its straps were shorter than the shoulder path, so they slid off when walking.
    // Front: side bust darts made by pivoting the underarm 36 degrees about the bust point. The dart also takes the
    // armhole gape: with less pivot the armhole edge below the strap was too long and buckled into a sharp fold beside
    // the strap. Once the dart is sewn the armhole runs in one line from the strap down the side of the bust, so neither
    // a fold nor a wing of cloth stands in front of the armpit. The straps are cut 300 mm, shorter than the 330 mm
    // shoulder path, because this silk stretches about 17% under the dress's weight: at 300 mm the darts point at the
    // bust (at 330 mm the front hung 3 cm low and bulged above the bust). The back straps sit nearer the centre back than
    // the front ones, so they stay on the shoulders. Side seams follow the body's plumb line (front/back split from the
    // measured half girths) and are walked notch to notch; the back skirt has trued waist darts, a swayback dip and room
    // over the seat.
    pieces: [
      {
        id: 'dress-front', name: 'Dress front', side: 'front', seamAllowanceMm: 10, color: '#ffffff', symmetry: true,
        points: [
          { x: 0, y: 1272 }, { x: 32.7, y: 1289.7 }, { x: 61.3, y: 1316 }, { x: 86, y: 1351 },
          { x: 124, y: 1351 }, { x: 129.4, y: 1342 }, { x: 143, y: 1336.2 }, { x: 164.7, y: 1333.5 },
          { x: 194.6, y: 1334 }, { x: 232.7, y: 1337.6 }, { x: 250.4, y: 1318.3 }, { x: 143.4, y: 1246.4 },
          { x: 270, y: 1222 }, { x: 216, y: 1095 }, { x: 220, y: 1000 }, { x: 223, y: 900 },
          { x: 238, y: 860 }, { x: 306, y: 500 }, { x: 392, y: 217 }, { x: 196, y: 206 },
          { x: 0, y: 205 }, { x: -196, y: 206 }, { x: -392, y: 217 }, { x: -306, y: 500 },
          { x: -238, y: 860 }, { x: -223, y: 900 }, { x: -220, y: 1000 }, { x: -216, y: 1095 },
          { x: -270, y: 1222 }, { x: -143.4, y: 1246.4 }, { x: -250.4, y: 1318.3 }, { x: -232.7, y: 1337.6 },
          { x: -194.6, y: 1334 }, { x: -164.7, y: 1333.5 }, { x: -143, y: 1336.2 }, { x: -129.4, y: 1342 },
          { x: -124, y: 1351 }, { x: -86, y: 1351 }, { x: -61.3, y: 1316 }, { x: -32.7, y: 1289.7 },
        ],
        placement3D: { positionMm: [0, 770, 160], rotationDeg: [0, 0, 0], curvature: { axis: 'x', amount: 0.22 } },
      },
      {
        id: 'left-strap', name: 'Left strap', side: 'front', seamAllowanceMm: 6, color: '#ffffff',
        points: [{ x: -138, y: 1651 }, { x: -100, y: 1651 }, { x: -100, y: 1351 }, { x: -138, y: 1351 }],
        placement3D: { positionMm: [-119, 1418, 0], rotationDeg: [0, 0, 0], curvature: { axis: 'y', amount: 0.05 } },
      },
      {
        id: 'right-strap', name: 'Right strap', side: 'front', seamAllowanceMm: 6, color: '#ffffff',
        points: [{ x: 100, y: 1651 }, { x: 138, y: 1651 }, { x: 138, y: 1351 }, { x: 100, y: 1351 }],
        placement3D: { positionMm: [119, 1418, 0], rotationDeg: [0, 0, 0], curvature: { axis: 'y', amount: 0.05 } },
      },
      {
        id: 'back-bodice', name: 'Back bodice', side: 'back', seamAllowanceMm: 10, color: '#ffffff', symmetry: true,
        points: [
          { x: 0, y: 1252 }, { x: 39.9, y: 1258 }, { x: 76, y: 1272 }, { x: 114, y: 1272 },
          { x: 147.3, y: 1260.1 }, { x: 180.7, y: 1254 }, { x: 214, y: 1253.7 }, { x: 172, y: 1095 },
          { x: 0, y: 1095 }, { x: -172, y: 1095 }, { x: -214, y: 1253.7 }, { x: -180.7, y: 1254 },
          { x: -147.3, y: 1260.1 }, { x: -114, y: 1272 }, { x: -76, y: 1272 }, { x: -39.9, y: 1258 },
        ],
        placement3D: { positionMm: [0, 1175, -140], rotationDeg: [0, 180, 0], curvature: { axis: 'x', amount: -0.2 } },
      },
      {
        id: 'left-back-skirt', name: 'Left back skirt', side: 'back', seamAllowanceMm: 10, color: '#ffffff',
        points: [
          { x: -208, y: 1095 }, { x: -109.8, y: 1091.9 }, { x: -92, y: 965 }, { x: -73.8, y: 1091.8 },
          { x: 0, y: 1083 }, { x: 0, y: 205 }, { x: -212.5, y: 206 }, { x: -425, y: 225.7 },
          { x: -339, y: 508.7 }, { x: -269, y: 868.3 }, { x: -259, y: 909.8 }, { x: -234, y: 954.9 },
          { x: -217, y: 1000.3 },
        ],
        placement3D: { positionMm: [-120, 650, -160], rotationDeg: [0, 180, 0], curvature: { axis: 'x', amount: -0.18 } },
      },
      {
        id: 'right-back-skirt', name: 'Right back skirt', side: 'back', seamAllowanceMm: 10, color: '#ffffff',
        points: [
          { x: 0, y: 1083 }, { x: 73.8, y: 1091.8 }, { x: 92, y: 965 }, { x: 109.8, y: 1091.9 },
          { x: 208, y: 1095 }, { x: 217, y: 1000.3 }, { x: 234, y: 954.9 }, { x: 259, y: 909.8 },
          { x: 269, y: 868.3 }, { x: 339, y: 508.7 }, { x: 425, y: 225.7 }, { x: 212.5, y: 206 },
          { x: 0, y: 205 },
        ],
        placement3D: { positionMm: [120, 650, -160], rotationDeg: [0, 180, 0], curvature: { axis: 'x', amount: -0.18 } },
      },
    ],
    seamLinks: [
      // NEW: straps attach along their short edges, leaving the neckline open.
      { id: 'strap-l-front', fromPieceId: 'left-strap', toPieceId: 'dress-front', fromEdge: 2, toEdge: 36, reverse: true, color: '#b69464' },
      { id: 'strap-l-back', fromPieceId: 'left-strap', toPieceId: 'back-bodice', fromEdge: 0, toEdge: 13, color: '#b69464' },
      { id: 'strap-r-front', fromPieceId: 'right-strap', toPieceId: 'dress-front', fromEdge: 2, toEdge: 3, reverse: true, color: '#b69464' },
      { id: 'strap-r-back', fromPieceId: 'right-strap', toPieceId: 'back-bodice', fromEdge: 0, toEdge: 2, color: '#b69464' },
      // ONLINE (default pattern): side bust darts, each a V notch sewn to itself.
      { id: 'front-dart-r', fromPieceId: 'dress-front', toPieceId: 'dress-front', fromEdge: 10, toEdge: 11, fromEdges: [10], toEdges: [11], kind: 'dart', reverse: true, color: '#cf8c4e' },
      { id: 'front-dart-l', fromPieceId: 'dress-front', toPieceId: 'dress-front', fromEdge: 28, toEdge: 29, fromEdges: [28], toEdges: [29], kind: 'dart', reverse: true, color: '#cf8c4e' },
      // ONLINE (default pattern): each side seam is one chain in contour order; the front chain skips the dart legs.
      { id: 'bodice-r-side', fromPieceId: 'dress-front', toPieceId: 'back-bodice', fromEdge: 9, toEdge: 6, fromEdges: [9, 12], toEdges: [6], kind: 'seam', color: '#497f78' },
      { id: 'bodice-l-side', fromPieceId: 'dress-front', toPieceId: 'back-bodice', fromEdge: 27, toEdge: 9, fromEdges: [27, 30], toEdges: [9], kind: 'seam', color: '#497f78' },
      // ONLINE (default pattern): back waist darts shape the skirt over the seat.
      { id: 'skirt-dart-r', fromPieceId: 'right-back-skirt', toPieceId: 'right-back-skirt', fromEdge: 1, toEdge: 2, fromEdges: [1], toEdges: [2], kind: 'dart', reverse: true, color: '#cf8c4e' },
      { id: 'skirt-dart-l', fromPieceId: 'left-back-skirt', toPieceId: 'left-back-skirt', fromEdge: 1, toEdge: 2, fromEdges: [1], toEdges: [2], kind: 'dart', reverse: true, color: '#cf8c4e' },
      { id: 'skirt-r-side', fromPieceId: 'dress-front', toPieceId: 'right-back-skirt', fromEdge: 13, toEdge: 4, fromEdges: [13, 14, 15, 16, 17], toEdges: [4, 5, 6, 7, 8, 9], kind: 'seam', color: '#497f78' },
      { id: 'skirt-l-side', fromPieceId: 'dress-front', toPieceId: 'left-back-skirt', fromEdge: 22, toEdge: 7, fromEdges: [22, 23, 24, 25, 26], toEdges: [7, 8, 9, 10, 11, 12], kind: 'seam', color: '#497f78' },
      { id: 'back-waist-r', fromPieceId: 'back-bodice', toPieceId: 'right-back-skirt', fromEdge: 7, toEdge: 0, fromEdges: [7], toEdges: [0, 3], kind: 'seam', reverse: true, color: '#8b78af' },
      { id: 'back-waist-l', fromPieceId: 'back-bodice', toPieceId: 'left-back-skirt', fromEdge: 8, toEdge: 0, fromEdges: [8], toEdges: [0, 3], kind: 'seam', reverse: true, color: '#8b78af' },
      { id: 'back-center', fromPieceId: 'left-back-skirt', toPieceId: 'right-back-skirt', fromEdge: 4, toEdge: 12, reverse: true, color: '#8b78af' },
    ],
  },
  {
    id: 'tshirt-1', templateNumber: '2', name: "WOMEN'S STANDARD T-SHIRT", category: 'T-shirts', audience: 'women', fabric: FABRIC_PRESETS[1],
    pieces: [
      {
        id: 'ts-front', name: 'Front', side: 'front', seamAllowanceMm: 10, color: '#ffffff', symmetry: true, pinTop: true,
        points: [{ x: -205, y: 1350 }, { x: -75, y: 1370 }, { x: 0, y: 1310 }, { x: 75, y: 1370 }, { x: 205, y: 1350 }, { x: 240, y: 1220 }, { x: 205, y: 1090 }, { x: 265, y: 860 }, { x: -265, y: 860 }, { x: -205, y: 1090 }, { x: -240, y: 1220 }],
        placement3D: { positionMm: [0, 1115, 160], rotationDeg: [0, 0, 0], curvature: { axis: 'x', amount: 0.16 } },
      },
      {
        id: 'ts-back', name: 'Back', side: 'back', seamAllowanceMm: 10, color: '#ffffff', symmetry: true, pinTop: true,
        points: [{ x: -205, y: 1350 }, { x: -75, y: 1370 }, { x: 0, y: 1350 }, { x: 75, y: 1370 }, { x: 205, y: 1350 }, { x: 240, y: 1220 }, { x: 205, y: 1090 }, { x: 265, y: 860 }, { x: -265, y: 860 }, { x: -205, y: 1090 }, { x: -240, y: 1220 }],
        placement3D: { positionMm: [0, 1115, -140], rotationDeg: [0, 180, 0], curvature: { axis: 'x', amount: -0.16 } },
      },
    ],
    seamLinks: [
      { id: 'tee-shoulder-l', fromPieceId: 'ts-front', toPieceId: 'ts-back', fromEdge: 0, toEdge: 0, color: '#8b78af' },
      { id: 'tee-shoulder-r', fromPieceId: 'ts-front', toPieceId: 'ts-back', fromEdge: 3, toEdge: 3, color: '#8b78af' },
      // Armholes remain open; the side seams begin below the shoulder.
      { id: 'tee-side-r', fromPieceId: 'ts-front', toPieceId: 'ts-back', fromEdge: 5, toEdge: 5, color: '#497f78' },
      { id: 'tee-hip-r', fromPieceId: 'ts-front', toPieceId: 'ts-back', fromEdge: 6, toEdge: 6, color: '#497f78' },
      { id: 'tee-side-l', fromPieceId: 'ts-front', toPieceId: 'ts-back', fromEdge: 9, toEdge: 9, color: '#497f78' },
      { id: 'tee-hip-l', fromPieceId: 'ts-front', toPieceId: 'ts-back', fromEdge: 8, toEdge: 8, color: '#497f78' },
    ],
  },
];
