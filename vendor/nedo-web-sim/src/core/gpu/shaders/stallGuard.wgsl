// PATCH P6 (Dresser Studio): optimizer stall guard, once per step before the prediction.
// The learned step size (each solver group's three log scales, groupState.xyz) can sink to its floor and stay
// there; the cloth then stops converging. Dresser's CUDA engine (_guard_stall in backend/nedo_engine.py) counts
// the steps in a row at which the smallest log scale is at or below floorLogScale and, at stallSteps, resets the
// three to the network's initial scale, restarts the count and counts a rescue.
// One invocation per solver group. Storage buffers: 2 (<= 8 WebGPU baseline limit).

struct StallParams {
  numGroups: u32,
  stallSteps: u32,      // 0 = off
  floorLogScale: f32,
  resetLogScale: f32,   // ln(initial scale)
}

@group(0) @binding(0) var<uniform> params: StallParams;
@group(0) @binding(1) var<storage, read_write> groupState: array<vec4<f32>>;
@group(0) @binding(2) var<storage, read_write> stall: array<vec2<u32>>; // x = steps in a row at the floor, y = rescues

@compute @workgroup_size(64)
fn stall_guard(@builtin(global_invocation_id) gid: vec3<u32>) {
  let g = gid.x;
  if (g >= params.numGroups || params.stallSteps == 0u) { return; }
  let state = groupState[g];
  let atFloor = min(state.x, min(state.y, state.z)) <= params.floorLogScale;
  var counter = stall[g];
  counter.x = select(0u, counter.x + 1u, atFloor);
  if (counter.x >= params.stallSteps) {
    groupState[g] = vec4<f32>(params.resetLogScale, params.resetLogScale, params.resetLogScale, state.w);
    counter.x = 0u;
    counter.y = counter.y + 1u;
  }
  stall[g] = counter;
}
