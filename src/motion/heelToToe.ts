import { track } from './gaitTrack';

// One step per six keys. At phase zero the right heel touches down. The pelvis
// follows the supporting foot while the chest turns towards the opposite arm.
export const heelToToe = {
  lateral: track([0.002, -0.009, -0.018, -0.021, -0.018, -0.009, -0.001, 0.010, 0.019, 0.022, 0.017, 0.009]),
  advance: track([0.004, 0.007, 0.004, -0.002, -0.005, -0.002]),
  yaw: track([0.083, 0.072, 0.041, 0.002, -0.042, -0.074, -0.085, -0.069, -0.037, 0.006, 0.045, 0.072]),
  roll: track([0.009, -0.021, -0.042, -0.037, -0.026, -0.017, -0.007, 0.023, 0.043, 0.036, 0.025, 0.015]),
  chestYaw: track([-0.081, -0.074, -0.051, -0.014, 0.029, 0.068, 0.084, 0.072, 0.049, 0.009, -0.034, -0.066]),
  shoulderRoll: track([0.007, 0.014, 0.016, 0.009, 0.003, -0.004, -0.008, -0.015, -0.016, -0.010, -0.003, 0.004]),
  swing: track([0.254, 0.222, 0.143, 0.012, -0.128, -0.225, -0.258, -0.212, -0.124, -0.006, 0.114, 0.211]),
  elbow: track([0.089, 0.104, 0.083, 0.036, -0.015, -0.053, -0.068, -0.062, -0.038, 0.001, 0.042, 0.065]),
  wrist: track([-0.021, 0.009, 0.028, 0.041, 0.033, 0.019, -0.002, -0.017, -0.034, -0.042, -0.036, -0.029]),

  // Non-repeating around each swing. Push off the ball of the foot, clear
  // the toes, then present the heel (negative pitch) and load the whole sole.
  heel: track([0, 0, 0.012, 0.115, 0.354, 0.595, 0.352, 0.061, -0.119, -0.165, -0.013, 0], false),
};
