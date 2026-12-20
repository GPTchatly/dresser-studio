// ONLINE: a one-to-one port of backend/validation.py's initial_preflight, the check that a
// starting arrangement has no cloth through cloth, through the body or the floor, and no panel inside the body.
// It runs when a session opens, after validateScene and before anything is allocated on the GPU, and refuses
// with the same messages and report. Shared or sewn boundary contact is allowed; positive-area overlap never is.
// A pair budget makes it fail explicitly, never succeed incompletely. It checks t = 0 only, on the float32
// coordinates the GPU receives, with floating-point predicates and the reported tolerance.
//
// One difference from Python: when a cloth panel votes inside more than one closed body surface, Python reports
// the first of a set of integers in CPython's hash order; this port reports the lowest. Only the report's
// bodyComponent number can differ, and only for a panel inside two closed surfaces at once.
import { pyMax, pyMin, pyRepr, pySum } from './python';
import { SceneValidationError, faces, float32, points, vec, type ValidScene, type Vec3 } from './validation';

export const MAX_PREFLIGHT_PAIRS = 1_000_000;

export type PreflightReport = Record<string, unknown> & { ok: boolean };

/** A starting mesh violates the collision-free start NeDO needs. */
export class InitialIntersectionError extends SceneValidationError {
  readonly report: PreflightReport;
  constructor(message: string, report: PreflightReport) { super(message); this.name = 'InitialIntersectionError'; this.report = report; }
}

const { sub, dot, cross, length } = vec;
type Box = readonly [number, number, number, number, number, number];
interface Triangle { ids: readonly [number, number, number]; points: readonly [Vec3, Vec3, Vec3]; box: Box; normal: Vec3 }
interface BvhNode { box: Box; ids: readonly number[]; left: BvhNode | null; right: BvhNode | null }

const lerp = (a: Vec3, b: Vec3, fraction: number): Vec3 => [a[0] + fraction * (b[0] - a[0]), a[1] + fraction * (b[1] - a[1]), a[2] + fraction * (b[2] - a[2])];
const same = (a: Vec3, b: Vec3): boolean => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const contains = (list: readonly Vec3[], point: Vec3): boolean => list.some((other) => same(other, point));
/** Python's max(range(3), key=...): the first axis with the largest key. */
const argmax3 = (key: (axis: number) => number): number => { let best = 0; for (let axis = 1; axis < 3; axis++) if (key(axis) > key(best)) best = axis; return best; };
/** Python's ordering of (float, (x, y, z)) tuples. */
function compareKeyed(a: readonly [number, Vec3], b: readonly [number, Vec3]): number {
  if (a[0] !== b[0]) return a[0] < b[0] ? -1 : 1;
  for (let axis = 0; axis < 3; axis++) if (a[1][axis] !== b[1][axis]) return a[1][axis] < b[1][axis] ? -1 : 1;
  return 0;
}

function triangles(corners: readonly Vec3[], indexList: ReadonlyArray<readonly [number, number, number]>): Triangle[] {
  return indexList.map((ids) => {
    const p: [Vec3, Vec3, Vec3] = [corners[ids[0]], corners[ids[1]], corners[ids[2]]];
    const normal = cross(sub(p[1], p[0]), sub(p[2], p[0]));
    const size = length(normal);
    if (size <= 2e-12) throw new SceneValidationError('Initial preflight encountered a collapsed triangle. Reset the garment and check its scale.');
    const box: Box = [
      pyMin(pyMin(p[0][0], p[1][0]), p[2][0]), pyMin(pyMin(p[0][1], p[1][1]), p[2][1]), pyMin(pyMin(p[0][2], p[1][2]), p[2][2]),
      pyMax(pyMax(p[0][0], p[1][0]), p[2][0]), pyMax(pyMax(p[0][1], p[1][1]), p[2][1]), pyMax(pyMax(p[0][2], p[1][2]), p[2][2]),
    ];
    return { ids, points: p, box, normal: [normal[0] / size, normal[1] / size, normal[2] / size] };
  });
}

function overlaps(a: Box, b: Box, epsilon: number): boolean {
  for (let axis = 0; axis < 3; axis++) if (!(a[axis] <= b[axis + 3] + epsilon && b[axis] <= a[axis + 3] + epsilon)) return false;
  return true;
}

function bvh(list: readonly Triangle[], ids?: number[]): BvhNode | null {
  ids ??= list.map((_, index) => index);
  if (!ids.length) return null;
  const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  // min()/max() over the ids, in order, as Python's builtins compare them.
  ids.forEach((index, at) => {
    const own = list[index].box;
    for (let axis = 0; axis < 3; axis++) {
      box[axis] = at === 0 ? own[axis] : pyMin(box[axis], own[axis]);
      box[axis + 3] = at === 0 ? own[axis + 3] : pyMax(box[axis + 3], own[axis + 3]);
    }
  });
  const nodeBox = box as unknown as Box;
  if (ids.length <= 8) return { box: nodeBox, ids, left: null, right: null };
  const axis = argmax3((coordinate) => nodeBox[coordinate + 3] - nodeBox[coordinate]);
  const centre = (index: number) => list[index].box[axis] + list[index].box[axis + 3];
  ids.sort((a, b) => centre(a) - centre(b));
  const middle = Math.floor(ids.length / 2);
  return { box: nodeBox, ids: [], left: bvh(list, ids.slice(0, middle)), right: bvh(list, ids.slice(middle)) };
}

function* candidates(tree: BvhNode | null, box: Box, list: readonly Triangle[], epsilon: number): Generator<number> {
  if (!tree) return;
  const stack = [tree];
  while (stack.length) {
    const node = stack.pop()!;
    if (!overlaps(node.box, box, epsilon)) continue;
    if (node.ids.length) {
      for (const index of node.ids) if (overlaps(list[index].box, box, epsilon)) yield index;
    } else {
      if (node.left) stack.push(node.left);
      if (node.right) stack.push(node.right);
    }
  }
}

function unique(list: readonly Vec3[], epsilon: number): Vec3[] {
  const output: Vec3[] = [];
  for (const point of list) if (!output.some((previous) => length(sub(point, previous)) <= epsilon)) output.push(point);
  return output;
}

function planeCut(triangle: Triangle, distances: readonly number[], epsilon: number): Vec3[] {
  const result = triangle.points.filter((_, index) => Math.abs(distances[index]) <= epsilon);
  for (const [start, end] of [[0, 1], [1, 2], [2, 0]]) {
    const first = distances[start], second = distances[end];
    if ((first < -epsilon && second > epsilon) || (first > epsilon && second < -epsilon)) result.push(lerp(triangle.points[start], triangle.points[end], first / (first - second)));
  }
  return unique(result, epsilon);
}

function coplanarIntersection(first: Triangle, second: Triangle, epsilon: number): [Vec3[], boolean] {
  const dropped = argmax3((axis) => Math.abs(first.normal[axis]));
  const axes = [0, 1, 2].filter((axis) => axis !== dropped);
  const side = (a: Vec3, b: Vec3, p: Vec3) => (b[axes[0]] - a[axes[0]]) * (p[axes[1]] - a[axes[1]]) - (b[axes[1]] - a[axes[1]]) * (p[axes[0]] - a[axes[0]]);
  const orientation = side(second.points[0], second.points[1], second.points[2]) >= 0 ? 1 : -1;
  let polygon: Vec3[] = [...first.points];
  const next = [second.points[1], second.points[2], second.points[0]];
  for (let edge = 0; edge < 3; edge++) {
    const a = second.points[edge], b = next[edge];
    if (!polygon.length) return [[], false];
    const tolerance = epsilon * pyMax(length(sub(b, a)), epsilon);
    const clipped: Vec3[] = [];
    let previous = polygon[polygon.length - 1];
    let previousSide = side(a, b, previous) * orientation;
    for (const point of polygon) {
      const currentSide = side(a, b, point) * orientation;
      const previousInside = previousSide >= -tolerance, currentInside = currentSide >= -tolerance;
      if (previousInside !== currentInside) {
        const denominator = previousSide - currentSide;
        if (denominator !== 0) clipped.push(lerp(previous, point, pyMax(0, pyMin(1, previousSide / denominator))));
      }
      if (currentInside) clipped.push(point);
      previous = point; previousSide = currentSide;
    }
    polygon = unique(clipped, epsilon);
  }
  if (!polygon.length) return [[], false];
  const origin = polygon[0];
  const areas: number[] = [];
  for (let index = 1; index < polygon.length - 1; index++) areas.push(side(origin, polygon[index], polygon[index + 1]));
  return [polygon, Math.abs(pySum(areas)) > 8 * epsilon * epsilon];
}

/** The exact value of a double as an integer scaled by 2^1074 (every double is a multiple of 2^-1074). */
function exact(value: number): bigint {
  if (value === 0) return 0n;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, value);
  const high = view.getUint32(0), low = view.getUint32(4);
  const exponent = (high >>> 20) & 0x7ff;
  let mantissa = (BigInt(high & 0xfffff) << 32n) | BigInt(low);
  let shift: bigint;
  if (exponent === 0) shift = 0n; // subnormal: mantissa * 2^-1074
  else { mantissa |= 1n << 52n; shift = BigInt(exponent - 1); }
  const magnitude = mantissa << shift;
  return high >>> 31 ? -magnitude : magnitude;
}

/**
 * Robust orientation for the exact shared-edge special case: a bounded determinant handles ordinary folds; exact
 * integer arithmetic (Python uses Fraction) resolves only cancellation cases, so an overlapping coplanar
 * neighbour is never skipped.
 */
function exactlyCoplanar(first: Triangle, second: Triangle): boolean {
  const [a, b, c] = first.points;
  const point = second.points.find((candidate) => !contains(first.points, candidate)) ?? second.points[0];
  const ab = sub(b, a), ac = sub(c, a), ap = sub(point, a);
  const determinant = dot(cross(ab, ac), ap);
  const permanent = (Math.abs(ab[1] * ac[2]) + Math.abs(ab[2] * ac[1])) * Math.abs(ap[0])
    + (Math.abs(ab[2] * ac[0]) + Math.abs(ab[0] * ac[2])) * Math.abs(ap[1])
    + (Math.abs(ab[0] * ac[1]) + Math.abs(ab[1] * ac[0])) * Math.abs(ap[2]);
  if (permanent === 0) return true;
  if (Math.abs(determinant) > permanent * 1e-14) return false;
  const [ea, eb, ec, ep] = [a, b, c, point].map((corner) => corner.map(exact));
  const u = [0, 1, 2].map((axis) => eb[axis] - ea[axis]), v = [0, 1, 2].map((axis) => ec[axis] - ea[axis]), w = [0, 1, 2].map((axis) => ep[axis] - ea[axis]);
  return (u[1] * v[2] - u[2] * v[1]) * w[0] + (u[2] * v[0] - u[0] * v[2]) * w[1] + (u[0] * v[1] - u[1] * v[0]) * w[2] === 0n;
}

/** The contact locus of two triangles and whether it has positive coplanar area. */
function intersection(first: Triangle, second: Triangle, epsilon: number): [Vec3[], boolean] {
  const distanceB = second.points.map((point) => dot(sub(point, first.points[0]), first.normal));
  const distanceA = first.points.map((point) => dot(sub(point, second.points[0]), second.normal));
  if ([distanceA, distanceB].some((distances) => distances.every((d) => d > epsilon) || distances.every((d) => d < -epsilon))) return [[], false];
  const direction = cross(first.normal, second.normal);
  const size = length(direction);
  // Distinct planes sharing an exact edge meet on that edge alone; coordinate equality, not index equality.
  const shared = first.points.filter((point) => contains(second.points, point));
  if (shared.length >= 2) {
    if (exactlyCoplanar(first, second)) return coplanarIntersection(first, second, epsilon);
    return [unique(shared, epsilon), false];
  }
  if (size <= 1e-10) {
    let largest = -Infinity;
    for (const distance of [...distanceA, ...distanceB]) largest = pyMax(largest, Math.abs(distance));
    if (largest > epsilon) return [[], false];
    return coplanarIntersection(first, second, epsilon);
  }
  // Dot-product roundoff, not a body-sized contact tolerance, classifies the plane cuts.
  let scale = 1.0;
  for (const triangle of [first, second]) for (const point of triangle.points.slice(1)) scale = pyMax(scale, length(sub(point, triangle.points[0])));
  const planeEpsilon = pyMin(epsilon, scale * 2e-14);
  const firstCut = planeCut(first, distanceA, planeEpsilon), secondCut = planeCut(second, distanceB, planeEpsilon);
  if (!firstCut.length || !secondCut.length) return [[], false];
  const axis: Vec3 = [direction[0] / size, direction[1] / size, direction[2] / size];
  const a = firstCut.map((point) => [dot(point, axis), point] as const).sort(compareKeyed);
  const b = secondCut.map((point) => [dot(point, axis), point] as const).sort(compareKeyed);
  const low = pyMax(a[0][0], b[0][0]), high = pyMin(a[a.length - 1][0], b[b.length - 1][0]);
  if (low > high + epsilon) return [[], false];
  const span = a[a.length - 1][0] - a[0][0];
  if (span <= epsilon) return [[a[0][1]], false];
  return [unique([low, high].map((value) => lerp(a[0][1], a[a.length - 1][1], pyMax(0, pyMin(1, (value - a[0][0]) / span)))), epsilon), false];
}

function pointOnSegment(point: Vec3, a: Vec3, b: Vec3, epsilon: number): boolean {
  const delta = sub(b, a), squared = dot(delta, delta);
  if (squared <= epsilon * epsilon) return length(sub(point, a)) <= epsilon;
  const t = dot(sub(point, a), delta) / squared;
  return -epsilon <= t && t <= 1 + epsilon && length(sub(point, lerp(a, b, pyMax(0, pyMin(1, t))))) <= epsilon;
}

/** Allow only the actual shared or sewn contact locus, never a face interior. */
function contactPermissions(scene: ValidScene, corners: readonly Vec3[], epsilon: number) {
  const parent = corners.map((_, index) => index);
  const find = (vertex: number): number => { while (parent[vertex] !== vertex) { parent[vertex] = parent[parent[vertex]]; vertex = parent[vertex]; } return vertex; };
  const interior = new Map<number, Array<[number, number, number]>>();
  faces(scene.stitches).forEach(([i, j, k], index) => {
    const ratio = scene.stitchRatios[index];
    if (ratio === 0 || ratio === 1) {
      const partner = ratio === 0 ? j : k;
      const first = find(i), second = find(partner);
      parent[first] = second;
    } else {
      const list = interior.get(i) ?? [];
      list.push([j, k, ratio]); interior.set(i, list);
    }
  });
  const groups = corners.map((_, index) => find(index));
  return (first: Triangle, second: Triangle, locus: readonly Vec3[]): boolean => {
    let anchors: Vec3[] = [];
    for (const i of first.ids) for (const j of second.ids) if (groups[i] === groups[j] && length(sub(corners[i], corners[j])) <= epsilon) anchors.push(corners[i]);
    for (const [source, target] of [[first, second], [second, first]]) {
      const targetGroups = new Set(target.ids.map((index) => groups[index]));
      for (const i of source.ids) {
        for (const [j, k, ratio] of interior.get(i) ?? []) {
          if (targetGroups.has(groups[j]) && targetGroups.has(groups[k]) && length(sub(corners[i], lerp(corners[j], corners[k], ratio))) <= epsilon) anchors.push(corners[i]);
        }
      }
    }
    anchors = unique(anchors, epsilon);
    if (!anchors.length) return false;
    for (const point of locus) {
      if (anchors.some((anchor) => length(sub(point, anchor)) <= epsilon)) continue;
      let onSegment = false;
      for (let i = 0; i < anchors.length && !onSegment; i++) for (let j = i + 1; j < anchors.length && !onSegment; j++) onSegment = pointOnSegment(point, anchors[i], anchors[j], epsilon);
      if (onSegment) continue;
      return false;
    }
    return true;
  };
}

function pieceOf(scene: ValidScene, triangle: Triangle): string {
  for (const piece of scene.pieces ?? []) {
    const first = piece.startVertex, last = piece.startVertex + piece.vertexCount;
    if (triangle.ids.every((index) => first <= index && index < last)) return piece.id;
  }
  return 'cloth';
}

function components(vertexCount: number, faceList: ReadonlyArray<readonly [number, number, number]>): number[] {
  const parent = Array.from({ length: vertexCount }, (_, index) => index);
  const find = (vertex: number): number => { while (parent[vertex] !== vertex) { parent[vertex] = parent[parent[vertex]]; vertex = parent[vertex]; } return vertex; };
  for (const [a, b, c] of faceList) {
    const root = find(a);
    parent[find(b)] = root;
    parent[find(c)] = root;
  }
  return parent.map((_, index) => find(index));
}

function closedBodyComponents(vertexCount: number, faceList: ReadonlyArray<readonly [number, number, number]>): [number[], Set<number>] {
  if (!faceList.length) return [[], new Set()];
  const groups = components(vertexCount, faceList);
  const edges = new Map<number, [number, number]>();
  for (const [a, b, c] of faceList) {
    for (const [i, j] of [[a, b], [b, c], [c, a]]) {
      const low = Math.min(i, j), key = low * vertexCount + Math.max(i, j);
      const entry = edges.get(key);
      if (entry) entry[1]++; else edges.set(key, [low, 1]);
    }
  }
  const faceGroups = faceList.map((face) => groups[face[0]]);
  const closed = new Set(faceGroups);
  for (const [first, count] of edges.values()) if (count !== 2) closed.delete(groups[first]);
  return [faceGroups, closed];
}

function rayBox(origin: Vec3, direction: Vec3, box: Box, epsilon: number): boolean {
  let low = 0.0, high = Infinity;
  for (let axis = 0; axis < 3; axis++) {
    const first = (box[axis] - epsilon - origin[axis]) / direction[axis];
    const second = (box[axis + 3] + epsilon - origin[axis]) / direction[axis];
    low = pyMax(low, pyMin(first, second)); high = pyMin(high, pyMax(first, second));
    if (low > high) return false;
  }
  return high > epsilon;
}

function* rayCandidates(tree: BvhNode, origin: Vec3, direction: Vec3, list: readonly Triangle[], epsilon: number): Generator<number> {
  const stack = [tree];
  while (stack.length) {
    const node = stack.pop()!;
    if (!rayBox(origin, direction, node.box, epsilon)) continue;
    if (node.ids.length) {
      for (const index of node.ids) if (rayBox(origin, direction, list[index].box, epsilon)) yield index;
    } else {
      if (node.left) stack.push(node.left);
      if (node.right) stack.push(node.right);
    }
  }
}

function rayTriangle(origin: Vec3, direction: Vec3, triangle: Triangle, epsilon: number): number | null {
  const [a, b, c] = triangle.points;
  const edge1 = sub(b, a), edge2 = sub(c, a);
  const perpendicular = cross(direction, edge2);
  const determinant = dot(edge1, perpendicular);
  if (Math.abs(determinant) <= length(cross(edge1, edge2)) * 1e-12) return null;
  const inverse = 1.0 / determinant;
  const offset = sub(origin, a);
  const u = dot(offset, perpendicular) * inverse;
  const q = cross(offset, edge1);
  const v = dot(direction, q) * inverse;
  if (u < -1e-10 || v < -1e-10 || u + v > 1 + 1e-10) return null;
  const distance = dot(edge2, q) * inverse;
  return distance > epsilon ? distance : null;
}

const RAY_DIRECTIONS: readonly Vec3[] = [[1.0, 0.371, 0.113], [-0.237, 1.0, 0.421], [0.553, -0.149, 1.0]];

function bodyContainment(scene: ValidScene, cloth: readonly Triangle[], body: readonly Triangle[], tree: BvhNode | null,
  clothPoints: readonly Vec3[], bodyPoints: readonly Vec3[], epsilon: number, budget: (key: string) => void, report: PreflightReport): void {
  const [bodyGroups, closedSet] = closedBodyComponents(bodyPoints.length, body.map((triangle) => triangle.ids));
  report.closedBodyComponents = closedSet.size;
  report.openBodyComponents = new Set(bodyGroups.filter((group) => !closedSet.has(group))).size;
  report.checkedContainmentPanels = 0;
  if (!closedSet.size || !tree) return;
  const closed = [...closedSet].sort((a, b) => a - b);
  const clothGroups = components(clothPoints.length, cloth.map((triangle) => triangle.ids));
  const representatives = new Map<number, number>();
  cloth.forEach((triangle, index) => { if (!representatives.has(clothGroups[triangle.ids[0]])) representatives.set(clothGroups[triangle.ids[0]], index); });
  for (const triangleIndex of representatives.values()) {
    const triangle = cloth[triangleIndex];
    const origin = triangle.points[0];
    report.checkedContainmentPanels = (report.checkedContainmentPanels as number) + 1;
    const votes = new Map<number, boolean[]>(closed.map((component) => [component, []]));
    for (const direction of RAY_DIRECTIONS) {
      const hits = new Map<number, number[]>();
      for (const bodyIndex of rayCandidates(tree, origin, direction, body, epsilon)) {
        const component = bodyGroups[bodyIndex];
        if (!closedSet.has(component)) continue;
        budget('checkedContainmentPairs');
        const distance = rayTriangle(origin, direction, body[bodyIndex], epsilon);
        if (distance !== null) { const list = hits.get(component) ?? []; list.push(distance); hits.set(component, list); }
      }
      for (const component of closed) {
        const distances = (hits.get(component) ?? []).slice().sort((x, y) => x - y);
        const distinct: number[] = [];
        for (const distance of distances) if (!distinct.length || distance - distinct[distinct.length - 1] > epsilon) distinct.push(distance);
        votes.get(component)!.push(distinct.length % 2 === 1);
      }
    }
    for (const [component, values] of votes) {
      if (!values.some(Boolean)) continue;
      const label = pieceOf(scene, triangle);
      const inside = values.every(Boolean);
      const message = inside
        ? `Piece ${pyRepr(label)} starts inside a closed body surface. Use Align garment to body or move it outside the mannequin before simulating.`
        : `Initial body containment is ambiguous for piece ${pyRepr(label)}. Move it clearly outside the mannequin; NeDO was not started.`;
      throw new InitialIntersectionError(message, { ...report, ok: false, reason: inside ? 'inside-body' : 'ambiguous-body-containment', piece: label, bodyComponent: component });
    }
  }
}

export interface PreflightLimits { maxPairs?: number }

/** Full triangle tests of the starting arrangement, BVH-assisted. Call validateScene first. */
export function initialPreflight(scene: ValidScene, limits: PreflightLimits = {}): PreflightReport {
  const maxPairs = limits.maxPairs ?? MAX_PREFLIGHT_PAIRS;
  const started = performance.now();
  const clothPoints = points(float32(scene.positions));
  const bodyPoints = points(float32(scene.body.positions));
  const allPoints = [...clothPoints, ...bodyPoints];
  let extent = -Infinity;
  for (let axis = 0; axis < 3; axis++) {
    let low = allPoints[0][axis], high = allPoints[0][axis];
    for (const point of allPoints) { low = pyMin(low, point[axis]); high = pyMax(high, point[axis]); }
    extent = pyMax(extent, high - low);
  }
  const epsilon = pyMax(1e-9, extent * 1e-9);
  const cloth = triangles(clothPoints, faces(scene.triangles));
  const body = triangles(bodyPoints, faces(scene.body.triangles));
  const clothTree = bvh(cloth), bodyTree = bvh(body);
  const permitted = contactPermissions(scene, clothPoints, epsilon);
  const report: PreflightReport = {
    ok: true, clothTriangles: cloth.length, bodyTriangles: body.length, checkedClothPairs: 0, checkedBodyPairs: 0, checkedContainmentPairs: 0,
    allowedBoundaryContacts: 0, toleranceMetres: epsilon, pairLimit: maxPairs,
    coordinatePrecision: 'float32, matching CUDA input tensors',
    method: 'AABB BVH broad phase; triangle-plane interval and coplanar polygon tests',
    scope: 'Initial triangle intersections and closed-body containment; no continuous-motion or exact-arithmetic guarantee.',
  };
  const budget = (key: string) => {
    report[key] = (report[key] as number) + 1;
    if ((report.checkedClothPairs as number) + (report.checkedBodyPairs as number) + (report.checkedContainmentPairs as number) > maxPairs) {
      throw new InitialIntersectionError('Initial-contact checking reached its pair limit. Reduce mesh quality or separate overlapping panels before simulating; NeDO was not started.',
        { ...report, ok: false, reason: 'pair-limit' });
    }
  };
  cloth.forEach((first, firstIndex) => {
    for (const secondIndex of candidates(bodyTree, first.box, body, epsilon)) {
      budget('checkedBodyPairs');
      const [locus] = intersection(first, body[secondIndex], epsilon);
      if (locus.length) {
        const label = pieceOf(scene, first);
        throw new InitialIntersectionError(`Initial cloth/body intersection: piece ${pyRepr(label)}, cloth triangle ${firstIndex}, body triangle ${secondIndex}. Use Align garment to body or move the piece outside the mannequin before simulating.`,
          { ...report, ok: false, reason: 'cloth-body', clothTriangle: firstIndex, bodyTriangle: secondIndex, piece: label });
      }
    }
    for (const secondIndex of candidates(clothTree, first.box, cloth, epsilon)) {
      if (secondIndex <= firstIndex) continue;
      budget('checkedClothPairs');
      const second = cloth[secondIndex];
      const [locus, area] = intersection(first, second, epsilon);
      if (!locus.length) continue;
      if (!area && permitted(first, second, locus)) { report.allowedBoundaryContacts = (report.allowedBoundaryContacts as number) + 1; continue; }
      const labels = [pieceOf(scene, first), pieceOf(scene, second)];
      throw new InitialIntersectionError(`Initial cloth overlap between ${pyRepr(labels[0])} triangle ${firstIndex} and ${pyRepr(labels[1])} triangle ${secondIndex}. Separate these panels in 3D or reset the arrangement before simulating; NeDO requires a clear starting surface.`,
        { ...report, ok: false, reason: 'cloth-cloth', triangles: [firstIndex, secondIndex], pieces: labels, coplanarArea: area });
    }
  });
  bodyContainment(scene, cloth, body, bodyTree, clothPoints, bodyPoints, epsilon, budget, report);
  report.seconds = Math.round((performance.now() - started) * 1000) / 1e6;
  return report;
}
