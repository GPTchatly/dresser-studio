// NEW: regressions from the user's dress: actual SVG darts, full shoulders, and temporary supports.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { mannequin, assets } from './mannequin-harness.mjs';
import { createSamplePieces } from './sample-fixture.mjs';
import { solver, FABRIC_PRESETS, noBody, rectangle } from './physics-harness.mjs';

const fabric = FABRIC_PRESETS[0];
const maximumGap = (state) => Math.max(0, ...state.stitchPairs.map((c) => Math.hypot(state.positions[c.a * 3] - state.positions[c.b * 3], state.positions[c.a * 3 + 1] - state.positions[c.b * 3 + 1], state.positions[c.a * 3 + 2] - state.positions[c.b * 3 + 2])));
const sourcePoints = (meta) => Array.from({ length: meta.vertexCount }, (_, index) => ({ x: meta.localUvs[index * 2] * 420, y: meta.localUvs[index * 2 + 1] * 420 }));

test('automatic top supports do not hold sewn shoulders apart at their imported placement', () => {
  const a = rectangle('shoulder-a', 0, 1200, 260, true), b = rectangle('shoulder-b', 0, 1200, -260, true);
  const link = { id: 'shoulder', fromPieceId: a.id, toPieceId: b.id, fromEdge: 2, toEdge: 2, fromEdges: [2], toEdges: [2], reverse: false, color: '#555555' };
  const state = solver.createClothSimulationState([a, b], [link], fabric, 26, { bodyCollider: noBody });
  assert.ok(maximumGap(state) > 0.5);
  assert.equal(state.stitchPairs.filter((c) => state.pinned[c.a] && state.pinned[c.b]).length, 0, 'automatic supports make sewn shoulder endpoints immovable');
});

test('the actual SVG mesh retains each dart apex and the full exact garment area', () => {
  for (const piece of createSamplePieces({ pinTop: false })) {
    const state = solver.createClothSimulationState([piece], [], fabric, 26, { bodyCollider: noBody });
    const meta = state.pieceMetas[0], points = sourcePoints(meta);
    for (const tip of piece.id === 'sample-front' ? [54, 83] : [50]) {
      assert.ok(points.some((p) => Math.hypot(p.x - piece.points[tip].x, p.y - piece.points[tip].y) < 0.0001), `dart apex ${tip} was lost while triangulating ${piece.name}`);
    }
    let area = 0;
    for (let i = 0; i < meta.indices.length; i += 3) {
      const [a, b, c] = meta.indices.slice(i, i + 3).map((index) => points[index]);
      area += Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
    }
    assert.ok(Math.abs(area - meta.areaMm2) < 0.2, `${piece.name} lost ${Math.abs(area - meta.areaMm2)} mm² during meshing`);
  }
});

// NEW: one dart mouth also belongs to the closed shoulder chain. All those
// material vertices must be solved as one junction, not competing late stitches.
test('all nine real SVG seams get sewing pairs on the actual mannequin without automatic pins', async () => {
  const project = JSON.parse(await readFile(new URL('../examples/sample-dress.dresser.json', import.meta.url), 'utf8'));
  const geometry = mannequin.createMannequinGeometry(assets, project.body, project.pose);
  const collider = mannequin.buildBodyCollider(geometry);
  const state = solver.createClothSimulationState(project.pieces, project.seamLinks, project.fabric, 26, { bodyCollider: collider, quality: 'balanced' });
  assert.ok(state.vertexCount < 3500, `the dress needs ${state.vertexCount} vertices in balanced mode`);
  assert.equal(state.pinned.reduce((sum, item) => sum + item, 0), 0);
  for (const link of project.seamLinks) {
    const constraints = state.stitchPairs.filter((item) => item.seamId === link.id);
    assert.ok(constraints.length >= 3, `${link.id} has no useful sewing coverage`);
  }
  geometry.dispose();
});

// NEW: reflecting a panel must reflect its mesh, without changing particle count,
// edge connectivity, or the effective mass of the mirrored half.
test('a back half and its mirror have identical cloth topology and reflected material coordinates', () => {
  const [, back, mirror] = createSamplePieces({ pinTop: false });
  const a = solver.createClothSimulationState([back], [], fabric, 26, { bodyCollider: noBody }).pieceMetas[0];
  const b = solver.createClothSimulationState([mirror], [], fabric, 26, { bodyCollider: noBody }).pieceMetas[0];
  assert.equal(a.vertexCount, b.vertexCount);
  assert.deepEqual(a.indices, b.indices);
  const bounds = back.points.map((p) => p.x), center = (Math.min(...bounds) + Math.max(...bounds)) / 2;
  const pointsA = sourcePoints(a), pointsB = sourcePoints(b);
  for (let index = 0; index < pointsA.length; index++) {
    assert.ok(Math.abs(pointsA[index].x + pointsB[index].x - center * 2) < 0.0001);
    assert.ok(Math.abs(pointsA[index].y - pointsB[index].y) < 0.0001);
  }
});


// NEW: a user can close a back shoulder dart before creating the external
// shoulder seam. Automatic support pins cannot hold that dart mouth open.
test('an isolated supported back dart pairs every dart-edge vertex without an external shoulder seam', () => {
  const back = createSamplePieces({ pinTop: true })[1];
  const link = { id: 'isolated-back-dart', fromPieceId: back.id, toPieceId: back.id, fromEdge: 49, toEdge: 50, fromEdges: [49], toEdges: [50], reverse: true, kind: 'dart', color: '#555555' };
  const state = solver.createClothSimulationState([back], [link], fabric, 26, { bodyCollider: noBody });
  assert.equal(state.pinned.reduce((sum, item) => sum + item, 0), 0, 'automatic upper supports still pin the separate dart mouths');
  const meta = state.pieceMetas[0], points = sourcePoints(meta);
  const uses = new Map();
  for (let index = 0; index < meta.indices.length; index += 3) {
    for (let side = 0; side < 3; side++) {
      const a = meta.indices[index + side], b = meta.indices[index + (side + 1) % 3];
      const key = a < b ? `${a}:${b}` : `${b}:${a}`;
      uses.set(key, (uses.get(key) ?? 0) + 1);
    }
  }
  const boundary = new Set([...uses].filter(([, count]) => count === 1).flatMap(([key]) => key.split(':').map(Number)));
  for (const [edgeIndex, side] of [[49, 'a'], [50, 'b']]) {
    const a = back.points[edgeIndex], b = back.points[(edgeIndex + 1) % back.points.length];
    const dx = b.x - a.x, dy = b.y - a.y, squared = dx * dx + dy * dy;
    const sewn = new Set(state.stitchPairs.map((constraint) => constraint[side]));
    for (let index = 0; index < points.length; index++) {
      if (!boundary.has(index)) continue;
      const p = points[index];
      if (Math.hypot(p.x - back.points[50].x, p.y - back.points[50].y) < 0.001) continue;
      const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / squared;
      if (t >= -0.000001 && t <= 1.000001 && Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) < 0.001) assert.ok(sewn.has(index), `dart edge ${edgeIndex} contains an unsewn boundary vertex`);
    }
  }
});
