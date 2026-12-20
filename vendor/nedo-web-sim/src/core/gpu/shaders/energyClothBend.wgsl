// Deterministic element-centric cloth dihedral bending gradient pass.
// Storage buffers: 5 (<= 8 WebGPU baseline limit). PATCH P3: 4 -> 5 (start-of-step positions).

struct ClothBendParams {
  numHinges: u32,
  // PATCH P3 (Dresser Studio): bending damping, beta / dt (0 = off). Each hinge also resists its rate of
  // bending: E = 1/2 (beta / dt) w (theta(x) - theta(x_n))^2, x_n the positions at the start of the step.
  dampFactor: f32,
  _pad1: u32,
  _pad2: u32,
}

@group(0) @binding(0) var<uniform> params: ClothBendParams;
@group(0) @binding(1) var<storage, read> candPin: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> hinges: array<vec4<u32>>;
@group(0) @binding(3) var<storage, read> hingeMat: array<vec4<f32>>; // weight, restAngle, 0, 0
@group(0) @binding(4) var<storage, read_write> hingeCornerGrad: array<vec4<f32>>;
@group(0) @binding(5) var<storage, read> startPos: array<vec4<f32>>; // PATCH P3: posMass, the step's start

fn normal_deriv(n: vec3<f32>, lenVal: f32, g: vec3<f32>) -> vec3<f32> {
  return (g - n * dot(n, g)) / lenVal;
}

@compute @workgroup_size(64)
fn cloth_bend_elements(@builtin(global_invocation_id) gid: vec3<u32>) {
  let h = gid.x;
  if (h >= params.numHinges) { return; }

  let ids = hinges[h];
  let c0 = candPin[ids.x];
  if ((bitcast<u32>(c0.w) & 0x8000u) != 0u) { return; }
  let x0 = c0.xyz;
  let x1 = candPin[ids.y].xyz;
  let x2 = candPin[ids.z].xyz;
  let x3 = candPin[ids.w].xyz;

  let a = x2 - x0;
  let b = x3 - x0;
  let c = x3 - x1;
  let d = x2 - x1;
  let first = cross(a, b);
  let second = cross(c, d);
  let edge = x3 - x2;
  let al = length(first);
  let bl = length(second);
  let el = length(edge);

  var gi = vec3<f32>(0.0);
  var gj = vec3<f32>(0.0);
  var gk = vec3<f32>(0.0);
  var gl = vec3<f32>(0.0);

  if (al >= 1e-6 && bl >= 1e-6 && el >= 1e-6) {
    let n1 = first / al;
    let n2 = second / bl;
    let tangent = edge / el;
    let cr = cross(n1, n2);
    let cosA = dot(n1, n2);
    let sinA = dot(tangent, cr);
    let mat = hingeMat[h];
    let weight = mat.x;
    let restAngle = mat.y;
    var angle = atan2(sinA, cosA) - restAngle;
    if (restAngle != 0.0) {
      angle = angle - 6.283185307179586 * round(angle * 0.15915494309189535);
    }
    var drive = weight * angle;
    // PATCH P3 (Dresser Studio): bending damping, as Dresser's CUDA engine (backend/bending_damping.py): the
    // turn since the step's start, the shorter way round; nothing when the start's hinge is degenerate.
    if (params.dampFactor > 0.0) {
      let s0 = startPos[ids.x].xyz;
      let s1 = startPos[ids.y].xyz;
      let s2 = startPos[ids.z].xyz;
      let s3 = startPos[ids.w].xyz;
      let sFirst = cross(s2 - s0, s3 - s0);
      let sSecond = cross(s3 - s1, s2 - s1);
      let sEdge = s3 - s2;
      let sfl = length(sFirst);
      let ssl = length(sSecond);
      let sel = length(sEdge);
      if (sfl >= 1e-6 && ssl >= 1e-6 && sel >= 1e-6) {
        let m1 = sFirst / sfl;
        let m2 = sSecond / ssl;
        let start = atan2(dot(sEdge / sel, cross(m1, m2)), dot(m1, m2));
        let raw = atan2(sinA, cosA) - start;
        let turn = atan2(sin(raw), cos(raw));
        drive = drive + params.dampFactor * weight * turn;
      }
    }
    let scale = drive / max(cosA * cosA + sinA * sinA, 1e-20);
    let dc = -sinA * scale;
    let ds = cosA * scale;

    let g1 = normal_deriv(n1, al, dc * n2 + ds * cross(n2, tangent));
    let g2 = normal_deriv(n2, bl, dc * n1 + ds * cross(tangent, n1));
    let ge = normal_deriv(tangent, el, ds * cr);

    let ga = cross(b, g1);
    let gb = cross(g1, a);
    let gc = cross(d, g2);
    let gd = cross(g2, c);

    gi = -ga - gb;
    gj = -gc - gd;
    gk = ga + gd - ge;
    gl = gb + gc + ge;
  }

  let base = h * 4u;
  hingeCornerGrad[base] = vec4<f32>(gi, 0.0);
  hingeCornerGrad[base + 1u] = vec4<f32>(gj, 0.0);
  hingeCornerGrad[base + 2u] = vec4<f32>(gk, 0.0);
  hingeCornerGrad[base + 3u] = vec4<f32>(gl, 0.0);
}
