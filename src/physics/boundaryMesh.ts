// NEW: Boundary-conforming cloth tessellation preserves narrow darts and exact source corners.
// Earcut supplies a constrained polygon triangulation; shared-edge subdivision adds
// interior particles without snapping a regular grid across a dart opening.
import * as THREE from 'three';
import type { Point2D } from '../types/garment';

export interface BoundaryClothMesh {
  pts2D: Point2D[];
  triangles: number[];
  boundaryVertexIndices: number[];
  /** NEW: exact float32 SI metric used for meshing and the NeDO model. */
  materialPositions: Float32Array;
}

const edgeKey = (a: number, b: number) => a < b ? `${a}:${b}` : `${b}:${a}`;
const materialPoint = (point: Point2D): Point2D => ({ x: Math.fround(point.x * 0.001), y: Math.fround(point.y * 0.001) });
const cross2 = (a: Point2D, b: Point2D, c: Point2D) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);

// True when edge a-b, shared by counter-clockwise triangles (a, b, c) and (b, a, d),
// should become c-d: both replacement triangles keep a clearly positive area (a convex
// quad, well above the 2e-12 collapse limit validated below) and d lies inside the
// circumcircle of (a, b, c).
function shouldFlip(pa: Point2D, pb: Point2D, pc: Point2D, pd: Point2D): boolean {
  const scale = Math.max((pa.x - pb.x) ** 2 + (pa.y - pb.y) ** 2, (pc.x - pd.x) ** 2 + (pc.y - pd.y) ** 2);
  const minimumCross = Math.max(scale * 1e-6, 1e-11);
  if (cross2(pc, pa, pd) <= minimumCross || cross2(pd, pb, pc) <= minimumCross) return false;
  const adx = pa.x - pd.x, ady = pa.y - pd.y, bdx = pb.x - pd.x, bdy = pb.y - pd.y, cdx = pc.x - pd.x, cdy = pc.y - pd.y;
  const inCircle = (adx * adx + ady * ady) * (bdx * cdy - cdx * bdy) + (bdx * bdx + bdy * bdy) * (cdx * ady - adx * cdy)
    + (cdx * cdx + cdy * cdy) * (adx * bdy - bdx * ady);
  return inCircle > scale * scale * 1e-9;
}

// NEW: Lawson edge flips turn the corner fans and slivers left by ear clipping and
// longest-edge splitting into a Delaunay mesh of the same vertices. Cloth on long
// thin fans is stiff along the fan and slack across it, which shows as fold lines
// radiating from pattern corners. Only interior edges flip; boundary edges,
// stations and the triangle count are unchanged. `at` returns canonical
// (counter-clockwise, reflection-normalised) coordinates, so mirrored pieces
// make identical decisions.
function flipToDelaunay(triangles: number[], at: (index: number) => Point2D): number[] {
  const result = triangles.slice();
  for (let pass = 0; pass < 256; pass++) {
    const owners = new Map<string, number[]>();
    for (let i = 0; i < result.length; i += 3) for (let side = 0; side < 3; side++) {
      const key = edgeKey(result[i + side], result[i + (side + 1) % 3]), list = owners.get(key);
      if (list) list.push(i); else owners.set(key, [i]);
    }
    const changed = new Set<number>();
    for (let i = 0; i < result.length; i += 3) {
      if (changed.has(i)) continue;
      for (let side = 0; side < 3; side++) {
        const a = result[i + side], b = result[i + (side + 1) % 3], c = result[i + (side + 2) % 3];
        const list = owners.get(edgeKey(a, b));
        if (!list || list.length !== 2) continue;
        const j = list[0] === i ? list[1] : list[0];
        if (changed.has(j)) continue;
        let d = -1;
        for (let k = 0; k < 3; k++) if (result[j + k] !== a && result[j + k] !== b) d = result[j + k];
        if (!shouldFlip(at(a), at(b), at(c), at(d))) continue;
        result[i] = c; result[i + 1] = a; result[i + 2] = d;
        result[j] = d; result[j + 1] = b; result[j + 2] = c;
        changed.add(i); changed.add(j);
        break;
      }
    }
    if (changed.size === 0) break;
  }
  return result;
}

export function triangulateBoundaryCloth(source: Point2D[], requestedStepMm: number, holeSources: Point2D[][] = []): BoundaryClothMesh {
  // NEW: only coincident float32 stations are merged. Every distinct boundary
  // station, including collinear sewing samples and dart tips, becomes a used
  // vertex in the resulting mesh. Editable pattern coordinates are untouched.
  // NEW (holes): the outline and each hole are separate closed loops; holes stay open in the cloth.
  const dedupe = (input: Point2D[]): Point2D[] => {
    const loop: Point2D[] = [];
    for (const point of input) {
      const previous = loop[loop.length - 1];
      const current32 = materialPoint(point), previous32 = previous ? materialPoint(previous) : null;
      if (!previous32 || current32.x !== previous32.x || current32.y !== previous32.y) loop.push({ ...point });
    }
    if (loop.length > 1) {
      const first = materialPoint(loop[0]), last = materialPoint(loop[loop.length - 1]);
      if (first.x === last.x && first.y === last.y) loop.pop();
    }
    return loop;
  };
  const outlineLoop = dedupe(source);
  if (outlineLoop.length < 3) throw new Error('A cloth outline needs at least three distinct corners.');
  const holeLoops = holeSources.map(dedupe);
  if (holeLoops.some((hole) => hole.length < 3)) throw new Error('A hole in the cloth needs at least three distinct corners.');
  const xs = outlineLoop.map((p) => p.x), ys = outlineLoop.map((p) => p.y);
  const width = Math.max(...xs) - Math.min(...xs), height = Math.max(...ys) - Math.min(...ys);
  const target = Math.max(12, requestedStepMm, width / 160, height / 160, Math.sqrt(width * height / 7000));
  const maximumEdgeSq = (target * 1.7) ** 2;
  // NEW: outline edges longer than the interior spacing allows are divided evenly
  // into boundary stations. Sewn edges are already sampled below this length on
  // both sides (synchronizeSewingOutlines), so a seam never gains an unmatched particle.
  const pts2D: Point2D[] = [];
  const loops: Array<{ start: number; count: number }> = [];
  for (const outline of [outlineLoop, ...holeLoops]) {
    const start = pts2D.length;
    for (let index = 0; index < outline.length; index++) {
      const a = outline[index], b = outline[(index + 1) % outline.length];
      pts2D.push(a);
      const lengthSq = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      if (lengthSq <= maximumEdgeSq) continue;
      const parts = Math.ceil(Math.sqrt(lengthSq) / target);
      for (let part = 1; part < parts; part++) pts2D.push({ x: a.x + (b.x - a.x) * part / parts, y: a.y + (b.y - a.y) * part / parts });
    }
    loops.push({ start, count: pts2D.length - start });
  }
  if (pts2D.length > 20000) throw new Error('This outline requires too many cloth vertices. Simplify very small features or use a coarser preview.');
  const originalCount = pts2D.length;
  const loopIndex = new Int32Array(originalCount);
  loops.forEach((loop, number) => loopIndex.fill(number, loop.start, loop.start + loop.count));
  const step = (index: number, by: number) => { const loop = loops[loopIndex[index]]; return loop.start + ((index - loop.start + by) % loop.count + loop.count) % loop.count; };
  const area = pts2D.slice(0, loops[0].count).reduce((sum, p, index, outline) => {
    const next = outline[(index + 1) % outline.length];
    return sum + p.x * next.y - next.x * p.y;
  }, 0);
  const winding = area < 0 ? -1 : 1;
  const centerX = (Math.min(...xs) + Math.max(...xs)) / 2;
  const quantize = (value: number) => Math.round(value * 1e7) / 1e7;
  // Reflected copies share identical combinatorial decisions and vertex order.
  const canonical = pts2D.map((p) => materialPoint({ x: quantize(area < 0 ? 2 * centerX - p.x : p.x), y: quantize(p.y) }));
  const magnitude = Math.max(0.1, ...canonical.flatMap((p) => [Math.abs(p.x), Math.abs(p.y)]));
  const collinearDistance = magnitude * 3e-7;

  // NEW: Earcut sees the polygon's geometric corners, not hundreds of nearly
  // collinear sewing stations. Feeding those stations directly to Earcut can
  // create a thin reversed ear and later a midpoint on an existing vertex.
  // Removed stations are explicitly reinserted below; none are abandoned.
  const loopCorners = loops.map((loop) => {
    let corners = Array.from({ length: loop.count }, (_, index) => loop.start + index);
    for (let pass = 0; pass < loop.count && corners.length > 3; pass++) {
      let removed = false;
      const next: number[] = [];
      for (let at = 0; at < corners.length; at++) {
        const a = canonical[corners[(at + corners.length - 1) % corners.length]];
        const b = canonical[corners[at]], c = canonical[corners[(at + 1) % corners.length]];
        const dx = c.x - a.x, dy = c.y - a.y, length = Math.hypot(dx, dy);
        const fraction = length > 0 ? ((b.x - a.x) * dx + (b.y - a.y) * dy) / (length * length) : -1;
        if (corners.length - next.length > 3 && length > 0 && fraction > 0 && fraction < 1
          && Math.abs(cross2(a, b, c)) <= collinearDistance * length) {
          removed = true;
        } else next.push(corners[at]);
      }
      if (!removed || next.length < 3) break;
      corners = next;
    }
    return corners;
  });
  const cornerList = loopCorners.flat();
  const toVector = (index: number) => new THREE.Vector2(canonical[index].x, canonical[index].y);
  const seed = THREE.ShapeUtils.triangulateShape(loopCorners[0].map(toVector), loopCorners.slice(1).map((corners) => corners.map(toVector)))
    .flat().map((index) => cornerList[index]);
  if (seed.length < 3) throw new Error('This outline could not be triangulated into cloth.');
  const seedVertices = new Set(seed), seedEdges = new Map<string, { a: number; b: number; count: number }>();
  for (let at = 0; at < seed.length; at += 3) {
    for (let side = 0; side < 3; side++) {
      const a = seed[at + side], b = seed[at + (side + 1) % 3], key = edgeKey(a, b), previous = seedEdges.get(key);
      if (previous) previous.count++; else seedEdges.set(key, { a, b, count: 1 });
    }
  }
  const boundaryPaths = new Map<string, number[]>();
  for (const edge of seedEdges.values()) if (edge.count === 1) {
    if (loopIndex[edge.a] !== loopIndex[edge.b]) throw new Error('The cloth outline crosses itself or has an invalid boundary.');
    const walk = (direction: number): number[] | null => {
      const path = [edge.a];
      for (let count = 0, index = edge.a; count < loops[loopIndex[edge.a]].count; count++) {
        index = step(index, direction);
        if (index === edge.b) return [...path, index];
        if (seedVertices.has(index)) return null;
        path.push(index);
      }
      return null;
    };
    const path = walk(1) ?? walk(-1);
    if (!path) throw new Error('The cloth outline crosses itself or has an invalid boundary.');
    boundaryPaths.set(`${edge.a}:${edge.b}`, path);
    boundaryPaths.set(`${edge.b}:${edge.a}`, [...path].reverse());
  }
  let triangles: number[] = [];
  for (let at = 0; at < seed.length; at += 3) {
    const face = seed.slice(at, at + 3), ring: number[] = [];
    for (let side = 0; side < 3; side++) {
      const a = face[side], b = face[(side + 1) % 3];
      const path = boundaryPaths.get(`${a}:${b}`);
      ring.push(...(path ? path.slice(0, -1) : [a]));
    }
    if (ring.length === 3) { triangles.push(...face); continue; }
    // One interior point connects all stations on all sides without retriangulating
    // a collinear ring or producing a T-junction along an adjacent seed triangle.
    const middle = pts2D.length;
    pts2D.push({ x: face.reduce((sum, index) => sum + pts2D[index].x, 0) / 3,
      y: face.reduce((sum, index) => sum + pts2D[index].y, 0) / 3 });
    for (let side = 0; side < ring.length; side++) triangles.push(ring[side], ring[(side + 1) % ring.length], middle);
  }
  const canonicalAt = (index: number) => materialPoint({ x: quantize(area < 0 ? 2 * centerX - pts2D[index].x : pts2D[index].x), y: quantize(pts2D[index].y) });
  triangles = flipToDelaunay(triangles, canonicalAt);

  // NEW: interior particles come from a regular triangular lattice instead of
  // repeated longest-edge bisection. Bisecting the long, thin ear-clipped triangles
  // packed midpoints into lines, with edges under 1 mm and needle triangles that
  // crumple and pull the cloth out of shape in motion. Lattice points keep half a
  // spacing clear of the outline and of the fan centres above; each is inserted with
  // local Delaunay flips, then a few smoothing sweeps even out the band along the
  // outline. Outline stations never move. Everything is decided in canonical
  // coordinates, so mirrored pieces still get mirrored meshes.
  const canonicalMm = (point: Point2D): Point2D => ({ x: quantize(area < 0 ? 2 * centerX - point.x : point.x), y: quantize(point.y) });
  const fromCanonical = (point: Point2D): Point2D => ({ x: area < 0 ? 2 * centerX - point.x : point.x, y: point.y });
  const positions = pts2D.map(canonicalMm), outline32 = positions.slice(0, originalCount);
  // 0.85 keeps the particle count close to the former bisection mesh at each quality.
  const spacing = target * 0.85, clearanceSq = (spacing * 0.5) ** 2, rowStep = spacing * Math.sqrt(3) / 2;
  const outlineYs = outline32.slice(0, loops[0].count).map((p) => p.y), outlineXs = outline32.slice(0, loops[0].count).map((p) => p.x);
  const minY = Math.min(...outlineYs), maxY = Math.max(...outlineYs), minX = Math.min(...outlineXs), maxX = Math.max(...outlineXs);
  // Rows and columns are symmetric about the outline's centre, so a symmetric
  // panel gets a symmetric lattice.
  const centerY = (minY + maxY) / 2;
  const distanceSq = (p: Point2D, a: Point2D, b: Point2D) => {
    const dx = b.x - a.x, dy = b.y - a.y, lengthSq = dx * dx + dy * dy;
    const t = lengthSq > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq)) : 0;
    return (p.x - a.x - t * dx) ** 2 + (p.y - a.y - t * dy) ** 2;
  };
  const lattice: Point2D[] = [];
  for (let row = Math.ceil((minY - centerY) / rowStep); centerY + row * rowStep <= maxY; row++) {
    const y = quantize(centerY + row * rowStep), offset = Math.abs(row) % 2 ? 0.5 : 0;
    // Only outline segments near this row can reject or enclose its points.
    const near = outline32.flatMap((a, index) => {
      const b = outline32[step(index, 1)];
      return Math.min(a.y, b.y) - spacing <= y && Math.max(a.y, b.y) + spacing >= y ? [[a, b]] : [];
    });
    for (let column = Math.ceil((minX - centerX) / spacing - offset); centerX + (column + offset) * spacing <= maxX; column++) {
      const p = { x: quantize(centerX + (column + offset) * spacing), y };
      let inside = false, clear = true;
      for (const [a, b] of near) {
        if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
        if (distanceSq(p, a, b) < clearanceSq) { clear = false; break; }
      }
      for (let index = originalCount; clear && index < positions.length; index++) {
        if ((positions[index].x - p.x) ** 2 + (positions[index].y - p.y) ** 2 < clearanceSq) clear = false;
      }
      if (inside && clear) lattice.push(p);
    }
  }
  if (pts2D.length + lattice.length > 20000) throw new Error('This outline requires too many cloth vertices. Simplify very small features or use a coarser preview.');
  const owners = new Map<string, number[]>();
  const link = (t: number) => {
    for (let side = 0; side < 3; side++) {
      const key = edgeKey(triangles[t * 3 + side], triangles[t * 3 + (side + 1) % 3]), list = owners.get(key);
      if (list) list.push(t); else owners.set(key, [t]);
    }
  };
  const unlink = (t: number) => {
    for (let side = 0; side < 3; side++) {
      const list = owners.get(edgeKey(triangles[t * 3 + side], triangles[t * 3 + (side + 1) % 3]));
      if (list) list.splice(list.indexOf(t), 1);
    }
  };
  const write = (t: number, a: number, b: number, c: number) => { triangles[t * 3] = a; triangles[t * 3 + 1] = b; triangles[t * 3 + 2] = c; };
  for (let t = 0; t < triangles.length / 3; t++) link(t);
  for (const p of lattice) {
    // The containing triangle is the one whose nearest edge is farthest away.
    let best = -1, bestClearance = -Infinity;
    for (let t = 0; t < triangles.length / 3; t++) {
      const a = positions[triangles[t * 3]], b = positions[triangles[t * 3 + 1]], c = positions[triangles[t * 3 + 2]];
      if (p.x < Math.min(a.x, b.x, c.x) || p.x > Math.max(a.x, b.x, c.x) || p.y < Math.min(a.y, b.y, c.y) || p.y > Math.max(a.y, b.y, c.y)) continue;
      const edgeClearance = Math.min(cross2(a, b, p) / Math.hypot(b.x - a.x, b.y - a.y), cross2(b, c, p) / Math.hypot(c.x - b.x, c.y - b.y),
        cross2(c, a, p) / Math.hypot(a.x - c.x, a.y - c.y));
      if (edgeClearance > bestClearance) { bestClearance = edgeClearance; best = t; }
    }
    if (best < 0) continue;
    const v = pts2D.length, corners = [triangles[best * 3], triangles[best * 3 + 1], triangles[best * 3 + 2]];
    // Every triangle on the stack has the new point last; its first edge is checked.
    const stack: number[] = [];
    if (bestClearance >= spacing * 1e-3) {
      const [a, b, c] = corners;
      pts2D.push(fromCanonical(p)); positions.push(p);
      unlink(best); write(best, a, b, v); link(best);
      const second = triangles.length / 3;
      triangles.push(b, c, v, c, a, v); link(second); link(second + 1);
      stack.push(best, second, second + 1);
    } else {
      // A point on an interior edge (symmetric outlines produce these) is placed
      // exactly on it and splits both triangles beside it, so the lattice keeps no holes.
      let side = 0;
      for (let k = 1; k < 3; k++) {
        const distance = (k: number) => {
          const a = positions[corners[k]], b = positions[corners[(k + 1) % 3]];
          return cross2(a, b, p) / Math.hypot(b.x - a.x, b.y - a.y);
        };
        if (distance(k) < distance(side)) side = k;
      }
      const u0 = corners[side], u1 = corners[(side + 1) % 3], w = corners[(side + 2) % 3], list = owners.get(edgeKey(u0, u1));
      if (!list || list.length !== 2) continue;
      const other = list[0] === best ? list[1] : list[0];
      let d = -1;
      for (let k = 0; k < 3; k++) if (triangles[other * 3 + k] !== u0 && triangles[other * 3 + k] !== u1) d = triangles[other * 3 + k];
      const a = positions[u0], b = positions[u1];
      const along = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / ((b.x - a.x) ** 2 + (b.y - a.y) ** 2);
      const onEdge = { x: quantize(a.x + along * (b.x - a.x)), y: quantize(a.y + along * (b.y - a.y)) };
      pts2D.push(fromCanonical(onEdge)); positions.push(onEdge);
      unlink(best); unlink(other);
      write(best, w, u0, v); write(other, u1, w, v);
      link(best); link(other);
      const third = triangles.length / 3;
      triangles.push(d, u1, v, u0, d, v); link(third); link(third + 1);
      stack.push(best, other, third, third + 1);
    }
    while (stack.length) {
      const t = stack.pop()!, u0 = triangles[t * 3], u1 = triangles[t * 3 + 1];
      const list = owners.get(edgeKey(u0, u1));
      if (!list || list.length !== 2) continue;
      const other = list[0] === t ? list[1] : list[0];
      let d = -1;
      for (let k = 0; k < 3; k++) if (triangles[other * 3 + k] !== u0 && triangles[other * 3 + k] !== u1) d = triangles[other * 3 + k];
      if (!shouldFlip(canonicalAt(u0), canonicalAt(u1), canonicalAt(v), canonicalAt(d))) continue;
      unlink(t); unlink(other);
      write(t, u0, d, v); write(other, d, u1, v);
      link(t); link(other);
      stack.push(t, other);
    }
  }
  const shape = (a: Point2D, b: Point2D, c: Point2D) => {
    const squares = (b.x - a.x) ** 2 + (b.y - a.y) ** 2 + (c.x - b.x) ** 2 + (c.y - b.y) ** 2 + (a.x - c.x) ** 2 + (a.y - c.y) ** 2;
    return squares > 0 ? 2 * Math.sqrt(3) * cross2(a, b, c) / squares : -1;
  };
  // Smoothing moves every free particle halfway to the area-weighted centroid of
  // its surrounding triangles, all at once, so the result does not depend on vertex
  // order and symmetric panels stay symmetric. A move is dropped when it would make
  // the worst triangle around it worse, alone or together with its neighbours' moves.
  for (let sweep = 0; sweep < 10; sweep++) {
    const around: number[][] = Array.from({ length: pts2D.length }, () => []);
    for (let t = 0; t < triangles.length / 3; t++) for (let k = 0; k < 3; k++) around[triangles[t * 3 + k]].push(t);
    const quality = (t: number) => shape(positions[triangles[t * 3]], positions[triangles[t * 3 + 1]], positions[triangles[t * 3 + 2]]);
    const before = Array.from({ length: triangles.length / 3 }, (_, t) => quality(t));
    const worstBefore = (v: number) => Math.min(...around[v].map((t) => before[t]));
    const moves = new Map<number, { from: Point2D; to: Point2D }>();
    for (let v = originalCount; v < pts2D.length; v++) {
      let sumX = 0, sumY = 0, total = 0;
      for (const t of around[v]) {
        const a = positions[triangles[t * 3]], b = positions[triangles[t * 3 + 1]], c = positions[triangles[t * 3 + 2]], weight = cross2(a, b, c);
        sumX += weight * (a.x + b.x + c.x) / 3; sumY += weight * (a.y + b.y + c.y) / 3; total += weight;
      }
      if (!(total > 0)) continue;
      const from = positions[v], to = { x: quantize((from.x + sumX / total) / 2), y: quantize((from.y + sumY / total) / 2) };
      positions[v] = to;
      const worstAfter = Math.min(...around[v].map(quality));
      positions[v] = from;
      if (worstAfter >= worstBefore(v)) moves.set(v, { from, to });
    }
    for (const [v, move] of moves) positions[v] = move.to;
    for (let reverted = true; reverted;) {
      reverted = false;
      for (let t = 0; t < triangles.length / 3; t++) {
        const corners = [triangles[t * 3], triangles[t * 3 + 1], triangles[t * 3 + 2]].filter((v) => moves.has(v));
        if (!corners.length || quality(t) >= Math.min(before[t], ...corners.map(worstBefore))) continue;
        for (const v of corners) { positions[v] = moves.get(v)!.from; moves.delete(v); }
        reverted = true;
      }
    }
    if (!moves.size) break;
    for (const v of moves.keys()) pts2D[v] = fromCanonical(positions[v]);
    triangles = flipToDelaunay(triangles, canonicalAt);
  }

  // NEW: the exact float32 material metric is validated before any render,
  // sewing, mass or solver indices are constructed. It is exported directly to
  // NeDO, avoiding a second, incompatible float32 quantization through UVs.
  const materialPositions = new Float32Array(pts2D.length * 3);
  const unique = new Set<string>();
  for (let index = 0; index < pts2D.length; index++) {
    const point = materialPoint(pts2D[index]), key = `${point.x}:${point.y}`;
    if (unique.has(key)) throw new Error('The outline contains coincident cloth vertices at simulation precision. Simplify the smallest overlapping detail.');
    unique.add(key); materialPositions[index * 3] = point.x; materialPositions[index * 3 + 1] = point.y;
  }
  const used = new Set<number>(), counts = new Map<string, { a: number; b: number; count: number }>();
  for (let i = 0; i < triangles.length; i += 3) {
    const tri = triangles.slice(i, i + 3);
    const [a, b, c] = tri.map((index) => ({ x: materialPositions[index * 3], y: materialPositions[index * 3 + 1] }));
    if (cross2(a, b, c) * winding <= 2e-12) throw new Error('A cloth triangle collapses at simulation precision. Simplify the smallest outline detail.');
    for (let k = 0; k < 3; k++) {
      used.add(tri[k]);
      const a = tri[k], b = tri[(k + 1) % 3], key = edgeKey(a, b), existing = counts.get(key);
      if (existing) { existing.count++; if (existing.count > 2) throw new Error('The cloth mesh contains a non-manifold edge.'); }
      else counts.set(key, { a, b, count: 1 });
    }
  }
  if (used.size !== pts2D.length) throw new Error('A sewing boundary vertex was omitted from the cloth mesh.');
  const boundary = new Set<number>();
  for (const edge of counts.values()) if (edge.count === 1) { boundary.add(edge.a); boundary.add(edge.b); }
  for (let index = 0; index < originalCount; index++) if (!boundary.has(index)) throw new Error('A pattern station lost its cloth boundary.');
  return { pts2D, triangles, boundaryVertexIndices: [...boundary], materialPositions };
}

// NEW: both sides of a sewn boundary receive the same material-arc samples before
// meshing. This is essential: pairing only the smaller vertex count leaves the
// other side's unmatched particles free to bow away from a closed-looking seam.
export interface SewingOutline {
  stitch: Point2D[];
  /** NEW (holes): hole stitch loops; their edges follow the outline's in `stitchEdges`. */
  stitchHoles?: Point2D[][];
  stitchEdges: Array<{ a: Point2D; b: Point2D }>;
}
interface SewingBoundarySegment { a: Point2D; b: Point2D; length: number; start: number }
interface SewingBoundary { segments: SewingBoundarySegment[]; length: number }

function boundaryFromEdges(outline: SewingOutline, indices: number[]): SewingBoundary {
  let length = 0;
  const segments: SewingBoundarySegment[] = [];
  for (const index of indices) {
    const edge = outline.stitchEdges[index];
    if (!edge) continue;
    const edgeLength = Math.hypot(edge.b.x - edge.a.x, edge.b.y - edge.a.y);
    if (edgeLength > 0.000001) segments.push({ ...edge, length: edgeLength, start: length });
    length += edgeLength;
  }
  return { segments, length };
}
// NEW (sleeves): the sewn part of a chain, [start, end] as fractions of its length. The cut points are
// computed once from the full chain, so two links sharing a split put their stations at the same point.
function trimBoundary(boundary: SewingBoundary, span: [number, number] | undefined): SewingBoundary {
  if (!span || (span[0] <= 0 && span[1] >= 1)) return boundary;
  const from = Math.max(0, span[0]) * boundary.length, to = Math.min(1, span[1]) * boundary.length;
  const segments: SewingBoundarySegment[] = [];
  const at = (segment: SewingBoundarySegment, distance: number): Point2D => {
    const t = Math.max(0, Math.min(1, (distance - segment.start) / segment.length));
    return t <= 0 ? segment.a : t >= 1 ? segment.b : { x: segment.a.x + t * (segment.b.x - segment.a.x), y: segment.a.y + t * (segment.b.y - segment.a.y) };
  };
  for (const segment of boundary.segments) {
    const low = Math.max(from, segment.start), high = Math.min(to, segment.start + segment.length);
    if (high - low <= 1e-9) continue;
    const a = at(segment, low), b = at(segment, high);
    segments.push({ a, b, length: Math.hypot(b.x - a.x, b.y - a.y), start: low - from });
  }
  // Rebuild starts from the clipped lengths, so fractions stay consistent with the samples.
  let length = 0;
  for (const segment of segments) { segment.start = length; length += segment.length; }
  return { segments, length };
}
/** NEW (sleeves): a monotone map u → v between the two sides' span parameters (identity by default). */
export interface SewingParameterMap { knots: Array<[number, number]>; forward: (u: number) => number; inverse: (v: number) => number; identity: boolean }
/** NEW (sleeves): the station interval on the short side of a gathered ('fine') seam. */
// It is about the interior lattice spacing, so neither side is packed with stations far closer than the
// cloth around them (thin triangles); the long side keeps at least the ordinary seam density.
export const gatherStationMm = (gridStepMm: number) => Math.max(12, gridStepMm) * 0.85;
/**
 * NEW (12-09 follow-up): unsewn outline points closer than this are thinned to one (thinUnsewnOutline).
 * A boundary edge much shorter than the cloth round it makes a thin triangle (shape quality
 * 4√3·area/Σℓ² below 0.3 under about a sixth of the interior spacing); a fifth of the grid step
 * keeps clear of that at every quality. UPDATED (12-09, seam stations restored): seams no longer use it;
 * their stations are as before the follow-up (see synchronizeSewingLoops).
 */
export const unsewnSpacingMm = (gridStepMm: number) => Math.max(2, 0.2 * gridStepMm);
const IDENTITY_MAP: SewingParameterMap = { knots: [[0, 0], [1, 1]], forward: (u) => u, inverse: (v) => v, identity: true };
export interface SewingConnection {
  fromPiece: number; toPiece: number; fromEdges: number[]; toEdges: number[]; reverse: boolean;
  fromSpan?: [number, number]; toSpan?: [number, number]; map?: SewingParameterMap;
  /** NEW (sleeves): station interval in mm on the short side of a gathered seam; absent = the normal interval. */
  stationMm?: number;
}
function onSegment(point: Point2D, a: Point2D, b: Point2D): number | null {
  const dx = b.x - a.x, dy = b.y - a.y, squared = dx * dx + dy * dy;
  if (squared < 1e-14) return null;
  const fraction = ((point.x - a.x) * dx + (point.y - a.y) * dy) / squared;
  if (fraction < -1e-8 || fraction > 1 + 1e-8) return null;
  const t = Math.max(0, Math.min(1, fraction));
  return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy) < 0.00001 ? t : null;
}
function boundaryFractions(boundary: SewingBoundary, polygon: Point2D[]): number[] {
  const values: number[] = [0, 1];
  for (const segment of boundary.segments) {
    values.push(segment.start / boundary.length, (segment.start + segment.length) / boundary.length);
    for (const point of polygon) {
      const t = onSegment(point, segment.a, segment.b);
      if (t !== null) values.push((segment.start + t * segment.length) / boundary.length);
    }
  }
  return values;
}
function boundarySamples(boundary: SewingBoundary, fractions: number[]): Point2D[] {
  const samples: Point2D[] = [];
  for (const fraction of fractions) {
    const distance = Math.max(0, Math.min(1, fraction)) * boundary.length;
    for (const segment of boundary.segments) {
      if (distance < segment.start - 0.00001 || distance > segment.start + segment.length + 0.00001) continue;
      const t = Math.max(0, Math.min(1, (distance - segment.start) / segment.length));
      samples.push({ x: segment.a.x + t * (segment.b.x - segment.a.x), y: segment.a.y + t * (segment.b.y - segment.a.y) });
    }
  }
  return samples;
}
function insertBoundarySamples(polygon: Point2D[], samples: Point2D[]): Point2D[] {
  const output: Point2D[] = [];
  for (let index = 0; index < polygon.length; index++) {
    const a = polygon[index], b = polygon[(index + 1) % polygon.length];
    output.push(a);
    const interior = samples.flatMap((point) => {
      if (Math.hypot(point.x - a.x, point.y - a.y) < 0.00001 || Math.hypot(point.x - b.x, point.y - b.y) < 0.00001) return [];
      const t = onSegment(point, a, b);
      return t !== null ? [{ point, t }] : [];
    }).sort((one, two) => one.t - two.t);
    for (const item of interior) {
      const previous = output[output.length - 1];
      if (Math.hypot(item.point.x - previous.x, item.point.y - previous.y) > 0.00001) output.push(item.point);
    }
  }
  if (output.length > 20000) throw new Error('These sewing connections require too many boundary samples. Simplify the pattern or remove overlapping sewing links.');
  return output;
}

/** A corner of the outline turns more than this; thinning never removes one. */
const THIN_CORNER_DEGREES = 25;
/**
 * NEW (12-09 follow-up): the simulation outline of one piece, with points on stretches no seam uses (a
 * neckline, a hem, an open armhole) thinned where they lie closer together than `minimumMm` on a
 * smooth curve. A pattern's curves are often drawn every 3–4 mm; against cloth spaced 30 mm (preview)
 * each such point made a triangle of shape 0.14. Points on a sewn edge and corners always stay, so
 * seams and their stations are unchanged; a removed point moves the outline by its sagitta only
 * (under 0.1 mm on a 100 mm radius at preview). Holes are left as they are.
 */
export function thinUnsewnOutline(points: Point2D[], sewnEdges: Array<{ a: Point2D; b: Point2D }>, minimumMm: number): Point2D[] {
  const n = points.length;
  if (n <= 4 || !(minimumMm > 0)) return points;
  const distance = (a: Point2D, b: Point2D) => Math.hypot(b.x - a.x, b.y - a.y);
  const sewn = points.map((point) => sewnEdges.some(({ a, b }) => {
    const dx = b.x - a.x, dy = b.y - a.y, squared = dx * dx + dy * dy;
    if (squared < 1e-12) return distance(point, a) < 1e-4;
    const t = Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / squared));
    return Math.hypot(point.x - a.x - t * dx, point.y - a.y - t * dy) < 1e-4;
  }));
  const corner = (index: number) => {
    const a = points[(index + n - 1) % n], b = points[index], c = points[(index + 1) % n];
    const u = { x: b.x - a.x, y: b.y - a.y }, v = { x: c.x - b.x, y: c.y - b.y }, lengths = Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y);
    return lengths <= 1e-12 || Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / lengths))) * 180 / Math.PI > THIN_CORNER_DEGREES;
  };
  const fixed = points.map((_, index) => sewn[index] || corner(index));
  const start = Math.max(0, fixed.indexOf(true));
  const kept = [start];
  for (let step = 1; step < n; step++) {
    const index = (start + step) % n, last = kept[kept.length - 1];
    if (fixed[index]) {
      // A free point kept just before a fixed one, too close to it, goes instead.
      if (kept.length > 1 && !fixed[last] && distance(points[last], points[index]) < minimumMm) kept.pop();
      kept.push(index);
    } else if (distance(points[last], points[index]) >= minimumMm) kept.push(index);
  }
  const last = kept[kept.length - 1];
  if (kept.length > 3 && !fixed[last] && distance(points[last], points[start]) < minimumMm) kept.pop();
  if (kept.length < 3 || kept.length === n) return points;
  return kept.sort((a, b) => a - b).map((index) => points[index]);
}

/** NEW: preserve all original cut/stitch coordinates and edge IDs; only the
 * simulation polygons gain collinear material samples. A dart-mouth gap is not
 * included in arc length, and its two physical mouths share one sewing station.
 * Returns each piece's sampled outline; synchronizeSewingLoops also returns its holes. */
export function synchronizeSewingOutlines(
  outlines: SewingOutline[],
  connections: SewingConnection[],
  gridStepMm: number
): Point2D[][] {
  return synchronizeSewingLoops(outlines, connections, gridStepMm).map((loops) => loops[0]);
}

/** NEW (holes): as synchronizeSewingOutlines, per piece its loops: the outline first, then each hole. */
export function synchronizeSewingLoops(
  outlines: SewingOutline[],
  connections: SewingConnection[],
  gridStepMm: number
): Point2D[][][] {
  // NEW (12-09 follow-up): stretches of an outline that no connection sews lose points much closer together
  // than the cloth round them (thinUnsewnOutline); sewn edges and corners are untouched.
  const sewnSegments = outlines.map((outline, piece) => connections.flatMap((connection) => [
    ...(connection.fromPiece === piece ? connection.fromEdges : []), ...(connection.toPiece === piece ? connection.toEdges : []),
  ].flatMap((edge) => outline.stitchEdges[edge] ? [outline.stitchEdges[edge]] : [])));
  const pieceLoops = outlines.map((outline, piece) => [thinUnsewnOutline(outline.stitch, sewnSegments[piece], unsewnSpacingMm(gridStepMm)), ...(outline.stitchHoles ?? [])]
    .map((loop) => loop.map((point) => ({ ...point }))));
  const vertexTotal = () => pieceLoops.reduce((sum, loops) => sum + loops.reduce((count, loop) => count + loop.length, 0), 0);
  // A sample lies on exactly one loop's edge; inserting into every loop of the piece places it there.
  const insertIntoPiece = (piece: number, samples: Point2D[]) => {
    let added = 0;
    pieceLoops[piece] = pieceLoops[piece].map((loop) => { const next = insertBoundarySamples(loop, samples); added += next.length - loop.length; return next; });
    return added;
  };
  if (vertexTotal() > 60000) throw new Error('These pieces exceed the 60,000-vertex preview budget. Import fewer pieces or simplify the outlines.');
  const links = connections.map((connection) => ({ ...connection,
    from: trimBoundary(boundaryFromEdges(outlines[connection.fromPiece], connection.fromEdges), connection.fromSpan),
    to: trimBoundary(boundaryFromEdges(outlines[connection.toPiece], connection.toEdges), connection.toSpan),
    map: connection.map ?? IDENTITY_MAP,
  })).filter((link) => link.from.length > 0.000001 && link.to.length > 0.000001);
  for (let pass = 0; pass < 16; pass++) {
    let added = 0;
    for (const link of links) {
      // A regular interval shorter than the interior subdivision threshold means
      // later triangulation never creates unmatched boundary midpoints.
      const ordinary = Math.ceil(Math.max(link.from.length, link.to.length) / Math.max(12, gridStepMm * 1.6));
      // NEW (sleeves): a gathered (fine) seam sets the short side's interval instead.
      const count = Math.max(1, ordinary, link.stationMm ? Math.ceil(Math.min(link.from.length, link.to.length) / link.stationMm) : 0);
      if (count > 20000) throw new Error('This sewing boundary exceeds the 20,000-sample preview budget. Simplify the outline or split it into fewer useful sewing edges.');
      const key = (t: number) => Math.round(Math.max(0, Math.min(1, t)) * 1e10);
      // NEW (sleeves): stations live on the from-side's parameter u; the to-side's are mapped back
      // through the match points. Each match is a station on both sides, so ease stays between them.
      const { map } = link;
      const fromStations = new Set(boundaryFractions(link.from, pieceLoops[link.fromPiece].flat()).map(key));
      const toStations = new Set(boundaryFractions(link.to, pieceLoops[link.toPiece].flat()).map((t) => key(map.inverse(link.reverse ? 1 - t : t))));
      if (!map.identity) for (const [u] of map.knots) { fromStations.add(key(u)); toStations.add(key(u)); }
      let stations = [...new Set([...fromStations, ...toStations])].sort((a, b) => a - b), dropped: number[] = [];
      // NEW (sleeves): on a gathered seam the long side's own outline points would crowd the short side
      // (at 2:1, a 10 mm curve step becomes 5 mm there). Those closer than half the short side's interval
      // to a kept station stay unsewn points between stitches; the ends, matches and the short side's own
      // points always stay.
      if (link.stationMm) {
        const short = link.from.length <= link.to.length ? fromStations : toStations;
        const forced = new Set([key(0), key(1), ...short, ...(map.identity ? [] : map.knots.map(([u]) => key(u)))]);
        const gap = 0.5 * link.stationMm / Math.max(1e-9, Math.min(link.from.length, link.to.length)) * 1e10;
        const kept: number[] = [];
        dropped = [];
        for (let at = 0; at < stations.length; at++) {
          const value = stations[at];
          if (forced.has(value)) { kept.push(value); continue; }
          const nextForced = stations.slice(at + 1).find((item) => forced.has(item));
          if ((!kept.length || value - kept[kept.length - 1] >= gap) && (nextForced === undefined || nextForced - value >= gap)) kept.push(value);
          else dropped.push(value / 1e10);
        }
        stations = kept;
      }
      // NEW: a station that only one side has, within 2 mm of a station that only
      // the other side has, is sewn to it instead of being copied across. Copying
      // put two particles a fraction of a millimetre apart on both pieces, and the
      // needle triangles between them crumpled the seam in motion.
      // UPDATED (12-09, seam stations restored): the follow-up of the same day paired stations up to a
      // fifth of the grid step apart and thinned stations closer than that; on the sample project it took
      // the sleeve cap's seam from 76 stitches to 61 and its stitches slid up to 17 mm along the
      // armhole, a drag line across the bodice. Every station is sewn again, as before.
      const near = 2e10 / Math.max(link.from.length, link.to.length);
      const only = (value: number, side: Set<number>, other: Set<number>) => side.has(value) && !other.has(value);
      const pairs: Array<[number, number]> = [];
      for (let at = 0; at < stations.length; at++) {
        const value = stations[at], next = stations[at + 1];
        if (next !== undefined && next - value < near && ((only(value, fromStations, toStations) && only(next, toStations, fromStations))
          || (only(value, toStations, fromStations) && only(next, fromStations, toStations)))) {
          pairs.push(fromStations.has(value) ? [value / 1e10, next / 1e10] : [next / 1e10, value / 1e10]);
          at++;
        } else pairs.push([value / 1e10, value / 1e10]);
      }
      // NEW: the regular samples divide each gap between stations evenly. A fixed
      // grid of samples could land a fraction of a millimetre from a station and
      // leave a needle triangle on the seam; every gap still stays below the interval.
      const fromCommon: number[] = [], toCommon: number[] = [];
      for (let at = 0; at < pairs.length; at++) {
        const [from, toU] = pairs[at], [nextFrom, nextToU] = pairs[at + 1] ?? pairs[at];
        // The to-side in its own (mapped) parameter; with no matches this is the same number.
        const to = map.forward(toU), nextTo = map.forward(nextToU);
        fromCommon.push(from); toCommon.push(to);
        const parts = Math.ceil(Math.max(nextFrom - from, nextTo - to) * count - 1e-9);
        for (let part = 1; part < parts; part++) {
          fromCommon.push(from + (nextFrom - from) * part / parts); toCommon.push(to + (nextTo - to) * part / parts);
        }
      }
      // NEW (sleeves): a regular sample that lands near an unsewn long-side point takes that point's place
      // on the long side, so the two never make a needle triangle there.
      if (dropped.length) {
        const longFrom = link.from.length > link.to.length, tolerance = 0.35 * link.stationMm! / Math.max(1e-9, Math.min(link.from.length, link.to.length));
        const side = longFrom ? fromCommon : toCommon, targets = dropped.map((u) => longFrom ? u : map.forward(u));
        for (const target of targets) {
          let best = -1, distance = tolerance;
          for (let index = 0; index < side.length; index++) if (Math.abs(side[index] - target) < distance) { distance = Math.abs(side[index] - target); best = index; }
          if (best >= 0 && (best === 0 || side[best - 1] < target) && (best === side.length - 1 || side[best + 1] > target)) side[best] = target;
        }
      }
      if (fromCommon.length > 20000) throw new Error('These sewing connections exceed the 20,000-sample boundary budget. Simplify the outline or remove overlapping links.');
      const fromSamples = boundarySamples(link.from, fromCommon), toSamples = boundarySamples(link.to, toCommon.map((t) => link.reverse ? 1 - t : t));
      added += insertIntoPiece(link.fromPiece, fromSamples);
      added += insertIntoPiece(link.toPiece, toSamples);
      if (vertexTotal() > 60000) throw new Error('These sewing connections exceed the 60,000-vertex preview budget. Import fewer pieces or simplify the outlines.');
    }
    if (!added) return pieceLoops;
  }
  throw new Error('Overlapping sewing connections could not share a stable boundary sampling. Remove conflicting overlapping edge links.');
}
