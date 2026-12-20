// NEW (appearance step 5): generated hair (PLAN-appearance-and-prints.md §4, §7).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { mannequin, assets, compileSource } from './mannequin-harness.mjs';
import { exporter, parseGlb } from './export-harness.mjs';

const THREE = await import('../.test-build/vendor/three/three.module.js');
const { fitHead } = await compileSource('../src/appearance/hair/head.ts');
const { generateHairGuides, HAIR_STYLES_V1, HAIR_STYLES_V2 } = await compileSource('../src/appearance/hair/guides.ts');
const { createHairMeshes, hairSkin, HAIR_MESH_NAMES } = await compileSource('../src/appearance/hair/mesh.ts');
const { ClothField, restOnCloth, applyHairPush, skinProbes, pushToRest } = await compileSource('../src/appearance/hair/onCloth.ts');
const rig = mannequin.parseMannequinRig(JSON.parse(await readFile(new URL('../assets/models/makehuman-female-rig.json', import.meta.url), 'utf8')));
const extreme = (pick) => ({ measurements: Object.fromEntries(Object.entries(mannequin.BODY_CONTROL_RANGES).map(([key, range]) => [key, range[pick]])) });
const bodies = [['default', mannequin.DEFAULT_BODY_SETTINGS], ['smallest', extreme(0)], ['largest', extreme(1)]];
const STYLES = HAIR_STYLES_V1.filter((style) => style !== 'none');
// NEW (step 6): the long styles.
const LONG = [...HAIR_STYLES_V2];
const settings = (style, extra = {}) => ({ style, color: '#3b2a20', length: 0.5, volume: 0.5, part: 'left', fringe: true, ...extra });

function grow(body, pose, hair) {
  const geometry = mannequin.createMannequinGeometry(assets, body, pose);
  const positions = geometry.getAttribute('position').array, normals = geometry.getAttribute('normal').array;
  const collider = mannequin.buildBodyCollider(geometry, body, pose);
  const head = fitHead(positions, assets), guides = generateHairGuides(head, collider, hair);
  return { geometry, positions, collider, head, guides, meshes: createHairMeshes(head, guides, positions, normals, assets) };
}
const allPoints = function* (guides) { for (const guide of guides.guides) for (let k = 0; k < guide.points.length; k += 3) yield [guide.points[k], guide.points[k + 1], guide.points[k + 2]]; };

test('hair is seeded: the same settings and body give the same mesh, and growing it leaves the body untouched', () => {
  for (const style of [...STYLES, ...LONG]) {
    const first = grow(mannequin.DEFAULT_BODY_SETTINGS, 'A-pose', settings(style));
    const before = Float32Array.from(first.positions);
    const second = grow(mannequin.DEFAULT_BODY_SETTINGS, 'A-pose', settings(style));
    assert.deepEqual(first.meshes.cards.getAttribute('position').array, second.meshes.cards.getAttribute('position').array, `${style}: same cards`);
    assert.deepEqual(first.positions, before, `${style}: the physics body is not changed`);
    // Within the plan's budget (20–60k triangles; the ponytail's tail adds about a third, long hair about half more).
    const budget = LONG.includes(style) ? 125000 : 95000;
    assert.ok(first.meshes.triangles > 15000 && first.meshes.triangles < budget, `${style}: ${first.meshes.triangles} triangles`);
    const changed = grow(mannequin.DEFAULT_BODY_SETTINGS, 'A-pose', settings(style, { volume: 0.8 }));
    assert.notDeepEqual(changed.meshes.cards.getAttribute('position').array, first.meshes.cards.getAttribute('position').array, `${style}: volume changes the hair`);
  }
  assert.equal(grow(mannequin.DEFAULT_BODY_SETTINGS, 'A-pose', settings('none')).meshes.cards, null);
});

/** Is a point inside the head? Odd crossings of the head's triangles on a ray away from the head centre. */
function insideHead(positions, head, triangles, point) {
  const direction = new THREE.Vector3(point[0] - head.origin[0], point[1] - head.origin[1], point[2] - head.origin[2]).normalize();
  const origin = new THREE.Vector3(...point), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), ray = new THREE.Ray(origin, direction), hit = new THREE.Vector3();
  let crossings = 0;
  for (let k = 0; k < triangles.length; k += 3) {
    a.fromArray(positions, triangles[k] * 3); b.fromArray(positions, triangles[k + 1] * 3); c.fromArray(positions, triangles[k + 2] * 3);
    if (ray.intersectTriangle(a, b, c, false, hit)) crossings++;
  }
  return crossings % 2 === 1;
}

test('no hair point is inside the head in any pose, and below the chin it keeps 2 mm off the neck and shoulders', () => {
  const contact = { x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0 };
  const body = assets.groups.find((group) => group.name === 'body');
  for (const pose of ['A-pose', 'T-pose', 'Relaxed']) for (const style of [...STYLES, ...LONG]) {
    const { positions, collider, head, guides } = grow(mannequin.DEFAULT_BODY_SETTINGS, pose, settings(style, { length: 1, volume: 0 }));
    // The head's own triangles (the cloth collider is too coarse on the crown for hair lying 1 mm off the scalp).
    const triangles = [];
    for (let k = body.start; k < body.start + body.count; k += 3) if ([0, 1, 2].every((j) => positions[assets.indices[k + j] * 3 + 1] > head.chinY - 0.05)) triangles.push(assets.indices[k], assets.indices[k + 1], assets.indices[k + 2]);
    let inside = 0, close = 0, count = 0, index = 0;
    for (const point of allPoints(guides)) {
      if (point[1] < head.chinY) { if (collider.project(point[0], point[1], point[2], 0.002, contact)) close++; continue; }
      if (index++ % 9) continue;
      count++;
      if (insideHead(positions, head, triangles, point)) inside++;
    }
    assert.equal(inside, 0, `${pose} ${style}: ${inside} of ${count} sampled points inside the head`);
    assert.equal(close, 0, `${pose} ${style}: ${close} points within 2 mm of the neck or shoulders`);
  }
});

test('short styles stay above the shoulder line on every body, and the hair follows the head of each body', () => {
  for (const [name, body] of bodies) {
    const fitted = mannequin.fitMannequinRig(rig, mannequin.createMannequinGeometry(assets, body, 'A-pose'));
    const shoulder = rig.bones.findIndex((bone) => bone.name === 'clavicle.L');
    const shoulderY = fitted.rest[shoulder].elements[13] + 0.03;
    for (const style of ['pixie', 'bob', 'top-bun']) {
      const { head, meshes } = grow(body, 'A-pose', settings(style, { length: 1, volume: 1 }));
      for (const geometry of [meshes.cards, ...meshes.solids.map((solid) => solid.geometry)]) {
        geometry.computeBoundingBox();
        assert.ok(geometry.boundingBox.min.y > shoulderY, `${name} ${style}: lowest hair ${geometry.boundingBox.min.y.toFixed(3)} m, shoulder line ${shoulderY.toFixed(3)} m`);
        assert.ok(geometry.boundingBox.max.y < head.topY + 0.09, `${name} ${style}: top of the hair`);
      }
      const lowest = Math.min(...[...allPoints(grow(body, 'A-pose', settings(style)).guides)].map((p) => p[1]));
      assert.ok(lowest > head.chinY - 0.06, `${name} ${style}: hair ends near the chin at most`);
    }
  }
});

test('hair skinning: the head holds everything down to the chin line; below it the neck and spine take at most half', () => {
  const { meshes, head } = grow(mannequin.DEFAULT_BODY_SETTINGS, 'A-pose', settings('high-ponytail', { length: 1 }));
  const boneOf = (name) => rig.bones.findIndex((bone) => bone.name === name);
  for (const geometry of [meshes.cards, ...meshes.solids.map((solid) => solid.geometry)]) {
    const { skinIndices, skinWeights } = hairSkin(geometry, rig, head.chinY), position = geometry.getAttribute('position');
    for (let k = 0; k < position.count; k++) {
      const total = skinWeights[k * 4] + skinWeights[k * 4 + 1] + skinWeights[k * 4 + 2] + skinWeights[k * 4 + 3];
      assert.ok(Math.abs(total - 1) < 1e-6, 'weights sum to 1');
      assert.equal(skinIndices[k * 4], boneOf('head'));
      if (position.getY(k) >= head.chinY) assert.equal(skinWeights[k * 4], 1, 'above the chin the head alone');
      else assert.ok(skinWeights[k * 4] >= 0.5 - 1e-6, 'below the chin the head keeps at least half');
    }
  }
  // The scalp cap moves exactly like the skin it covers.
  const cap = hairSkin(meshes.cap, rig, head.chinY), source = meshes.cap.userData.sourceVertex;
  for (let k = 0; k < source.length; k++) for (let j = 0; j < 4; j++) assert.equal(cap.skinWeights[k * 4 + j], rig.skinWeights[source[k] * 4 + j]);
});

test('on a posed skeleton the hair rides the head, and the static GLB carries alpha-masked, double-sided hair', async () => {
  const { geometry, meshes, head } = grow(mannequin.DEFAULT_BODY_SETTINGS, 'A-pose', settings('bob'));
  const fitted = mannequin.fitMannequinRig(rig, geometry);
  const hairMaterial = new THREE.MeshPhysicalMaterial({ color: '#3b2a20', vertexColors: true, alphaTest: 0.5, side: THREE.DoubleSide });
  const parts = [
    { name: HAIR_MESH_NAMES.cards, geometry: meshes.cards, ...hairSkin(meshes.cards, rig, head.chinY), material: hairMaterial },
    { name: HAIR_MESH_NAMES.cap, geometry: meshes.cap, ...hairSkin(meshes.cap, rig, head.chinY), material: new THREE.MeshStandardMaterial({ color: '#3b2a20', vertexColors: true, alphaTest: 0.5 }) },
  ];
  const body = mannequin.createSkinnedMannequinGroup(parts, fitted);
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.35);
  mannequin.setSkinnedMannequinGroupPose(body, fitted, { rotations: { head: turn, neck02: turn } });
  const cards = body.meshes[0], headBone = body.skeleton.bones[rig.bones.findIndex((bone) => bone.name === 'head')];
  const headMove = headBone.matrixWorld.clone().multiply(fitted.inverseRest[rig.bones.findIndex((bone) => bone.name === 'head')]);
  const rest = meshes.cards.getAttribute('position'), posed = new THREE.Vector3(), expected = new THREE.Vector3();
  for (let k = 0; k < rest.count; k += 97) {
    if (rest.getY(k) < head.chinY) continue;
    cards.getVertexPosition(k, posed);
    expected.fromBufferAttribute(rest, k).applyMatrix4(headMove);
    assert.ok(posed.distanceTo(expected) < 1e-5, `card vertex ${k} follows the head`);
  }
  // Static GLB.
  const group = new THREE.Group();
  for (const part of parts) { const mesh = new THREE.Mesh(part.geometry, part.material); mesh.name = part.name; group.add(mesh); }
  const options = { type: 'Static', density: 'Original', format: 'GLB', solidify: false, includeMannequin: true, includeMaxDistance: false, includeTextures: false, texturePlacement: 'In model', textureSize: 512 };
  const fabric = { id: 'test', name: 'Test', weightGsm: 120, drapeStiffness: 0.4, baseColor: '#ffffff', colors: ['#ffffff'], description: '' };
  const built = exporter.buildExportSceneGroup([], group, fabric, 'fabric', options);
  const { json } = parseGlb(await exporter.exportGroupToGLB(built.group));
  exporter.disposeExportSceneGroup(built.group);
  for (const name of [HAIR_MESH_NAMES.cards, HAIR_MESH_NAMES.cap]) {
    const node = json.nodes.find((item) => item.name === name);
    assert.ok(node, `${name} is exported`);
    const primitive = json.meshes[node.mesh].primitives[0], material = json.materials[primitive.material];
    assert.equal(material.alphaMode, 'MASK'); assert.ok(primitive.attributes.COLOR_0 !== undefined, `${name} keeps its shading`);
  }
  assert.equal(json.materials[json.meshes[json.nodes.find((item) => item.name === HAIR_MESH_NAMES.cards).mesh].primitives[0].material].doubleSided, true);
});

// NEW (appearance step 6): long hair rests on the cloth (PLAN §4.4).

/** A stand-in dress: the torso's skin lifted `gap` metres, from a neckline (10 cm below the chin in front, 14 cm at the back) to the hips. */
function standInDress(positions, normals, head, gap) {
  const body = assets.groups.find((group) => group.name === 'body'), index = new Map(), triangles = [], dress = [], dressNormals = [];
  const neck = (v) => positions[v * 3 + 2] > head.origin[2] - 0.03 ? head.chinY - 0.1 : head.chinY - 0.14;
  for (let k = body.start; k < body.start + body.count; k += 3) {
    const corners = [assets.indices[k], assets.indices[k + 1], assets.indices[k + 2]];
    if (corners.some((v) => positions[v * 3 + 1] > neck(v) || positions[v * 3 + 1] < head.chinY - 0.75 || Math.abs(positions[v * 3]) > 0.17)) continue;
    for (const v of corners) {
      if (!index.has(v)) {
        index.set(v, index.size);
        for (let axis = 0; axis < 3; axis++) { dress.push(positions[v * 3 + axis] + normals[v * 3 + axis] * gap); dressNormals.push(normals[v * 3 + axis]); }
      }
      triangles.push(index.get(v));
    }
  }
  return { positions: Float32Array.from(dress), normals: Float32Array.from(dressNormals), triangles: Uint32Array.from(triangles) };
}

/** Height of a point over the dress, by its nearest dress vertex within 1.5 cm (null if none): an independent check of the push. */
function overDress(dress, point) {
  let best = -1, distance = 0.015 ** 2;
  for (let v = 0; v < dress.positions.length / 3; v++) {
    const d = (dress.positions[v * 3] - point[0]) ** 2 + (dress.positions[v * 3 + 1] - point[1]) ** 2 + (dress.positions[v * 3 + 2] - point[2]) ** 2;
    if (d < distance) { distance = d; best = v; }
  }
  if (best < 0) return null;
  let h = 0;
  for (let axis = 0; axis < 3; axis++) h += (point[axis] - dress.positions[best * 3 + axis]) * dress.normals[best * 3 + axis];
  return h;
}

test('long hair rests on the cloth: nothing stays under it, the cards follow their probes, and the cloth is untouched', (t) => {
  for (const style of LONG) {
    const { positions, head, geometry, meshes } = grow(mannequin.DEFAULT_BODY_SETTINGS, 'A-pose', settings(style, { length: 1, volume: 1 }));
    const dress = standInDress(positions, geometry.getAttribute('normal').array, head, 0.015), before = dress.positions.slice();
    const drape = meshes.drape, push = new Float32Array(drape.probes.length), field = new ClothField();
    const started = performance.now(), moved = restOnCloth(drape, drape.probes, dress, field, push), took = performance.now() - started;
    t.diagnostic(`${style}: ${moved} of ${drape.probes.length / 3} probes moved in ${took.toFixed(1)} ms`);
    assert.ok(moved > 0, `${style}: the hair meets the dress`);
    assert.deepEqual(dress.positions, before, `${style}: the cloth is not moved`);
    // The cards are rest plus their probe's push.
    const cards = new Float32Array(drape.rest.length);
    applyHairPush(drape, push, cards);
    for (let v = 0; v < drape.vertexProbe.length; v += 211) {
      const probe = drape.vertexProbe[v];
      for (let axis = 0; axis < 3; axis++) assert.ok(Math.abs(cards[v * 3 + axis] - drape.rest[v * 3 + axis] - (probe < 0 ? 0 : push[probe * 3 + axis])) < 1e-7);
    }
    // Every drawn card point over the dress's inside (clear of its edges) lies on or above it. A card's edge may
    // dip below by less than a millimetre where it spans a hollow (the spine's groove): the field is smoothed.
    let under = 0, checked = 0;
    for (let v = 0; v < drape.vertexProbe.length; v += 7) {
      const probe = drape.vertexProbe[v]; if (probe < 0 || !drape.eligible[probe]) continue;
      const point = [cards[v * 3], cards[v * 3 + 1], cards[v * 3 + 2]];
      const edge = point[2] > head.origin[2] - 0.03 ? head.chinY - 0.1 : head.chinY - 0.14;
      if (point[1] > edge - 0.04 || point[1] < head.chinY - 0.7 || Math.abs(point[0]) > 0.13) continue;
      const h = overDress(dress, point); if (h === null || h < -0.02) continue;
      checked++; if (h < -0.001) { under++; t.diagnostic(`${style} under by ${(h * 1000).toFixed(2)} mm at x ${point[0].toFixed(3)} y ${(head.chinY - point[1]).toFixed(3)} below the chin z ${point[2].toFixed(3)}`); }
    }
    assert.ok(checked > 20, `${style}: ${checked} card points over the dress`);
    assert.equal(under, 0, `${style}: ${under} of ${checked} card points more than 1 mm under the dress`);
  }
});

test('long hair follows the body under it in the walk, never the arms; a push in the pose carries back to rest space', () => {
  const { geometry, positions, meshes, head } = grow(mannequin.DEFAULT_BODY_SETTINGS, 'A-pose', settings('long-straight', { length: 1 }));
  const follows = /^(head|neck0\d|spine0\d|clavicle\.[LR]|breast\.[LR])$/, headBone = rig.bones.findIndex((bone) => bone.name === 'head');
  meshes.cards.userData.hairFollowsBody = true;
  const { skinIndices, skinWeights } = hairSkin(meshes.cards, rig, head.chinY, positions), position = meshes.cards.getAttribute('position');
  let low = 0;
  for (let k = 0; k < position.count; k++) {
    let total = 0;
    for (let j = 0; j < 4; j++) { total += skinWeights[k * 4 + j]; if (skinWeights[k * 4 + j] > 0) assert.match(rig.bones[skinIndices[k * 4 + j]].name, follows); }
    assert.ok(Math.abs(total - 1) < 1e-5, 'weights sum to 1');
    if (position.getY(k) >= head.chinY) assert.equal(skinWeights[k * 4], 1, 'above the chin the head alone');
    if (position.getY(k) < head.chinY - 0.12) { low++; for (let j = 0; j < 4; j++) if (skinIndices[k * 4 + j] === headBone) assert.ok(skinWeights[k * 4 + j] < 1e-6, 'well below the chin the head lets go'); }
  }
  assert.ok(low > 1000, 'long hair reaches well below the chin');
  // A world push applied in rest space moves the posed probe by exactly that push.
  const fitted = mannequin.fitMannequinRig(rig, geometry), drape = meshes.drape, count = drape.probes.length / 3;
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.3), bend = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.2);
  const matrices = mannequin.skinningMatrices(fitted, { rotations: { spine02: turn, neck01: bend, head: bend } }).map((matrix) => matrix.elements);
  const probeSkin = hairSkin(Object.assign(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(drape.probes, 3)), { userData: { hairFollowsBody: true } }), rig, head.chinY, positions);
  const skin = { indices: probeSkin.skinIndices, weights: probeSkin.skinWeights };
  const world = new Float32Array(count * 3), inverse = new Float32Array(count * 9), push = new Float32Array(count * 3);
  skinProbes(drape, skin, matrices, world, inverse);
  for (let k = 0; k < push.length; k++) push[k] = Math.sin(k * 1.7) * 0.01;
  const wanted = push.slice();
  pushToRest(push, inverse);
  const moved = { ...drape, probes: drape.probes.map((value, k) => value + push[k]) }, after = new Float32Array(count * 3);
  skinProbes(moved, skin, matrices, after, new Float32Array(count * 9));
  for (let k = 0; k < after.length; k += 7) assert.ok(Math.abs(after[k] - world[k] - wanted[k]) < 1e-5, `probe ${Math.floor(k / 3)} moves by the push`);
});
