// NEW (trousers): recognising and sewing a trouser pattern, fitting it round opened legs, its fit readings and the
// trousers walk. The pattern is drawn in trouser-fixture.mjs: a front and a back (centre back raised), each with its mirrored copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { samplePreview, sampleSourceModule } from './sample-fixture.mjs';
import { FRONT, BACK } from './trouser-fixture.mjs';
const { contourToPiece } = await sampleSourceModule('../src/import/geometry.ts');
const { createMirroredCopy } = await sampleSourceModule('../src/project/patternTransforms.ts');
const { createProject } = await sampleSourceModule('../src/project/project.ts');
const legs = await sampleSourceModule('../src/project/legArrangement.ts');
const sewing = await sampleSourceModule('../src/project/trouserSewing.ts');
const fit = await sampleSourceModule('../src/project/trouserFit.ts');
const sizes = await sampleSourceModule('../src/project/bodySizes.ts');
const { arrangePiecesOnBody, createBodyArrangementContext } = await sampleSourceModule('../src/project/bodyArrangement.ts');
const { prepareCloth } = await sampleSourceModule('../src/physics/drapeRunner.ts');
const { TROUSERS_DRAPE_FRICTION_SLIP } = await sampleSourceModule('../src/physics/nedoScene.ts');
const proxy = await sampleSourceModule('../src/physics/bodyProxy.ts');
const mannequin = await sampleSourceModule('../src/mannequin/mannequin.ts');
const { LEG_ROOM } = await sampleSourceModule('../src/mannequin/geometry.ts');
const motion = await sampleSourceModule('../src/motion/motion.ts');

const read = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const assets = mannequin.parseMannequinAssets(await read('../assets/models/makehuman-female.json'));
const rig = mannequin.parseMannequinRig(await read('../assets/models/makehuman-female-rig.json'));
const bodyOf = (size) => sizes.bodyWithShape(mannequin.DEFAULT_BODY_SETTINGS, size, sizes.chartShape(size));
function trousers() {
  const front = { ...contourToPiece({ name: 'Front', points: FRONT }, 0, 1, 'front', true), id: 'front', seamAllowanceMode: 'none' };
  const back = { ...contourToPiece({ name: 'Back', points: BACK }, 1, 1, 'back', true), id: 'back', seamAllowanceMode: 'none' };
  return [front, back, createMirroredCopy(front, 'horizontal', 'front-2'), createMirroredCopy(back, 'horizontal', 'back-2')];
}
function sewn() {
  const pieces = trousers(); let next = 0;
  const plan = sewing.planTrouserSewing(pieces, [], () => `seam-${next++}`);
  return { pieces, seams: plan.seams, plan };
}

test('a trouser pattern is recognised piece by piece, a dress bodice is not, and a raised centre back keeps its crotch side', () => {
  const pieces = trousers();
  assert.deepEqual(pieces.map((piece) => legs.looksLikeLegPiece(piece)), [true, true, true, true]);
  assert.equal(legs.looksLikeLegPiece(contourToPiece(samplePreview.contours[4], 0, 1, 'front', true)), false);
  assert.deepEqual(pieces.map((piece) => legs.legInnerSign(piece)), [1, 1, -1, -1], 'the crotch is on the side it is drawn on');
});

test('Sew trousers sews each leg front to back and the legs together at the crotch, and a gathered crotch is flagged', () => {
  const { pieces, seams, plan } = sewn();
  assert.deepEqual(plan.legs, { left: ['Front (mirrored)', 'Back'], right: ['Front', 'Back (mirrored)'] });
  assert.deepEqual(plan.sewn.map((seam) => seam.name), ['Left outseam', 'Left inseam', 'Right outseam', 'Right inseam', 'Centre front', 'Centre back']);
  for (const seam of plan.sewn) assert.ok(Math.abs(seam.fromLengthMm - seam.toLengthMm) < 15, `${seam.name}: both sides are about as long`);
  assert.deepEqual(seams.map((seam) => [seam.fromPieceId, seam.toPieceId].sort().join('+')), ['back+front-2', 'back+front-2', 'back-2+front', 'back-2+front', 'front+front-2', 'back+back-2']);
  assert.deepEqual(sewing.gatheredCrotchPieces(pieces, seams), []);
  // A back crotch sewn as one gathered group to both fronts pulls the crotch into a point.
  const gathered = [seams[1], seams[4]].map((seam, index) => ({ ...seam, id: `gathered-${index}`, fromPieceId: 'back', toPieceId: index ? 'front-2' : 'front', group: 'crotch' }));
  assert.deepEqual(sewing.gatheredCrotchPieces(pieces, gathered), ['Back']);
});

test('the sewing check names what keeps leg pieces from being sewn as trousers', () => {
  const { pieces, seams } = sewn(), [centreFront, centreBack] = [seams[4], seams[5]];
  assert.deepEqual(sewing.trouserSewingProblems(pieces, seams), []);
  assert.deepEqual(sewing.trouserSewingProblems(pieces, []), ['the leg pieces are not sewn together']);
  assert.deepEqual(sewing.trouserSewingProblems(pieces, seams.filter((seam) => seam !== centreFront)), ['the centre front is open']);
  assert.deepEqual(sewing.trouserSewingProblems(pieces, [...seams.slice(0, 5), { ...centreBack, fromSpan: [0, 0.5] }]), ['the centre back is only partly sewn']);
  // spodnie-401 as drawn sewed a back crotch to the other leg's front: the front opens and the trousers fall.
  assert.deepEqual(sewing.trouserSewingProblems(pieces, [...seams.slice(0, 5), { ...centreBack, toPieceId: centreFront.toPieceId, toEdges: centreFront.toEdges }]),
    ['the centre back is open', `Back’s crotch is sewn to ${pieces.find((piece) => piece.id === centreFront.toPieceId).name}’s crotch`]);
});

test('opening the legs: slim bodies and bodies without trousers are unchanged; wider ones get the room, soles and girths unchanged', () => {
  for (const size of ['34', '46']) {
    const body = bodyOf(size);
    const closed = mannequin.createMannequinGeometry(assets, body, 'A-pose'), opened = mannequin.createMannequinGeometry(assets, body, 'A-pose', { openLegs: true });
    const before = closed.getAttribute('position').array, after = opened.getAttribute('position').array, angle = mannequin.getMannequinMetadata(opened).legsOpened;
    assert.deepEqual(mannequin.measureMannequin(opened), mannequin.measureMannequin(closed), `size ${size}: girths are measured before the opening`);
    let sole = [Infinity, Infinity];
    for (let vertex = 0; vertex < after.length / 3; vertex++) sole = [Math.min(sole[0], before[vertex * 3 + 1]), Math.min(sole[1], after[vertex * 3 + 1])];
    assert.ok(Math.abs(sole[0] - sole[1]) < 1e-4, `size ${size}: the soles stay on the floor`);
    if (size === '34') { assert.equal(angle, 0); assert.deepEqual(Array.from(after), Array.from(before)); continue; }
    assert.ok(angle > 0 && angle <= 6 * Math.PI / 180, `size ${size}: opened ${angle} rad, at most 6°`);
    const weights = proxy.legWeightsOf(opened), top = proxy.bodyCrotchY(opened) - 0.006, left = [], right = [];
    for (let vertex = 0; vertex < after.length / 3; vertex++) if (after[vertex * 3 + 1] < top) (weights.L[vertex] > 0.5 ? left : weights.R[vertex] > 0.5 ? right : []).push(vertex);
    let gap = Infinity;
    for (const a of left) for (const b of right) gap = Math.min(gap, Math.hypot(after[a * 3] - after[b * 3], after[a * 3 + 1] - after[b * 3 + 1], after[a * 3 + 2] - after[b * 3 + 2]));
    assert.ok(gap >= LEG_ROOM, `size ${size}: the thighs are ${(gap * 1000).toFixed(1)} mm apart`);
  }
});

test('male trouser panels clear NeDO initial contact checks at every mesh quality', async () => {
  const { initialPreflight } = await sampleSourceModule('../src/engine/preflight.ts');
  const { validateScene } = await sampleSourceModule('../src/engine/validation.ts');
  const { pieces, seams } = sewn(), body = mannequin.DEFAULT_MALE_BODY_SETTINGS, project = createProject();
  const geometry = mannequin.createMannequinGeometry(assets, body, 'A-pose', { openLegs: true });
  const arranged = arrangePiecesOnBody(pieces, createBodyArrangementContext(geometry), { targetIds: pieces.map(piece => piece.id), anchor: 'legs', seams }).pieces;
  const collider = mannequin.buildBodyCollider(geometry, body, 'A-pose');
  for (const quality of ['preview', 'balanced', 'precise']) {
    const { scene } = prepareCloth({ pieces: arranged, seamLinks: seams, fabric: project.fabric, settings: { ...project.simulation, quality }, heightCm: body.measurements.heightCm, collider, geometry });
    assert.ok(initialPreflight(validateScene(scene)).ok, quality);
  }
  geometry.dispose();
});

test('round the opened legs each piece wraps its own leg, clear of the body and the floor, its seams starting open', () => {
  const { pieces, seams } = sewn(), body = bodyOf('40'), project = createProject();
  const geometry = mannequin.createMannequinGeometry(assets, body, 'A-pose', { openLegs: true });
  const arranged = arrangePiecesOnBody(pieces, createBodyArrangementContext(geometry), { targetIds: pieces.map((piece) => piece.id), anchor: 'legs', seams }).pieces;
  assert.deepEqual(arranged.map((piece) => [piece.id, piece.arrangement, piece.bodyAlignment]), [['front', 'leg', 'right-leg'], ['back', 'leg', 'left-leg'], ['front-2', 'leg', 'left-leg'], ['back-2', 'leg', 'right-leg']]);
  const collider = mannequin.buildBodyCollider(geometry, body, 'A-pose');
  const { scene, state, separatedPieceIds } = prepareCloth({ pieces: arranged, seamLinks: seams, fabric: project.fabric, settings: { ...project.simulation, quality: 'precise' }, heightCm: body.measurements.heightCm, collider, geometry });
  assert.deepEqual(separatedPieceIds, []);
  assert.equal(scene.drapeFrictionSlip, TROUSERS_DRAPE_FRICTION_SLIP, 'trousers ask NeDO for less friction creep, or they slide down the hips');
  const cloth = scene.positions, bodyPositions = scene.body.positions, crotch = proxy.bodyCrotchY(geometry);
  const apart = (a, b) => Math.hypot(cloth[a * 3] - cloth[b * 3], cloth[a * 3 + 1] - cloth[b * 3 + 1], cloth[a * 3 + 2] - cloth[b * 3 + 2]);
  for (const stitch of state.stitchPairs) {
    assert.ok(apart(stitch.a, stitch.b) >= legs.LEG_START_GAP_MM / 1000 - 5e-4, 'seams start open: no cloth on cloth');
    if (cloth[stitch.a * 3 + 1] < crotch - 0.06) assert.ok(apart(stitch.a, stitch.b) < 0.045, 'below the crotch, front and back rows meet closely');
  }
  let nearest = Infinity, lowest = Infinity;
  for (let vertex = 0; vertex < cloth.length / 3; vertex++) {
    lowest = Math.min(lowest, cloth[vertex * 3 + 1]);
    for (let other = 0; other < bodyPositions.length / 3 - 4; other++) nearest = Math.min(nearest, (cloth[vertex * 3] - bodyPositions[other * 3]) ** 2 + (cloth[vertex * 3 + 1] - bodyPositions[other * 3 + 1]) ** 2 + (cloth[vertex * 3 + 2] - bodyPositions[other * 3 + 2]) ** 2);
  }
  assert.ok(Math.sqrt(nearest) >= proxy.BODY_CONTACT_RADIUS_M.precise, `the cloth starts ${(Math.sqrt(nearest) * 1000).toFixed(1)} mm from the body`);
  assert.ok(lowest >= legs.FLOOR_CLEARANCE_MM / 1000, 'the hems start above the floor');
  // After-drape readings work on any cloth state; here the starting one.
  const readings = fit.measureTrouserDrape(arranged, seams, state.pieceMetas, cloth, geometry);
  assert.deepEqual(readings.map((reading) => reading.id), ['waist-edge', 'waist-position', 'hips', 'thigh-L', 'thigh-R', 'knee-L', 'knee-R', 'crotch-drop', 'hem']);
});

test('fit readings: the pattern measures like size 40 and the size 40 body reads its chart', () => {
  const { pieces, seams } = sewn();
  const pattern = fit.measureTrouserPattern(pieces, seams);
  assert.equal(pattern.size, '40');
  assert.ok(Math.abs(pattern.waistCm - 2 * (19 + 20.5)) < 1, `waist ${pattern.waistCm}`);
  assert.ok(Math.abs(pattern.inseamCm - 78.4) < 0.5 && Math.abs(pattern.outseamCm - 106.2) < 1, 'inseam and outseam');
  const body = fit.measureTrouserBody(mannequin.createMannequinGeometry(assets, bodyOf('40'), 'A-pose', { openLegs: true }));
  assert.ok(Math.abs(body.waistCm - 76) < 0.1 && Math.abs(body.hipsCm - 100) < 0.1, 'waist and hips of the size 40 chart');
  assert.ok(body.thighCm > 55 && body.thighCm < 66 && body.crotchHeightCm > 75 && body.crotchHeightCm < 85);
  const rows = fit.trouserFitRows(pattern, body);
  assert.deepEqual(rows.map((row) => row.label), ['Waist', 'Hips', 'Thigh', 'Knee', 'Hem', 'Rise', 'Crotch seam', 'Inseam', 'Outseam']);
  assert.equal(rows[0].ease, `+${(pattern.waistCm - 76).toFixed(1)}`);
});

test('trousers walk with the feet 110 mm from the middle, the dress walk keeps its stance, and NeDO gets each leg\'s thighs', () => {
  const geometry = mannequin.createMannequinGeometry(assets, bodyOf('40'), 'A-pose', { openLegs: true }), fitted = mannequin.fitMannequinRig(rig, geometry);
  const foot = rig.bones.findIndex((bone) => bone.name === 'foot.L');
  const ankleX = (clip) => Math.abs(mannequin.poseRig(fitted, clip.pose(clip.start))[foot].elements[12]);
  const dress = motion.createMotionClip('walk', fitted), trousersClip = motion.createMotionClip('walk', fitted, { trousers: true });
  assert.ok(Math.abs(ankleX(trousersClip) - motion.TROUSERS_FOOT_WIDTH) < 0.003, `trousers: ankle ${ankleX(trousersClip)} m from the middle`);
  assert.ok(ankleX(dress) < 0.08, 'the dress walk keeps its narrower stance');
  for (const time of [0, 0.5, dress.start, dress.start + 1.3]) assert.deepEqual(dress.pose(time), motion.createWalkClip(fitted).pose(time), 'the dress walk is unchanged');
  const relief = proxy.legReliefVertices(geometry), positions = geometry.getAttribute('position').array, weights = proxy.legWeightsOf(geometry);
  assert.ok(relief.left.length > 300 && relief.right.length > 300);
  assert.equal(new Set([...relief.left, ...relief.right]).size, relief.left.length + relief.right.length);
  for (const [list, own] of [[relief.left, weights.L], [relief.right, weights.R]]) for (const vertex of list) {
    assert.ok(own[vertex] > 0.5 && positions[vertex * 3 + 1] >= proxy.LEG_RELIEF_LOW_M && positions[vertex * 3 + 1] <= proxy.bodyCrotchY(geometry), 'thigh vertices of that leg, below the crotch');
  }
});
