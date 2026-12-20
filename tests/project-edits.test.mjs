// NEW: Closed-dart edits cannot leave an autosave that the project loader rejects.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { sampleSourceModule } from './sample-fixture.mjs';

const { replaceProjectPiece } = await sampleSourceModule('../src/project/projectEdits.ts');
const { parseProject, validatePiece } = await sampleSourceModule('../src/project/project.ts');
const { removeSewingConnection, createSewingConnection } = await sampleSourceModule('../src/project/sewingOperations.ts');
const rawProject = await readFile(new URL('../examples/sample-dress.dresser.json', import.meta.url), 'utf8');
const fixture = () => parseProject(rawProject);
const freeze = (value) => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };

function shallowFrontDart(front) {
  const first = front.points[53], last = front.points[55];
  return { ...front, points: front.points.map((point, index) => index === 54 ? { x: (first.x + last.x) / 2 - 2, y: (first.y + last.y) / 2 } : { ...point }) };
}

test('resizing either axis cannot erase a closed Sample dart while keeping its joined side seams', () => {
  for (const [axis, scale] of [['x', 0.1], ['y', 0.01]]) {
    const project = freeze(fixture()), front = project.pieces[0], before = JSON.stringify(project);
    const edited = { ...front, points: front.points.map((point) => ({ ...point, [axis]: point[axis] * scale })) };
    // This is a valid individual piece: the rejection concerns its sewing graph.
    assert.doesNotThrow(() => validatePiece(edited, 0));
    assert.throws(() => replaceProjectPiece(project, edited), /Reopen the affected dart/i);
    assert.equal(JSON.stringify(project), before);
    assert.doesNotThrow(() => parseProject(JSON.stringify(project)));
  }
});

test('editing a closed dart tip requires reopening it before changing the outline', () => {
  const project = freeze(fixture()), front = project.pieces[0], edited = shallowFrontDart(front);
  assert.doesNotThrow(() => validatePiece(edited, 0));
  assert.throws(() => replaceProjectPiece(project, edited), /Reopen the affected dart/i);
  // Reopening removes that dependent side seam; the same edit then becomes valid.
  const closure = project.seamLinks.find((seam) => seam.fromPieceId === front.id && seam.fromEdge === 53);
  assert.ok(closure);
  const reopened = removeSewingConnection(project.pieces, project.seamLinks, closure.id);
  assert.equal(reopened.removedCount, 2);
  const result = replaceProjectPiece({ ...project, seamLinks: reopened.seams }, edited);
  assert.deepEqual(result.pieces[0].points[54], edited.points[54]);
  assert.deepEqual(parseProject(JSON.stringify(result)), result);
});

test('a valid hem point edit preserves closed darts, sewn sides and all unrelated project settings', () => {
  const project = freeze(fixture()), front = project.pieces[0];
  const edited = { ...front, points: front.points.map((point, index) => index === 68 ? { ...point, x: point.x + 2 } : { ...point }) };
  const result = replaceProjectPiece(project, edited);
  assert.equal(result.pieces[0].points[68].x, front.points[68].x + 2);
  assert.deepEqual(result.seamLinks, project.seamLinks);
  for (const field of ['name', 'templateId', 'body', 'fabric', 'pose', 'simulation']) assert.deepEqual(result[field], project[field]);
  assert.equal(result.pieces[1], project.pieces[1]); assert.equal(result.pieces[2], project.pieces[2]);
  assert.deepEqual(parseProject(JSON.stringify(result)), result);
});

test('renaming, table placement and upper support edits remain accepted without mutating inputs', () => {
  const project = freeze(fixture()), back = project.pieces[1], before = JSON.stringify(project);
  const candidate = freeze({ ...structuredClone(back), name: 'Back — renamed', layoutOffsetMm: { x: 900, y: -25 }, pinTop: false });
  const result = replaceProjectPiece(project, candidate);
  assert.equal(result.pieces[1].name, 'Back — renamed');
  assert.deepEqual(result.pieces[1].layoutOffsetMm, { x: 900, y: -25 }); assert.equal(result.pieces[1].pinTop, false);
  assert.deepEqual(result.pieces[1].points, back.points); assert.equal(result.seamLinks, project.seamLinks);
  assert.equal(JSON.stringify(project), before); assert.notEqual(result, project); assert.notEqual(result.pieces[1], candidate);
  assert.deepEqual(parseProject(JSON.stringify(result)), result);
});

test('invalid or missing pieces are rejected before replacing any existing project data', () => {
  const project = freeze(fixture()), front = project.pieces[0];
  assert.throws(() => replaceProjectPiece(project, { ...front, id: 'missing' }), /no longer/);
  assert.throws(() => replaceProjectPiece(project, { ...front, seamAllowanceMm: -1 }), /invalid|range/i);
  assert.equal(project.pieces.length, 3); assert.equal(project.seamLinks.length, 9);
});

// NEW: An outline edit can turn a generic self-seam into an exact recognized dart.
// That intentional normalization must already be present in the committed state.
test('newly recognized dart intent is normalized before commit and does not change only after reload', () => {
  const original = fixture(), front = original.pieces[0];
  const closure = original.seamLinks.find((seam) => seam.fromPieceId === front.id && seam.fromEdge === 53);
  const reopened = removeSewingConnection(original.pieces, original.seamLinks, closure.id);
  const generic = { id: 'generic-self-seam', fromPieceId: front.id, toPieceId: front.id, fromEdge: 53, toEdge: 54, fromEdges: [53], toEdges: [54], reverse: false, kind: 'seam', color: '#8e81b6' };
  const before = parseProject(JSON.stringify({ ...original, pieces: [shallowFrontDart(front), ...original.pieces.slice(1)], seamLinks: [...reopened.seams, generic] }));
  assert.equal(before.seamLinks.find((seam) => seam.id === generic.id).kind, 'seam');
  assert.equal(before.seamLinks.find((seam) => seam.id === generic.id).reverse, false);
  freeze(before);
  const result = replaceProjectPiece(before, front);
  const normalized = result.seamLinks.find((seam) => seam.id === generic.id);
  assert.equal(normalized.kind, 'dart'); assert.equal(normalized.reverse, true);
  assert.notEqual(result.seamLinks, before.seamLinks);
  assert.deepEqual(parseProject(JSON.stringify(result)), result);
  assert.equal(before.seamLinks.find((seam) => seam.id === generic.id).reverse, false);
});

// NEW: A freshly clicked UI sewing connection and a parsed saved link can have
// different object-key insertion order without any difference in their meaning.
test('metadata edits keep the seam array when links were created by the actual sewing command', () => {
  const project = fixture(), old = project.seamLinks.find((seam) => seam.id === 'sample-right-shoulder');
  const remaining = project.seamLinks.filter((seam) => seam !== old);
  const link = createSewingConnection(project.pieces, remaining,
    { pieceId: old.fromPieceId, edgeIndex: old.fromEdge, edgeIndices: old.fromEdges },
    { pieceId: old.toPieceId, edgeIndex: old.toEdge, edgeIndices: old.toEdges }, old.reverse, 'ui-created-shoulder');
  const state = freeze({ ...project, seamLinks: [...remaining, link] });
  const result = replaceProjectPiece(state, { ...state.pieces[0], name: 'Renamed without resetting drape', layoutOffsetMm: { x: 120, y: 30 } });
  assert.equal(result.seamLinks, state.seamLinks);
  assert.equal(result.seamLinks.at(-1), link);
  assert.deepEqual(parseProject(JSON.stringify(result)), result);
});
