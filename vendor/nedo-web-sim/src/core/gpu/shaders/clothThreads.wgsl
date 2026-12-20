// PATCH P2 (Dresser Studio): warp/weft thread stiffness for woven and knitted cloth.
// The library's membrane is isotropic. As Dresser's CUDA engine (backend/fibre_energy.py), each triangle adds the
// stretch of its two thread directions in the flat pattern:
//   E = 1/2 A sum_d k_d w (|F d| - 1)^2,   w = 1 in tension, `compression` when shortened,
// F the deformation gradient against the triangle's flat pattern shape, d the unit warp or weft direction in the
// pattern frame and A the rest area. Runs right after cloth_stretch_elements and adds to the corner gradients it
// wrote, before the vertex gather; a face the stretch pass skips (an inactive body) is skipped here too.
// Storage buffers: 4 (<= 8 WebGPU baseline limit).

struct ClothThreadsParams {
  numFaces: u32,  // the stretch pass's uniform, shared
  _a: f32,
  _b: u32,
  _c: u32,
}

@group(0) @binding(0) var<uniform> params: ClothThreadsParams;
@group(0) @binding(1) var<storage, read> candPin: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read> faces: array<vec4<u32>>;
// Per face, 3 x vec4: pattern-frame rest inverse (m00, m01, m10, m11); warp (x, y), weft (x, y);
// (area, warp k, weft k, compression). Area 0 = no threads on this face.
@group(0) @binding(3) var<storage, read> threads: array<vec4<f32>>;
@group(0) @binding(4) var<storage, read_write> faceCornerGrad: array<vec4<f32>>;

// dE/dF's two columns for one thread direction (dx, dy), as fibre_energy._thread.
fn thread_columns(f1: vec3<f32>, f2: vec3<f32>, dx: f32, dy: f32, area: f32, k: f32, compression: f32) -> array<vec3<f32>, 2> {
  let stretched = f1 * dx + f2 * dy;
  let len = length(stretched);
  let strain = len - 1.0;
  var weight = compression;
  if (strain > 0.0) { weight = 1.0; }
  var scale = 0.0;
  if (len > 1.0e-9) { scale = area * k * weight * strain / len; }
  return array<vec3<f32>, 2>(stretched * (scale * dx), stretched * (scale * dy));
}

@compute @workgroup_size(64)
fn cloth_thread_elements(@builtin(global_invocation_id) gid: vec3<u32>) {
  let f = gid.x;
  if (f >= params.numFaces) { return; }
  let tri = faces[f];
  let ci = candPin[tri.x];
  if ((bitcast<u32>(ci.w) & 0x8000u) != 0u) { return; }
  let mat = threads[f * 3u + 2u];
  let area = mat.x;
  if (area <= 0.0) { return; }

  let e1 = candPin[tri.y].xyz - ci.xyz;
  let e2 = candPin[tri.z].xyz - ci.xyz;
  let m = threads[f * 3u];
  let d = threads[f * 3u + 1u];
  let f1 = e1 * m.x + e2 * m.z;    // F = [e1 e2] Dm^-1, column 0
  let f2 = e1 * m.y + e2 * m.w;    // column 1
  let warp = thread_columns(f1, f2, d.x, d.y, area, mat.y, mat.w);
  let weft = thread_columns(f1, f2, d.z, d.w, area, mat.z, mat.w);
  let c0 = warp[0] + weft[0];
  let c1 = warp[1] + weft[1];
  let g1 = c0 * m.x + c1 * m.y;    // dE/dDs = dE/dF Dm^-T
  let g2 = c0 * m.z + c1 * m.w;

  let base = f * 3u;
  faceCornerGrad[base] = faceCornerGrad[base] + vec4<f32>(-g1 - g2, 0.0);
  faceCornerGrad[base + 1u] = faceCornerGrad[base + 1u] + vec4<f32>(g1, 0.0);
  faceCornerGrad[base + 2u] = faceCornerGrad[base + 2u] + vec4<f32>(g2, 0.0);
}
