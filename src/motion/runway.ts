// A two-step runway cycle. Phase 0 is right contact, 1 is left contact.
// The reference repeats after about 36 frames at 30 fps. Use both halves
// of the cycle so that weight changes and arm reversals can lead or trail
// the footfalls independently. All angular channels below are in radians.
const keysPerStep = 6;

/** Uniform cubic B-spline. Adjacent spans share velocity and acceleration,
 * including across the seam of a repeating clip. */
function track(keys: readonly number[], loop = true) {
  const key = (i: number) => keys[loop ? ((i % keys.length) + keys.length) % keys.length : i] ?? 0;
  return (phase: number) => {
    const frame = phase * keysPerStep, i = Math.floor(frame), u = frame - i, v = 1 - u;
    return (v ** 3 * key(i - 1) + (4 - 6 * u * u + 3 * u ** 3) * key(i)
      + (4 - 6 * v * v + 3 * v ** 3) * key(i + 1) + u ** 3 * key(i + 2)) / 6;
  };
}

// Pelvis travel in metres, relative to the smooth path of the camera.
const lateral = track([0.004, -0.013, -0.028, -0.032, -0.024, -0.011, 0.002, 0.015, 0.027, 0.031, 0.026, 0.018]);
const advance = track([0.010, 0.013, 0.007, -0.001, -0.003, 0.002, 0.010, 0.012, 0.006, -0.002, -0.004, 0.001]);
const yaw = track([0.186, 0.134, 0.049, -0.039, -0.119, -0.179, -0.191, -0.14, -0.064, 0.028, 0.113, 0.171]);
const roll = track([0.035, -0.014, -0.078, -0.115, -0.097, -0.063, -0.031, 0.023, 0.085, 0.111, 0.096, 0.067]);
const chestYaw = track([-0.098, -0.091, -0.068, -0.022, 0.036, 0.078, 0.105, 0.097, 0.062, 0.012, -0.046, -0.083]);
const shoulderRoll = track([0.018, 0.029, 0.031, 0.021, 0.005, -0.009, -0.021, -0.031, -0.027, -0.018, -0.006, 0.009]);

// Arm channels start with this hand forward, opposite the leading foot.
const swing = track([0.232, 0.231, 0.161, 0.023, -0.12, -0.202, -0.219, -0.188, -0.113, -0.021, 0.088, 0.17]);
const elbow = track([0.044, 0.065, 0.057, 0.032, 0.006, -0.011, -0.019, -0.016, -0.012, 0.003, 0.009, 0.023]);
const wrist = track([-0.045, 0.016, 0.052, 0.079, 0.076, 0.045, 0.006, -0.033, -0.066, -0.079, -0.071, -0.062]);

// Relative to the loaded forefoot, from half a step before the opposite
// foot lands. Peel the heel up behind the body, fold through the pass,
// then extend the foot ahead of contact and let it take the load.
const heel = track([0, 0, 0.006, 0.077, 0.426, 0.94, 0.78, 0.254, -0.085, -0.027, 0, 0], false);

export const runway = { lateral, advance, yaw, roll, chestYaw, shoulderRoll, swing, elbow, wrist, heel };
