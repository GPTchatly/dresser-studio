// NEW (appearance step 1): the display layer beside the physics body (PLAN-appearance-and-prints.md §1, §7).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import test from 'node:test';
import { mannequin, assets, compileSource } from './mannequin-harness.mjs';

const THREE = await import('../.test-build/vendor/three/three.module.js');
const { createRenderBody, renderBodySkin } = await compileSource('../src/appearance/renderBody.ts');
const { evaluateBoundMesh, boundMeshSkin } = await compileSource('../src/appearance/attachments.ts');
const rig = mannequin.parseMannequinRig(JSON.parse(await readFile(new URL('../assets/models/makehuman-female-rig.json', import.meta.url), 'utf8')));
const extreme = (pick) => ({ measurements: Object.fromEntries(Object.entries(mannequin.BODY_CONTROL_RANGES).map(([key, range]) => [key, range[pick]])) });
const bodies = [['default', mannequin.DEFAULT_BODY_SETTINGS], ['smallest', extreme(0)], ['largest', extreme(1)]];
const count = assets.positions.length / 3;
const eyeCentre = (positions, side) => {
  const centre = new THREE.Vector3();
  for (const vertex of assets.eyes[side].vertices) centre.add(new THREE.Vector3().fromArray(positions, vertex * 3));
  return centre.divideScalar(assets.eyes[side].vertices.length);
};

test('the display body copies the physics body exactly and draws every physics triangle once', () => {
  const layout = assets.render;
  assert.equal(layout.sourceVertex.length, 14677);
  assert.ok(layout.uvs.every((value) => value >= 0 && value <= 1));
  for (const [name, settings] of bodies) {
    const physics = mannequin.createMannequinGeometry(assets, settings, 'A-pose'), shown = createRenderBody(physics, assets);
    const p = physics.getAttribute('position').array, n = physics.getAttribute('normal').array;
    const q = shown.getAttribute('position').array, m = shown.getAttribute('normal').array;
    for (let vertex = 0; vertex < layout.sourceVertex.length; vertex++) {
      const from = layout.sourceVertex[vertex];
      for (let axis = 0; axis < 3; axis++) {
        assert.equal(q[vertex * 3 + axis], p[from * 3 + axis], `${name}: position of display vertex ${vertex}`);
        assert.equal(m[vertex * 3 + axis], n[from * 3 + axis], `${name}: normal of display vertex ${vertex}`);
      }
    }
    const drawn = shown.getIndex().array, physical = physics.getIndex().array;
    assert.equal(drawn.length, physical.length);
    for (let k = 0; k < drawn.length; k++) assert.equal(layout.sourceVertex[drawn[k]], physical[k], `${name}: triangle corner ${k}`);
    assert.equal(physics.getAttribute('position').count, count, 'the physics body keeps its vertices');
  }
});

test('eyes, lids, lashes and the hair cage come with the mannequin and follow every body', () => {
  for (const side of ['L', 'R']) {
    const eye = assets.eyes[side], centre = eyeCentre(assets.positions, side), sign = side === 'L' ? 1 : -1;
    assert.equal(eye.vertices.length, 72);
    assert.ok(Math.abs(centre.x - sign * 0.0302) < 0.001 && Math.abs(centre.y - 1.568) < 0.001, `${side} eye centre ${centre.toArray()}`);
    const gaze = eye.target.clone().sub(centre);
    assert.ok(gaze.z > 0.03 && Math.abs(gaze.x) < 0.003 && Math.abs(gaze.y) < 0.003, `${side} eye looks straight ahead`);
    for (const lid of [eye.upperLid, eye.lowerLid]) {
      assert.ok(lid.vertices.length > 150);
      for (let k = 0; k < lid.vertices.length; k++) if (lid.weights[k] > 0.5) {
        assert.ok(new THREE.Vector3().fromArray(assets.positions, lid.vertices[k] * 3).distanceTo(centre) < 0.03, `${side} lid vertex near its eye`);
      }
    }
  }
  for (const [name, settings] of bodies) {
    const positions = mannequin.createMannequinGeometry(assets, settings, 'A-pose').getAttribute('position').array;
    const lashes = evaluateBoundMesh(assets.lashes, positions);
    for (const group of assets.lashes.groups) {
      const centre = eyeCentre(positions, group.name);
      for (let k = group.start; k < group.start + group.count; k++) {
        const distance = new THREE.Vector3().fromArray(lashes, assets.lashes.indices[k] * 3).distanceTo(centre);
        assert.ok(distance < 0.03, `${name}: ${group.name} lash vertex ${distance * 1000} mm from its eye`);
      }
    }
    const cage = evaluateBoundMesh(assets.hairCage, positions);
    const head = eyeCentre(positions, 'L').add(eyeCentre(positions, 'R')).multiplyScalar(0.5);
    for (let k = 0; k < assets.hairCage.vertexCount; k++) {
      const y = cage[k * 3 + 1];
      assert.ok(y < head.y + 0.16 && y > head.y - 0.62, `${name}: hair cage vertex ${k} at ${y} m`);
    }
  }
  // At rest the binding reproduces the helper meshes it was made from: lash roots sit on the lids.
  const rest = evaluateBoundMesh(assets.lashes, assets.positions);
  let closest = Infinity;
  for (let k = 0; k < assets.lashes.vertexCount; k++) closest = Math.min(closest, Math.abs(assets.lashes.offsets[k]));
  assert.ok(closest < 0.0005 && rest.every(Number.isFinite));
});

test('the skinned display meshes move exactly as the physics body does', () => {
  const physics = mannequin.createMannequinGeometry(assets, mannequin.DEFAULT_BODY_SETTINGS, 'A-pose');
  const fitted = mannequin.fitMannequinRig(rig, physics);
  const shown = createRenderBody(physics, assets);
  const lashGeometry = new THREE.BufferGeometry();
  lashGeometry.setAttribute('position', new THREE.BufferAttribute(evaluateBoundMesh(assets.lashes, physics.getAttribute('position').array), 3));
  lashGeometry.setIndex(new THREE.BufferAttribute(assets.lashes.indices, 1));
  const lashSkin = boundMeshSkin(assets.lashes, rig);
  for (let k = 0; k < assets.lashes.vertexCount; k++) {
    const total = lashSkin.skinWeights.subarray(k * 4, k * 4 + 4).reduce((sum, weight) => sum + weight, 0);
    assert.ok(Math.abs(total - 1) < 1e-5);
  }
  const material = new THREE.MeshStandardMaterial();
  const body = mannequin.createSkinnedMannequinGroup([
    { name: 'body', geometry: shown, ...renderBodySkin(rig, assets), material },
    { name: 'lashes', geometry: lashGeometry, ...lashSkin, material },
  ], fitted);
  assert.equal(body.meshes.length, 2);
  assert.ok(body.meshes.every((mesh) => mesh.skeleton === body.skeleton));
  const turn = (axis, angle) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(...axis), angle);
  const pose = { rotations: { 'neck02': turn([1, 0, 0], 0.4), 'head': turn([0, 1, 0], 0.5), 'upperarm01.L': turn([1, 0, 0], 0.7), 'lowerleg01.R': turn([1, 0, 0], 0.9) }, offset: new THREE.Vector3(0.02, 0, 0.3) };
  mannequin.setSkinnedMannequinGroupPose(body, fitted, pose);
  const expected = mannequin.skinMannequin(fitted, pose), point = new THREE.Vector3();
  let worst = 0;
  for (let vertex = 0; vertex < assets.render.sourceVertex.length; vertex += 3) {
    body.meshes[0].applyBoneTransform(vertex, point.fromBufferAttribute(body.meshes[0].geometry.getAttribute('position'), vertex));
    worst = Math.max(worst, point.distanceTo(new THREE.Vector3().fromArray(expected, assets.render.sourceVertex[vertex] * 3)));
  }
  assert.ok(worst < 1e-5, `display body off by ${worst} m`);
  // Lashes ride with the turned head: lash vertex 0 (left eye) stays as far from its eye as at rest.
  const restLash = new THREE.Vector3().fromBufferAttribute(lashGeometry.getAttribute('position'), 0);
  const restEye = eyeCentre(physics.getAttribute('position').array, 'L');
  body.meshes[1].applyBoneTransform(0, point.copy(restLash));
  const posedEye = eyeCentre(expected, 'L');
  assert.ok(Math.abs(point.distanceTo(posedEye) - restLash.distanceTo(restEye)) < 0.001, 'lash keeps its place by the eye');
});

test('the body masks are a 1024² RGBA image with lips, brows, cheeks and nails painted', async () => {
  const png = await readFile(new URL(`../assets/models/${assets.masksFile}`, import.meta.url));
  let offset = 8, width = 0, height = 0, kind = 0; const data = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset), type = png.toString('ascii', offset + 4, offset + 8), body = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); kind = body[9]; }
    if (type === 'IDAT') data.push(body);
    offset += 12 + length;
  }
  assert.deepEqual([width, height, kind], [1024, 1024, 6]);
  const raw = inflateSync(Buffer.concat(data)), painted = [0, 0, 0, 0];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 4; c++) if (raw[y * (width * 4 + 1) + 1 + x * 4 + c] > 128) painted[c]++;
  // Lips, brows, cheeks and nails each cover a small, non-empty part of the body's texture.
  for (const [c, name] of ['lips', 'brows', 'cheeks', 'nails'].entries()) assert.ok(painted[c] > 200 && painted[c] < 0.02 * width * height, `${name}: ${painted[c]} texels`);
});

// NEW (appearance step 2): the Skin finish multiplies Surface colour; it never changes the colour of plain skin.
test('the skin finish tints lips, cheeks, nails and brows from the surface colour and leaves the rest of the body as it is', async () => {
  const { composeSkinTexels } = await compileSource('../src/appearance/skin.ts');
  const { SKIN_SHADES, browColor, sanitizeAppearance } = await compileSource('../src/appearance/appearance.ts');
  // One texel per region: plain, lips, brows, cheeks, nails.
  const data = new Uint8Array(5 * 4); data[4] = 255; data[9] = 255; data[14] = 255; data[19] = 255;
  const masks = { width: 5, height: 1, data };
  const brow = browColor(sanitizeAppearance({}));
  assert.equal(brow, '#3b2a20', 'brows follow the hair colour, dark brown by default');
  const ratio = (texels, texel) => [0, 1, 2].map((k) => texels.color[texel * 4 + k] / 255);
  for (const color of [SKIN_SHADES[0], SKIN_SHADES[4], SKIN_SHADES[9]]) {
    const texels = composeSkinTexels(masks, { color, brow });
    assert.deepEqual(ratio(texels, 0), [1, 1, 1], `${color}: plain skin keeps the surface colour`);
    assert.equal(texels.roughness[0], 255);
    const [lipR, lipG, lipB] = ratio(texels, 1);
    assert.ok(lipR > lipG + 0.15 && lipR > lipB + 0.15 && lipR < 1, `${color}: lips are darker and redder`);
    assert.ok(texels.roughness[4] < 230, 'lips are glossier');
    const cheek = ratio(texels, 3);
    assert.ok(cheek[0] === 1 && cheek[1] < 0.97, 'cheeks get a faint flush');
    assert.ok(texels.roughness[16] < 160, 'nails are glossier');
    // Brows move the surface towards the brow colour wherever the brow is darker than the skin.
    const base = [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255), target = [1, 3, 5].map((at) => parseInt(brow.slice(at, at + 2), 16) / 255);
    const shown = ratio(texels, 2).map((value, k) => value * base[k]);
    for (let k = 0; k < 3; k++) if (target[k] < base[k] - 0.05) assert.ok(shown[k] < base[k] - 0.3 * (base[k] - target[k]), `${color}: brow channel ${k}`);
  }
});

// NEW (appearance step 3): realistic eyes, lids and lashes (PLAN-appearance-and-prints.md §3, §7).
const eyesModule = await compileSource('../src/appearance/eyes.ts');
const { setEyeHelpersDrawn, updateRenderBody } = await compileSource('../src/appearance/renderBody.ts');
const helperVertices = new Set([...assets.eyes.L.vertices, ...assets.eyes.R.vertices]);
/** Smallest gap between the globe and any body vertex near it, in metres (ellipsoid distance, shortest axis). */
const globeClearance = (positions, fit) => {
  let worst = Infinity; const point = new THREE.Vector3();
  for (let vertex = 0; vertex < positions.length / 3; vertex++) {
    if (helperVertices.has(vertex)) continue;
    point.fromArray(positions, vertex * 3).sub(fit.centre).divide(fit.stretch);
    if (point.length() < 0.03) worst = Math.min(worst, (point.length() - fit.radius) * Math.min(fit.stretch.x, fit.stretch.y, fit.stretch.z));
  }
  return worst;
};

test('realistic eyes sit in their sockets, clear the lids and look straight ahead on every body', () => {
  for (const [name, settings] of bodies) {
    const positions = mannequin.createMannequinGeometry(assets, settings, 'A-pose').getAttribute('position').array;
    const fits = eyesModule.fitEyes(positions, assets);
    assert.deepEqual(fits.map((fit) => fit.side), ['L', 'R']);
    for (const fit of fits) {
      const helper = eyeCentre(positions, fit.side);
      assert.ok(fit.centre.distanceTo(helper) < 0.0005, `${name} ${fit.side}: centre ${fit.centre.distanceTo(helper) * 1000} mm off the helper's`);
      assert.ok(fit.radius > 0.011 && fit.radius < 0.0135, `${name} ${fit.side}: globe radius ${fit.radius * 1000} mm`);
      assert.ok(globeClearance(positions, fit) >= 0.0003, `${name} ${fit.side}: lids ${globeClearance(positions, fit) * 1000} mm from the globe`);
      // Gaze: the cornea apex (the front 5% of the globe's vertices) against the eye centre.
      const sphere = eyesModule.createEyeGeometry(fit), globe = sphere.getAttribute('position'), points = [];
      for (let k = 0; k < globe.count; k++) points.push(new THREE.Vector3().fromBufferAttribute(globe, k));
      points.sort((a, b) => b.z - a.z);
      const apex = points.slice(0, Math.ceil(points.length * 0.05)).reduce((sum, point) => sum.add(point), new THREE.Vector3()).divideScalar(Math.ceil(points.length * 0.05));
      const gaze = apex.sub(fit.centre);
      const pitch = THREE.MathUtils.radToDeg(Math.atan2(gaze.y, gaze.z)), yaw = THREE.MathUtils.radToDeg(Math.atan2(gaze.x, gaze.z));
      assert.ok(Math.abs(pitch) < 2 && Math.abs(yaw) < 2.5, `${name} ${fit.side}: gaze pitch ${pitch.toFixed(1)}°, yaw ${yaw.toFixed(1)}°`);
      // The globe's faces point outward (seen from outside they are front faces).
      const index = sphere.getIndex().array, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
      let outward = 0, faces = 0;
      for (let k = 0; k < index.length; k += 3) {
        a.fromBufferAttribute(globe, index[k]); b.fromBufferAttribute(globe, index[k + 1]); c.fromBufferAttribute(globe, index[k + 2]);
        const normal = b.clone().sub(a).cross(c.clone().sub(a));
        if (normal.lengthSq() < 1e-20) continue;
        faces++; if (normal.dot(a.clone().add(b).add(c).divideScalar(3).sub(fit.centre)) > 0) outward++;
      }
      assert.equal(outward, faces, `${name} ${fit.side}: every globe face points outward`);
    }
  }
});

test('the lids open and close about the eye without touching the globe, closed lids meet, and the physics body never changes', () => {
  for (const [name, settings] of [bodies[0], bodies[2]]) {
    const physics = mannequin.createMannequinGeometry(assets, settings, 'A-pose'), positions = physics.getAttribute('position').array, before = positions.slice();
    const fits = eyesModule.fitEyes(positions, assets);
    assert.deepEqual(eyesModule.liddedPositions(positions, fits, eyesModule.NEUTRAL_OPENNESS), positions, `${name}: the neutral opening is the mesh's own lid`);
    const elevation = (array, fit, vertex) => {
      const point = new THREE.Vector3().fromArray(array, vertex * 3).sub(fit.centre).divide(fit.stretch);
      return { s: point.dot(fit.right), angle: Math.atan2(point.dot(fit.up), point.dot(fit.gaze)), radius: point.length() };
    };
    const margin = (array, fit, which) => [fit.margin.corners[0], ...fit.margin[which], fit.margin.corners[1]].map((vertex) => elevation(array, fit, vertex)).sort((a, b) => a.s - b.s);
    const at = (line, s, key = 'angle') => { for (let k = 1; k < line.length; k++) if (s <= line[k].s) return line[k - 1][key] + (line[k][key] - line[k - 1][key]) * (s - line[k - 1].s) / (line[k].s - line[k - 1].s || 1); return line[line.length - 1][key]; };
    let lastTop = -Infinity;
    for (const openness of [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1, 0].reverse()) {
      const lidded = eyesModule.liddedPositions(positions, fits, openness);
      for (const fit of fits) {
        assert.ok(globeClearance(lidded, fit) >= 0.0003, `${name} ${fit.side} at ${openness}: lid ${globeClearance(lidded, fit) * 1000} mm from the globe`);
        const lower = margin(lidded, fit, 'lower'), upperLine = margin(lidded, fit, 'upper');
        const [first, last] = [upperLine[0].s, upperLine[upperLine.length - 1].s];
        // The lids never cross: where the upper lid line comes more than 0.2 mm below the lower one, it lies in
        // front of it. Closed, the visible slit is at most 0.4 mm, except in the eased last 1.5 mm before the fixed corners.
        for (const point of upperLine.slice(1, -1)) {
          const slit = (point.angle - at(lower, point.s)) * point.radius;
          if (slit < -0.0002) assert.ok(point.radius > at(lower, point.s, 'radius'), `${name} ${fit.side} at ${openness}: upper lid passes behind the lower`);
          if (openness === 0 && point.s - first > 0.0015 && last - point.s > 0.0015) assert.ok(slit < 0.0004, `${name} ${fit.side} closed: slit ${slit * 1000} mm`);
        }
      }
      // The upper lid rises steadily from closed to wide.
      const top = Math.max(...fits[0].margin.upper.map((vertex) => elevation(lidded, fits[0], vertex).angle));
      assert.ok(top > lastTop, `${name}: lid at ${openness} is above the one before`); lastTop = top;
      // Lashes follow the lids and stay outside the globe.
      const lashes = eyesModule.lashPositions(assets.lashes, lidded);
      for (const fit of fits) for (let k = 0; k < assets.lashes.vertexCount; k++) {
        const point = new THREE.Vector3().fromArray(lashes, k * 3).sub(fit.centre).divide(fit.stretch);
        assert.ok(point.length() > fit.radius || point.length() > 0.02, `${name}: lash vertex ${k} inside the ${fit.side} globe`);
      }
    }
    assert.deepEqual(positions, before, `${name}: the physics body is untouched`);
  }
});

// Gate from mesh_gate.py: from Relaxed to Wide no more folds, tilts or slivers than twice the neutral lid. Closing
// presses the two lid margins together, which tilts their faces by design, and the fixed corners pinch: there the
// caps are measured ones (one flipped corner triangle per eye, at most four times the neutral tilts).
test('turning the lids keeps the lid mesh clean: no more folds or slivers than twice the neutral lid from Relaxed to Wide', () => {
  const physics = mannequin.createMannequinGeometry(assets, mannequin.DEFAULT_BODY_SETTINGS, 'A-pose'), positions = physics.getAttribute('position').array;
  const fits = eyesModule.fitEyes(positions, assets), moving = new Set(fits.flatMap((fit) => fit.lids.map((lid) => lid.vertex)));
  const triangles = [];
  for (let k = 0; k < assets.groups[0].count; k += 3) if ([0, 1, 2].some((j) => moving.has(assets.indices[k + j]))) triangles.push(k);
  const quality = (array) => {
    const normals = eyesModule.liddedNormals(array.slice(), assets), counts = { folded: 0, tilted: 0, slivers: 0 };
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), smooth = new THREE.Vector3();
    for (const k of triangles) {
      const [i, j, l] = [assets.indices[k], assets.indices[k + 1], assets.indices[k + 2]];
      a.fromArray(array, i * 3); b.fromArray(array, j * 3); c.fromArray(array, l * 3);
      const face = b.clone().sub(a).cross(c.clone().sub(a)), area = face.length() / 2;
      smooth.fromArray(normals, i * 3).add(new THREE.Vector3().fromArray(normals, j * 3)).add(new THREE.Vector3().fromArray(normals, l * 3)).normalize();
      const facing = face.normalize().dot(smooth);
      if (facing < 0) counts.folded++; else if (facing < 0.5) counts.tilted++;
      if (4 * Math.sqrt(3) * area / (a.distanceToSquared(b) + b.distanceToSquared(c) + c.distanceToSquared(a)) < 0.1) counts.slivers++;
    }
    return counts;
  };
  const neutral = quality(positions);
  for (const openness of [0.4, 0.8, 1]) {
    const counts = quality(eyesModule.liddedPositions(positions, fits, openness));
    for (const key of Object.keys(counts)) assert.ok(counts[key] <= 2 * neutral[key], `${key} at ${openness}: ${counts[key]} against ${neutral[key]} neutral`);
  }
  for (const openness of [0, 0.2]) {
    const counts = quality(eyesModule.liddedPositions(positions, fits, openness));
    assert.ok(counts.folded <= fits.length, `folded at ${openness}: ${counts.folded}`);
    assert.ok(counts.tilted <= 4 * neutral.tilted, `tilted at ${openness}: ${counts.tilted} against ${neutral.tilted} neutral`);
    assert.ok(counts.slivers <= 2 * neutral.slivers + fits.length, `slivers at ${openness}: ${counts.slivers}`);
  }
});

test('realistic eyes hide the helper globes on the display body and ride rigidly on the head in motion', () => {
  const physics = mannequin.createMannequinGeometry(assets, mannequin.DEFAULT_BODY_SETTINGS, 'A-pose'), shown = createRenderBody(physics, assets);
  setEyeHelpersDrawn(shown, assets, false);
  const drawn = shown.getIndex().array;
  assert.equal(drawn.length, assets.groups[0].count);
  assert.ok([...drawn].every((vertex) => !helperVertices.has(assets.render.sourceVertex[vertex])), 'no helper triangle is drawn');
  setEyeHelpersDrawn(shown, assets, true);
  assert.equal(shown.getIndex().count, assets.render.indices.length);
  // Writing the unchanged body back leaves the display body an exact copy.
  updateRenderBody(shown, physics.getAttribute('position').array, physics.getAttribute('normal').array, assets);
  assert.deepEqual(shown.getAttribute('position').array, createRenderBody(physics, assets).getAttribute('position').array);
  const fitted = mannequin.fitMannequinRig(rig, physics), fit = eyesModule.fitEyes(physics.getAttribute('position').array, assets)[0];
  const globe = eyesModule.createEyeGeometry(fit), head = rig.bones.findIndex((bone) => bone.name === 'head');
  const body = mannequin.createSkinnedMannequinGroup([{ name: 'eye', geometry: globe, ...eyesModule.rigidSkin(globe.getAttribute('position').count, head), material: new THREE.MeshStandardMaterial() }], fitted);
  const pose = { rotations: { head: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.5), neck02: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.3) } };
  mannequin.setSkinnedMannequinGroupPose(body, fitted, pose);
  // Rigid on the head, like the socket around it: every globe vertex keeps its distance from the posed helper centre.
  const expected = mannequin.skinMannequin(fitted, pose), centre = eyeCentre(expected, 'L'), restCentre = eyeCentre(physics.getAttribute('position').array, 'L');
  const position = globe.getAttribute('position'), point = new THREE.Vector3(), rest = new THREE.Vector3();
  let worst = 0;
  for (let k = 0; k < position.count; k++) {
    rest.fromBufferAttribute(position, k);
    body.meshes[0].applyBoneTransform(k, point.copy(rest));
    worst = Math.max(worst, Math.abs(point.distanceTo(centre) - rest.distanceTo(restCentre)));
  }
  assert.ok(worst < 1e-4, `the globe stays in its socket: ${worst * 1000} mm`);
  assert.ok(centre.distanceTo(restCentre) > 0.005, 'the head did turn');
});
