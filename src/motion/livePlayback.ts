/**
 * NeDO delivers several frames together. Average simulated and elapsed time
 * separately so a pair of closely spaced deliveries cannot set the speed of
 * the entire preview. All times are in seconds. A completed clip uses its
 * own full-speed clock and never passes through this controller.
 */
export function livePlaybackClock(recorded: number, now: number) {
  let delivered = 0.1, elapsed = 0.5, speed = delivered / elapsed;
  return {
    observe(next: number, at: number) {
      if (next <= recorded) return;
      delivered = 0.75 * delivered + 0.25 * (next - recorded);
      elapsed = 0.75 * elapsed + 0.25 * Math.max(0, at - now);
      recorded = next;
      now = at;
    },
    advance(time: number, edge: number, dt: number) {
      const lead = Math.max(0, edge - time);
      // Reserve about two chunks. Ease toward real time when the viewer
      // has scrubbed back, and coast to a stop if the worker falls behind.
      const rate = Math.min(1, delivered / elapsed);
      const target = rate * Math.min(1, 0.5 + lead / 0.4) + Math.max(0, lead - 0.3);
      speed += (Math.min(1, target) - speed) * (1 - Math.exp(-dt / 0.32));
      return time + Math.min(lead, speed * dt, lead * (1 - Math.exp(-dt / 0.15)));
    },
  };
}
