// UPDATED: static snapshots preserve the current drape, authored body and actual material colours.
import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type {
  ExportModelOptions,
  FabricPreset,
  MeshStats,
  ViewportShadingMode,
} from '../types/garment';
import type { ClothSimulationState } from '../physics/clothMesh';
import { createSkinnedMannequinGroup, setSkinnedMannequinGroupPose } from '../mannequin/rig';
import type { SkinnedPartSource } from '../mannequin/rig';
import type { FittedRig } from '../mannequin/rig';
import { recordedClothAt } from '../motion/motion';
import type { MotionClip, MotionRecording } from '../motion/motion';
import { createPrintCanvas, hasPrint, printUvs } from '../fabric/prints';

/**
 * NEW (prints): the fabric texture of an export. With a print (and fabric shading) it is the print tile at
 * the requested size, and the meshes carry the print coordinates as their main texture coordinates, so
 * viewers show the right scale without KHR_texture_transform. Otherwise the woven texture.
 */
function exportFabricTexture(fabric: FabricPreset, size: number, printTile?: HTMLCanvasElement | null): { texture: THREE.CanvasTexture; canvas: HTMLCanvasElement; print: boolean } {
  if (!hasPrint(fabric.print)) return { ...createExportFabricTexture(fabric, size), print: false };
  let canvas = printTile ?? createPrintCanvas(fabric.print, size);
  if (canvas.width !== size || canvas.height !== size) {
    const sized = document.createElement('canvas'); sized.width = sized.height = size;
    const ctx = sized.getContext('2d'); if (!ctx) throw new Error('The browser could not create the export texture. Try exporting without textures.');
    ctx.imageSmoothingQuality = 'high'; ctx.drawImage(canvas, 0, 0, size, size); canvas = sized;
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping; texture.colorSpace = THREE.SRGBColorSpace; texture.needsUpdate = true;
  return { texture, canvas, print: true };
}

/**
 * Generates a realistic woven/silk fabric texture canvas of the requested pixel size.
 */
export function createExportFabricTexture(
  fabric: FabricPreset,
  size: number
): { texture: THREE.CanvasTexture; canvas: HTMLCanvasElement } {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('The browser could not create the export texture. Try exporting without textures.');

  ctx.fillStyle = fabric.baseColor;
  ctx.fillRect(0, 0, size, size);

  // Fine satin/cotton weave micro-texture
  const step = Math.max(2, Math.round(size / 128));
  ctx.fillStyle = 'rgba(0,0,0,0.03)';
  for (let y = 0; y < size; y += step * 2) {
    ctx.fillRect(0, y, size, 1);
  }
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  for (let x = 0; x < size; x += step * 2) {
    ctx.fillRect(x, 0, 1, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return { texture: tex, canvas };
}

/**
 * Subdivides an indexed or non-indexed BufferGeometry once (each triangle -> 4 triangles).
 */
function subdivideGeometryOnce(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const nonIdx = src.index ? src.toNonIndexed() : src.clone();
  const pos = nonIdx.attributes.position;
  const uv = nonIdx.attributes.uv;
  const triCount = Math.floor(pos.count / 3);

  const newPos = new Float32Array(triCount * 4 * 3 * 3);
  const newUv = uv ? new Float32Array(triCount * 4 * 3 * 2) : null;

  let pOut = 0;
  let uOut = 0;

  const pushVert = (vx: number, vy: number, vz: number, u = 0, v = 0) => {
    newPos[pOut++] = vx;
    newPos[pOut++] = vy;
    newPos[pOut++] = vz;
    if (newUv) {
      newUv[uOut++] = u;
      newUv[uOut++] = v;
    }
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3;
    const i1 = t * 3 + 1;
    const i2 = t * 3 + 2;

    const x0 = pos.getX(i0), y0 = pos.getY(i0), z0 = pos.getZ(i0);
    const x1 = pos.getX(i1), y1 = pos.getY(i1), z1 = pos.getZ(i1);
    const x2 = pos.getX(i2), y2 = pos.getY(i2), z2 = pos.getZ(i2);

    const mx01 = (x0 + x1) * 0.5, my01 = (y0 + y1) * 0.5, mz01 = (z0 + z1) * 0.5;
    const mx12 = (x1 + x2) * 0.5, my12 = (y1 + y2) * 0.5, mz12 = (z1 + z2) * 0.5;
    const mx20 = (x2 + x0) * 0.5, my20 = (y2 + y0) * 0.5, mz20 = (z2 + z0) * 0.5;

    const u0 = uv ? uv.getX(i0) : 0, v0 = uv ? uv.getY(i0) : 0;
    const u1 = uv ? uv.getX(i1) : 0, v1 = uv ? uv.getY(i1) : 0;
    const u2 = uv ? uv.getX(i2) : 0, v2 = uv ? uv.getY(i2) : 0;

    const mu01 = (u0 + u1) * 0.5, mv01 = (v0 + v1) * 0.5;
    const mu12 = (u1 + u2) * 0.5, mv12 = (v1 + v2) * 0.5;
    const mu20 = (u2 + u0) * 0.5, mv20 = (v2 + v0) * 0.5;

    // 4 sub-triangles
    pushVert(x0, y0, z0, u0, v0);
    pushVert(mx01, my01, mz01, mu01, mv01);
    pushVert(mx20, my20, mz20, mu20, mv20);

    pushVert(mx01, my01, mz01, mu01, mv01);
    pushVert(x1, y1, z1, u1, v1);
    pushVert(mx12, my12, mz12, mu12, mv12);

    pushVert(mx20, my20, mz20, mu20, mv20);
    pushVert(mx12, my12, mz12, mu12, mv12);
    pushVert(x2, y2, z2, u2, v2);

    pushVert(mx01, my01, mz01, mu01, mv01);
    pushVert(mx12, my12, mz12, mu12, mv12);
    pushVert(mx20, my20, mz20, mu20, mv20);
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(newPos, 3));
  if (newUv) out.setAttribute('uv', new THREE.BufferAttribute(newUv, 2));
  out.computeVertexNormals();
  nonIdx.dispose();
  return out;
}

/**
 * Adds shell thickness (Solidify) by duplicating outer + inverted inner surfaces and stitching boundary edges.
 */
function solidifyGeometry(
  src: THREE.BufferGeometry,
  thicknessMeters = 0.0024
): THREE.BufferGeometry {
  const work = src.index ? src.clone() : makeIndexed(src);
  work.computeVertexNormals();

  const pos = work.attributes.position;
  const norm = work.attributes.normal;
  const uv = work.attributes.uv;
  const index = work.index!;
  const vCount = pos.count;
  const halfT = thicknessMeters * 0.5;

  // Build vertex buffers for outer (0..vCount-1) and inner (vCount..2*vCount-1)
  const positions = new Float32Array(vCount * 2 * 3);
  const uvs = uv ? new Float32Array(vCount * 2 * 2) : null;

  for (let i = 0; i < vCount; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const nx = norm.getX(i), ny = norm.getY(i), nz = norm.getZ(i);

    positions[i * 3] = x + nx * halfT;
    positions[i * 3 + 1] = y + ny * halfT;
    positions[i * 3 + 2] = z + nz * halfT;

    const ii = (vCount + i) * 3;
    positions[ii] = x - nx * halfT;
    positions[ii + 1] = y - ny * halfT;
    positions[ii + 2] = z - nz * halfT;

    if (uv && uvs) {
      uvs[i * 2] = uv.getX(i);
      uvs[i * 2 + 1] = uv.getY(i);
      uvs[(vCount + i) * 2] = uv.getX(i);
      uvs[(vCount + i) * 2 + 1] = uv.getY(i);
    }
  }

  const outIndices: number[] = [];
  const edgeDirCount = new Map<string, { count: number; a: number; b: number }>();

  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i);
    const b = index.getX(i + 1);
    const c = index.getX(i + 2);
    // Outer triangle
    outIndices.push(a, b, c);
    // Inner triangle (flipped winding)
    outIndices.push(vCount + a, vCount + c, vCount + b);

    const edges: [number, number][] = [
      [a, b],
      [b, c],
      [c, a],
    ];
    for (const [ea, eb] of edges) {
      const key = ea < eb ? `${ea}_${eb}` : `${eb}_${ea}`;
      const cur = edgeDirCount.get(key);
      if (cur) {
        cur.count += 1;
      } else {
        edgeDirCount.set(key, { count: 1, a: ea, b: eb });
      }
    }
  }

  // Stitch boundary rim quads
  for (const e of edgeDirCount.values()) {
    if (e.count === 1) {
      const oA = e.a;
      const oB = e.b;
      const iA = vCount + e.a;
      const iB = vCount + e.b;
      outIndices.push(oA, iB, oB, oA, iA, iB);
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (uvs) out.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  out.setIndex(outIndices);
  out.computeVertexNormals();
  work.dispose();
  return out;
}

/** Deduplicates identical XYZ vertices in a non-indexed BufferGeometry to create an indexed mesh. */
function makeIndexed(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = src.attributes.position;
  const uv = src.attributes.uv;
  const map = new Map<string, number>();
  const newPos: number[] = [];
  const newUv: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // UPDATED: retain distinct UVs and positions; only exact duplicates belong to the same shell vertex.
    const key = `${x},${y},${z},${uv ? uv.getX(i) : 0},${uv ? uv.getY(i) : 0}`;
    let idx = map.get(key);
    if (idx === undefined) {
      idx = newPos.length / 3;
      map.set(key, idx);
      newPos.push(x, y, z);
      if (uv) newUv.push(uv.getX(i), uv.getY(i));
    }
    indices.push(idx);
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(newPos, 3));
  if (uv && newUv.length > 0) {
    out.setAttribute('uv', new THREE.Float32BufferAttribute(newUv, 2));
  }
  out.setIndex(indices);
  out.computeVertexNormals();
  return out;
}

/** Count actual meshes and their geometry in the export snapshot. */
export function computeGroupStats(group: THREE.Object3D): MeshStats {
  let objects = 0, vertices = 0, triangles = 0;
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const geometry = object.geometry;
    if (!geometry.getAttribute('position')) return;
    objects++;
    vertices += geometry.getAttribute('position').count;
    triangles += (geometry.index?.count ?? geometry.getAttribute('position').count) / 3;
  });
  const bounds = new THREE.Box3().setFromObject(group);
  const size = bounds.isEmpty() ? new THREE.Vector3() : bounds.getSize(new THREE.Vector3());
  return { objects, vertices, triangles, faces: triangles, edges: Math.round(triangles * 1.5), widthMm: size.x * 1000, heightMm: size.y * 1000, areaMm2: 0, perimeterMm: 0 };
}

/** NEW: clone materials and textures so releasing an export never touches the live scene. */
function cloneExportMaterial(material: THREE.Material): THREE.Material {
  const clone = material.clone();
  if (clone instanceof THREE.MeshStandardMaterial) {
    if (clone.map) clone.map = clone.map.clone();
    if (clone.normalMap) clone.normalMap = clone.normalMap.clone();
    if (clone.roughnessMap) clone.roughnessMap = clone.roughnessMap.clone();
    if (clone.metalnessMap) clone.metalnessMap = clone.metalnessMap.clone();
  }
  return clone;
}

/**
 * NEW: export separate panels at their current coordinates. Sewing constraints never
 * authorize collapsing distant seam vertices; their positions and UVs stay intact.
 * Optional subdivision and thickness are the only requested geometry changes.
 */
export function buildExportSceneGroup(
  garmentMeshes: THREE.Mesh[],
  mannequinGroup: THREE.Group | null,
  fabric: FabricPreset,
  _shadingMode: ViewportShadingMode,
  options: ExportModelOptions,
  simState?: ClothSimulationState | null,
  /** NEW (prints): the print tile as shown, already drawn (your own image included). */
  printTile?: HTMLCanvasElement | null,
): { group: THREE.Group; stats: MeshStats; separateTextureCanvas: HTMLCanvasElement | null } {
  if (options.type !== 'Static') throw new Error('Only static snapshots are supported. Rig the exported mesh in your 3D application.');
  if (options.includeMaxDistance) throw new Error('Max Distance painting is not available in this export.');
  if (options.format === 'FBX' && options.includeTextures && options.texturePlacement === 'In model') {
    throw new Error('FBX supports material colours and a separate PNG. Use GLB for embedded textures.');
  }
  const root = new THREE.Group();
  root.name = 'Dresser_current_fit';
  const sourceGeometries: { name: string; geometry: THREE.BufferGeometry }[] = [];
  for (const mesh of garmentMeshes) {
    mesh.updateWorldMatrix(true, false);
    sourceGeometries.push({ name: mesh.name || `Pattern_${sourceGeometries.length + 1}`, geometry: mesh.geometry.clone().applyMatrix4(mesh.matrixWorld) });
  }
  // NEW: a headless snapshot can be taken from solver data without changing seam topology.
  if (!sourceGeometries.length && simState) for (const meta of simState.pieceMetas) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(simState.positions.subarray(meta.startVertex * 3, (meta.startVertex + meta.vertexCount) * 3)), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(meta.localUvs), 2));
    if (hasPrint(fabric.print)) geometry.setAttribute('uv1', new THREE.BufferAttribute(printUvs(meta.localUvs, {}, fabric.print, false), 2));
    geometry.setIndex(meta.indices);
    geometry.computeVertexNormals();
    sourceGeometries.push({ name: meta.pieceName, geometry });
  }
  let separateTextureCanvas: HTMLCanvasElement | null = null;
  if (sourceGeometries.length) {
    let map: THREE.CanvasTexture | null = null, bakedPrint = false;
    if (options.includeTextures) {
      const created = exportFabricTexture(fabric, options.textureSize, printTile);
      bakedPrint = created.print;
      if (options.texturePlacement === 'In model') map = created.texture;
      else { separateTextureCanvas = created.canvas; created.texture.dispose(); }
    }
    // NEW (prints): bake the print coordinates as the main texture coordinates; the viewport's second set is dropped.
    for (const source of sourceGeometries) {
      const printCoordinates = source.geometry.getAttribute('uv1');
      if (bakedPrint && printCoordinates) source.geometry.setAttribute('uv', printCoordinates.clone());
      if (printCoordinates) source.geometry.deleteAttribute('uv1');
    }
    const material = new THREE.MeshStandardMaterial({
      name: fabric.name || 'Garment_fabric', color: map ? '#ffffff' : fabric.baseColor,
      map, roughness: fabric.roughness, metalness: fabric.metallic,
      side: options.solidify ? THREE.FrontSide : THREE.DoubleSide,
    });
    for (const source of sourceGeometries) {
      let geometry = source.geometry;
      const subdivisions = options.density === 'High Poly' ? 2 : options.density === 'Medium Poly' ? 1 : 0;
      for (let pass = 0; pass < subdivisions; pass++) {
        const previous = geometry;
        geometry = subdivideGeometryOnce(previous);
        previous.dispose();
      }
      if (options.solidify) {
        const previous = geometry;
        geometry = solidifyGeometry(previous, 0.0024);
        previous.dispose();
      }
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = source.name;
      root.add(mesh);
    }
  }
  // NEW: the Include mannequin option overrides viewport visibility and copies the
  // actual morphed/posed body, with independent geometry and material ownership.
  if (options.includeMannequin && mannequinGroup) {
    mannequinGroup.updateWorldMatrix(true, true);
    const body = new THREE.Group();
    body.name = 'MakeHuman_CC0_mannequin';
    mannequinGroup.traverse((object) => {
      if (!(object instanceof THREE.Mesh)) return;
      const geometry = object.geometry.clone().applyMatrix4(object.matrixWorld);
      const material = Array.isArray(object.material) ? object.material.map(cloneExportMaterial) : cloneExportMaterial(object.material);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = object.name || 'MakeHuman_female_body_CC0';
      mesh.visible = true;
      body.add(mesh);
    });
    root.add(body);
  }
  root.updateMatrixWorld(true);
  const stats = computeGroupStats(root);
  if (!stats.objects) throw new Error('No 3D mesh is ready to export. Wait for the mannequin and cloth to load.');
  return { group: root, stats, separateTextureCanvas };
}

/** NEW: release snapshot-owned resources after the download has been prepared. */
export function disposeExportSceneGroup(group: THREE.Group): void {
  const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>(), textures = new Set<THREE.Texture>();
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
      if (material instanceof THREE.MeshStandardMaterial) {
        for (const texture of [material.map, material.normalMap, material.roughnessMap, material.metalnessMap]) if (texture) textures.add(texture);
      }
    }
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
  textures.forEach((texture) => texture.dispose());
  group.clear();
}

/** Binary glTF 2.0 with the given geometry, embedded textures when requested, and any animations. */
export function exportGroupToGLB(group: THREE.Group, animations: THREE.AnimationClip[] = []): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    new GLTFExporter().parse(group, (result) => {
      if (result instanceof ArrayBuffer) resolve(result);
      else reject(new Error('Expected a binary GLB file.'));
    }, reject, { binary: true, animations });
  });
}

// NEW: a NeDO motion recording open in the editor, and what exporting it needs.
export interface MotionExportSource {
  clip: MotionClip;
  fitted: FittedRig;
  recording: MotionRecording;
  /** UPDATED (appearance): the mannequin's display meshes in the pose the garment was draped on, skinned by one skeleton. */
  body: readonly SkinnedPartSource[];
  /** Cloth panels: their slice of the recorded vertices, triangles and pattern UVs. */
  pieces: { name: string; startVertex: number; vertexCount: number; indices: ArrayLike<number>; uvs: ArrayLike<number>; /** NEW (prints): print coordinates (tile units), when the fabric has a print. */ printUvs?: ArrayLike<number> }[];
}

export const MOTION_EXPORT_FPS = 30;

/** Clip times of the exported frames: what playback shows, from the end of the lead-in, 30 a second. */
export function motionExportTimes(clip: MotionClip, fps = MOTION_EXPORT_FPS): number[] {
  const count = Math.floor((clip.duration - clip.start) * fps + 1e-6) + 1;
  return Array.from({ length: count }, (_, frame) => clip.start + frame / fps);
}

/**
 * NEW: the recorded motion as an animated scene. The body is a skinned mesh whose bones carry the
 * motion, one key per frame. Each cloth panel holds one shape per frame (glTF morph targets; the
 * first frame is the mesh itself) and its weights switch from frame to frame, blending linearly in
 * between exactly as playback does. Time 0 is where playback starts.
 */
export function buildMotionExportScene(
  source: MotionExportSource,
  fabric: FabricPreset,
  _shadingMode: ViewportShadingMode,
  options: ExportModelOptions,
  printTile?: HTMLCanvasElement | null,
): { group: THREE.Group; animations: THREE.AnimationClip[]; stats: MeshStats; separateTextureCanvas: HTMLCanvasElement | null } {
  if (options.format !== 'GLB') throw new Error('A recorded motion exports as GLB only. FBX carries static meshes.');
  if (options.solidify || options.density !== 'Low Poly') throw new Error('A recorded motion exports the simulation mesh as recorded, without thickness or subdivision.');
  const { clip, fitted, recording } = source;
  const times = motionExportTimes(clip), keys = Float32Array.from(times, (time) => time - clip.start), frames = times.length;
  if (frames < 2) throw new Error('The recording is too short to export.');
  const root = new THREE.Group();
  root.name = `Dresser_${clip.label.replace(/[^a-zA-Z0-9]+/g, '_')}`;
  const tracks: THREE.KeyframeTrack[] = [];

  const cloth = new Float32Array(recording.vertexCount * 3);
  const clothFrames = times.map((time) => { recordedClothAt(recording, time, cloth); return cloth.slice(); });
  let separateTextureCanvas: HTMLCanvasElement | null = null, map: THREE.CanvasTexture | null = null, bakedPrint = false;
  if (options.includeTextures) {
    const created = exportFabricTexture(fabric, options.textureSize, printTile);
    bakedPrint = created.print;
    if (options.texturePlacement === 'In model') map = created.texture;
    else { separateTextureCanvas = created.canvas; created.texture.dispose(); }
  }
  const material = new THREE.MeshStandardMaterial({ name: fabric.name || 'Garment_fabric', color: map ? '#ffffff' : fabric.baseColor, map, roughness: fabric.roughness, metalness: fabric.metallic, side: THREE.DoubleSide });
  // Weights of the frame shapes at each key: frame k (k ≥ 1) is shape k − 1; frame 0 is the mesh itself.
  const weights = new Float32Array(frames * (frames - 1));
  for (let frame = 1; frame < frames; frame++) weights[frame * (frames - 1) + frame - 1] = 1;
  for (const piece of source.pieces) {
    const slice = (frame: number) => clothFrames[frame].subarray(piece.startVertex * 3, (piece.startVertex + piece.vertexCount) * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(slice(0)), 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(bakedPrint ? piece.printUvs ?? printUvs(piece.uvs, {}, fabric.print!, false) : piece.uvs), 2));
    geometry.setIndex(Array.from(piece.indices));
    geometry.computeVertexNormals();
    const shapes: THREE.BufferAttribute[] = [], normals: THREE.BufferAttribute[] = [];
    const work = new THREE.BufferGeometry(); work.setIndex(geometry.index);
    for (let frame = 1; frame < frames; frame++) {
      work.setAttribute('position', new THREE.BufferAttribute(new Float32Array(slice(frame)), 3));
      work.deleteAttribute('normal'); work.computeVertexNormals();
      const shape = work.getAttribute('position') as THREE.BufferAttribute, normal = work.getAttribute('normal') as THREE.BufferAttribute;
      shape.name = normal.name = `frame_${String(frame).padStart(3, '0')}`;
      shapes.push(shape); normals.push(normal);
    }
    geometry.morphAttributes.position = shapes; geometry.morphAttributes.normal = normals;
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = piece.name; mesh.updateMorphTargets();
    root.add(mesh);
    tracks.push(new THREE.NumberKeyframeTrack(`${mesh.uuid}.morphTargetInfluences`, keys, weights));
  }

  if (options.includeMannequin) {
    // The parts' materials are copied, so the export owns everything it holds.
    const body = createSkinnedMannequinGroup(source.body.map((part) => ({ ...part, material: Array.isArray(part.material) ? part.material.map(cloneExportMaterial) : cloneExportMaterial(part.material) })), fitted);
    body.group.name = 'MakeHuman_CC0_mannequin';
    const bones = body.skeleton.bones, turns = bones.map(() => new Float32Array(frames * 4)), offset = new Float32Array(frames * 3);
    // Bone tracks address the shared skeleton through its first mesh.
    const owner = body.meshes[0].uuid;
    times.forEach((time, frame) => {
      setSkinnedMannequinGroupPose(body, fitted, clip.pose(time));
      bones.forEach((bone, index) => {
        const q = bone.quaternion, at = frame * 4, values = turns[index];
        // Keep neighbouring keys in the same hemisphere so linear interpolation takes the short way round.
        const sign = frame > 0 && q.x * values[at - 4] + q.y * values[at - 3] + q.z * values[at - 2] + q.w * values[at - 1] < 0 ? -1 : 1;
        values.set([q.x * sign, q.y * sign, q.z * sign, q.w * sign], at);
      });
      bones[0].position.toArray(offset, frame * 3);
    });
    bones.forEach((bone, index) => tracks.push(new THREE.QuaternionKeyframeTrack(`${owner}.bones[${bone.name}].quaternion`, keys, turns[index])));
    tracks.push(new THREE.VectorKeyframeTrack(`${owner}.bones[${bones[0].name}].position`, keys, offset));
    setSkinnedMannequinGroupPose(body, fitted, clip.pose(times[0]));
    body.meshes.forEach((mesh) => { mesh.frustumCulled = false; });
    root.add(body.group);
  }
  root.updateMatrixWorld(true);
  const stats = computeGroupStats(root);
  if (!stats.objects) throw new Error('No 3D mesh is ready to export.');
  return { group: root, animations: [new THREE.AnimationClip(clip.label, keys[frames - 1], tracks)], stats, separateTextureCanvas };
}

/**
 * UPDATED: static FBX 7.4 ASCII, centimetre coordinates, per-object material colours,
 * transformed normals and UVs. Skeletons and embedded images are deliberately absent.
 */
export function exportGroupToFBXAscii(group: THREE.Group, title: string): string {
  let nextId = 100000;
  const objects: string[] = [], connections: string[] = [];
  let meshCount = 0;
  group.updateWorldMatrix(true, true);
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    if (object instanceof THREE.SkinnedMesh) throw new Error('FBX export accepts static meshes only.');
    const geometry = object.geometry, positions = geometry.getAttribute('position');
    if (!positions) return;
    const normal = geometry.getAttribute('normal'), uv = geometry.getAttribute('uv'), index = geometry.index;
    const geometryId = nextId++, modelId = nextId++, materialId = nextId++;
    meshCount++;
    const name = (object.name || `Mesh_${meshCount}`).replace(/[^a-zA-Z0-9_-]/g, '_');
    const material = Array.isArray(object.material) ? object.material[0] : object.material;
    const sourceColour = material instanceof THREE.MeshStandardMaterial || material instanceof THREE.MeshBasicMaterial || material instanceof THREE.MeshPhongMaterial ? material.color : new THREE.Color('#cccccc');
    const colour = sourceColour.clone().convertLinearToSRGB();
    const vector = new THREE.Vector3(), normalMatrix = new THREE.Matrix3().getNormalMatrix(object.matrixWorld);
    const vertices: number[] = [], polygons: number[] = [], normals: number[] = [], uvs: number[] = [], uvIndices: number[] = [];
    for (let i = 0; i < positions.count; i++) {
      vector.fromBufferAttribute(positions, i).applyMatrix4(object.matrixWorld);
      vertices.push(Number((vector.x * 100).toFixed(6)), Number((vector.y * 100).toFixed(6)), Number((vector.z * 100).toFixed(6)));
    }
    for (let i = 0; i < (index?.count ?? positions.count); i += 3) {
      const a = index ? index.getX(i) : i, b = index ? index.getX(i + 1) : i + 1, c = index ? index.getX(i + 2) : i + 2;
      polygons.push(a, b, -(c + 1));
      if (uv) uvIndices.push(a, b, c);
    }
    if (normal) for (let i = 0; i < normal.count; i++) {
      vector.fromBufferAttribute(normal, i).applyMatrix3(normalMatrix).normalize();
      normals.push(Number(vector.x.toFixed(7)), Number(vector.y.toFixed(7)), Number(vector.z.toFixed(7)));
    }
    if (uv) for (let i = 0; i < uv.count; i++) uvs.push(Number(uv.getX(i).toFixed(7)), Number(uv.getY(i).toFixed(7)));
    objects.push(`
  Material: ${materialId}, "Material::${name}_material", "" {
    Version: 102
    ShadingModel: "phong"
    MultiLayer: 0
    Properties70: {
      P: "DiffuseColor", "Color", "", "A",${colour.r.toFixed(7)},${colour.g.toFixed(7)},${colour.b.toFixed(7)}
      P: "DiffuseFactor", "Number", "", "A",1
      P: "Opacity", "Number", "", "A",${material.opacity}
    }
  }
  Geometry: ${geometryId}, "Geometry::${name}", "Mesh" {
    Vertices: *${vertices.length} {
      a: ${vertices.join(',')}
    }
    PolygonVertexIndex: *${polygons.length} {
      a: ${polygons.join(',')}
    }
    GeometryVersion: 124
    ${normal ? `LayerElementNormal: 0 {
      Version: 101
      Name: ""
      MappingInformationType: "ByVertice"
      ReferenceInformationType: "Direct"
      Normals: *${normals.length} {
        a: ${normals.join(',')}
      }
    }` : ''}
    ${uv ? `LayerElementUV: 0 {
      Version: 101
      Name: "UVMap"
      MappingInformationType: "ByPolygonVertex"
      ReferenceInformationType: "IndexToDirect"
      UV: *${uvs.length} {
        a: ${uvs.join(',')}
      }
      UVIndex: *${uvIndices.length} {
        a: ${uvIndices.join(',')}
      }
    }` : ''}
    LayerElementMaterial: 0 {
      Version: 101
      Name: ""
      MappingInformationType: "AllSame"
      ReferenceInformationType: "IndexToDirect"
      Materials: *1 {
        a: 0
      }
    }
    Layer: 0 {
      Version: 100
      ${normal ? `LayerElement: {
        Type: "LayerElementNormal"
        TypedIndex: 0
      }` : ''}
      ${uv ? `LayerElement: {
        Type: "LayerElementUV"
        TypedIndex: 0
      }` : ''}
      LayerElement: {
        Type: "LayerElementMaterial"
        TypedIndex: 0
      }
    }
  }
  Model: ${modelId}, "Model::${name}", "Mesh" {
    Version: 232
    Properties70: {
      P: "Lcl Translation", "Lcl Translation", "", "A",0,0,0
      P: "Lcl Rotation", "Lcl Rotation", "", "A",0,0,0
      P: "Lcl Scaling", "Lcl Scaling", "", "A",1,1,1
    }
    Shading: T
    Culling: "CullingOff"
  }`);
    connections.push(`  C: "OO",${modelId},0`, `  C: "OO",${geometryId},${modelId}`, `  C: "OO",${materialId},${modelId}`);
  });
  if (!meshCount) throw new Error('No mesh is available for FBX export.');
  return `; FBX 7.4.0 project file
; Dresser static snapshot: ${title.replace(/[\r\n]/g, ' ')}
FBXHeaderExtension: {
  FBXHeaderVersion: 1003
  FBXVersion: 7400
  Creator: "Dresser Studio"
}
GlobalSettings: {
  Version: 1000
  Properties70: {
    P: "UpAxis", "int", "Integer", "",1
    P: "UpAxisSign", "int", "Integer", "",1
    P: "FrontAxis", "int", "Integer", "",2
    P: "FrontAxisSign", "int", "Integer", "",1
    P: "CoordAxis", "int", "Integer", "",0
    P: "CoordAxisSign", "int", "Integer", "",1
    P: "UnitScaleFactor", "double", "Number", "",1
  }
}
Definitions: {
  Version: 100
  Count: ${meshCount * 3 + 1}
  ObjectType: "GlobalSettings" {
    Count: 1
  }
  ObjectType: "Geometry" {
    Count: ${meshCount}
  }
  ObjectType: "Model" {
    Count: ${meshCount}
  }
  ObjectType: "Material" {
    Count: ${meshCount}
  }
}
Objects: {
${objects.join('\n')}
}
Connections: {
${connections.join('\n')}
}
`.replace(/^( +)/gm, (indent) => '\t'.repeat(indent.length / 2));
}

/** Trigger a browser download without releasing its URL before the browser reads it. */
export function triggerBrowserDownload(data: BlobPart, filename: string, mimeType: string): void {
  const url = URL.createObjectURL(new Blob([data], { type: mimeType }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10000);
}
