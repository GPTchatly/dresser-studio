// NEW: validate the actual float32 material mesh independently of the cloth
// solver, including dense sewing stations and the original sample cut.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { solver, FABRIC_PRESETS, GARMENT_TEMPLATES, noBody } from './physics-harness.mjs';
import { sampleSourceModule } from './sample-fixture.mjs';
const { triangulateBoundaryCloth, synchronizeSewingOutlines, thinUnsewnOutline } = await sampleSourceModule('../src/physics/boundaryMesh.ts');
const { getPatternOutlines } = await sampleSourceModule('../src/project/seamAllowance.ts');
const { seamEdgeIndices } = await sampleSourceModule('../src/project/sewingTopology.ts');

const key = (a, b) => a < b ? `${a}:${b}` : `${b}:${a}`;
const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function positiveOverlap(first, second) {
  // NEW: separating-axis test with a 10-picometre projection allowance for
  // arithmetic at a shared edge; it still catches the former reversed slivers.
  for (const triangle of [first, second]) for (let side = 0; side < 3; side++) {
    const a = triangle[side], b = triangle[(side + 1) % 3];
    const nx = b[1] - a[1], ny = a[0] - b[0], length = Math.hypot(nx, ny);
    const valuesA = first.map((point) => point[0] * nx + point[1] * ny);
    const valuesB = second.map((point) => point[0] * nx + point[1] * ny);
    const overlap = Math.min(Math.max(...valuesA), Math.max(...valuesB)) - Math.max(Math.min(...valuesA), Math.min(...valuesB));
    if (overlap <= 1e-11 * length) return false;
  }
  return true;
}
function inspectMaterial(meta) {
  assert.ok(meta.materialPositions instanceof Float32Array, 'the solver metric must be explicit float32 metres');
  assert.equal(meta.materialPositions.length, meta.vertexCount * 3);
  const points = Array.from({ length: meta.vertexCount }, (_, at) => Array.from(meta.materialPositions.slice(at * 3, at * 3 + 2)));
  assert.equal(new Set(points.map((point) => point.join(':'))).size, points.length, 'no coincident particles are allowed');
  const edgeUse = new Map(), used = new Set(), faces = [], bins = new Map(), checked = new Set();
  let winding = 0, area = 0;
  for (let at = 0; at < meta.indices.length; at += 3) {
    const ids = meta.indices.slice(at, at + 3), face = ids.map((index) => points[index]), signed = cross(...face);
    assert.ok(Math.abs(signed) > 2e-12, `triangle ${at / 3} collapsed in the actual float32 metric`);
    if (!winding) winding = Math.sign(signed);
    assert.equal(Math.sign(signed), winding, `triangle ${at / 3} reversed into an adjacent face`);
    area += Math.abs(signed) / 2;
    for (let side = 0; side < 3; side++) {
      const a = ids[side], b = ids[(side + 1) % 3], edge = key(a, b);
      assert.ok(Number.isInteger(a) && a >= 0 && a < points.length);
      used.add(a);
      const value = edgeUse.get(edge) ?? { count: 0, orientation: 0, a, b };
      value.count++; value.orientation += a < b ? 1 : -1;
      assert.ok(value.count <= 2, `edge ${edge} is non-manifold`);
      edgeUse.set(edge, value);
    }
    const index = faces.length, minX = Math.floor(Math.min(...face.map((point) => point[0])) / 0.05);
    const maxX = Math.floor(Math.max(...face.map((point) => point[0])) / 0.05);
    const minY = Math.floor(Math.min(...face.map((point) => point[1])) / 0.05);
    const maxY = Math.floor(Math.max(...face.map((point) => point[1])) / 0.05);
    for (let x = minX; x <= maxX; x++) for (let y = minY; y <= maxY; y++) {
      const cell = `${x}:${y}`, others = bins.get(cell) ?? [];
      for (const other of others) {
        const pair = key(index, other);
        if (checked.has(pair)) continue;
        checked.add(pair);
        assert.equal(positiveOverlap(face, faces[other]), false, `material triangles ${other} and ${index} overlap`);
      }
      others.push(index); bins.set(cell, others);
    }
    faces.push(face);
  }
  assert.equal(used.size, points.length, 'every original sewing station must retain material mass');
  const boundary = new Set();
  for (const edge of edgeUse.values()) {
    if (edge.count === 2) assert.equal(edge.orientation, 0, 'shared faces must traverse their edge in opposite directions');
    else { boundary.add(edge.a); boundary.add(edge.b); }
  }
  assert.equal(points.length - edgeUse.size + faces.length, 1, 'a simple panel must remain one triangulated disk');
  return { points, boundary, used, area };
}

const projects = new Map();
for (const kind of ['automatic', 'sewn', 'dress', 'tee']) {
  const project = kind === 'automatic' || kind === 'sewn'
    ? JSON.parse(await readFile(new URL(`../examples/${kind === 'automatic' ? 'sample-auto-body' : 'sample-dress'}.dresser.json`, import.meta.url), 'utf8'))
    : GARMENT_TEMPLATES[kind === 'tee' ? 1 : 0];
  projects.set(kind, project);
}
// NEW: quality changes subdivision, so every shipped fixture must retain a
// valid float32 metric at all three real application mesh resolutions.
for (const [kind, project] of projects) for (const [quality, gridStepMm] of [['preview', 36], ['balanced', 26], ['precise', 18]]) test(`${kind}/${quality}: exact float32 material is manifold, fully referenced and has no overlapping faces`, () => {
  const state = solver.createClothSimulationState(project.pieces, project.seamLinks, project.fabric ?? FABRIC_PRESETS[0], gridStepMm, { bodyCollider: noBody, quality });
  const allUsed = new Set();
  for (const meta of state.pieceMetas) {
    const report = inspectMaterial(meta);
    assert.ok(Math.abs(report.area * 1e6 - meta.areaMm2) < 0.2, `${meta.pieceName} changed the material area`);
    for (const index of report.used) allUsed.add(index + meta.startVertex);
  }
  for (const stitch of state.stitchPairs) {
    assert.ok(allUsed.has(stitch.a), `seam ${stitch.seamId} has an orphaned first endpoint`);
    assert.ok(allUsed.has(stitch.b), `seam ${stitch.seamId} has an orphaned second endpoint`);
  }
});

test('all synchronized Sample dart and seam stations remain actual boundary vertices', () => {
  const project = projects.get('sewn'), outlines = project.pieces.map(getPatternOutlines);
  const ids = new Map(project.pieces.map((piece, index) => [piece.id, index]));
  const links = project.seamLinks.map((link) => ({
    fromPiece: ids.get(link.fromPieceId), toPiece: ids.get(link.toPieceId),
    fromEdges: seamEdgeIndices(link, 'from'), toEdges: seamEdgeIndices(link, 'to'), reverse: !!link.reverse,
  }));
  const sampled = synchronizeSewingOutlines(outlines, links, 26);
  const state = solver.createClothSimulationState(project.pieces, project.seamLinks, project.fabric, 26, { bodyCollider: noBody });
  for (let piece = 0; piece < sampled.length; piece++) {
    const meta = state.pieceMetas[piece], report = inspectMaterial(meta);
    const boundaryPoints = new Set([...report.boundary].map((index) => report.points[index].join(':')));
    for (const point of sampled[piece]) {
      const coordinate = `${Math.fround(point.x * 0.001)}:${Math.fround(point.y * 0.001)}`;
      assert.ok(boundaryPoints.has(coordinate), `${meta.pieceName} lost sewing station ${coordinate}`);
    }
  }
});

test('nearly collinear dense boundary stations cannot become degenerate ears or duplicate midpoint particles', () => {
  const polygon = [{ x: 0, y: 0 }, { x: 120, y: 0 }, { x: 120, y: 200 }];
  for (let station = 0; station <= 40; station++) polygon.push({ x: 120 - station * 3, y: 200 + (station % 2) * 1e-6 });
  polygon.push({ x: 0, y: 100 });
  const mesh = triangulateBoundaryCloth(polygon, 18);
  const report = inspectMaterial({ vertexCount: mesh.pts2D.length, indices: mesh.triangles, materialPositions: mesh.materialPositions });
  assert.ok(report.boundary.size >= 44);
});

test('unsewn outline stretches lose crowded points while sewn edges and corners keep every point', () => {
  // NEW (12-09 follow-up): a dense unsewn curve beside a coarse preview grid made needle triangles.
  const hem = Array.from({ length: 19 }, (_, index) => ({ x: 10 + index * 10, y: 3 * Math.sin(index / 4) }));
  const outline = [{ x: 0, y: 300 }, { x: 0, y: 150 }, { x: 0, y: 147 }, { x: 0, y: 144 }, { x: 0, y: 0 }, ...hem, { x: 200, y: 0 }, { x: 200, y: 300 }];
  const sewn = [{ a: { x: 0, y: 300 }, b: { x: 0, y: 0 } }];
  const thinned = thinUnsewnOutline(outline, sewn, 12);
  for (const point of outline.filter((point) => point.x === 0)) assert.ok(thinned.includes(point), `sewn point ${point.x},${point.y} must stay`);
  assert.ok(thinned.includes(outline.find((point) => point.x === 200 && point.y === 300)), 'a corner stays');
  const free = thinned.filter((point) => point.x > 0 && point.x < 200 && point.y < 10);
  assert.ok(free.length < hem.length && free.length >= 5, `the dense hem is thinned, not erased (${free.length} kept)`);
  for (let index = 0; index < thinned.length; index++) {
    const a = thinned[index], b = thinned[(index + 1) % thinned.length];
    if (a.y < 10 && b.y < 10 && (a.x > 0 || b.x > 0)) assert.ok(Math.hypot(b.x - a.x, b.y - a.y) >= 12 - 1e-9, 'no crowded hem edge is left');
  }
});

test('pattern corners do not radiate thin fans of cloth triangles', () => {
  // NEW: thin fans drape as fold lines from the corner; 1 is equilateral, the
  // former corner fans of these pieces reached 0.02-0.08.
  for (const piece of GARMENT_TEMPLATES[0].pieces) for (const step of [36, 26, 18]) {
    const mesh = triangulateBoundaryCloth(piece.points, step), p = mesh.materialPositions, t = mesh.triangles;
    for (let at = 0; at < t.length; at += 3) {
      const [a, b, c] = [t[at], t[at + 1], t[at + 2]].map((v) => [p[v * 3], p[v * 3 + 1]]);
      const squares = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2 + (c[0] - b[0]) ** 2 + (c[1] - b[1]) ** 2 + (a[0] - c[0]) ** 2 + (a[1] - c[1]) ** 2;
      const quality = 2 * Math.sqrt(3) * Math.abs(cross(a, b, c)) / squares;
      assert.ok(quality > 0.2, `${piece.id} at ${step} mm has a sliver triangle (quality ${quality.toFixed(3)})`);
    }
  }
});

test('the sewn Sample dress has no sub-2 mm edges or needle triangles at any quality', () => {
  // NEW: bisection used to pack interior particles into lines and seam sampling put
  // stations 0.1-1.5 mm apart (592 edges under 2 mm, worst quality 0.004 at precise);
  // those needle triangles crumpled the cloth in motion.
  const project = projects.get('sewn');
  for (const [quality, gridStepMm] of [['preview', 36], ['balanced', 26], ['precise', 18]]) {
    const state = solver.createClothSimulationState(project.pieces, project.seamLinks, project.fabric, gridStepMm, { bodyCollider: noBody, quality });
    for (const meta of state.pieceMetas) {
      const p = meta.materialPositions, t = meta.indices, at = (v) => [p[v * 3] * 1000, p[v * 3 + 1] * 1000];
      for (let i = 0; i < t.length; i += 3) {
        const [a, b, c] = [t[i], t[i + 1], t[i + 2]].map(at);
        const sides = [[a, b], [b, c], [c, a]].map(([u, v]) => Math.hypot(u[0] - v[0], u[1] - v[1]));
        assert.ok(Math.min(...sides) >= 2, `${meta.pieceName} at ${quality} has a ${Math.min(...sides).toFixed(2)} mm edge`);
        const shape = 2 * Math.sqrt(3) * Math.abs(cross(a, b, c)) / sides.reduce((sum, side) => sum + side * side, 0);
        assert.ok(shape > 0.12, `${meta.pieceName} at ${quality} has a needle triangle (quality ${shape.toFixed(3)})`);
      }
    }
  }
});

test('sewn tee shoulders use temporary height support while unsewn requested supports remain deliberate pins', () => {
  const project = projects.get('tee');
  const sewn = solver.createClothSimulationState(project.pieces, project.seamLinks, project.fabric, 26, { bodyCollider: noBody });
  assert.equal(sewn.pinned.reduce((sum, value) => sum + value, 0), 0);
  assert.ok(sewn.assemblyAnchors.some(Boolean));
  assert.equal(sewn.assemblyHold.reduce((sum, value) => sum + value, 0), sewn.vertexCount);
  const unsewn = solver.createClothSimulationState(project.pieces, [], project.fabric, 26, { bodyCollider: noBody });
  assert.ok(unsewn.pinned.some(Boolean));
  assert.equal(unsewn.assemblyHold.some(Boolean), false);
});

function inspectInitialProjection(state, meta) {
  const projected = new Float32Array(meta.vertexCount * 3);
  for (let local = 0; local < meta.vertexCount; local++) {
    projected[local * 3] = state.positions[(meta.startVertex + local) * 3];
    projected[local * 3 + 1] = state.positions[(meta.startVertex + local) * 3 + 1];
  }
  // An injective triangulated XY projection also excludes 3D self-crossing.
  inspectMaterial({ ...meta, materialPositions: projected });
}
for (const [quality, gridStepMm] of [['preview', 36], ['balanced', 26], ['precise', 18]]) test(`initial back-bodice remains embedded at ${quality} without row-dependent wrapping folds`, () => {
  const project = projects.get('dress');
  const state = solver.createClothSimulationState(project.pieces, project.seamLinks, project.fabric, gridStepMm, { bodyCollider: noBody, quality });
  inspectInitialProjection(state, state.pieceMetas.find((piece) => piece.pieceId === 'back-bodice'));
});
// NEW (default dress redraft): side darts, a steep armhole and a stepped hem change the row width abruptly; the oval
// wrap of the front and back skirts must still start unfolded, with no two neighbouring triangles sharply creased.
function sharpestFoldDegrees(state, meta) {
  const at = (local) => Array.from(state.positions.slice((meta.startVertex + local) * 3, (meta.startVertex + local) * 3 + 3));
  const normals = [], faces = new Map();
  for (let index = 0; index < meta.indices.length; index += 3) {
    const [a, b, c] = [0, 1, 2].map((side) => at(meta.indices[index + side]));
    const u = [0, 1, 2].map((axis) => b[axis] - a[axis]), w = [0, 1, 2].map((axis) => c[axis] - a[axis]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], length = Math.hypot(...n);
    normals.push(n.map((value) => value / length));
    for (let side = 0; side < 3; side++) {
      const edge = key(meta.indices[index + side], meta.indices[index + (side + 1) % 3]);
      faces.set(edge, [...(faces.get(edge) ?? []), index / 3]);
    }
  }
  let sharpest = 0;
  for (const pair of faces.values()) if (pair.length === 2) {
    const [n, m] = pair.map((face) => normals[face]);
    sharpest = Math.max(sharpest, Math.acos(Math.max(-1, Math.min(1, n[0] * m[0] + n[1] * m[1] + n[2] * m[2]))) * 180 / Math.PI);
  }
  return sharpest;
}
for (const [quality, gridStepMm] of [['preview', 36], ['balanced', 26], ['precise', 18]]) test(`initial dress front and back skirts wrap at ${quality} without folds at the darts, armholes or hem`, () => {
  const project = projects.get('dress');
  const state = solver.createClothSimulationState(project.pieces, project.seamLinks, project.fabric, gridStepMm, { bodyCollider: noBody, quality });
  for (const id of ['dress-front', 'left-back-skirt', 'right-back-skirt']) {
    const meta = state.pieceMetas.find((piece) => piece.pieceId === id);
    inspectInitialProjection(state, meta);
    assert.ok(sharpestFoldDegrees(state, meta) < 80, `${id} starts with a ${sharpestFoldDegrees(state, meta).toFixed(0)} degree crease`);
  }
});
test('the balanced tee cylinder avoids the original armhole triangle crossing', () => {
  const project = projects.get('tee');
  const state = solver.createClothSimulationState(project.pieces, project.seamLinks, project.fabric, 26, { bodyCollider: noBody });
  for (const meta of state.pieceMetas) inspectInitialProjection(state, meta);
  // NEW: all three qualities additionally undergo the backend's full 3D
  // triangle preflight in the exported fixture matrix. A projected overlap
  // alone is not a 3D intersection when the two surfaces have different depth.
});
