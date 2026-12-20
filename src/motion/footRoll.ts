import * as THREE from 'three';
import type { FittedRig } from '../mannequin/rig';

// Extend the toes as the heel rises, then roll off the pads. The toes can
// follow the leg again once the foot is clear of the floor.
export const toeExtension = (pitch: number) => 0.46 * Math.tanh(pitch / 0.52);

/**
 * Find the ankle path for rolling over this mannequin's actual sole.
 * The foot rotates about the ankle and each toe about its own knuckle.
 * All six rotations are about the transverse axis, so linear blend
 * skinning reduces to two weighted vectors per vertex in the YZ plane.
 */
export function fitFootRoll(fitted: FittedRig, foot: number, toes: number[]) {
  const { skinIndices, skinWeights, vertexCount } = fitted.rig, bind = fitted.bindPositions;
  const ankle = new THREE.Vector3().setFromMatrixPosition(fitted.rest[foot]);
  const joints = new Map(toes.map(index => [index, new THREE.Vector3().setFromMatrixPosition(fitted.rest[index])]));
  const sole: { y: number; z: number; toeY: number; toeZ: number }[] = [];
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const y = bind[vertex * 3 + 1], z = bind[vertex * 3 + 2];
    if (y > ankle.y) continue;
    let total = 0, toeY = 0, toeZ = 0;
    for (let k = vertex * 4; k < vertex * 4 + 4; k++) {
      const joint = joints.get(skinIndices[k]), weight = skinWeights[k];
      if (joint || skinIndices[k] === foot) total += weight;
      if (joint) {
        toeY += (y - joint.y) * weight;
        toeZ += (z - joint.z) * weight;
      }
    }
    if (total > 0.999) sole.push({ y: y - ankle.y - toeY, z: z - ankle.z - toeZ, toeY, toeZ });
  }
  if (!sole.length) throw new Error('The mannequin rig has no weighted sole.');

  // Sample the contact once per fitted leg. At each angle undo the forward
  // displacement of the lowest vertex to keep the weight-bearing pad planted.
  const density = 80, samples = 112;
  const height = [0], travel = [0], previous = sole.map(v => v.z + v.toeZ);
  for (let i = 1; i <= samples; i++) {
    const pitch = i / density, toePitch = pitch - toeExtension(pitch);
    const c = Math.cos(pitch), s = Math.sin(pitch), ct = Math.cos(toePitch), st = Math.sin(toePitch);
    let lowest = Infinity, dz = 0;
    for (let j = 0; j < sole.length; j++) {
      const v = sole[j];
      const y = v.y * c - v.z * s + v.toeY * ct - v.toeZ * st;
      const z = v.y * s + v.z * c + v.toeY * st + v.toeZ * ct;
      if (y < lowest) { lowest = y; dz = previous[j] - z; }
      previous[j] = z;
    }
    height.push(-lowest - ankle.y);
    travel.push(travel[i - 1] + dz);
  }
  return (pitch: number) => {
    const f = pitch * density;
    if (f < 0 || f >= samples) throw new Error('Foot roll exceeds the fitted range.');
    const i = Math.floor(f);
    const at = (data: number[]) => THREE.MathUtils.lerp(data[i], data[i + 1], f - i);
    return new THREE.Vector3(0, at(height), at(travel));
  };
}
