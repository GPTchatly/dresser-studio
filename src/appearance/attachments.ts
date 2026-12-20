// NEW (appearance step 1): meshes attached to the body surface, the MakeHuman .mhclo way
// (PLAN-appearance-and-prints.md §1.4). Each vertex follows one body triangle: three weights on its
// corners plus an offset along its normal, so lashes and the hair cage follow every body the app builds.
import * as THREE from 'three';
import type { BoundMesh } from '../mannequin/assets';
import type { MannequinRig } from '../mannequin/rig';

/** Positions of a bound mesh on a body with the physics vertex order. */
export function evaluateBoundMesh(mesh: BoundMesh, body: ArrayLike<number>, target = new Float32Array(mesh.vertexCount * 3)): Float32Array {
  const { triangles, weights, offsets } = mesh;
  for (let k = 0; k < mesh.vertexCount; k++) {
    const a = triangles[k * 3] * 3, b = triangles[k * 3 + 1] * 3, c = triangles[k * 3 + 2] * 3;
    const ux = body[b] - body[a], uy = body[b + 1] - body[a + 1], uz = body[b + 2] - body[a + 2];
    const vx = body[c] - body[a], vy = body[c + 1] - body[a + 1], vz = body[c + 2] - body[a + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1; nx /= length; ny /= length; nz /= length;
    const wa = weights[k * 3], wb = weights[k * 3 + 1], wc = weights[k * 3 + 2], offset = offsets[k];
    for (let axis = 0; axis < 3; axis++) target[k * 3 + axis] = wa * body[a + axis] + wb * body[b + axis] + wc * body[c + axis] + offset * [nx, ny, nz][axis];
  }
  return target;
}

/** The bound mesh as geometry on the given body geometry (physics vertex order). */
export function createBoundGeometry(mesh: BoundMesh, body: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(evaluateBoundMesh(mesh, body.getAttribute('position').array), 3));
  if (mesh.uvs) geometry.setAttribute('uv', new THREE.BufferAttribute(mesh.uvs.slice(), 2));
  geometry.setIndex(new THREE.BufferAttribute(mesh.indices.slice(), 1));
  for (const group of mesh.groups) geometry.addGroup(group.start, group.count, 0);
  geometry.computeVertexNormals(); geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Skin weights of a bound mesh: each vertex blends the skin weights of its triangle's corners by its
 * binding weights (negative extrapolation weights count as zero), keeping the four largest, normalized.
 */
export function boundMeshSkin(mesh: BoundMesh, rig: MannequinRig): { skinIndices: Uint16Array; skinWeights: Float32Array } {
  const skinIndices = new Uint16Array(mesh.vertexCount * 4), skinWeights = new Float32Array(mesh.vertexCount * 4);
  const blend = new Map<number, number>();
  for (let k = 0; k < mesh.vertexCount; k++) {
    blend.clear();
    for (let j = 0; j < 3; j++) {
      const corner = mesh.triangles[k * 3 + j], share = Math.max(0, mesh.weights[k * 3 + j]);
      for (let i = corner * 4; i < corner * 4 + 4; i++) {
        const weight = rig.skinWeights[i] * share;
        if (weight > 0) blend.set(rig.skinIndices[i], (blend.get(rig.skinIndices[i]) ?? 0) + weight);
      }
    }
    const kept = [...blend].sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, 4);
    const total = kept.reduce((sum, [, weight]) => sum + weight, 0);
    if (!total) { skinWeights[k * 4] = 1; continue; }
    kept.forEach(([bone, weight], i) => { skinIndices[k * 4 + i] = bone; skinWeights[k * 4 + i] = weight / total; });
  }
  return { skinIndices, skinWeights };
}
