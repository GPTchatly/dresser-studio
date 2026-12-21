// NEW: body motions for the fitting room. A clip poses the mannequin rig at any time t (seconds).
// At t = 0 every clip is at rest, in the pose the garment was draped on, so a NeDO recording starts
// from the drape; playback skips the clip's first `start` seconds. The engine receives the clip as
// skinning matrices at every 1/300 s fixed step and returns the cloth 30 times per simulated
// second; playback poses the body from the clip itself.
import * as THREE from 'three';
import { skinningMatrices } from '../mannequin/rig';
import type { FittedRig, RigPose } from '../mannequin/rig';
import { runway } from './runway';
import { heelToToe } from './heelToToe';
import { fitFootRoll, toeExtension } from './footRoll';

import type { MotionId } from './motionIds';
export { MOTION_IDS } from './motionIds';
export type { MotionId } from './motionIds';
/** NeDO's fixed step: the engine receives one body pose per step. */
export const MOTION_STEP_SECONDS = 1 / 300;

export interface MotionClip {
  id: MotionId;
  label: string;
  /** Seconds NeDO records, from the draped pose. */
  duration: number;
  /**
   * Seconds playback skips. In them the body leaves the pose the garment was draped on for a
   * natural stance and the garment settles, so playback begins with the body standing at ease.
   */
  start: number;
  pose: (time: number) => RigPose;
  /** World position the following camera tracks: the middle of the hip joints, without the gait's bob and sway. */
  anchor: (time: number, target?: THREE.Vector3) => THREE.Vector3;
}

// The mannequin walks along +z. The gait tracks describe weight transfer
// and upper-body motion. Fit the foot roll and hip height to this body,
// then solve both legs from the hips to the planted or swinging ankles.
// The flat stance at either end gives the garment time to settle.
const RUNWAY_WALK = {
  tracks: runway, transferRoll: 0.074, transferShift: 0.032, forwardBias: 0.028,
  passingArc: 1.65, swingRoll: 0, swingBias: 5,
  lift: (u: number, arc: number) => arc * (0.034 + 0.065 * (1 - 2 * u) ** 2 + 0.07 * (1 - u) ** 4),
  settle: 1.2,          // from the draped pose to the natural stance
  start: 2.8,           // playback begins: standing at ease, the garment settled
  standBefore: 0.4,     // time to transfer weight before travelling
  steps: 8,             // footfalls, the last one bringing the feet together
  stepLength: 0.59, stepTime: 0.6,
  standAfter: 1.5,
  footWidth: 0.062,     // ankle distance from the body's middle when standing
  strideWidth: 0.014,   // close to the centre line in a dress
  armAngle: 0.186,      // upper arm from vertical, radians, with clearance under the arm
  elbowBend: 0.13,
  supportPitch: 0.365,
  riseTime: 0.48,       // seconds to rise onto the toes or lower the heels at rest
  swing: 0.79,          // in step times
  kneeMargin: 0.0015,   // metres short of full extension, so a knee never locks
};

// Parallel tracks, a grounded support phase and shorter weight transfers.
// Keep the same rest period so the cloth settles before either walk starts.
const EVERYDAY_WALK = {
  ...RUNWAY_WALK,
  tracks: heelToToe, transferRoll: 0.029, transferShift: 0.026, forwardBias: 0.012,
  stepLength: 0.605, stepTime: 0.575, swing: 0.81, kneeMargin: 0.0035, footWidth: 0.079, strideWidth: 0.068,
  supportPitch: 0, passingArc: 0.9, swingRoll: 0.1, swingBias: -10, armAngle: 0.168, elbowBend: 0.24,
  // Zero acceleration at release and touchdown prevents the knee snapping straight.
  lift: (u: number, arc: number) => arc ** 1.5 * (0.027 + 0.12 * (1 - 2 * u) ** 2),
};

const smoothstep = (value: number) => { const t = Math.min(1, Math.max(0, value)); return t * t * (3 - 2 * t); };
const smootherstep = (value: number) => { const t = Math.min(1, Math.max(0, value)); return t * t * t * (t * (6 * t - 15) + 10); };
// Integrals from 0 to x of smoothstep and of (1 - smoothstep): the distance covered while the
// walking speed eases in and out, so the body's position has a continuous velocity.
const easeInDistance = (x: number) => x <= 0 ? 0 : x >= 1 ? x - 0.5 : x ** 3 - x ** 4 / 2;
const easeOutDistance = (x: number) => x <= 0 ? 0 : x >= 1 ? 0.5 : x - x ** 3 + x ** 4 / 2;

function boneIndex(fitted: FittedRig, name: string): number {
  const index = fitted.rig.bones.findIndex((bone) => bone.name === name);
  if (index < 0) throw new Error(`The mannequin rig has no bone called ${name}.`);
  return index;
}
function boneHead(fitted: FittedRig, name: string): THREE.Vector3 {
  return new THREE.Vector3().setFromMatrixPosition(fitted.rest[boneIndex(fitted, name)]);
}
/** A turn given in world axes about a bone's head, expressed in that bone's own axes. */
function localTurn(rest: THREE.Quaternion, world: THREE.Quaternion): THREE.Quaternion {
  return rest.clone().invert().multiply(world).multiply(rest);
}

const X_AXIS = new THREE.Vector3(1, 0, 0), Y_AXIS = new THREE.Vector3(0, 1, 0), Z_AXIS = new THREE.Vector3(0, 0, 1);
const turn = (axis: THREE.Vector3, angle: number) => new THREE.Quaternion().setFromAxisAngle(axis, angle);
const IDENTITY = new THREE.Quaternion();

/** Where a foot is and how it is tilted: ankle position, and pitch about the x axis (positive lifts the heel). */
interface FootState { ankle: THREE.Vector3; pitch: number; extension: number }
interface Swing { toeOff: number; strike: number; from: number; to: number; strength: number }

/**
 * The wider trouser stance and NeDO's per-step thigh relief keep room for two layers
 * of cloth between the thighs. An explicit footWidth fixes the track for both stances.
 */
export interface WalkOptions { trousers?: boolean; footWidth?: number }
/** Ankle distance from the body's middle when walking in trousers (m). */
export const TROUSERS_FOOT_WIDTH = 0.11;

export function createWalkClip(fitted: FittedRig, options: WalkOptions = {}): MotionClip {
  const walk = fitted.model === 'male' ? EVERYDAY_WALK : RUNWAY_WALK;
  const { tracks } = walk;
  const T = walk.stepTime, N = walk.steps;
  const restTurn = (name: string) => new THREE.Quaternion().setFromRotationMatrix(fitted.rest[boneIndex(fitted, name)]);
  const rest: Record<string, THREE.Quaternion> = {};
  for (const bone of fitted.rig.bones) rest[bone.name] = restTurn(bone.name);
  const centre = boneHead(fitted, 'upperleg01.L').add(boneHead(fitted, 'upperleg01.R')).multiplyScalar(0.5);
  const rootHead = boneHead(fitted, 'root');

  const clearanceWidth = fitted.motionClearance?.footWidth ?? 0;
  const width = options.footWidth ?? Math.max(options.trousers ? TROUSERS_FOOT_WIDTH : walk.footWidth, clearanceWidth);
  const strideWidth = options.trousers || options.footWidth !== undefined ? width : Math.max(walk.strideWidth, clearanceWidth);
  const armAngle = Math.max(walk.armAngle, fitted.motionClearance?.armAngle ?? 0);
  const legs = (['L', 'R'] as const).map((side) => {
    const hip = boneHead(fitted, `upperleg01.${side}`), knee = boneHead(fitted, `lowerleg01.${side}`), ankle = boneHead(fitted, `foot.${side}`);
    const outward = Math.sign(hip.x) || 1;
    const thigh = knee.distanceTo(hip), shin = ankle.distanceTo(knee);
    const line = ankle.clone().sub(hip).normalize();
    const bend = knee.clone().sub(hip); bend.sub(line.clone().multiplyScalar(bend.dot(line)));
    const toes = [1, 2, 3, 4, 5].map(i => `toe${i}-1.${side}`);
    return {
      side, hip, ankle, thigh, shin, reach: thigh + shin - walk.kneeMargin,
      thighRest: knee.clone().sub(hip).normalize(), shinRest: ankle.clone().sub(knee).normalize(),
      // Follow the slight outward angle of the male feet as the knee bends.
      // This also keeps two trouser panels clear during the passing step.
      pole: fitted.model === 'male' ? new THREE.Vector3(outward * 0.16, 0, 1).normalize() : Z_AXIS,
      poleRest: bend.normalize(),
      toes, roll: fitFootRoll(fitted, boneIndex(fitted, `foot.${side}`), toes.map(name => boneIndex(fitted, name))),
      stance: new THREE.Vector3(outward * width - ankle.x, 0, 0),
      narrowBy: outward * (width - strideWidth),
      swings: [] as Swing[],
    };
  });
  const [left, right] = legs;
  // Shorter legs need a shorter stride to avoid a sudden dip at the limit of reach.
  const S = Math.min(walk.stepLength, 0.74 * Math.min(left.reach, right.reach)), V = S / T;

  // Footfalls: the right foot steps first, then the feet alternate; the last step closes the feet.
  const firstStrike = walk.start + walk.standBefore + T;
  const planted = [0, 0];
  for (let step = 0; step < N; step++) {
    const leg = step % 2 === 0 ? right : left, which = step % 2 === 0 ? 1 : 0;
    const strike = firstStrike + step * T, toeOff = strike - walk.swing * T;
    const to = step < N - 1 ? (step + 1) * S : (N - 1) * S, from = planted[which];
    leg.swings.push({ toeOff, strike, from, to, strength: step === 0 ? 0.48 : step === N - 1 ? 0.77 : 1 });
    planted[which] = to;
  }
  const lastStrike = firstStrike + (N - 1) * T, rampIn = firstStrike - T, rampOut = lastStrike - T;
  const duration = lastStrike + walk.standAfter;

  // Give the opening and closing steps a little more time. Feet, body and
  // camera use the same clock, including when playback jumps to another frame.
  const strideTime = (time: number) => {
    const t = Math.min(duration, Math.max(0, time));
    const span = lastStrike + walk.standBefore - walk.start;
    const u = (t - walk.start) / span;
    return u <= 0 || u >= 1 ? t : t + 0.026 * span * (smootherstep(u) - u);
  };
  const forward = (t: number) => t <= rampIn ? 0
    : t <= firstStrike ? V * T * easeInDistance((t - rampIn) / T)
    : t <= rampOut ? S / 2 + V * (t - firstStrike)
    : t <= lastStrike ? (N - 1.5) * S + V * T * easeOutDistance((t - rampOut) / T)
    : (N - 1) * S;
  /** Walking speed as a fraction of the full pace: it scales the sway, turns and arm swing. */
  const pace = (t: number) => t <= rampIn || t >= lastStrike ? 0
    : t <= firstStrike ? smoothstep((t - rampIn) / T) : t <= rampOut ? 1 : 1 - smoothstep((t - rampOut) / T);
  const phase = (t: number) => (t - firstStrike) / T;
  const settling = (t: number) => smootherstep(t / walk.settle);

  const supportPitch = (t: number) => walk.supportPitch * smootherstep((t - walk.start) / walk.riseTime)
    * (1 - smootherstep((t - lastStrike) / walk.riseTime));
  // Step in towards the centre line, opening back out on the last pair of
  // footfalls. Only change tracks in the air, never while rolling on the sole.
  const plantedAt = (leg: typeof left, z: number) => {
    const offset = leg.stance.clone().setZ(z);
    if (z > 0 && z < (N - 1) * S) offset.x -= leg.narrowBy;
    return offset;
  };
  const foot = (which: number, t: number): FootState => {
    const leg = legs[which];
    if (t < walk.settle) return { ankle: leg.ankle.clone().addScaledVector(leg.stance, settling(t)), pitch: 0, extension: 0 };
    let pitch = supportPitch(t), z = 0;
    for (const swing of leg.swings) {
      // The roll starts well before release and continues through contact.
      const keyTime = (t - swing.strike) / T + 1.5;
      pitch += swing.strength * tracks.heel(keyTime);
      if (t < swing.toeOff) break;
      if (t < swing.strike) {
        const u = (t - swing.toeOff) / (swing.strike - swing.toeOff);
        const arc = 16 * u ** 2 * (1 - u) ** 2;
        // The heel-first walk cancels the cubic term at both ends, keeping
        // horizontal travel out of the heel strike and the toe release.
        const progress = smootherstep(u) + walk.swingBias * (1 - 2 * u) * (u * (1 - u)) ** 3;
        // Track the point under the toes. The heel folds first, before the
        // knee carries the foot past its partner and the leg reaches out.
        const offset = plantedAt(leg, swing.from).lerp(plantedAt(leg, swing.to), progress);
        offset.x += walk.passingArc * leg.narrowBy * arc ** 2 * (1.24 - 0.48 * u);
        offset.y += walk.lift(u, arc);
        const rounding = walk.swingRoll * swing.strength;
        const extension = toeExtension(pitch, rounding) * (1 - arc ** 2);
        return { ankle: leg.ankle.clone().add(offset).add(leg.roll(pitch, rounding)), pitch, extension };
      }
      z = swing.to;
    }
    return { ankle: leg.ankle.clone().add(plantedAt(leg, z)).add(leg.roll(pitch)), pitch, extension: toeExtension(pitch) };
  };

  /** Hip joint of a leg given the pelvis centre and turn. */
  const hipAt = (leg: typeof left, pelvis: THREE.Vector3, pelvisTurn: THREE.Quaternion) =>
    leg.hip.clone().sub(centre).applyQuaternion(pelvisTurn).add(pelvis);
  /** Highest pelvis centre at which the leg reaches its ankle without locking the knee. */
  const reachHeight = (leg: typeof left, ankle: THREE.Vector3, pelvis: THREE.Vector3, pelvisTurn: THREE.Quaternion) => {
    const hip = hipAt(leg, pelvis, pelvisTurn), dx = hip.x - ankle.x, dz = hip.z - ankle.z;
    return ankle.y + Math.sqrt(Math.max(leg.reach ** 2 - dx * dx - dz * dz, 0)) - (hip.y - pelvis.y);
  };
  // Ease from a deliberate transfer over the left leg into alternating
  // support, then stay over the right leg while the left foot closes.
  const pelvisFrame = (t: number) => {
    const walking = pace(t), g = phase(t);
    const transfer = (1 - walking) * (t < firstStrike
      ? smootherstep((t - walk.start) / walk.standBefore)
      : smootherstep(1 - (t - lastStrike) / walk.riseTime));
    const shift = (t < firstStrike ? 1 : -1) * transfer;
    const rise = left.roll(supportPitch(t));
    const x = walk.transferShift * shift + walking * tracks.lateral(g);
    const z = forward(t) + rise.z + walking * (walk.forwardBias + tracks.advance(g));
    const roll = walk.transferRoll * shift + walking * tracks.roll(g);
    return {
      walking, roll,
      turn: turn(Y_AXIS, walking * tracks.yaw(g)).multiply(turn(Z_AXIS, roll)),
      position: new THREE.Vector3(centre.x + x, 0, centre.z + z),
    };
  };

  // Fit the height of the pelvis to the complete stride. Looking ahead and
  // behind each pose lets the body settle into a long step before the leading
  // knee reaches extension. Smoothing a pointwise clamp alone can overextend
  // a leg, which pulls a planted foot off the ground.
  const pelvisHeight = (() => {
    const rate = 120, radius = 16, count = Math.ceil(duration * rate);
    const limit: number[] = [];
    for (let i = 0; i <= count; i++) {
      const t = Math.max(walk.settle, i / rate), frame = pelvisFrame(t);
      limit.push(Math.min(...legs.map((leg, which) => reachHeight(leg, foot(which, t).ankle, frame.position, frame.turn))));
    }
    // At most 3.8 m/s² away from a low point. A raised-cosine average
    // rounds off the peaks where the two legs exchange support. Subtract
    // its weighted rise so even the smoothed path respects the reach limit.
    const rise = (j: number) => 0.5 * 3.8 * (j / rate) ** 2;
    const envelope = limit.map((value, i) => {
      for (let j = Math.max(0, i - 2 * radius); j <= Math.min(count, i + 2 * radius); j++) {
        value = Math.min(value, limit[j] + rise(j - i));
      }
      return value;
    });
    const heights = envelope.map((_, i) => {
      let sum = 0, weight = 0;
      for (let j = -radius; j <= radius; j++) {
        const k = Math.max(0, Math.min(count, i + j));
        const w = 1 + Math.cos(Math.PI * j / radius);
        weight += w;
        sum += w * (envelope[k] - rise(j));
      }
      return sum / weight;
    });
    return (t: number) => {
      const f = THREE.MathUtils.clamp(t, walk.start, lastStrike + walk.riseTime) * rate, i = Math.floor(f), u = f - i;
      const key = (n: number) => heights[Math.max(0, Math.min(count, n))];
      // Cubic interpolation also keeps velocities continuous at NeDO's 300 Hz.
      const a = key(i), b = key(i + 1);
      const m = (b - key(i - 1)) / 2, n = (key(i + 2) - a) / 2;
      return a + (b - a) * smoothstep(u) + u * (1 - u) * ((1 - u) * m - u * n);
    };
  })();
  const standingHeight = pelvisHeight(walk.settle);

  /** Thigh and shin turns that put the ankle on its target, the knee bending towards `pole`. */
  const solveLeg = (leg: typeof left, hip: THREE.Vector3, ankle: THREE.Vector3, pole: THREE.Vector3) => {
    const reach = ankle.clone().sub(hip), u = reach.clone().normalize();
    const distance = Math.min(reach.length(), leg.thigh + leg.shin - 1e-9);
    const cos = Math.min(1, Math.max(-1, (leg.thigh ** 2 + distance ** 2 - leg.shin ** 2) / (2 * leg.thigh * distance)));
    const side = pole.clone().addScaledVector(u, -pole.dot(u)).normalize();
    const knee = hip.clone().addScaledVector(u, leg.thigh * cos).addScaledVector(side, leg.thigh * Math.sqrt(1 - cos * cos));
    return {
      thigh: new THREE.Quaternion().setFromUnitVectors(leg.thighRest, knee.clone().sub(hip).normalize()),
      shin: new THREE.Quaternion().setFromUnitVectors(leg.shinRest, ankle.clone().sub(knee).normalize()),
    };
  };

  const arms = (['L', 'R'] as const).map((side) => {
    const shoulder = boneHead(fitted, `upperarm01.${side}`), elbow = boneHead(fitted, `lowerarm01.${side}`), wrist = boneHead(fitted, `wrist.${side}`);
    const upper = elbow.clone().sub(shoulder).normalize(), fore = wrist.clone().sub(elbow).normalize();
    const outward = Math.sign(shoulder.x) || 1;
    // Let the spread fingers settle toward the middle finger. MakeHuman's
    // local X flexes toward the palm on both hands, including the thumb.
    const middle = Y_AXIS.clone().applyQuaternion(rest[`finger3-1.${side}`]);
    const fingers = [1, 2, 3, 4, 5].map(i => {
      const base = `finger${i}-1.${side}`, tip = `finger${i}-2.${side}`;
      const towardMiddle = middle.clone().applyQuaternion(rest[base].clone().invert());
      const close = new THREE.Quaternion().setFromUnitVectors(Y_AXIS, towardMiddle);
      return { base, tip, close, gather: i === 1 ? 0.30 : 0.56, curl: i === 1 ? 0.12 : 0.03 * i };
    });
    return {
      side, outward, fore, fingers,
      // A positive turn about +z lifts an arm on the +x side away from the body.
      lower: -outward * (Math.atan2(Math.abs(upper.x), -upper.y) - armAngle),
      hinge: upper.clone().cross(fore).normalize(),
      straighten: walk.elbowBend - Math.acos(Math.min(1, Math.max(-1, upper.dot(fore)))),
    };
  });

  return {
    id: 'walk', label: 'Walk', duration, start: walk.start,
    pose(time) {
      const t = strideTime(time), settled = settling(t), g = phase(t);
      const frame = pelvisFrame(t), walking = frame.walking, pelvisTurn = frame.turn, pelvis = frame.position;
      const feet = [foot(0, t), foot(1, t)];
      pelvis.y = t < walk.settle ? centre.y + (standingHeight - centre.y) * settled : pelvisHeight(t);

      const rotations: Record<string, THREE.Quaternion> = {};
      const set = (bone: string, parent: THREE.Quaternion, world: THREE.Quaternion) => { rotations[bone] = localTurn(rest[bone], parent.clone().invert().multiply(world)); };
      set('root', IDENTITY, pelvisTurn);

      // Legs: the knee bends forward; in the draped pose it bent along the leg's own plane.
      legs.forEach((leg, which) => {
        const pole = leg.poleRest.clone().lerp(leg.pole, settled).normalize();
        const { thigh, shin } = solveLeg(leg, hipAt(leg, pelvis, pelvisTurn), feet[which].ankle, pole);
        set(`upperleg01.${leg.side}`, pelvisTurn, thigh);
        set(`lowerleg01.${leg.side}`, thigh, shin);
        const { pitch, extension } = feet[which];
        set(`foot.${leg.side}`, shin, turn(X_AXIS, pitch));
        for (const toe of leg.toes) rotations[toe] = localTurn(rest[toe], turn(X_AXIS, -extension));
      });

      // Keep the head above the line of travel. The lumbar spine absorbs
      // the pelvic tilt while the chest and shoulders follow the next step.
      const lean = 0.021 * pace(t + 0.16) + 0.009 * walking * Math.sin(2 * Math.PI * g - 0.4);
      const chest = turn(Y_AXIS, walking * tracks.chestYaw(g)).multiply(turn(X_AXIS, lean))
        .multiply(turn(Z_AXIS, -0.010 * walking * Math.sin(Math.PI * g) - 0.22 * walking * tracks.shoulderRoll(g)));
      const spine4 = pelvisTurn.clone().slerp(chest, 0.12), spine3 = pelvisTurn.clone().slerp(chest, 0.32);
      set('spine04', pelvisTurn, spine4); set('spine03', spine4, spine3); set('spine02', spine3, chest);
      const gaze = turn(Y_AXIS, -0.015 * walking * Math.cos(Math.PI * g - 0.44)).multiply(turn(X_AXIS, 0.009 * walking * Math.sin(2 * Math.PI * g - 1)));
      const neck1 = chest.clone().slerp(gaze, 1 / 3), neck2 = chest.clone().slerp(gaze, 2 / 3);
      set('neck01', chest, neck1); set('neck02', neck1, neck2); set('neck03', neck2, gaze);

      const momentum = pace(t - 0.10);
      for (const arm of arms) {
        const armPhase = g + (arm.side === 'L' ? 0 : 1);
        const shrug = walking * tracks.shoulderRoll(g) - 0.21 * frame.roll;
        const clavicle = chest.clone().multiply(turn(Z_AXIS, -arm.outward * 0.095 * settled + shrug));
        const shoulder = chest.clone().multiply(turn(Z_AXIS, arm.outward * 0.24 * settled + shrug));
        set(`clavicle.${arm.side}`, chest, clavicle);
        set(`shoulder01.${arm.side}`, clavicle, shoulder);
        const swing = tracks.swing(armPhase) * momentum;
        const upper = chest.clone().multiply(turn(X_AXIS, 0.044 * settled - swing))
          .multiply(turn(Z_AXIS, arm.lower * settled + 0.25 * frame.roll + 0.6 * shrug));
        const bend = arm.straighten * settled + tracks.elbow(armPhase) * momentum;
        const forearm = upper.clone().multiply(turn(arm.hinge, bend));
        // Turn the thumbs forward, sharing the rotation across the forearm and wrist.
        const palmTurn = -arm.outward * 0.59 * settled;
        const lower = forearm.clone().multiply(turn(arm.fore, palmTurn * 0.6));
        const hand = forearm.clone().multiply(turn(arm.fore, palmTurn))
          .multiply(turn(X_AXIS, tracks.wrist(armPhase) * momentum));
        set(`upperarm01.${arm.side}`, shoulder, upper);
        set(`lowerarm01.${arm.side}`, upper, forearm);
        set(`lowerarm02.${arm.side}`, forearm, lower);
        set(`wrist.${arm.side}`, lower, hand);
        for (const finger of arm.fingers) {
          const curl = finger.curl * (settled + 0.14 * swing);
          rotations[finger.base] = IDENTITY.clone().slerp(finger.close, finger.gather * settled).multiply(turn(X_AXIS, curl));
          rotations[finger.tip] = turn(X_AXIS, 1.25 * curl);
        }
      }
      // The root bone turns about its own head on the lower back; the body turns about the hips.
      const offset = pelvis.clone().sub(rootHead).sub(centre.clone().sub(rootHead).applyQuaternion(pelvisTurn));
      return { rotations, offset };
    },
    anchor(time, target = new THREE.Vector3()) {
      return target.set(centre.x, centre.y, centre.z + forward(strideTime(time)));
    },
  };
}

export function createMotionClip(id: MotionId, fitted: FittedRig, options: WalkOptions = {}): MotionClip {
  if (id === 'walk') return createWalkClip(fitted, options);
  throw new Error(`Unknown motion ${String(id)}.`);
}

export interface SampledMotion {
  boneCount: number;
  /** Fixed 1/300 s steps; there are steps + 1 poses, pose 0 at rest. */
  steps: number;
  /** Row-major 3x4 skinning matrix of each bone for each pose. */
  matrices: Float32Array;
}

export function sampleMotion(fitted: FittedRig, clip: MotionClip): SampledMotion {
  const steps = Math.round(clip.duration / MOTION_STEP_SECONDS), boneCount = fitted.rig.bones.length;
  const matrices = new Float32Array((steps + 1) * boneCount * 12);
  for (let step = 0; step <= steps; step++) {
    skinningMatrices(fitted, clip.pose(step * MOTION_STEP_SECONDS)).forEach((matrix, bone) => {
      const elements = matrix.elements, at = (step * boneCount + bone) * 12;
      for (let row = 0; row < 3; row++) for (let column = 0; column < 4; column++) matrices[at + row * 4 + column] = elements[column * 4 + row];
    });
  }
  return { boneCount, steps, matrices };
}

/** Cloth recorded by NeDO: every vertex at each recorded fixed step. */
export interface MotionRecording {
  steps: number;
  vertexCount: number;
  frameSteps: number[];
  /** xyz of every vertex, frame after frame. */
  frames: Float32Array;
  maxSeamGapMm: number;
}

/** Writes the recorded cloth at `time` into `target`, blending the two nearest recorded frames. */
export function recordedClothAt(recording: MotionRecording, time: number, target: Float32Array): void {
  const { frameSteps, frames, vertexCount } = recording, size = vertexCount * 3, last = frameSteps.length - 1;
  const step = Math.min(frameSteps[last], Math.max(0, time / MOTION_STEP_SECONDS));
  let low = 0, high = last;
  while (high - low > 1) { const middle = (low + high) >> 1; if (frameSteps[middle] <= step) low = middle; else high = middle; }
  const span = frameSteps[high] - frameSteps[low];
  const fraction = span > 0 ? Math.min(1, Math.max(0, (step - frameSteps[low]) / span)) : 0;
  const a = low * size, b = high * size;
  for (let index = 0; index < size; index++) target[index] = frames[a + index] + (frames[b + index] - frames[a + index]) * fraction;
}
