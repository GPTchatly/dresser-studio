// NEW (holes): outlines inside a piece import as part of it; holes mesh open; fisheye darts sew shut.
import test from 'node:test';
import assert from 'node:assert/strict';
import { samplePreview, sampleSourceModule } from './sample-fixture.mjs';
const { nestContours, contourToPiece } = await sampleSourceModule('../src/import/geometry.ts');
const { parseSvg } = await sampleSourceModule('../src/import/svg.ts');
const { parseProject, createProject } = await sampleSourceModule('../src/project/project.ts');
const { getPatternOutlines } = await sampleSourceModule('../src/project/seamAllowance.ts');
const { analyzePatternTopology } = await sampleSourceModule('../src/project/sewingTopology.ts');
const { createDartConnection, createSewingConnection } = await sampleSourceModule('../src/project/sewingOperations.ts');
const { exportPatternSvg } = await sampleSourceModule('../src/project/patternGeometry.ts');
const { mirrorPatternPiece } = await sampleSourceModule('../src/project/patternTransforms.ts');
const { pointInPolygon, polygonArea } = await sampleSourceModule('../src/project/pieceLoops.ts');
const { createClothSimulationState } = await sampleSourceModule('../src/physics/clothMesh.ts');
const { FABRIC_PRESETS } = await sampleSourceModule('../src/data/templates.ts');

const byName = (name) => samplePreview.contours.find((contour) => contour.name === name);
const project = (pieces, seamLinks = []) => JSON.stringify({ ...createProject(), pieces, seamLinks });
const backWithDart = () => contourToPiece(byName('Outline 3'), 0, 1, 'back', true, [byName('Outline 4')]);
const square = (size, x = 0, y = 0) => [{ x, y }, { x: x + size, y }, { x: x + size, y: y + size }, { x, y: y + size }];
const panel = (points, holes) => ({ id: 'p', name: 'Panel', side: 'front', points, holes, color: '#ffffff', seamAllowanceMm: 10, seamAllowanceMode: 'none',
  placement3D: { positionMm: [0, 1000, 250], rotationDeg: [0, 0, 0], curvature: { axis: 'x', amount: 0 } } });

test('the Sample SVG: diamonds belong to their back pieces, the front stitch line runs along its cut line', () => {
  const nesting = nestContours(samplePreview.contours);
  assert.deepEqual(nesting.get(byName('Outline 4').id), { kind: 'hole', parentIds: [byName('Outline 3').id] });
  assert.deepEqual(nesting.get(byName('Outline 6').id), { kind: 'hole', parentIds: [byName('Outline 5').id] });
  assert.equal(nesting.get(byName('Outline 1').id)?.kind, 'parallel');
  for (const name of ['Outline 2', 'Outline 3', 'Outline 5']) assert.equal(nesting.has(byName(name).id), false, name);
});

test('a hole inside a stitch line inside a cut line can join either line; a page border owns nothing', () => {
  const contour = (id, points, frame = false) => ({ id, name: id, points, recommended: true, frame });
  const nesting = nestContours([contour('page', square(1000, -10, -10), true), contour('cut', square(400)), contour('stitch', square(380, 10, 10)),
    contour('hole', square(40, 150, 150)), contour('island', square(10, 165, 165))]);
  assert.deepEqual(nesting.get('hole'), { kind: 'hole', parentIds: ['stitch', 'cut'] });
  assert.equal(nesting.get('stitch')?.kind, 'parallel');
  assert.equal(nesting.has('island'), false);
  assert.equal(nesting.has('cut'), false);
});

test('an imported hole survives the project file and a mirror; touching holes are refused', () => {
  const back = backWithDart();
  assert.equal(back.holes.length, 1);
  assert.ok(back.holes[0].every((point) => pointInPolygon(point, back.points)));
  const reopened = parseProject(project([back])).pieces[0];
  assert.deepEqual(reopened.holes, back.holes);
  const mirrored = mirrorPatternPiece(back, 'horizontal');
  assert.ok(mirrored.holes[0].every((point) => pointInPolygon(point, mirrored.points)));
  assert.throws(() => parseProject(project([panel(square(100), [square(50, 50, 20)])])), /inside the outline without touching/);
  assert.throws(() => parseProject(project([panel(square(100), [square(20, 10, 10), square(20, 25, 25)])])), /overlap or touch/);
});

test('hole edges take no allowance by default and an explicit width moves the hole cut line', () => {
  const piece = { ...panel(square(200), [square(40, 80, 80)]), seamAllowanceMode: 'outside' };
  const plain = getPatternOutlines(piece);
  assert.equal(plain.error, null);
  assert.deepEqual(plain.cutHoles[0], piece.holes[0]);
  assert.equal(plain.stitchEdges.length, 8);
  const faced = getPatternOutlines({ ...piece, seamAllowanceOverridesMm: [null, null, null, null, 5, 5, 5, 5] });
  assert.equal(faced.error, null);
  assert.ok(Math.abs(Math.abs(polygonArea(faced.cutHoles[0])) - 30 * 30) < 1e-6);
  const inside = getPatternOutlines({ ...piece, seamAllowanceMode: 'inside', seamAllowanceOverridesMm: [null, null, null, null, 5, 5, 5, 5] });
  assert.ok(Math.abs(Math.abs(polygonArea(inside.stitchHoles[0])) - 50 * 50) < 1e-6);
});

test('a diamond hole is a fisheye dart: closing it sews side to side and the project reopens', () => {
  const back = backWithDart(), topology = analyzePatternTopology(back, []);
  const fisheye = topology.darts.filter((dart) => dart.shape === 'fisheye');
  assert.equal(fisheye.length, 1);
  const [dart] = fisheye;
  assert.ok([...dart.legA, ...dart.legB].every((edge) => edge >= back.points.length));
  assert.ok(dart.depthMm > 250 && dart.intakeMm > 10 && dart.intakeMm < 20, `${dart.depthMm} / ${dart.intakeMm}`);
  const seam = createDartConnection([back], [], back.id, dart.id, 'fisheye');
  assert.equal(seam.kind, 'dart'); assert.equal(seam.reverse, true);
  const reopened = parseProject(project([back], [seam]));
  assert.equal(reopened.seamLinks[0].kind, 'dart');
  const closed = analyzePatternTopology(back, [seam]);
  assert.ok(closed.darts.find((item) => item.id === dart.id).closed);
  assert.ok(!closed.edges.some((edge) => edge.edgeIndices.some((index) => dart.legA.includes(index))));
});

test('a hole edge can be sewn to another piece, but a chain cannot jump from a hole to the outline', () => {
  const holed = panel(square(300), [square(60, 120, 120)]), patch = { ...panel(square(60)), id: 'q', name: 'Patch' };
  const seam = createSewingConnection([holed, patch], [], { pieceId: 'p', edgeIndex: 4, edgeIndices: [4] }, { pieceId: 'q', edgeIndex: 0, edgeIndices: [0] }, undefined, 'gusset');
  assert.equal(seam.kind, 'seam');
  assert.equal(parseProject(project([holed, patch], [seam])).seamLinks.length, 1);
  assert.throws(() => createSewingConnection([holed, patch], [], { pieceId: 'p', edgeIndex: 3, edgeIndices: [3, 4] }, { pieceId: 'q', edgeIndex: 0, edgeIndices: [0] }, undefined, 'bad'), /one outline or one hole/);
});

test('the cloth mesh leaves the hole open and stitches the closed fisheye dart tip to tip', () => {
  const back = backWithDart(), dart = analyzePatternTopology(back, []).darts.find((item) => item.shape === 'fisheye');
  const seam = createDartConnection([back], [], back.id, dart.id, 'fisheye');
  const noBody = { project: () => false };
  for (const seams of [[], [seam]]) {
    const state = createClothSimulationState([back], seams, FABRIC_PRESETS[0], 18, { bodyCollider: noBody, quality: 'precise' });
    const meta = state.pieceMetas[0], uv = (index) => ({ x: meta.materialPositions[index * 3] * 1000, y: meta.materialPositions[index * 3 + 1] * 1000 });
    for (let t = 0; t < meta.indices.length; t += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => uv(meta.indices[t + k]));
      assert.ok(!pointInPolygon({ x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 }, back.holes[0]), 'a triangle covers the hole');
    }
    const area = meta.areaMm2, outlineArea = Math.abs(polygonArea(back.points)), holeArea = Math.abs(polygonArea(back.holes[0]));
    assert.ok(Math.abs(area - (outlineArea - holeArea)) < 1, `${area}`);
    const dartPairs = state.stitchPairs.filter((pair) => pair.seamId === 'fisheye');
    if (seams.length) {
      assert.ok(dartPairs.length >= 9, `${dartPairs.length} stitches`);
      for (const pair of dartPairs) {
        const a = uv(pair.a - meta.startVertex), b = uv(pair.b - meta.startVertex);
        assert.ok(Math.abs(a.y - b.y) < 2, 'dart sides pair at the same height');
      }
    } else assert.equal(dartPairs.length, 0);
  }
});

test('the 1:1 SVG export writes holes as subpaths that import back into their piece', () => {
  const back = backWithDart(), svg = exportPatternSvg([back]);
  const preview = parseSvg(svg, 'export.svg'), nesting = nestContours(preview.contours);
  const holes = [...nesting.values()].filter((item) => item.kind === 'hole');
  assert.equal(holes.length, 1);
});
