// MakeHuman's body skeleton with articulated fingers and toes (CC0) is fitted to the
// mannequin exactly as the app built it, with its measurements and pose, and moves it by linear
// blend skinning with at most four bones per vertex, the layout three.js renders.
import * as THREE from 'three';
import { appAssetUrls } from '../assets/registry';
import { appFetch } from '../boot/appFetch';
import { mannequinMotionClearance } from './geometry';

export interface RigBone {
  name: string;
  /** Index of the parent bone; -1 for the root. Parents always come before their children. */
  parent: number;
  head: number;
  tail: number;
  /** Three joints whose plane gives the bone's X axis, as in MakeHuman. */
  plane: readonly [number, number, number];
}

/** A joint is a fixed blend of body vertices (weights sum to 1), so it follows any body shape. */
export interface RigJoint {
  name: string;
  vertices: Uint32Array;
  weights: Float64Array;
}

export interface MannequinRig {
  vertexCount: number;
  bones: readonly RigBone[];
  joints: readonly RigJoint[];
  /** Four bone indices per vertex. */
  skinIndices: Uint16Array;
  /** Four weights per vertex, summing to 1. */
  skinWeights: Float32Array;
}

export interface FittedRig {
  model: 'female' | 'male';
  motionClearance?: { footWidth: number; armAngle: number };
  rig: MannequinRig;
  /** Joint positions of this body in metres, three per joint. */
  joints: Float64Array;
  /** Rest transform of each bone in world space: Y runs head to tail, X is the rotation-plane normal. */
  rest: readonly THREE.Matrix4[];
  /** Rest transform of each bone relative to its parent. */
  restLocal: readonly THREE.Matrix4[];
  inverseRest: readonly THREE.Matrix4[];
  /** The positions the rig was fitted to. Skinning with no rotation returns them unchanged. */
  bindPositions: Float32Array;
}

export interface RigPose {
  /** Rotation of each named bone from its rest pose, in the bone's own axes. Other bones stay at rest. */
  rotations?: Readonly<Record<string, THREE.Quaternion>>;
  /** World-space translation of the whole body, in metres. */
  offset?: THREE.Vector3;
}

interface PackedRig {
  version: number;
  vertexCount: number;
  influences: number;
  bones: { name: string; parent: string | null; head: string; tail: string; plane: string[] }[];
  joints: Record<string, number[]>;
  skin: number[][];
}

const INCOMPLETE = 'The bundled mannequin rig is incomplete. Restore the models folder from the ZIP.';

export function parseMannequinRig(value: unknown): MannequinRig {
  const packed = value as PackedRig;
  if (
    !packed || packed.version !== 1 || packed.influences !== 4 || !Number.isInteger(packed.vertexCount) || packed.vertexCount < 3000 ||
    !Array.isArray(packed.bones) || !packed.bones.length || !packed.joints || typeof packed.joints !== 'object' ||
    !Array.isArray(packed.skin) || packed.skin.length !== packed.vertexCount
  ) throw new Error(INCOMPLETE);
  const count = packed.vertexCount;
  const jointIndex = new Map<string, number>();
  const joints: RigJoint[] = [];
  for (const [name, pairs] of Object.entries(packed.joints)) {
    if (!Array.isArray(pairs) || !pairs.length || pairs.length % 2) throw new Error(INCOMPLETE);
    const vertices = new Uint32Array(pairs.length / 2), weights = new Float64Array(pairs.length / 2);
    let total = 0;
    for (let k = 0; k < vertices.length; k++) {
      const vertex = pairs[k * 2], weight = pairs[k * 2 + 1];
      if (!Number.isInteger(vertex) || vertex < 0 || vertex >= count || !Number.isFinite(weight)) throw new Error(INCOMPLETE);
      vertices[k] = vertex; weights[k] = weight; total += weight;
    }
    if (Math.abs(total - 1) > 1e-5) throw new Error(INCOMPLETE);
    jointIndex.set(name, joints.length);
    joints.push({ name, vertices, weights });
  }
  const boneIndex = new Map<string, number>();
  const bones: RigBone[] = packed.bones.map((bone, index) => {
    const parent = bone.parent === null ? -1 : boneIndex.get(bone.parent);
    const head = jointIndex.get(bone.head), tail = jointIndex.get(bone.tail);
    const plane = Array.isArray(bone.plane) && bone.plane.length === 3 ? bone.plane.map((name) => jointIndex.get(name)) : [];
    if (
      typeof bone.name !== 'string' || boneIndex.has(bone.name) || parent === undefined || (parent < 0) !== (index === 0) ||
      head === undefined || tail === undefined || plane.length !== 3 || plane.some((joint) => joint === undefined)
    ) throw new Error(INCOMPLETE);
    boneIndex.set(bone.name, index);
    return { name: bone.name, parent, head, tail, plane: plane as [number, number, number] };
  });
  const skinIndices = new Uint16Array(count * 4), skinWeights = new Float32Array(count * 4);
  packed.skin.forEach((pairs, vertex) => {
    if (!Array.isArray(pairs) || !pairs.length || pairs.length % 2 || pairs.length > 8) throw new Error(INCOMPLETE);
    let total = 0;
    for (let k = 0; k < pairs.length / 2; k++) {
      const bone = pairs[k * 2], weight = pairs[k * 2 + 1];
      if (!Number.isInteger(bone) || bone < 0 || bone >= bones.length || !Number.isFinite(weight) || weight < 0) throw new Error(INCOMPLETE);
      skinIndices[vertex * 4 + k] = bone; skinWeights[vertex * 4 + k] = weight; total += weight;
    }
    if (Math.abs(total - 1) > 1e-4) throw new Error(INCOMPLETE);
  });
  return { vertexCount: count, bones, joints, skinIndices, skinWeights };
}

let cached: Promise<MannequinRig> | null = null;

export function loadMannequinRig(): Promise<MannequinRig> {
  if (!cached) {
    cached = Promise.resolve().then(() => appFetch(appAssetUrls().rig))
      .then(async (response) => {
        if (!response.ok) throw new Error(`The mannequin rig could not be loaded (HTTP ${response.status}).`);
        return parseMannequinRig(await response.json() as unknown);
      })
      .catch((error: unknown) => {
        cached = null;
        throw error;
      });
  }
  return cached;
}

/** Fits the rig to a mannequin geometry: its current shape and pose become the rig's rest pose. */
export function fitMannequinRig(rig: MannequinRig, geometry: THREE.BufferGeometry): FittedRig {
  const attribute = geometry.getAttribute('position');
  if (!attribute || attribute.count !== rig.vertexCount) throw new Error('The mannequin rig does not match this mannequin mesh.');
  const bindPositions = new Float32Array(rig.vertexCount * 3);
  for (let vertex = 0; vertex < rig.vertexCount; vertex++) {
    bindPositions[vertex * 3] = attribute.getX(vertex);
    bindPositions[vertex * 3 + 1] = attribute.getY(vertex);
    bindPositions[vertex * 3 + 2] = attribute.getZ(vertex);
  }
  const joints = new Float64Array(rig.joints.length * 3);
  rig.joints.forEach((joint, index) => {
    for (let k = 0; k < joint.vertices.length; k++) {
      const vertex = joint.vertices[k], weight = joint.weights[k];
      joints[index * 3] += bindPositions[vertex * 3] * weight;
      joints[index * 3 + 1] += bindPositions[vertex * 3 + 1] * weight;
      joints[index * 3 + 2] += bindPositions[vertex * 3 + 2] * weight;
    }
  });
  const point = (index: number) => new THREE.Vector3(joints[index * 3], joints[index * 3 + 1], joints[index * 3 + 2]);
  const rest: THREE.Matrix4[] = [], restLocal: THREE.Matrix4[] = [], inverseRest: THREE.Matrix4[] = [];
  for (const bone of rig.bones) {
    const head = point(bone.head);
    const y = point(bone.tail).sub(head).normalize();
    // MakeHuman: normal = (p3 − p2) × (p2 − p1); Z = normal × Y; X = Y × Z.
    const [p1, p2, p3] = bone.plane.map(point);
    let normal = p3.clone().sub(p2).normalize().cross(p2.clone().sub(p1).normalize());
    if (normal.lengthSq() < 1e-12) normal = new THREE.Vector3(0, 1, 0);
    let z = normal.normalize().clone().cross(y);
    if (z.lengthSq() < 1e-8) z = new THREE.Vector3(Math.abs(y.z) < 0.9 ? 0 : 1, 0, Math.abs(y.z) < 0.9 ? 1 : 0).cross(y);
    z.normalize();
    const x = y.clone().cross(z).normalize();
    const matrix = new THREE.Matrix4().makeBasis(x, y, z).setPosition(head);
    rest.push(matrix);
    inverseRest.push(matrix.clone().invert());
    restLocal.push(bone.parent < 0 ? matrix.clone() : inverseRest[bone.parent].clone().multiply(matrix));
  }
  return { model: geometry.userData.model === 'male' ? 'male' : 'female', motionClearance: mannequinMotionClearance(geometry), rig, joints, rest, restLocal, inverseRest, bindPositions };
}

function poseRotation(fitted: FittedRig, pose: RigPose): (THREE.Quaternion | undefined)[] {
  const rotations = fitted.rig.bones.map(() => undefined as THREE.Quaternion | undefined);
  for (const [name, rotation] of Object.entries(pose.rotations ?? {})) {
    const index = fitted.rig.bones.findIndex((bone) => bone.name === name);
    if (index < 0) throw new Error(`The mannequin rig has no bone called ${name}.`);
    rotations[index] = rotation;
  }
  return rotations;
}

/** World transform of every bone in the given pose. */
export function poseRig(fitted: FittedRig, pose: RigPose = {}): THREE.Matrix4[] {
  const rotations = poseRotation(fitted, pose);
  const world: THREE.Matrix4[] = [];
  const turn = new THREE.Matrix4();
  fitted.rig.bones.forEach((bone, index) => {
    const matrix = bone.parent < 0
      ? new THREE.Matrix4().makeTranslation(pose.offset ?? new THREE.Vector3()).multiply(fitted.restLocal[index])
      : world[bone.parent].clone().multiply(fitted.restLocal[index]);
    const rotation = rotations[index];
    if (rotation) matrix.multiply(turn.makeRotationFromQuaternion(rotation));
    world.push(matrix);
  });
  return world;
}

/** Bone transforms that carry rest-pose positions into the given pose. */
export function skinningMatrices(fitted: FittedRig, pose: RigPose = {}): THREE.Matrix4[] {
  return poseRig(fitted, pose).map((matrix, index) => matrix.multiply(fitted.inverseRest[index]));
}

/**
 * Linear blend skinning of rest-pose positions. `source` defaults to the fitted mannequin; any copy
 * with the same vertices in the same order, such as NeDO's collision body, can be passed instead.
 */
export function skinMannequin(
  fitted: FittedRig, pose: RigPose = {}, source: ArrayLike<number> = fitted.bindPositions,
  target: Float32Array = new Float32Array(source.length),
): Float32Array {
  const { skinIndices, skinWeights, vertexCount } = fitted.rig;
  if (source.length !== vertexCount * 3 || target.length !== source.length) throw new Error('Skinning needs one position per mannequin vertex.');
  const matrices = skinningMatrices(fitted, pose).map((matrix) => matrix.elements);
  for (let vertex = 0; vertex < vertexCount; vertex++) {
    const x = source[vertex * 3], y = source[vertex * 3 + 1], z = source[vertex * 3 + 2];
    let outX = 0, outY = 0, outZ = 0;
    for (let k = vertex * 4; k < vertex * 4 + 4; k++) {
      const weight = skinWeights[k];
      if (weight === 0) continue;
      const e = matrices[skinIndices[k]];
      outX += weight * (e[0] * x + e[4] * y + e[8] * z + e[12]);
      outY += weight * (e[1] * x + e[5] * y + e[9] * z + e[13]);
      outZ += weight * (e[2] * x + e[6] * y + e[10] * z + e[14]);
    }
    target[vertex * 3] = outX; target[vertex * 3 + 1] = outY; target[vertex * 3 + 2] = outZ;
  }
  return target;
}

/** A three.js skinned copy of the mannequin. The given geometry is not changed. */
export function createSkinnedMannequin(geometry: THREE.BufferGeometry, fitted: FittedRig, material: THREE.Material): THREE.SkinnedMesh {
  const skinned = geometry.clone();
  skinned.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(fitted.rig.skinIndices, 4));
  skinned.setAttribute('skinWeight', new THREE.Float32BufferAttribute(fitted.rig.skinWeights, 4));
  const bones = fitted.rig.bones.map((bone) => Object.assign(new THREE.Bone(), { name: bone.name }));
  fitted.rig.bones.forEach((bone, index) => { if (bone.parent >= 0) bones[bone.parent].add(bones[index]); });
  const mesh = new THREE.SkinnedMesh(skinned, material);
  mesh.name = 'Mannequin (skinned)';
  mesh.add(bones[0]);
  mesh.bind(new THREE.Skeleton(bones, fitted.inverseRest.map((matrix) => matrix.clone())), new THREE.Matrix4());
  setSkinnedMannequinPose(mesh, fitted);
  return mesh;
}

/** Moves the bones of a mesh from `createSkinnedMannequin` to the given pose. */
export function setSkinnedMannequinPose(mesh: THREE.SkinnedMesh, fitted: FittedRig, pose: RigPose = {}): void {
  poseSkeleton(mesh.skeleton, fitted, pose);
  mesh.updateMatrixWorld(true);
}

function poseSkeleton(skeleton: THREE.Skeleton, fitted: FittedRig, pose: RigPose): void {
  const rotations = poseRotation(fitted, pose);
  const scale = new THREE.Vector3();
  skeleton.bones.forEach((bone, index) => {
    fitted.restLocal[index].decompose(bone.position, bone.quaternion, scale);
    const rotation = rotations[index];
    if (rotation) bone.quaternion.multiply(rotation);
    if (index === 0 && pose.offset) bone.position.add(pose.offset);
  });
}

// NEW (appearance step 1): the mannequin as several meshes (display body, and later eyes, lashes and hair)
// skinned by one skeleton. Each part brings its own rest geometry and four weights per vertex.
export interface SkinnedPartSource {
  name: string;
  /** Rest geometry, in the pose the rig was fitted to. It is copied, not changed. */
  geometry: THREE.BufferGeometry;
  skinIndices: Uint16Array;
  skinWeights: Float32Array;
  material: THREE.Material | THREE.Material[];
}

export interface SkinnedMannequinGroup {
  /** Holds the root bone and every part. */
  group: THREE.Group;
  skeleton: THREE.Skeleton;
  meshes: THREE.SkinnedMesh[];
}

export function createSkinnedMannequinGroup(parts: readonly SkinnedPartSource[], fitted: FittedRig): SkinnedMannequinGroup {
  const bones = fitted.rig.bones.map((bone) => Object.assign(new THREE.Bone(), { name: bone.name }));
  fitted.rig.bones.forEach((bone, index) => { if (bone.parent >= 0) bones[bone.parent].add(bones[index]); });
  const skeleton = new THREE.Skeleton(bones, fitted.inverseRest.map((matrix) => matrix.clone()));
  const group = new THREE.Group();
  group.name = 'Mannequin (skinned)';
  group.add(bones[0]);
  const meshes = parts.map((part) => {
    const count = part.geometry.getAttribute('position').count;
    if (part.skinIndices.length !== count * 4 || part.skinWeights.length !== count * 4) throw new Error(`The skin weights of ${part.name} do not match its mesh.`);
    const geometry = part.geometry.clone();
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(part.skinIndices, 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(part.skinWeights, 4));
    const mesh = new THREE.SkinnedMesh(geometry, part.material);
    mesh.name = part.name;
    group.add(mesh);
    mesh.bind(skeleton, new THREE.Matrix4());
    return mesh;
  });
  setSkinnedMannequinGroupPose({ group, skeleton, meshes }, fitted);
  return { group, skeleton, meshes };
}

/** Moves the shared skeleton of a `createSkinnedMannequinGroup` result to the given pose. */
export function setSkinnedMannequinGroupPose(body: SkinnedMannequinGroup, fitted: FittedRig, pose: RigPose = {}): void {
  poseSkeleton(body.skeleton, fitted, pose);
  body.group.updateMatrixWorld(true);
}
