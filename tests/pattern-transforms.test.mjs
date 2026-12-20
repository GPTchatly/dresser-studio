// NEW: behavioral reflection checks use the production TypeScript geometry without a browser mock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const ts = require('../scripts/vendor/typescript.cjs');
const compiled = new Map();
async function compiledUrl(sourceUrl) {
  if (compiled.has(sourceUrl.href)) return compiled.get(sourceUrl.href);
  const pending = (async () => {
    const source = await readFile(sourceUrl, 'utf8');
    const result = ts.transpileModule(source, {
      fileName: sourceUrl.pathname,
      reportDiagnostics: true,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
    });
    assert.equal((result.diagnostics ?? []).filter((item) => item.category === ts.DiagnosticCategory.Error).length, 0);
    let output = result.outputText;
    for (const match of [...output.matchAll(/\bfrom\s+(['"])([^'"]+)\1/g)]) {
      const specifier = match[2];
      if (!specifier.startsWith('.')) throw new Error(`Unexpected external geometry dependency: ${specifier}`);
      const target = await compiledUrl(new URL(`${specifier}.ts`, sourceUrl));
      output = output.replace(match[0], `from ${JSON.stringify(target)}`);
    }
    return `data:text/javascript;base64,${Buffer.from(output).toString('base64')}`;
  })();
  compiled.set(sourceUrl.href, pending);
  return pending;
}
const { mirrorPatternPiece, createMirroredCopy, MIRRORED_COPY_GAP_MM } = await import(await compiledUrl(new URL('../src/project/patternTransforms.ts', import.meta.url)));
const { getPatternOutlines } = await import(await compiledUrl(new URL('../src/project/seamAllowance.ts', import.meta.url)));

function piece(overrides = {}) {
  return {
    id: 'asymmetric-panel', name: 'Asymmetric panel', side: 'front',
    points: [{ x: 10, y: -20 }, { x: 130, y: -20 }, { x: 115, y: 90 }, { x: 45, y: 140 }, { x: 10, y: 70 }],
    seamAllowanceMm: 10, seamAllowanceMode: 'none', color: '#789d8a', pinTop: true,
    arrangement: 'flat', symmetry: false, layoutOffsetMm: { x: -250, y: 90 },
    placement3D: { positionMm: [-200, 1250, 250], rotationDeg: [15, 20, -25], curvature: { axis: 'x', amount: 0.3 } },
    ...overrides,
  };
}
const rectangle = (overrides = {}) => piece({ points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 200 }, { x: 0, y: 200 }], ...overrides });
const signedArea = (points) => points.reduce((sum, point, index) => {
  const next = points[(index + 1) % points.length]; return sum + point.x * next.y - next.x * point.y;
}, 0) / 2;
const close = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should equal ${expected}`);
const reflect = (point, axis, points) => ({
  x: axis === 'horizontal' ? Math.min(...points.map((p) => p.x)) + Math.max(...points.map((p) => p.x)) - point.x : point.x,
  y: axis === 'vertical' ? Math.min(...points.map((p) => p.y)) + Math.max(...points.map((p) => p.y)) - point.y : point.y,
});
function assertPoint(actual, expected) { close(actual.x, expected.x); close(actual.y, expected.y); }
function freeze(value) {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
}

test('left/right and top/bottom mirrors reflect an asymmetric physical outline without changing its size', () => {
  const source = freeze(piece());
  for (const axis of ['horizontal', 'vertical']) {
    const mirrored = mirrorPatternPiece(source, axis);
    assert.equal(mirrored.id, source.id);
    mirrored.points.forEach((point, index) => assertPoint(point, reflect(source.points[index], axis, source.points)));
    close(signedArea(mirrored.points), -signedArea(source.points));
    for (const coordinate of ['x', 'y']) {
      close(Math.min(...mirrored.points.map((point) => point[coordinate])), Math.min(...source.points.map((point) => point[coordinate])));
      close(Math.max(...mirrored.points.map((point) => point[coordinate])), Math.max(...source.points.map((point) => point[coordinate])));
    }
    assert.deepEqual(mirrored.layoutOffsetMm, source.layoutOffsetMm);
    assert.deepEqual(mirrored.placement3D, source.placement3D);
    assert.equal(mirrored.pinTop, source.pinTop);
    assert.equal(mirrored.arrangement, source.arrangement);
  }
});

test('two reflections restore every vertex and retain the original sewing edge and endpoint indices', () => {
  const source = piece();
  const seam = { fromPieceId: source.id, fromEdge: 1, toPieceId: 'other-panel', toEdge: 3, reverse: true };
  for (const axis of ['horizontal', 'vertical']) {
    const once = mirrorPatternPiece(source, axis), twice = mirrorPatternPiece(once, axis);
    twice.points.forEach((point, index) => assertPoint(point, source.points[index]));
    assertPoint(once.points[seam.fromEdge], reflect(source.points[seam.fromEdge], axis, source.points));
    assertPoint(once.points[seam.fromEdge + 1], reflect(source.points[seam.fromEdge + 1], axis, source.points));
    close(Math.hypot(once.points[2].x - once.points[1].x, once.points[2].y - once.points[1].y), Math.hypot(source.points[2].x - source.points[1].x, source.points[2].y - source.points[1].y));
    assert.deepEqual(seam, { fromPieceId: source.id, fromEdge: 1, toPieceId: 'other-panel', toEdge: 3, reverse: true });
  }
});

test('per-edge hem and fold allowances stay on their original logical edges after either reflection', () => {
  for (const mode of ['outside', 'inside']) {
    const source = rectangle({ seamAllowanceMode: mode, seamAllowanceOverridesMm: [30, null, 0, 20] });
    const original = getPatternOutlines(source);
    assert.equal(original.error, null);
    for (const axis of ['horizontal', 'vertical']) {
      const mirrored = mirrorPatternPiece(source, axis), outlines = getPatternOutlines(mirrored);
      assert.equal(outlines.error, null);
      assert.deepEqual(mirrored.seamAllowanceOverridesMm, [30, null, 0, 20]);
      for (const boundary of ['cut', 'stitch']) for (const point of original[boundary]) {
        const expected = reflect(point, axis, source.points);
        assert.ok(outlines[boundary].some((candidate) => Math.hypot(candidate.x - expected.x, candidate.y - expected.y) < 1e-7), `Missing reflected ${boundary} vertex`);
      }
      original.stitchEdges.forEach((edge, index) => {
        assertPoint(outlines.stitchEdges[index].a, reflect(edge.a, axis, source.points));
        assertPoint(outlines.stitchEdges[index].b, reflect(edge.b, axis, source.points));
      });
    }
  }
});

test('mirrored copies leave 40 mm between actual cut boundaries, including asymmetric seam allowances', () => {
  const source = rectangle({ seamAllowanceMode: 'outside', seamAllowanceOverridesMm: [30, null, 0, 20] });
  const sourceCut = getPatternOutlines(source).cut;
  for (const axis of ['horizontal', 'vertical']) {
    const copy = createMirroredCopy(source, axis, `copy-${axis}`);
    const copyCut = getPatternOutlines(copy).cut;
    const rightEdge = Math.max(...sourceCut.map((point) => point.x)) + source.layoutOffsetMm.x;
    const leftEdge = Math.min(...copyCut.map((point) => point.x)) + copy.layoutOffsetMm.x;
    close(leftEdge - rightEdge, MIRRORED_COPY_GAP_MM);
    assert.equal(copy.layoutOffsetMm.y, source.layoutOffsetMm.y);
    assert.equal(copy.id, `copy-${axis}`);
    assert.match(copy.name, /mirrored/);
    assert.deepEqual(copy.placement3D, source.placement3D);
  }
});

test('copy layout respects legacy front/back defaults and all nested settings are independent', () => {
  const source = piece({ side: 'back', arrangement: 'wrapped', layoutOffsetMm: undefined, seamAllowanceOverridesMm: [null, 20, 0, null, 15] });
  const before = structuredClone(source), copy = createMirroredCopy(source, 'horizontal', 'mirrored-back');
  assert.equal(mirrorPatternPiece(source, 'horizontal').arrangement, 'wrapped');
  assert.equal(copy.arrangement, 'flat');
  assert.deepEqual(copy.placement3D, source.placement3D);
  close(Math.min(...copy.points.map((point) => point.x)) + copy.layoutOffsetMm.x - (Math.max(...source.points.map((point) => point.x)) + 1000), 40);
  copy.points[0].x += 12;
  copy.placement3D.positionMm[0] += 15;
  copy.placement3D.rotationDeg[1] += 20;
  copy.placement3D.curvature.amount = 0.8;
  copy.seamAllowanceOverridesMm[1] = 45;
  copy.layoutOffsetMm.y = 250;
  assert.deepEqual(source, before);
});

test('invalid outlines, collapsed allowance geometry and reused identifiers cannot produce a mirrored copy', () => {
  assert.throws(() => mirrorPatternPiece(piece({ points: [{ x: 0, y: 0 }, { x: NaN, y: 0 }, { x: 0, y: 10 }] }), 'horizontal'), /finite/);
  assert.throws(() => mirrorPatternPiece(piece(), 'diagonal'), /horizontal or vertical/);
  assert.throws(() => createMirroredCopy(piece(), 'horizontal', ''), /identifier/);
  assert.throws(() => createMirroredCopy(piece(), 'horizontal', 'asymmetric-panel'), /identifier/);
  assert.throws(() => createMirroredCopy(rectangle({ seamAllowanceMode: 'inside', seamAllowanceMm: 100 }), 'horizontal', 'bad-inset'));
  assert.throws(() => createMirroredCopy(piece({ layoutOffsetMm: { x: Infinity, y: 0 } }), 'horizontal', 'bad-position'), /table position/);
});
