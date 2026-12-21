const keysPerStep = 6;

/** Uniform cubic B-spline. Adjacent spans share velocity and acceleration,
 * including across the seam of a repeating clip. */
export function track(keys: readonly number[], loop = true) {
  const key = (i: number) => keys[loop ? ((i % keys.length) + keys.length) % keys.length : i] ?? 0;
  return (phase: number) => {
    const frame = phase * keysPerStep, i = Math.floor(frame), u = frame - i, v = 1 - u;
    return (v ** 3 * key(i - 1) + (4 - 6 * u * u + 3 * u ** 3) * key(i)
      + (4 - 6 * v * v + 3 * v ** 3) * key(i + 1) + u ** 3 * key(i + 2)) / 6;
  };
}
