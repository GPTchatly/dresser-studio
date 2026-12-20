// NEW (appearance step 1): the mannequin as it is drawn (PLAN-appearance-and-prints.md §1.3). The physics
// mesh, which the collider, NeDO and the rig use, has no texture coordinates and must keep its vertex
// order. The display body splits it along the UV seams: every display vertex copies one physics vertex.
import * as THREE from 'three';
import type { MannequinAssets, RenderLayout } from '../mannequin/assets';
import type { MannequinRig } from '../mannequin/rig';

/** Copies per-vertex data (itemSize values per vertex) from physics vertices to display vertices. */
export function copyThroughSource<T extends Float32Array | Uint16Array>(source: T, itemSize: number, layout: RenderLayout): T {
  const { sourceVertex } = layout;
  const target = new (source.constructor as new (length: number) => T)(sourceVertex.length * itemSize);
  for (let vertex = 0; vertex < sourceVertex.length; vertex++) {
    const from = sourceVertex[vertex] * itemSize;
    for (let k = 0; k < itemSize; k++) target[vertex * itemSize + k] = source[from + k];
  }
  return target;
}

/**
 * The display body of a mannequin geometry from `createMannequinGeometry`: the same positions and normals
 * (normals come from the physics mesh, so the UV seams never show as light or dark lines), plus UVs.
 * Without a render layout in the assets, the physics geometry itself is returned.
 */
export function createRenderBody(physics: THREE.BufferGeometry, assets: MannequinAssets): THREE.BufferGeometry {
  const layout = assets.render;
  if (!layout) return physics;
  const position = physics.getAttribute('position') as THREE.BufferAttribute, normal = physics.getAttribute('normal') as THREE.BufferAttribute;
  if (position.count !== assets.positions.length / 3) throw new Error('The display body does not match this mannequin mesh.');
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(copyThroughSource(position.array as Float32Array, 3, layout), 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(copyThroughSource(normal.array as Float32Array, 3, layout), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(layout.uvs.slice(), 2));
  geometry.setIndex(new THREE.BufferAttribute(layout.indices.slice(), 1));
  for (const group of assets.groups) geometry.addGroup(group.start, group.count, 0);
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  geometry.name = physics.name; geometry.userData = { ...physics.userData };
  return geometry;
}

/** Skin indices and weights of the display body: the rig's, copied through the layout. */
export function renderBodySkin(rig: MannequinRig, assets: MannequinAssets): { skinIndices: Uint16Array; skinWeights: Float32Array } {
  if (!assets.render) return { skinIndices: rig.skinIndices, skinWeights: rig.skinWeights };
  return { skinIndices: copyThroughSource(rig.skinIndices, 4, assets.render), skinWeights: copyThroughSource(rig.skinWeights, 4, assets.render) };
}

// NEW (appearance step 3): realistic eyes replace the eye-helper globes, and the lids can turn.
/** Draws the eye-helper triangles (today's statue eyes) or leaves them out (realistic eyes). */
export function setEyeHelpersDrawn(geometry: THREE.BufferGeometry, assets: MannequinAssets, drawn: boolean): void {
  const layout = assets.render, body = assets.groups.find((group) => group.name === 'body');
  if (!layout || !body || body.start !== 0) return;
  const count = drawn ? layout.indices.length : body.count;
  if (geometry.getIndex()?.count === count) return;
  geometry.setIndex(new THREE.BufferAttribute(layout.indices.slice(0, count), 1));
  geometry.clearGroups();
  for (const group of assets.groups) if (group.start + group.count <= count) geometry.addGroup(group.start, group.count, 0);
}

/** Writes positions and normals in physics vertex order (for example with the lids turned) into a display body. */
export function updateRenderBody(geometry: THREE.BufferGeometry, positions: ArrayLike<number>, normals: ArrayLike<number>, assets: MannequinAssets): void {
  const layout = assets.render;
  if (!layout) return;
  const position = geometry.getAttribute('position') as THREE.BufferAttribute, normal = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const p = position.array as Float32Array, n = normal.array as Float32Array;
  for (let vertex = 0; vertex < layout.sourceVertex.length; vertex++) {
    const from = layout.sourceVertex[vertex] * 3, to = vertex * 3;
    p[to] = positions[from]; p[to + 1] = positions[from + 1]; p[to + 2] = positions[from + 2];
    n[to] = normals[from]; n[to + 1] = normals[from + 1]; n[to + 2] = normals[from + 2];
  }
  position.needsUpdate = true; normal.needsUpdate = true;
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
}
