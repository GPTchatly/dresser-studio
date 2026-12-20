// NEW: exercise the shipped placement controls and numeric drafts with the pinned React runtime.
// These are component callback checks, not a claim of browser rendering or layout verification.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
import { componentCallbacks, findElements } from './component-callback-harness.mjs';
register('./offline-loader.mjs', import.meta.url);
const { PiecePlacementControls, PlacementNumberInput } = await import('../.test-build/src/components/PiecePlacementControls.js');
const { DEFAULT_COPY_PLACEMENT } = await import('../.test-build/src/project/placementActions.js');
const project = JSON.parse(await readFile(new URL('../examples/sample-dress.dresser.json', import.meta.url), 'utf8'));
const back = project.pieces.find(piece => piece.id === 'sample-back');
const copy = project.pieces.find(piece => piece.id === 'sample-back-mirrored');
const noop = () => {};
const props = {
  pieces: project.pieces, piece: back,
  onAutoAlign: noop, onUpdate: noop, onDuplicate: noop, onMirror: noop, onArrangePair: noop, onPlaceRelative: noop, onPlaceBody: noop, onNudge: noop, onFocusPiece: noop,
};
function textOf(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(textOf).join('');
  return value?.props ? textOf(value.props.children) : '';
}
const select = (tree, label) => findElements(tree, item => item.type === 'select' && item.props['aria-label'] === label)[0];
const button = (tree, label) => findElements(tree, item => item.type === 'button' && textOf(item.props.children) === label)[0];
const numeric = (tree, label) => findElements(tree, item => item.type === PlacementNumberInput && item.props.label === label)[0];
const change = (element, value) => element.props.onChange({ target: { value } });

// UPDATED: the ordinary duplicate action must follow the actual mannequin automatically.
test('copy controls default to automatic body alignment with separate table spacing', () => {
  const calls = [];
  const controls = componentCallbacks(PiecePlacementControls, { ...props, onDuplicate: (...args) => calls.push(args) });
  const tree = controls.render();
  assert.equal(select(tree, 'Copy type').props.value, 'duplicate');
  assert.equal(select(tree, 'Copy placement in 3D').props.value, 'auto-body');
  button(tree, 'Duplicate piece').props.onClick();
  assert.deepEqual(calls, [[back.id, { ...DEFAULT_COPY_PLACEMENT }]]);
  assert.notEqual(calls[0][1], DEFAULT_COPY_PLACEMENT);
  assert.equal(numeric(tree, 'Copy 3D gap'), undefined, 'automatic placement must not apply the old 40 mm lateral gap');
  assert.equal(select(tree, 'Body alignment anchor').props.value, 'upper-body');
  assert.equal(select(tree, 'Copy placement in 3D').props.children.flat(Infinity)[0].props.value, 'auto-body');
  assert.ok(button(tree, 'Align garment to body'));
  assert.equal(select(tree, 'Copy placement in 3D').props.children.flat(Infinity).some(item => item?.props?.value === 'paired'), false);
});

test('mirrored copies preserve independent 3D and 2D placement choices', () => {
  const calls = [], original = JSON.stringify(back);
  const controls = componentCallbacks(PiecePlacementControls, { ...props, onMirror: (...args) => calls.push(args) });
  let tree = controls.render();
  change(select(tree, 'Copy type'), 'mirror-horizontal');
  tree = controls.render();
  change(select(tree, 'Copy placement in 3D'), 'z-negative'); tree = controls.render();
  change(select(tree, 'Copy table direction'), 'above');
  numeric(tree, 'Copy 3D gap').props.onChange(65);
  numeric(tree, 'Copy table gap').props.onChange(95);
  tree = controls.render();
  button(tree, 'Create mirrored copy').props.onClick();
  assert.deepEqual(calls, [[back.id, 'horizontal', true, { placement: 'z-negative', bodyAnchor: 'upper-body', gapMm: 65, tableDirection: 'above', tableGapMm: 95 }]]);
  assert.equal(JSON.stringify(back), original, 'choosing placement must not mutate the source piece');
});

test('centred-pair creation is explicit and cannot leak into a duplicate or top-bottom copy', () => {
  const calls = [];
  const controls = componentCallbacks(PiecePlacementControls, { ...props, onMirror: (...args) => calls.push(args), onDuplicate: (...args) => calls.push(args) });
  let tree = controls.render();
  change(select(tree, 'Copy type'), 'mirror-horizontal'); tree = controls.render();
  change(select(tree, 'Copy placement in 3D'), 'paired'); tree = controls.render();
  button(tree, 'Create mirrored copy').props.onClick();
  assert.equal(calls[0][3].placement, 'paired');
  assert.match(textOf(tree), /Moves the original and new half/);
  change(select(tree, 'Copy type'), 'mirror-vertical'); tree = controls.render();
  assert.equal(select(tree, 'Copy placement in 3D').props.value, 'auto-body');
  button(tree, 'Create mirrored copy').props.onClick();
  assert.equal(calls[1][1], 'vertical'); assert.equal(calls[1][3].placement, 'auto-body');
  change(select(tree, 'Copy type'), 'mirror-horizontal'); tree = controls.render();
  change(select(tree, 'Copy placement in 3D'), 'paired'); tree = controls.render();
  change(select(tree, 'Copy type'), 'duplicate'); tree = controls.render();
  button(tree, 'Duplicate piece').props.onClick();
  assert.equal(calls[2][1].placement, 'auto-body');
});

test('existing-pair repair defaults to the mirrored partner and uses the selected centre-edge gap', () => {
  const pairs = [], moved = [];
  const controls = componentCallbacks(PiecePlacementControls, { ...props, onArrangePair: (...args) => pairs.push(args), onPlaceRelative: (...args) => moved.push(args) });
  let tree = controls.render();
  assert.equal(select(tree, 'Reference piece').props.value, copy.id);
  numeric(tree, 'Relative placement gap').props.onChange(15); tree = controls.render();
  button(tree, 'Arrange mirrored pair in 3D').props.onClick();
  assert.deepEqual(pairs, [[back.id, copy.id, 15]]);
  change(select(tree, 'Reference piece'), project.pieces[0].id);
  change(select(tree, 'Relative placement direction'), 'x-negative'); tree = controls.render();
  assert.equal(button(tree, 'Arrange mirrored pair in 3D'), undefined);
  button(tree, 'Move selected piece').props.onClick();
  assert.deepEqual(moved, [[back.id, project.pieces[0].id, 'x-negative', 15]]);
});

test('nudge directions delegate the chosen distance without flattening the piece in the UI', () => {
  const moved = [], original = JSON.stringify(back);
  const controls = componentCallbacks(PiecePlacementControls, { ...props, onNudge: (...args) => moved.push(args) });
  let tree = controls.render();
  change(select(tree, '3D nudge distance'), '50'); tree = controls.render();
  button(tree, 'Body left').props.onClick();
  button(tree, 'Body right').props.onClick();
  button(tree, 'Up').props.onClick();
  button(tree, 'Down').props.onClick();
  button(tree, 'Toward front').props.onClick();
  button(tree, 'Toward back').props.onClick();
  assert.deepEqual(moved, ['x-positive', 'x-negative', 'y-positive', 'y-negative', 'z-positive', 'z-negative'].map(direction => [back.id, direction, 50]));
  assert.equal(JSON.stringify(back), original);
});

test('focus, body presets, automatic reflection and precise controls keep distinct callbacks', () => {
  const actions = [];
  const controls = componentCallbacks(PiecePlacementControls, { ...props,
    onFocusPiece: id => actions.push(['focus', id]), onPlaceBody: (...args) => actions.push(['body', ...args]),
    onMirror: (...args) => actions.push(['mirror', ...args]), onUpdate: (piece, group) => actions.push(['position', piece, group]) });
  const tree = controls.render();
  button(tree, 'Find in 3D').props.onClick();
  button(tree, 'Place at front').props.onClick(); button(tree, 'Place at back').props.onClick();
  button(tree, 'Left / right').props.onClick(); button(tree, 'Top / bottom').props.onClick();
  numeric(tree, 'Placement Z').props.onChange(-400);
  numeric(tree, 'Rotation Y').props.onChange(270);
  assert.deepEqual(actions.slice(0, 5), [['focus', back.id], ['body', back.id, 'front'], ['body', back.id, 'back'], ['mirror', back.id, 'horizontal', false, { ...DEFAULT_COPY_PLACEMENT }], ['mirror', back.id, 'vertical', false, { ...DEFAULT_COPY_PLACEMENT }]]);
  assert.equal(actions[5][1].placement3D.positionMm[2], -400);
  assert.equal(actions[6][1].placement3D.rotationDeg[1], 270);
  assert.deepEqual(actions[5][1].points, back.points);
});

test('intentional overlap and centred reflection explain their effect without ineffective gap controls', () => {
  const centred = { ...back, placement3D: { ...back.placement3D, positionMm: [0, 1000, -260] } };
  const controls = componentCallbacks(PiecePlacementControls, { ...props, piece: centred });
  let tree = controls.render();
  change(select(tree, 'Copy placement in 3D'), 'mirror-body'); tree = controls.render();
  assert.match(textOf(tree), /X = 0 can still overlap/); assert.equal(numeric(tree, 'Copy 3D gap'), undefined);
  change(select(tree, 'Copy placement in 3D'), 'same'); tree = controls.render();
  assert.match(textOf(tree), /copy will overlap the source/); assert.equal(numeric(tree, 'Copy 3D gap'), undefined);
});

test('a single-piece project can copy, focus and nudge without an invalid relative reference', () => {
  const controls = componentCallbacks(PiecePlacementControls, { ...props, pieces: [back] });
  const tree = controls.render();
  assert.equal(select(tree, 'Reference piece'), undefined); assert.equal(button(tree, 'Move selected piece'), undefined);
  assert.ok(button(tree, 'Duplicate piece')); assert.ok(button(tree, 'Find in 3D')); assert.ok(button(tree, 'Body left'));
});

// NEW: one high-level anatomical anchor drives repair, automatic copies and default flips.
test('automatic alignment passes the selected body anchor to the garment, copy and flip actions', () => {
  const aligned = [], copies = [], flips = [];
  const controls = componentCallbacks(PiecePlacementControls, { ...props,
    onAutoAlign: anchor => aligned.push(anchor), onDuplicate: (...args) => copies.push(args), onMirror: (...args) => flips.push(args),
  });
  let tree = controls.render();
  for (const anchor of ['waist', 'hips', 'upper-body']) {
    change(select(tree, 'Body alignment anchor'), anchor); tree = controls.render();
    button(tree, 'Align garment to body').props.onClick();
    button(tree, 'Duplicate piece').props.onClick();
    button(tree, 'Left / right').props.onClick();
    assert.equal(copies.at(-1)[1].bodyAnchor, anchor);
    assert.equal(copies.at(-1)[1].placement, 'auto-body');
    assert.equal(flips.at(-1)[3].bodyAnchor, anchor);
    assert.equal(flips.at(-1)[3].placement, 'auto-body');
    assert.equal(numeric(tree, 'Copy 3D gap'), undefined);
  }
  assert.deepEqual(aligned, ['waist', 'hips', 'upper-body']);
  assert.match(textOf(tree), /Automatically aligned pieces follow mannequin changes/);
});

test('saved automatic anchors are reused without mistaking a manual placement for an anatomical anchor', () => {
  const calls = [];
  const controls = componentCallbacks(PiecePlacementControls, { ...props, piece: { ...back, bodyAlignment: 'waist' }, onDuplicate: (...args) => calls.push(args) });
  const tree = controls.render();
  assert.equal(select(tree, 'Body alignment anchor').props.value, 'waist');
  button(tree, 'Duplicate piece').props.onClick();
  assert.equal(calls[0][1].bodyAnchor, 'waist');
  const manual = componentCallbacks(PiecePlacementControls, { ...props, piece: { ...back, bodyAlignment: 'manual' } });
  assert.equal(select(manual.render(), 'Body alignment anchor').props.value, 'upper-body');
});

test('flips realign automatically unless the user explicitly keeps the current position', () => {
  const calls = [];
  const controls = componentCallbacks(PiecePlacementControls, { ...props, onMirror: (...args) => calls.push(args) });
  let tree = controls.render();
  const checkbox = current => findElements(current, item => item.type === 'input' && item.props['aria-label'] === 'Realign after flipping')[0];
  assert.equal(checkbox(tree).props.checked, true);
  change(select(tree, 'Copy placement in 3D'), 'x-negative'); tree = controls.render();
  button(tree, 'Left / right').props.onClick();
  assert.equal(calls[0][3].placement, 'auto-body', 'copy direction must not silently override automatic flipping');
  checkbox(tree).props.onChange({ target: { checked: false } }); tree = controls.render();
  button(tree, 'Top / bottom').props.onClick();
  assert.equal(calls[1][1], 'vertical'); assert.equal(calls[1][3].placement, 'same');
  assert.match(textOf(tree), /Reflects the pattern at its current 3D position/);
});

test('numeric placement drafts commit complete values, clamp safely, reject blanks and cancel on Escape', () => {
  const changes = [], input = componentCallbacks(PlacementNumberInput, { label: 'Placement X', value: 0, min: -9000, max: 9000, onChange: value => changes.push(value) });
  let tree = input.render(); change(tree, '1234'); assert.deepEqual(changes, []);
  tree = input.render(); tree.props.onBlur(); assert.deepEqual(changes, [1234]);
  tree = input.render(); change(tree, '99999'); tree = input.render(); tree.props.onBlur(); assert.equal(changes.at(-1), 9000);
  tree = input.render(); change(tree, ''); tree = input.render(); tree.props.onBlur(); assert.equal(changes.length, 2);
  tree = input.render(); change(tree, '90'); tree = input.render();
  let prevented = false; tree.props.onKeyDown({ key: 'Escape', preventDefault: () => { prevented = true; }, stopPropagation: noop });
  tree = input.render(); tree.props.onBlur(); assert.equal(tree.props.value, '0'); assert.equal(changes.length, 2); assert.equal(prevented, true);
});
