// NEW: one event-driven animation queue, shared by camera controls and simulation.
// Sleeping resets elapsed time so a hidden/paused view never creates a catch-up burst.
export interface ViewportFrameHost {
  requestFrame: (callback: (timestamp: number) => void) => number;
  cancelFrame: (id: number) => void;
  canRun: () => boolean;
  onFrame: (elapsedSeconds: number, timestamp: number) => boolean;
}
export interface ViewportFrameScheduler {
  invalidate: () => void;
  refresh: () => void;
  dispose: () => void;
}

export function createViewportFrameScheduler(host: ViewportFrameHost): ViewportFrameScheduler {
  let frame: number | null = null;
  let previous: number | null = null;
  let disposed = false;
  const request = () => {
    if (!disposed && frame === null && host.canRun()) frame = host.requestFrame(tick);
  };
  const tick = (timestamp: number) => {
    frame = null;
    if (disposed || !host.canRun()) { previous = null; return; }
    const elapsed = previous === null ? 0 : Math.max(0, (timestamp - previous) / 1000);
    previous = timestamp;
    if (host.onFrame(elapsed, timestamp)) request();
    if (frame === null) previous = null;
  };
  return {
    invalidate: request,
    refresh: () => {
      previous = null;
      if (!host.canRun()) {
        if (frame !== null) host.cancelFrame(frame);
        frame = null; previous = null;
      } else request();
    },
    dispose: () => {
      disposed = true;
      if (frame !== null) host.cancelFrame(frame);
      frame = null; previous = null;
    },
  };
}

// NEW: admit only as much work as the measured frame budget can accommodate.
// This changes playback speed under overload, never the 240 Hz integration interval.
export function viewportSimulationDelta(elapsedSeconds: number, maxSteps = 8): number {
  const steps = Number.isFinite(maxSteps) ? Math.min(8, Math.max(1, Math.floor(maxSteps))) : 1;
  return Number.isFinite(elapsedSeconds) ? Math.min(Math.max(0, elapsedSeconds), steps / 240) : 0;
}
export interface ViewportSimulationBudget {
  delta: (elapsedSeconds: number) => number;
  record: (elapsedMilliseconds: number, fixedSteps: number) => void;
}
export function createViewportSimulationBudget(): ViewportSimulationBudget {
  const targetMilliseconds = 12;
  let stepMilliseconds = targetMilliseconds;
  return {
    // Start with one step while measuring an unfamiliar project/quality level.
    delta: (elapsedSeconds) => viewportSimulationDelta(elapsedSeconds, Math.floor(targetMilliseconds / stepMilliseconds)),
    record: (elapsedMilliseconds, fixedSteps) => {
      if (!Number.isFinite(elapsedMilliseconds) || elapsedMilliseconds < 0 || !Number.isFinite(fixedSteps) || fixedSteps <= 0) return;
      // React immediately to a slow step, but recover gradually from JIT/GC spikes.
      stepMilliseconds = Math.max(0.05, elapsedMilliseconds / fixedSteps, stepMilliseconds * 0.8);
    },
  };
}
