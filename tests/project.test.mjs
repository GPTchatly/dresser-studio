// NEW: behavioral persistence, input-validation and scale-preserving export regressions.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);
const { createProject, parseProject, validatePiece } = await import('../.test-build/src/project/project.js');
const { exportPatternSvg, polygonSelfIntersects } = await import('../.test-build/src/project/patternGeometry.js');
const { sanitizeBodySettings } = await import('../.test-build/src/types/mannequin.js');

test('complete project saves and restores body shape, cloth settings, exact outlines and sewing', () => {
  const project = createProject(); project.body.breasts.lift = -.6; project.body.measurements.waistCm = 83;
  project.simulation.windStrength = .8; project.name = 'Fitting project 01';
  assert.deepEqual(parseProject(JSON.stringify(project)), project);
  // NEW: the chosen motion is saved; a project from before motions, or with an unknown one, walks.
  assert.equal(project.simulation.motion, 'walk');
  for (const motion of [undefined, 'moonwalk']) assert.equal(parseProject(JSON.stringify({ ...project, simulation: { ...project.simulation, motion } })).simulation.motion, 'walk');
});
// NEW (appearance): how the mannequin looks is saved with the project; older projects keep today's look.
test('appearance settings survive save and open, and older projects open with the current look', () => {
  const project = createProject();
  assert.deepEqual(project.appearance, { skin: { finish: 'mannequin' }, eyes: { style: 'blank', iris: '#5b3a24', openness: 0.6 },
    brows: { show: true, color: 'match-hair' }, hair: { style: 'none', color: '#3b2a20', length: 0.5, volume: 0.5, part: 'left', fringe: false } });
  project.appearance = { skin: { finish: 'skin' }, eyes: { style: 'realistic', iris: '#3a6ea5', openness: 0.8 },
    brows: { show: false, color: '#20150f' }, hair: { style: 'bob', color: '#a0522d', length: 0.3, volume: 0.7, part: 'centre', fringe: true } };
  assert.deepEqual(parseProject(JSON.stringify(project)).appearance, project.appearance);
  const { appearance: _removed, ...older } = project;
  assert.deepEqual(parseProject(JSON.stringify(older)).appearance, createProject().appearance);
  const odd = parseProject(JSON.stringify({ ...project, appearance: { skin: { finish: 'chrome', tone: '#000000' }, eyes: { openness: -2, iris: 'blue' }, hair: { style: 'mohawk', part: 'zigzag' } } })).appearance;
  assert.deepEqual([odd.skin, odd.eyes.openness, odd.eyes.iris, odd.hair.style, odd.hair.part], [{ finish: 'mannequin' }, 0, '#5b3a24', 'none', 'left']);
});
test('bad project or duplicate references cannot replace a valid project', () => {
  const project = createProject(); const bad = structuredClone(project); bad.pieces.push(structuredClone(bad.pieces[0]));
  assert.throws(() => parseProject(JSON.stringify(bad)), /duplicate/);
  bad.pieces.pop(); bad.seamLinks[0].toPieceId = 'missing'; assert.throws(() => parseProject(JSON.stringify(bad)), /missing/);
  assert.throws(() => parseProject('{'), /JSON/);
  assert.throws(() => parseProject(JSON.stringify({ ...project, version: 77 })), /version/);
  assert.equal(project.pieces.length, createProject().pieces.length);
});
test('outline validation bounds resource use and rejects degenerate pieces', () => {
  const piece = createProject().pieces[0];
  assert.throws(() => validatePiece({ ...piece, points: [{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }] }, 0), /degenerate/);
  assert.throws(() => validatePiece({ ...piece, points: Array.from({ length: 2001 }, () => ({ x: 1, y: 2 })) }, 0), /2,000/);
  assert.equal(polygonSelfIntersects([{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 100, y: 0 }, { x: 0, y: 100 }]), true);
});
test('measurement clamps preserve consistent bounds and do not accept nonfinite values', () => {
  const body = createProject().body; body.measurements.heightCm = 100; body.measurements.bustCm = 74; body.measurements.underbustCm = 90; body.breasts.projection = 5;
  const sanitized = sanitizeBodySettings(body);
  assert.equal(sanitized.measurements.heightCm, 120); assert.equal(sanitized.measurements.bustCm, 92); assert.equal(sanitized.breasts.projection, 1);
  assert.ok(sanitized.measurements.inseamCm <= 120 * .53);
});
test('SVG export retains true physical scale and escapes imported names', () => {
  const project = createProject(); project.pieces[0].name = '<script>alert(1)</script>';
  const svg = exportPatternSvg(project.pieces);
  assert.match(svg, /width="[\d.]+mm"/); assert.match(svg, /height="[\d.]+mm"/); assert.match(svg, /width="50" height="50"/);
  assert.ok(!svg.includes('<script>')); assert.ok(svg.includes('&lt;script&gt;'));
  assert.match(svg, /data-line="cut"/); assert.match(svg, /data-line="stitch"/);
  assert.match(svg, /Added allowance: 10 mm/);
});
test('production module graph links actual React and all application components', async () => {
  const app = await import('../.test-build/src/App.js'); assert.equal(typeof app.App, 'function');
  const { React } = await import('../.test-build/vendor/react-runtime.mjs'); assert.equal(React.version, '19.3.1');
  const three = await import('../.test-build/vendor/three/three.module.js'); assert.equal(three.REVISION, '187');
  assert.ok(fs.statSync(new URL('../.test-build/models/makehuman-female.json', import.meta.url)).size > 1000000);
});

// NEW: seam-allowance semantics must survive persistence without reinterpreting older projects.
const rectanglePoints = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }];
function rectangularProject() {
  const project = createProject();
  project.templateId = 'custom';
  project.pieces = [validatePiece({ ...project.pieces[0], id: 'rect', name: 'Rectangular panel', points: rectanglePoints, seamAllowanceMode: 'outside', seamAllowanceMm: 10, seamAllowanceOverridesMm: undefined }, 0)];
  project.seamLinks = [];
  return project;
}
test('project round trip preserves inside/outside interpretation, inherited widths, hem and zero fold edge', () => {
  const project = rectangularProject();
  project.pieces[0].seamAllowanceOverridesMm = [30, null, null, 0];
  project.pieces.push({ ...structuredClone(project.pieces[0]), id: 'existing-cut', name: 'Existing cut panel', seamAllowanceMode: 'inside' });
  const restored = parseProject(JSON.stringify(project));
  assert.deepEqual(restored, project);
  assert.deepEqual(restored.pieces.map(item => item.seamAllowanceMode), ['outside', 'inside']);
  assert.deepEqual(restored.pieces[0].seamAllowanceOverridesMm, [30, null, null, 0]);
});
test('legacy project boundaries remain unchanged and do not silently acquire allowance geometry', () => {
  const old = rectangularProject();
  delete old.pieces[0].seamAllowanceMode;
  delete old.pieces[0].seamAllowanceOverridesMm;
  const restored = parseProject(JSON.stringify(old));
  assert.equal(restored.pieces[0].seamAllowanceMode, 'none');
  assert.deepEqual(restored.pieces[0].points, rectanglePoints);
  assert.equal(restored.pieces[0].seamAllowanceMm, 10);
  const svg = exportPatternSvg(restored.pieces);
  assert.match(svg, /No allowance applied/); assert.ok(!svg.includes('data-line="stitch"'));
  delete old.pieces[0].seamAllowanceMm;
  assert.equal(parseProject(JSON.stringify(old)).pieces[0].seamAllowanceMm, 10);
});
test('invalid explicit allowances, override counts and collapsed finished outlines cannot enter a project', () => {
  const source = rectangularProject().pieces[0];
  for (const width of [-1, 101, Infinity, NaN, null, '10']) {
    assert.throws(() => validatePiece({ ...source, seamAllowanceMm: width }, 0), /invalid|range|allowance/i);
  }
  for (const values of [[10], [10, 10, 10, 101], [10, 10, 10, -1], [10, 10, 10, '10']]) {
    assert.throws(() => validatePiece({ ...source, seamAllowanceOverridesMm: values }, 0), /match|invalid|range/i);
  }
  assert.throws(() => validatePiece({ ...source, seamAllowanceMode: 'automatic' }, 0), /mode/i);
  const narrow = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 100 }, { x: 0, y: 100 }];
  assert.throws(() => validatePiece({ ...source, points: narrow, seamAllowanceMode: 'inside', seamAllowanceMm: 10 }, 0), /collapse|narrow/i);
});
test('a panel can save a seam between two distinct own edges while self-identical or implicit self seams fail', () => {
  const project = rectangularProject();
  project.seamLinks = [{ id: 'close-panel', fromPieceId: 'rect', toPieceId: 'rect', fromEdge: 1, toEdge: 3, reverse: true, color: '#8e81b6' }];
  assert.deepEqual(parseProject(JSON.stringify(project)), project);
  assert.throws(() => parseProject(JSON.stringify({ ...project, seamLinks: [{ ...project.seamLinks[0], toEdge: 1 }] })), /different edges/);
  const implicit = { ...project.seamLinks[0] }; delete implicit.fromEdge; delete implicit.toEdge;
  assert.throws(() => parseProject(JSON.stringify({ ...project, seamLinks: [implicit] })), /different edges/);
  assert.throws(() => parseProject(JSON.stringify({ ...project, seamLinks: [{ ...project.seamLinks[0], fromEdge: 1.5 }] })), /valid polygon edges/);
});

// NEW: joined sewing edges and dart intent must survive a portable project backup.
test('multi-segment sewing boundaries round-trip without dropping their edge chains', () => {
  const project = rectangularProject();
  project.pieces.push({ ...structuredClone(project.pieces[0]), id: 'rect-back', side: 'back' });
  project.seamLinks = [{ id: 'joined-side', fromPieceId: 'rect', toPieceId: 'rect-back', fromEdge: 0, toEdge: 2, fromEdges: [0, 1], toEdges: [2, 3], kind: 'seam', reverse: true, color: '#8e81b6' }];
  assert.deepEqual(parseProject(JSON.stringify(project)), project);
});
test('invalid compound edges cannot alias, overlap, repeat or reference missing outline segments', () => {
  const project = rectangularProject();
  const seam = { id: 'compound', fromPieceId: 'rect', toPieceId: 'rect', fromEdge: 0, toEdge: 2, fromEdges: [0, 1], toEdges: [2, 3], kind: 'seam', reverse: true, color: '#8e81b6' };
  for (const change of [{ fromEdges: [] }, { fromEdges: [0, 4] }, { fromEdges: [0, 0] }, { fromEdges: [1, 2] }, { fromEdges: [0, 1.5] }, { toEdges: [2, 1] }, { kind: 'guess' }]) {
    assert.throws(() => parseProject(JSON.stringify({ ...project, seamLinks: [{ ...seam, ...change }] })), /edge|seam|chain|kind/i);
  }
});

// NEW: older manual dart links must not preserve the old mouth-to-tip closure bug.
test('loading a legacy exact dart pair repairs endpoint direction without changing the imported cut', async () => {
  const { createSamplePieces } = await import('./sample-fixture.mjs');
  const project = createProject(); project.pieces = createSamplePieces(); project.templateId = 'custom';
  project.seamLinks = [{ id: 'legacy-back-dart', fromPieceId: 'sample-back', toPieceId: 'sample-back', fromEdge: 49, toEdge: 50, reverse: false, color: '#cf8c4e' }];
  const restored = parseProject(JSON.stringify(project));
  assert.equal(restored.seamLinks[0].reverse, true); assert.equal(restored.seamLinks[0].kind, 'dart');
  assert.deepEqual(restored.pieces[1].points, project.pieces[1].points);
  assert.deepEqual(parseProject(JSON.stringify(restored)), restored);
});
test('a compound shoulder cannot load across an open dart and valid assembled projects retain every seam', async () => {
  const { createSamplePieces } = await import('./sample-fixture.mjs');
  const project = createProject(); project.pieces = createSamplePieces(); project.templateId = 'custom';
  const shoulder = { id: 'shoulder', fromPieceId: 'sample-front', toPieceId: 'sample-back', fromEdge: 28, toEdge: 48, fromEdges: [28], toEdges: [48, 51], reverse: true, color: '#5678ba' };
  project.seamLinks = [shoulder];
  assert.throws(() => parseProject(JSON.stringify(project)), /dart|chain|continuous/i);
  project.seamLinks.unshift({ id: 'dart', fromPieceId: 'sample-back', toPieceId: 'sample-back', fromEdge: 49, toEdge: 50, fromEdges: [49], toEdges: [50], kind: 'dart', reverse: true, color: '#cf8c4e' });
  assert.equal(parseProject(JSON.stringify(project)).seamLinks.length, 2);
});
