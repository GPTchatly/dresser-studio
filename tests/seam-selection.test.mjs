// NEW: saved seam inspection follows exact material segments without altering sewing authoring data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);
const { indexSewnEdges, sewnSeamAtEdge, selectedSeamEdges } = await import('../.test-build/src/project/seamSelection.js');
const project = JSON.parse(await readFile(new URL('../examples/sample-dress.dresser.json', import.meta.url), 'utf8'));

test('clicking every segment of the actual joined shoulders and side seams resolves the saved connection', () => {
  const lookup = indexSewnEdges(project.seamLinks);
  for (const seam of project.seamLinks) {
    for (const selected of selectedSeamEdges(seam)) {
      for (const edge of selected.edgeIndices) assert.equal(sewnSeamAtEdge(lookup, selected.pieceId, edge), seam.id);
    }
  }
  const shoulder = project.seamLinks.find(seam => seam.id === 'sample-right-shoulder');
  assert.equal(shoulder.toEdges.length, 2);
  assert.equal(sewnSeamAtEdge(lookup, shoulder.toPieceId, shoulder.toEdges[1]), shoulder.id);
});

test('closed dart legs remain inspectable and mirrored pieces keep separate connection identities', () => {
  const lookup = indexSewnEdges(project.seamLinks);
  const darts = project.seamLinks.filter(seam => seam.kind === 'dart');
  assert.equal(darts.length, 4);
  for (const dart of darts) {
    assert.equal(dart.fromPieceId, dart.toPieceId);
    assert.equal(sewnSeamAtEdge(lookup, dart.fromPieceId, dart.fromEdge), dart.id);
    assert.equal(sewnSeamAtEdge(lookup, dart.toPieceId, dart.toEdge), dart.id);
  }
  const original = darts.find(seam => seam.fromPieceId === 'sample-back');
  const mirrored = darts.find(seam => seam.fromPieceId === 'sample-back-mirrored');
  assert.equal(original.fromEdge, mirrored.fromEdge);
  assert.notEqual(sewnSeamAtEdge(lookup, original.fromPieceId, original.fromEdge), sewnSeamAtEdge(lookup, mirrored.fromPieceId, mirrored.fromEdge));
});

test('sidebar selection returns both full material boundaries as independent data', () => {
  const seam = project.seamLinks.find(seam => seam.id === 'sample-left-side');
  const snapshot = structuredClone(seam), selected = selectedSeamEdges(seam);
  assert.equal(selected.length, 2);
  assert.deepEqual(selected[0].edgeIndices, seam.fromEdges);
  assert.deepEqual(selected[1].edgeIndices, seam.toEdges);
  selected[0].edgeIndices.push(999);
  assert.deepEqual(seam, snapshot);
  assert.deepEqual(selectedSeamEdges(undefined), []);
});

test('separate connections on a smooth logical edge resolve from the exact segment that was clicked', () => {
  const seams = [
    { id: 'upper', fromPieceId: 'front', toPieceId: 'back', fromEdge: 1, toEdge: 1 },
    { id: 'lower', fromPieceId: 'front', toPieceId: 'back', fromEdge: 2, toEdge: 2 },
    { id: 'overlay', fromPieceId: 'front', toPieceId: 'facing', fromEdge: 2, toEdge: 0 },
  ];
  const lookup = indexSewnEdges(seams);
  assert.equal(sewnSeamAtEdge(lookup, 'front', 1), 'upper');
  assert.equal(sewnSeamAtEdge(lookup, 'front', 2), 'lower');
  assert.equal(sewnSeamAtEdge(lookup, 'front', 2, 'overlay'), 'overlay');
  assert.equal(sewnSeamAtEdge(lookup, 'front', 1, 'overlay'), 'upper');
  assert.equal(sewnSeamAtEdge(lookup, 'front', 3), null);
  assert.equal(sewnSeamAtEdge(lookup, 'missing-piece', 2), null);
});

test('removing a connection removes its selection mapping without changing remaining seams', () => {
  const seam = project.seamLinks.find(seam => seam.id === 'sample-left-side');
  const remaining = project.seamLinks.filter(item => item.id !== seam.id), snapshot = structuredClone(remaining);
  const lookup = indexSewnEdges(remaining);
  assert.equal(sewnSeamAtEdge(lookup, seam.fromPieceId, seam.fromEdges[0], seam.id), null);
  assert.deepEqual(remaining, snapshot);
});
