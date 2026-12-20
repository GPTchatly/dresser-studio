// NEW: the real viewport scheduling helper is tested without an artificial browser timer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createViewportFrameScheduler, viewportSimulationDelta, createViewportSimulationBudget } from '../.test-build/src/viewport/frameScheduler.js';

function harness() {
  const pending = new Map(), frames = [];
  let serial = 0, visible = true, continuous = false;
  const scheduler = createViewportFrameScheduler({
    requestFrame(callback) { const id = ++serial; pending.set(id, callback); return id; },
    cancelFrame(id) { pending.delete(id); },
    canRun() { return visible; },
    onFrame(elapsed, timestamp) { frames.push({ elapsed, timestamp }); return continuous; },
  });
  return { scheduler, pending, frames, setVisible(value) { visible = value; }, setContinuous(value) { continuous = value; },
    tick(timestamp) { const entry = pending.entries().next().value; assert.ok(entry, 'a visible update must be scheduled'); pending.delete(entry[0]); entry[1](timestamp); },
  };
}

test('paused viewport renders once per invalidation and has no recurring idle frames', () => {
  const h = harness();
  assert.equal(h.pending.size, 0);
  h.scheduler.invalidate(); h.scheduler.invalidate(); h.scheduler.invalidate();
  assert.equal(h.pending.size, 1);
  h.tick(1000);
  assert.equal(h.pending.size, 0);
  h.scheduler.invalidate(); h.tick(100000);
  assert.deepEqual(h.frames.map(frame => frame.elapsed), [0, 0]);
});
test('active simulation schedules one next frame and visibility suspends and resets the clock', () => {
  const h = harness(); h.setContinuous(true); h.scheduler.invalidate();
  h.tick(1000); h.tick(1020);
  assert.equal(h.frames[1].elapsed, .02);
  assert.equal(h.pending.size, 1);
  h.setVisible(false); h.scheduler.refresh();
  assert.equal(h.pending.size, 0);
  h.scheduler.invalidate(); assert.equal(h.pending.size, 0);
  h.setVisible(true); h.scheduler.refresh(); h.tick(60000);
  assert.equal(h.frames.at(-1).elapsed, 0);
  h.tick(60010); assert.equal(h.frames.at(-1).elapsed, .01);
});
test('dispose cancels pending work and prevents later control events from reviving the queue', () => {
  const h = harness(); h.setContinuous(true); h.scheduler.invalidate(); h.scheduler.dispose();
  h.scheduler.invalidate(); h.scheduler.refresh();
  assert.equal(h.pending.size, 0); assert.equal(h.frames.length, 0);
});
test('the viewport bounds overload work without changing a normal subframe or physics step size', () => {
  assert.equal(viewportSimulationDelta(1 / 144), 1 / 144);
  assert.equal(viewportSimulationDelta(1 / 60), 1 / 60);
  for (const stall of [.025, .1, 1, 60]) assert.equal(viewportSimulationDelta(stall, 4), 1 / 60);
  for (const invalid of [-1, NaN, Infinity, -Infinity]) assert.equal(viewportSimulationDelta(invalid), 0);
});

// NEW: overload admission observes actual solver cost; zero-step frames do not distort it.
test('measured overload limits work to one unchanged fixed step and recovers gradually', () => {
  const budget = createViewportSimulationBudget();
  assert.equal(budget.delta(1), 1 / 240);
  budget.record(30, 1);
  assert.equal(budget.delta(1), 1 / 240);
  budget.record(0, 0); budget.record(NaN, 1);
  assert.equal(budget.delta(1), 1 / 240);
  for (let i = 0; i < 30; i++) budget.record(.5, 1);
  assert.equal(budget.delta(1), 8 / 240);
  assert.equal(budget.delta(1 / 144), 1 / 144);
  budget.record(40, 4);
  assert.equal(budget.delta(1), 1 / 240);
});
test('a running queue stops on pause and restarts without integrating the idle interval', () => {
  const h = harness(); h.setContinuous(true); h.scheduler.invalidate(); h.tick(1000); h.tick(1010);
  h.setContinuous(false); h.scheduler.invalidate(); h.tick(1020); assert.equal(h.pending.size, 0);
  h.setContinuous(true); h.scheduler.invalidate(); h.tick(90000);
  assert.equal(h.frames.at(-1).elapsed, 0); assert.equal(h.pending.size, 1);
});

// NEW: camera controls may invalidate while update() is inside the current frame.
test('invalidation during a frame retains exactly one follow-up callback', () => {
  const pending = new Map(), elapsed = []; let serial = 0;
  const scheduler = createViewportFrameScheduler({
    requestFrame(callback) { const id = ++serial; pending.set(id, callback); return id; },
    cancelFrame(id) { pending.delete(id); }, canRun: () => true,
    onFrame(dt) { elapsed.push(dt); if (elapsed.length === 1) { scheduler.invalidate(); scheduler.invalidate(); } return false; },
  });
  scheduler.invalidate();
  const tick = (time) => { const [id, callback] = pending.entries().next().value; pending.delete(id); callback(time); };
  tick(1000); assert.equal(pending.size, 1);
  tick(1010); assert.equal(pending.size, 0); assert.deepEqual(elapsed, [0, .01]);
});
test('a hidden pane cannot run a callback already queued before visibility changed', () => {
  const h = harness(); h.setContinuous(true); h.scheduler.invalidate(); h.tick(1000);
  h.setVisible(false); h.tick(2000);
  assert.equal(h.frames.length, 1); assert.equal(h.pending.size, 0);
  h.setVisible(true); h.scheduler.refresh(); h.tick(3000);
  assert.equal(h.frames.at(-1).elapsed, 0);
});
test('quick pause and resume before the pending callback still resets elapsed time', () => {
  const h = harness(); h.setContinuous(true); h.scheduler.invalidate(); h.tick(1000);
  h.setContinuous(false); h.scheduler.refresh();
  h.setContinuous(true); h.scheduler.refresh();
  assert.equal(h.pending.size, 1); h.tick(1500);
  assert.equal(h.frames.at(-1).elapsed, 0);
});
