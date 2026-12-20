/**
 * CPU Flat-BVH builder and angle-weighted vertex pseudo-normal generator
 * for GPU triangle-mesh colliders (`type: 'trimesh'`).
 *
 * Node layout (32 bytes = 2 vec4<f32>):
 *   [node*2 + 0] = (aabbMin.x, aabbMin.y, aabbMin.z, bitcast<f32>(leftChildOrFirstTri))
 *   [node*2 + 1] = (aabbMax.x, aabbMax.y, aabbMax.z, bitcast<f32>(triCountOrRightChild))
 * If triCount > 0 (top bit 0, count > 0): leaf node spanning `orderedTris[firstTri .. firstTri + triCount)`.
 * Actually to distinguish cleanly:
 *   - Internal node: `rightOrNegCount = rightChildIdx` (with bit 31 = 0, i.e. < 0x80000000)
 *   - Leaf node:     `rightOrNegCount = 0x80000000 | triCount` (bit 31 = 1)
 */

import { ConfigValidationError } from '../types.ts';

export interface FlatBvhData {
  /** Interleaved node array: 8 floats per node (2 vec4s). */
  readonly nodes: Float32Array;
  readonly nodeCount: number;
  /** Reordered triangle indices [numTris * 4] (i0, i1, i2, 0). */
  readonly orderedTris: Uint32Array;
  /**
   * Interleaved vertex position + angle-weighted outward normal: 8 floats per vertex (2 vec4s).
   * PATCH P8 (Dresser Studio): 12 floats per vertex (3 vec4s); the third is the vertex's motion over the coming
   * step (xyz, meters; zero unless refitFlatBvh is given one), which the contact pass adds to the surface's
   * motion in friction.
   */
  readonly vertPosNorm: Float32Array;
  readonly triCount: number;
  readonly vertCount: number;
}

const MAX_LEAF_TRIS = 4;
/** PATCH P8 (Dresser Studio): floats per vertex record: position, normal, motion (3 vec4s). */
export const BVH_VERT_FLOATS = 12;

export function buildFlatBvh(
  positions: Float32Array,
  indices: Uint32Array | Uint16Array,
): FlatBvhData {
  if (positions.length === 0 || positions.length % 3 !== 0) {
    throw new ConfigValidationError(`TriMesh positions length (${positions.length}) must be a positive multiple of 3.`);
  }
  if (indices.length === 0 || indices.length % 3 !== 0) {
    throw new ConfigValidationError(`TriMesh indices length (${indices.length}) must be a positive multiple of 3.`);
  }
  const vertCount = positions.length / 3;
  const triCount = indices.length / 3;

  // Compute angle-weighted vertex pseudo-normals (Bærentzen & Aanæs 2005)
  const vNorms = new Float32Array(vertCount * 3);
  const centroids = new Float32Array(triCount * 3);
  const triMin = new Float32Array(triCount * 3);
  const triMax = new Float32Array(triCount * 3);

  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];
    if (i0 >= vertCount || i1 >= vertCount || i2 >= vertCount) {
      throw new ConfigValidationError(
        `TriMesh triangle ${t} references a vertex outside [0, ${vertCount}): [${i0}, ${i1}, ${i2}].`,
      );
    }

    const x0 = positions[i0 * 3], y0 = positions[i0 * 3 + 1], z0 = positions[i0 * 3 + 2];
    const x1 = positions[i1 * 3], y1 = positions[i1 * 3 + 1], z1 = positions[i1 * 3 + 2];
    const x2 = positions[i2 * 3], y2 = positions[i2 * 3 + 1], z2 = positions[i2 * 3 + 2];

    triMin[t * 3] = Math.min(x0, x1, x2);
    triMin[t * 3 + 1] = Math.min(y0, y1, y2);
    triMin[t * 3 + 2] = Math.min(z0, z1, z2);
    triMax[t * 3] = Math.max(x0, x1, x2);
    triMax[t * 3 + 1] = Math.max(y0, y1, y2);
    triMax[t * 3 + 2] = Math.max(z0, z1, z2);

    centroids[t * 3] = (x0 + x1 + x2) / 3;
    centroids[t * 3 + 1] = (y0 + y1 + y2) / 3;
    centroids[t * 3 + 2] = (z0 + z1 + z2) / 3;

    const e01x = x1 - x0, e01y = y1 - y0, e01z = z1 - z0;
    const e02x = x2 - x0, e02y = y2 - y0, e02z = z2 - z0;
    const e12x = x2 - x1, e12y = y2 - y1, e12z = z2 - z1;
    const nx = e01y * e02z - e01z * e02y;
    const ny = e01z * e02x - e01x * e02z;
    const nz = e01x * e02y - e01y * e02x;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen > 1e-12) {
      const ux = nx / nLen, uy = ny / nLen, uz = nz / nLen;
      const l01 = Math.hypot(e01x, e01y, e01z) || 1;
      const l02 = Math.hypot(e02x, e02y, e02z) || 1;
      const l12 = Math.hypot(e12x, e12y, e12z) || 1;
      const a0 = Math.acos(Math.max(-1, Math.min(1, (e01x * e02x + e01y * e02y + e01z * e02z) / (l01 * l02))));
      const a1 = Math.acos(Math.max(-1, Math.min(1, (-e01x * e12x - e01y * e12y - e01z * e12z) / (l01 * l12))));
      const a2 = Math.max(0, Math.PI - a0 - a1);
      vNorms[i0 * 3] += ux * a0; vNorms[i0 * 3 + 1] += uy * a0; vNorms[i0 * 3 + 2] += uz * a0;
      vNorms[i1 * 3] += ux * a1; vNorms[i1 * 3 + 1] += uy * a1; vNorms[i1 * 3 + 2] += uz * a1;
      vNorms[i2 * 3] += ux * a2; vNorms[i2 * 3 + 1] += uy * a2; vNorms[i2 * 3 + 2] += uz * a2;
    }
  }

  const vertPosNorm = new Float32Array(vertCount * BVH_VERT_FLOATS); // PATCH P8: the motion vec4 stays zero
  for (let v = 0; v < vertCount; v++) {
    const x = positions[v * 3], y = positions[v * 3 + 1], z = positions[v * 3 + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      throw new ConfigValidationError(`TriMesh vertex ${v} must have finite coordinates (got [${x}, ${y}, ${z}]).`);
    }
    const o = v * BVH_VERT_FLOATS; // PATCH P8
    vertPosNorm[o] = x;
    vertPosNorm[o + 1] = y;
    vertPosNorm[o + 2] = z;
    vertPosNorm[o + 3] = 0;
    const nx = vNorms[v * 3], ny = vNorms[v * 3 + 1], nz = vNorms[v * 3 + 2];
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 1e-12) {
      vertPosNorm[o + 4] = nx / nl;
      vertPosNorm[o + 5] = ny / nl;
      vertPosNorm[o + 6] = nz / nl;
    } else {
      vertPosNorm[o + 5] = 1;
    }
    vertPosNorm[o + 7] = 0;
  }

  // Recursive median-split BVH construction
  const triOrder = new Uint32Array(triCount);
  for (let t = 0; t < triCount; t++) triOrder[t] = t;

  const maxNodes = Math.max(1, triCount * 2);
  const nodesBuf = new ArrayBuffer(maxNodes * 32);
  const nodesF32 = new Float32Array(nodesBuf);
  const nodesU32 = new Uint32Array(nodesBuf);
  let nodeCount = 0;

  function buildNode(start: number, end: number): number {
    const id = nodeCount++;
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity;
    let cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity;

    for (let i = start; i < end; i++) {
      const t = triOrder[i];
      if (triMin[t * 3] < minX) minX = triMin[t * 3];
      if (triMin[t * 3 + 1] < minY) minY = triMin[t * 3 + 1];
      if (triMin[t * 3 + 2] < minZ) minZ = triMin[t * 3 + 2];
      if (triMax[t * 3] > maxX) maxX = triMax[t * 3];
      if (triMax[t * 3 + 1] > maxY) maxY = triMax[t * 3 + 1];
      if (triMax[t * 3 + 2] > maxZ) maxZ = triMax[t * 3 + 2];

      const cx = centroids[t * 3], cy = centroids[t * 3 + 1], cz = centroids[t * 3 + 2];
      if (cx < cMinX) cMinX = cx; if (cx > cMaxX) cMaxX = cx;
      if (cy < cMinY) cMinY = cy; if (cy > cMaxY) cMaxY = cy;
      if (cz < cMinZ) cMinZ = cz; if (cz > cMaxZ) cMaxZ = cz;
    }

    nodesF32[id * 8] = minX;
    nodesF32[id * 8 + 1] = minY;
    nodesF32[id * 8 + 2] = minZ;
    nodesF32[id * 8 + 4] = maxX;
    nodesF32[id * 8 + 5] = maxY;
    nodesF32[id * 8 + 6] = maxZ;

    const count = end - start;
    if (count <= MAX_LEAF_TRIS) {
      nodesU32[id * 8 + 3] = start;
      nodesU32[id * 8 + 7] = (0x80000000 | count) >>> 0;
      return id;
    }

    const ex = cMaxX - cMinX;
    const ey = cMaxY - cMinY;
    const ez = cMaxZ - cMinZ;
    let axis = 0;
    if (ey > ex && ey >= ez) axis = 1;
    else if (ez > ex && ez > ey) axis = 2;

    const midVal =
      axis === 0 ? 0.5 * (cMinX + cMaxX) : axis === 1 ? 0.5 * (cMinY + cMaxY) : 0.5 * (cMinZ + cMaxZ);

    // Partition in-place around midpoint
    let left = start;
    let right = end - 1;
    while (left <= right) {
      if (centroids[triOrder[left] * 3 + axis] < midVal) {
        left++;
      } else {
        const tmp = triOrder[left];
        triOrder[left] = triOrder[right];
        triOrder[right] = tmp;
        right--;
      }
    }
    let mid = left;
    if (mid <= start || mid >= end) {
      mid = (start + end) >>> 1;
    }

    const leftChild = buildNode(start, mid);
    const rightChild = buildNode(mid, end);
    nodesU32[id * 8 + 3] = leftChild;
    nodesU32[id * 8 + 7] = rightChild;
    return id;
  }

  if (triCount > 0) {
    buildNode(0, triCount);
  }

  const orderedTris = new Uint32Array(triCount * 4);
  for (let i = 0; i < triCount; i++) {
    const t = triOrder[i];
    orderedTris[i * 4] = indices[t * 3];
    orderedTris[i * 4 + 1] = indices[t * 3 + 1];
    orderedTris[i * 4 + 2] = indices[t * 3 + 2];
    orderedTris[i * 4 + 3] = 0;
  }

  return {
    nodes: new Float32Array(nodesBuf, 0, nodeCount * 8),
    nodeCount,
    orderedTris,
    vertPosNorm,
    triCount,
    vertCount,
  };
}

/**
 * PATCH P8 (Dresser Studio): moves a built mesh in place, as a moving NeDO body's warp mesh is refit. Each vertex
 * takes its new position and its pseudo-normal is computed again exactly as `buildFlatBvh` computes it; the tree
 * keeps its triangles and each box is fitted again around them, children before parents. `motion` (xyz per
 * vertex, meters: how far each vertex moves during the coming step) is stored for friction; omitted, it is zero.
 * Everything is checked before anything is written, so a refused call leaves `bvh` as it was.
 */
export function refitFlatBvh(
  bvh: FlatBvhData,
  positions: Float32Array,
  indices: Uint32Array | Uint16Array,
  motion?: Float32Array,
): void {
  const { vertCount, triCount, nodeCount } = bvh;
  if (positions.length !== vertCount * 3 || indices.length !== triCount * 3 || (motion && motion.length !== vertCount * 3)) {
    throw new ConfigValidationError(
      `A TriMesh refit needs ${vertCount} vertices and ${triCount} triangles (got ${positions.length / 3} positions, ${indices.length / 3} triangles${motion ? `, ${motion.length / 3} motions` : ''}).`,
    );
  }
  for (let i = 0; i < positions.length; i++) {
    if (!Number.isFinite(positions[i]) || (motion && !Number.isFinite(motion[i]))) {
      throw new ConfigValidationError(`TriMesh vertex ${Math.floor(i / 3)} must have a finite position and motion.`);
    }
  }
  for (let i = 0; i < indices.length; i++) {
    if (indices[i] >= vertCount) throw new ConfigValidationError(`TriMesh triangle ${Math.floor(i / 3)} references a vertex outside [0, ${vertCount}).`);
  }

  // The pseudo-normals, with buildFlatBvh's arithmetic in buildFlatBvh's order.
  const vNorms = new Float32Array(vertCount * 3);
  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3], i1 = indices[t * 3 + 1], i2 = indices[t * 3 + 2];
    const x0 = positions[i0 * 3], y0 = positions[i0 * 3 + 1], z0 = positions[i0 * 3 + 2];
    const x1 = positions[i1 * 3], y1 = positions[i1 * 3 + 1], z1 = positions[i1 * 3 + 2];
    const x2 = positions[i2 * 3], y2 = positions[i2 * 3 + 1], z2 = positions[i2 * 3 + 2];
    const e01x = x1 - x0, e01y = y1 - y0, e01z = z1 - z0;
    const e02x = x2 - x0, e02y = y2 - y0, e02z = z2 - z0;
    const e12x = x2 - x1, e12y = y2 - y1, e12z = z2 - z1;
    const nx = e01y * e02z - e01z * e02y;
    const ny = e01z * e02x - e01x * e02z;
    const nz = e01x * e02y - e01y * e02x;
    const nLen = Math.hypot(nx, ny, nz);
    if (nLen > 1e-12) {
      const ux = nx / nLen, uy = ny / nLen, uz = nz / nLen;
      const l01 = Math.hypot(e01x, e01y, e01z) || 1;
      const l02 = Math.hypot(e02x, e02y, e02z) || 1;
      const l12 = Math.hypot(e12x, e12y, e12z) || 1;
      const a0 = Math.acos(Math.max(-1, Math.min(1, (e01x * e02x + e01y * e02y + e01z * e02z) / (l01 * l02))));
      const a1 = Math.acos(Math.max(-1, Math.min(1, (-e01x * e12x - e01y * e12y - e01z * e12z) / (l01 * l12))));
      const a2 = Math.max(0, Math.PI - a0 - a1);
      vNorms[i0 * 3] += ux * a0; vNorms[i0 * 3 + 1] += uy * a0; vNorms[i0 * 3 + 2] += uz * a0;
      vNorms[i1 * 3] += ux * a1; vNorms[i1 * 3 + 1] += uy * a1; vNorms[i1 * 3 + 2] += uz * a1;
      vNorms[i2 * 3] += ux * a2; vNorms[i2 * 3 + 1] += uy * a2; vNorms[i2 * 3 + 2] += uz * a2;
    }
  }
  const records = bvh.vertPosNorm;
  for (let v = 0; v < vertCount; v++) {
    const o = v * BVH_VERT_FLOATS;
    records[o] = positions[v * 3];
    records[o + 1] = positions[v * 3 + 1];
    records[o + 2] = positions[v * 3 + 2];
    records[o + 3] = 0;
    const nx = vNorms[v * 3], ny = vNorms[v * 3 + 1], nz = vNorms[v * 3 + 2];
    const nl = Math.hypot(nx, ny, nz);
    if (nl > 1e-12) {
      records[o + 4] = nx / nl;
      records[o + 5] = ny / nl;
      records[o + 6] = nz / nl;
    } else {
      records[o + 4] = 0;
      records[o + 5] = 1;
      records[o + 6] = 0;
    }
    records[o + 7] = 0;
    records[o + 8] = motion ? motion[v * 3] : 0;
    records[o + 9] = motion ? motion[v * 3 + 1] : 0;
    records[o + 10] = motion ? motion[v * 3 + 2] : 0;
    records[o + 11] = 0;
  }

  // The boxes: a node's children were made after it, so going backwards meets them first.
  const nodes = bvh.nodes;
  const links = new Uint32Array(nodes.buffer, nodes.byteOffset, nodeCount * 8);
  const tris = bvh.orderedTris;
  for (let id = nodeCount - 1; id >= 0; id--) {
    const o = id * 8, right = links[o + 7];
    let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    if ((right & 0x80000000) !== 0) {
      const first = links[o + 3], count = right & 0x7fffffff;
      for (let i = first; i < first + count; i++) {
        for (let k = 0; k < 3; k++) {
          const p = tris[i * 4 + k] * 3;
          const x = positions[p], y = positions[p + 1], z = positions[p + 2];
          if (x < minX) minX = x; if (x > maxX) maxX = x;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
          if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
        }
      }
    } else {
      const l = links[o + 3] * 8, r = right * 8;
      minX = Math.min(nodes[l], nodes[r]); minY = Math.min(nodes[l + 1], nodes[r + 1]); minZ = Math.min(nodes[l + 2], nodes[r + 2]);
      maxX = Math.max(nodes[l + 4], nodes[r + 4]); maxY = Math.max(nodes[l + 5], nodes[r + 5]); maxZ = Math.max(nodes[l + 6], nodes[r + 6]);
    }
    nodes[o] = minX; nodes[o + 1] = minY; nodes[o + 2] = minZ;
    nodes[o + 4] = maxX; nodes[o + 5] = maxY; nodes[o + 6] = maxZ;
  }
}
