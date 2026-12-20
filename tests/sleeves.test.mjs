// NEW (sleeves): notches, sewing one edge to several (a sleeve cap to a two-piece armhole) and the arm wrap.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { samplePreview, sampleSourceModule } from './sample-fixture.mjs';
const { parseSvg } = await sampleSourceModule('../src/import/svg.ts');
const { contourToPiece } = await sampleSourceModule('../src/import/geometry.ts');
const operations = await sampleSourceModule('../src/project/sewingOperations.ts');
const { analyzePatternTopology, seamEdgeIndices } = await sampleSourceModule('../src/project/sewingTopology.ts');
const { getPatternOutlines } = await sampleSourceModule('../src/project/seamAllowance.ts');
const multi = await sampleSourceModule('../src/project/multiSewing.ts');
const notches = await sampleSourceModule('../src/project/notches.ts');
const { exportPatternSvg } = await sampleSourceModule('../src/project/patternGeometry.ts');
const sim = await sampleSourceModule('../src/physics/clothMesh.ts');

const sleeveSvg = await readFile(new URL('./fixtures/sleeve-pattern.svg', import.meta.url), 'utf8');
const sleevePreview = parseSvg(sleeveSvg, 'rekaw1.svg');
const selected = (piece, edges) => ({ pieceId: piece.id, edgeIndex: edges[0], edgeIndices: edges });
const fabric = { id: 'cotton', name: 'Cotton', baseColor: '#ffffff', roughness: 0.5, metallic: 0, weightGsm: 82, drapeStiffness: 0.25 };

/** Front half (Outline 5) and back half (Outline 3) of the dress SVG, darts closed, shoulder and side sewn. */
function bodiceWithSleeve() {
  const front = { ...contourToPiece(samplePreview.contours[4], 0, 1, 'front', true), id: 'front', name: 'Front half', seamAllowanceMode: 'none' };
  const back = { ...contourToPiece(samplePreview.contours[2], 1, 1, 'back', true), id: 'back', name: 'Back half', seamAllowanceMode: 'none' };
  const sleeve = { ...contourToPiece(sleevePreview.contours[0], 2, 1, 'front', true), id: 'sleeve', name: 'Sleeve', seamAllowanceMode: 'none' };
  const pieces = [front, back, sleeve], seams = [];
  for (const piece of pieces) for (const dart of analyzePatternTopology(piece, seams).darts) seams.push(operations.createDartConnection(pieces, seams, piece.id, dart.id, `dart-${piece.id}-${dart.tipIndex}`));
  const frontEdges = analyzePatternTopology(front, seams).edges.map((edge) => edge.edgeIndices), backEdges = analyzePatternTopology(back, seams).edges.map((edge) => edge.edgeIndices);
  seams.push(operations.createSewingConnection(pieces, seams, selected(front, [14]), selected(back, [48, 51]), undefined, 'shoulder'));
  seams.push(operations.createSewingConnection(pieces, seams, selected(front, frontEdges.find((edges) => edges.includes(40))), selected(back, backEdges.find((edges) => edges.includes(13))), undefined, 'side'));
  const cap = analyzePatternTopology(sleeve, seams).edges.find((edge) => edge.edgeIndices.includes(0) && edge.edgeIndices.includes(48)).edgeIndices;
  return { pieces, seams, front, back, sleeve, cap };
}
function planCap() {
  const fixture = bodiceWithSleeve(), { pieces, seams, front, sleeve, cap } = fixture;
  const armhole = multi.followOpening(pieces, seams, selected(front, Array.from({ length: 20 }, (_, index) => 15 + index)));
  const source = multi.pathFromSelections(pieces, seams, [selected(sleeve, cap)]);
  return { ...fixture, armhole, source, plan: multi.planMultiSewing(pieces, seams, source, armhole) };
}

test('notches are imported from short ticks: the sleeve cap has a single and a double notch', () => {
  const sleeve = contourToPiece(sleevePreview.contours[0], 0, 1, 'front', true);
  assert.equal(sleeve.notches.length, 4);
  assert.deepEqual(sleeve.notches.map((notch) => notch.count).sort(), [1, 1, 1, 2]);
  assert.equal(samplePreview.contours[2].notches.length, 5);
  assert.equal(samplePreview.contours[4].notches.length, 3);
  assert.equal(samplePreview.contours[0].notches?.length ?? 0, 0);
});

test('notches survive the 1:1 SVG export and import', () => {
  const sleeve = { ...contourToPiece(sleevePreview.contours[0], 0, 1, 'front', true), id: 'sleeve', name: 'Sleeve', seamAllowanceMode: 'outside', seamAllowanceMm: 10 };
  const again = parseSvg(exportPatternSvg([sleeve]), 'export.svg');
  const outer = again.contours.reduce((best, contour) => contour.points.length > best.points.length ? contour : best);
  assert.equal(outer.notches?.length, 4);
  assert.deepEqual(outer.notches.map((notch) => notch.count).sort(), [1, 1, 1, 2]);
});

test('a seam without spans or matches keeps the identity map', () => {
  const map = notches.seamParameterMap({ id: 's', fromPieceId: 'a', toPieceId: 'b', fromEdge: 0, toEdge: 0, reverse: true, color: '#000' });
  assert.equal(map.identity, true);
  for (const t of [0, 0.1234567, 0.5, 1]) { assert.equal(map.forward(t), t); assert.equal(map.inverse(t), t); }
  assert.deepEqual(notches.seamSpan({ id: 's', fromPieceId: 'a', toPieceId: 'b', reverse: false, color: '#000' }, 'from'), [0, 1]);
});

test('the open armhole is followed through the shoulder and side seams as one closed path', () => {
  const { armhole } = planCap();
  assert.equal(armhole.closed, true);
  assert.deepEqual(armhole.parts.map((part) => part.pieceId).sort(), ['back', 'front']);
  const total = armhole.parts.reduce((sum, part) => sum + part.lengthMm, 0);
  assert.ok(Math.abs(total - 465.4) < 1.5, `armhole ${total.toFixed(1)} mm`);
});

test('the sleeve cap is split at the shoulder, notches matched, the ease spread between them', () => {
  const { plan } = planCap();
  assert.equal(plan.splitsMm.length, 1);
  assert.ok(Math.abs(plan.splitsMm[0] - 221.7) < 1, `split at ${plan.splitsMm[0].toFixed(1)} mm`);
  assert.equal(plan.matches.length, 2);
  assert.ok(Math.abs(plan.matches[0][0] - 56.6) < 1 && Math.abs(plan.matches[0][1] - 55.2) < 1);
  assert.equal(plan.links.length, 2);
  assert.ok(plan.links.every((link) => link.fromPieceId === 'sleeve' && link.fromSpan && link.matches?.length === 1));
  assert.ok(Math.abs(plan.links[0].fromSpan[1] - plan.links[1].fromSpan[0]) < 1e-9, 'the two stretches meet');
  const ease = plan.sections.reduce((sum, section) => sum + section.easeMm, 0);
  assert.ok(Math.abs(ease - (plan.fromLengthMm - plan.toLengthMm)) < 1e-6);
  assert.ok(plan.sections.every((section) => section.easeMm > 0 && section.ratio < multi.GATHER_RATIO), 'ease, not gathering');
});

test('the cloth state sews each stretch to its piece and shares one station at the split', () => {
  const { pieces, seams, plan } = planCap();
  let next = 0;
  const all = [...seams, ...multi.createMultiSewing(seams, plan, 'cap', () => `cap${next++}`)];
  assert.ok(all.filter((seam) => seam.group === 'cap').length === 2);
  const state = sim.createClothSimulationState(pieces, all, fabric, 18);
  const pairs = (id) => state.stitchPairs.filter((constraint) => constraint.seamId === id);
  assert.ok(pairs('cap0').length > 20 && pairs('cap1').length > 20);
  const sleeveMeta = state.pieceMetas.find((meta) => meta.pieceId === 'sleeve');
  const onSleeve = (constraint) => [constraint.a, constraint.b].find((vertex) => vertex >= sleeveMeta.startVertex && vertex < sleeveMeta.startVertex + sleeveMeta.vertexCount);
  const first = new Set(pairs('cap0').map(onSleeve)), shared = pairs('cap1').map(onSleeve).filter((vertex) => first.has(vertex));
  assert.equal(shared.length, 1, 'one sleeve station is sewn in both stretches');
});

test('every cap stitch stays where the plan puts it on the armhole, at precise and preview grids', () => {
  // 12-09 stitch drift: one outline point without a partner shifted every later stitch by one, and a cap's
  // stitches slid along the armhole (17 mm on a user's bodice), pulling a drag line across the front.
  const { pieces, seams, plan, sleeve } = planCap();
  let next = 0;
  const all = [...seams, ...multi.createMultiSewing(seams, plan, 'cap', () => `cap${next++}`)];
  const along = (piece, edges, point) => {
    let total = 0, best = Infinity, at = 0;
    for (const edge of edges.map((index) => getPatternOutlines(piece).stitchEdges[index])) {
      const dx = edge.b.x - edge.a.x, dy = edge.b.y - edge.a.y, length = Math.hypot(dx, dy);
      const t = Math.max(0, Math.min(1, ((point.x - edge.a.x) * dx + (point.y - edge.a.y) * dy) / (length * length)));
      const distance = Math.hypot(point.x - edge.a.x - t * dx, point.y - edge.a.y - t * dy);
      if (distance < best) { best = distance; at = total + t * length; }
      total += length;
    }
    return { t: at / total, total };
  };
  for (const step of [18, 36]) {
    const state = sim.createClothSimulationState(pieces, all, fabric, step);
    const material = (vertex) => {
      const meta = state.pieceMetas.find((item) => vertex >= item.startVertex && vertex < item.startVertex + item.vertexCount), k = (vertex - meta.startVertex) * 3;
      return { x: meta.materialPositions[k] * 1000, y: meta.materialPositions[k + 1] * 1000 };
    };
    let worst = 0;
    for (const link of all.filter((seam) => seam.group === 'cap')) {
      const to = pieces.find((piece) => piece.id === link.toPieceId), fromSpan = notches.seamSpan(link, 'from'), toSpan = notches.seamSpan(link, 'to'), map = notches.seamParameterMap(link);
      for (const { a, b } of state.stitchPairs.filter((constraint) => constraint.seamId === link.id)) {
        const capAt = along(sleeve, seamEdgeIndices(link, 'from'), material(a)), armholeAt = along(to, seamEdgeIndices(link, 'to'), material(b));
        let v = (armholeAt.t - toSpan[0]) / (toSpan[1] - toSpan[0]);
        if (link.reverse) v = 1 - v;
        const u = (capAt.t - fromSpan[0]) / (fromSpan[1] - fromSpan[0]);
        worst = Math.max(worst, Math.abs(u - map.inverse(v)) * capAt.total * (fromSpan[1] - fromSpan[0]));
      }
    }
    assert.ok(worst < 2.5, `grid ${step} mm: a cap stitch is ${worst.toFixed(1)} mm from its planned place`);
  }
});

test('a group is swapped and planned again as a whole', () => {
  const { pieces, seams, plan } = planCap();
  let next = 0;
  const all = [...seams, ...multi.createMultiSewing(seams, plan, 'cap', () => `cap${next++}`)];
  const swapped = multi.swapGroup(pieces, all, 'cap').filter((seam) => seam.group === 'cap');
  assert.equal(swapped.length, 2);
  assert.ok(swapped.every((seam, index) => seam.reverse !== all.filter((item) => item.group === 'cap')[index].reverse || seam.toPieceId !== all.filter((item) => item.group === 'cap')[index].toPieceId));
});

test('three target pieces give three stretches in path order; too much gathering is refused', () => {
  const { pieces, seams, front, back, sleeve, cap } = bodiceWithSleeve();
  const part = (piece, edges, backwards = false) => ({ pieceId: piece.id, edges, backwards, lengthMm: notches.chainGeometry(piece, edges).length });
  const source = { parts: [part(sleeve, cap)], closed: false };
  const frontArmhole = Array.from({ length: 20 }, (_, index) => 15 + index), backArmhole = Array.from({ length: 21 }, (_, index) => 27 + index);
  const target = { parts: [part(front, frontArmhole.slice(0, 10)), part(front, frontArmhole.slice(10)), part(back, backArmhole)], closed: false };
  const plan = multi.planMultiSewing(pieces, seams, source, target, { fixed: true });
  assert.equal(plan.splitsMm.length, 2);
  assert.ok(plan.splitsMm[0] < plan.splitsMm[1]);
  assert.ok(plan.links.length >= 3);
  const short = { parts: [part(back, backArmhole.slice(0, 5))], closed: false };
  assert.throws(() => multi.planMultiSewing(pieces, seams, source, short, { fixed: true }), /gather/i);
});

test('notches on both sides of a one-to-one seam become matches only when they move the ease', () => {
  const { pieces, sleeve, cap } = bodiceWithSleeve();
  const copy = { ...structuredClone(sleeve), id: 'copy' };
  const seam = { id: 's', fromPieceId: 'sleeve', toPieceId: 'copy', fromEdge: cap[0], toEdge: cap[0], fromEdges: cap, toEdges: cap, reverse: false, color: '#000', kind: 'seam' };
  assert.equal(multi.withNotchMatches([...pieces, copy], seam).matches, undefined, 'identical edges: nothing to move');
});

test('a sleeve wraps round the arm with its rows at their cut length', async () => {
  const body = await sampleSourceModule('../src/mannequin/mannequin.ts');
  const arrangement = await sampleSourceModule('../src/project/bodyArrangement.ts');
  const limb = await sampleSourceModule('../src/project/limbArrangement.ts');
  const assets = body.parseMannequinAssets(JSON.parse(await readFile(new URL('../assets/models/makehuman-female.json', import.meta.url), 'utf8')));
  const context = arrangement.createBodyArrangementContext(body.createMannequinGeometry(assets, body.DEFAULT_BODY_SETTINGS, 'A-pose'));
  const sleeve = { ...contourToPiece(sleevePreview.contours[0], 0, 1, 'front', true), id: 'sleeve', name: 'Sleeve', seamAllowanceMode: 'none' };
  const { pieces: [placed] } = arrangement.arrangePiecesOnBody([sleeve], context, { targetIds: ['sleeve'], anchor: 'left-arm' });
  assert.equal(placed.arrangement, 'limb'); assert.equal(placed.bodyAlignment, 'left-arm');
  assert.ok(placed.limbFrame.radiusMm > 50 && placed.limbFrame.radiusMm < 130, `radius ${placed.limbFrame.radiusMm}`);
  // Across a row below the bicep, 3D chord lengths add up to the 2D width (θ = u / R keeps arc length).
  const ys = sleeve.points.map((point) => point.y), y = Math.min(...ys) + (Math.max(...ys) - Math.min(...ys)) * 0.3;
  const xs = sleeve.points.map((point) => point.x), row = Array.from({ length: 41 }, (_, index) => ({ x: Math.min(...xs) + (Math.max(...xs) - Math.min(...xs)) * (0.3 + 0.4 * index / 40), y }));
  let chord = 0;
  for (let index = 1; index < row.length; index++) { const a = limb.mapLimbPoint(placed, row[index - 1]), b = limb.mapLimbPoint(placed, row[index]); chord += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * 1000; }
  const flat = Math.hypot(row[40].x - row[0].x, row[40].y - row[0].y);
  assert.ok(Math.abs(chord - flat) / flat < 0.01, `row ${chord.toFixed(1)} mm vs ${flat.toFixed(1)} mm`);
  // The right arm is a mirror of the left.
  const { pieces: [right] } = arrangement.arrangePiecesOnBody([sleeve], context, { targetIds: ['sleeve'], anchor: 'right-arm' });
  assert.ok(right.limbFrame.rootMm[0] < 0 && placed.limbFrame.rootMm[0] > 0);
});

test('a cap taller than its armhole is deep keeps the sleeve at the armpit, not further down the arm', async () => {
  // NEW (12-09 follow-up): the bicep row was placed the cap's height down the arm, so a puff cap hung the
  // whole sleeve lower and its cuff started open round the hand.
  const body = await sampleSourceModule('../src/mannequin/mannequin.ts');
  const arrangement = await sampleSourceModule('../src/project/bodyArrangement.ts');
  const limb = await sampleSourceModule('../src/project/limbArrangement.ts');
  const assets = body.parseMannequinAssets(JSON.parse(await readFile(new URL('../assets/models/makehuman-female.json', import.meta.url), 'utf8')));
  const context = arrangement.createBodyArrangementContext(body.createMannequinGeometry(assets, body.DEFAULT_BODY_SETTINGS, 'A-pose'));
  const { pieces, seams, plan, sleeve } = planCap();
  let next = 0;
  const sewn = [...seams, ...multi.createMultiSewing(seams, plan, 'cap', () => `cap${next++}`)];
  const placed = arrangement.arrangePiecesOnBody(pieces, context, { targetIds: ['front', 'back'], seams: sewn }).pieces;
  const anchor = placed.find((piece) => piece.id === 'front').placement3D.positionMm[0] > 0 ? 'left-arm' : 'right-arm';
  const bicep = limb.limbPatternFrame(sleeve.points).bicepAlong;
  const tall = { ...sleeve, points: sleeve.points.map((point) => point.y > bicep ? { x: point.x, y: bicep + (point.y - bicep) * 1.5 } : point) };
  const depth = (piece, withSeams) => arrangement.arrangePiecesOnBody(placed.map((item) => item.id === 'sleeve' ? piece : item), context, { targetIds: ['sleeve'], anchor, seams: withSeams ? sewn : [] })
    .pieces.find((item) => item.id === 'sleeve').limbFrame.bicepMm;
  const fitted = depth(sleeve, true), tallUnsewn = depth(tall, false), tallSewn = depth(tall, true);
  assert.equal(fitted, depth(sleeve, false), 'a fitted cap is placed as before');
  assert.ok(tallUnsewn > fitted + 30, `unsewn, the taller cap still sets the depth (${tallUnsewn.toFixed(1)} mm)`);
  assert.ok(tallSewn < tallUnsewn - 30 && tallSewn < fitted + 25, `sewn, the bicep row stays near the armpit (${tallSewn.toFixed(1)} against ${fitted.toFixed(1)} mm)`);
});
