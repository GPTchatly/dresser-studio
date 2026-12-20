# nedo-web-sim, as vendored by Dresser Studio Online

- Upstream: https://github.com/scottstts/NeDO-Web-Sim, tag `v0.6.1`, commit `574f9d99c3f1283480f7e383a054dbe2345ba957` (2026-12-12). Apache-2.0 (`LICENSE`, `NOTICE`).
- Kept: `src/`, `LICENSE`, `NOTICE`, `package.json`, and the deformable weights `assets/weights/nedo-2026-12-05.fp32.nedw` with their manifest. The weights were converted by upstream from NeDO checkpoint `2026-12-05.pt` (SHA-256 `2be06733…c498f`, the checkpoint the local CUDA engine checks); the fp32 file's SHA-256 is `3e6d141a712e698187c412a0b49b60dcc3007f7c4baed737f2a97cc9f780df56`.
- Left out: the fp16, rigid and local-deformable weights, the demos, tests and docs. Dresser runs the solver in fp32 and passes the fp32 weights itself (`src/engine/libraryWorld.ts`).
- Taken with `git -c core.autocrlf=false archive`, so every file is byte for byte the commit's blob. `UPSTREAM.sha256` lists each file's SHA-256 at the commit; `tests/engine-vendor.test.mjs` fails when a file differs and is not named below. `.gitattributes` keeps git from converting line endings here.

## Build-time substitution (not a source change)

`src/weights/index.ts` builds `new URL(…, import.meta.url)` addresses for all six upstream weight files, which would make the bundler publish files that are not vendored (the rigid fp32 weights alone are 1.8 MB, over the site's 600 KB file cap). Dresser always passes its weights to `createWorld`, so that module's loaders are never called. `vite.config.ts` (plugin `dresser-online-explicit-weights`) resolves the library's import of it to `src/engine/explicitWeights.ts`, whose loaders refuse. The vendored file itself is unchanged.

## Patches

This section lists Dresser's changes to the solver here, one entry each: what it changes, the upstream commit it applies to, its parity test, and the files it touches or adds (which then differ from `UPSTREAM.sha256` or are not in it). Every patch is additive and off by default: a World that does not ask for it runs as upstream. Each changed line carries a `PATCH P<n>` comment. The CPU reference backend (`src/core/cpu`) is not patched; Dresser runs on the GPU only.

Each entry is a `### P<n> <title>` heading with a line `Files: \`src/…\`, \`src/…\``. The vendor test reads both: the patch ids must equal `PATCHES` in `src/engine/identity.ts` (which keys remembered drapes), and the files that differ from upstream must be exactly the files the entries name. A file two patches touch is named by both.

### P1 Hinges across sewn seams and a bending weight per hinge

Applies to `574f9d9`. The library bends cloth only across edges two triangles share, so two sewn pattern pieces meet in a free hinge: sharp ridges along every seam. Dresser's CUDA engine adds a hinge across each seam (`seam_hinges`, weight `SEAM_BENDING_FACTOR` × `edge_ke` × length) and makes the cloth within 20 mm of its own sewn vertices bend 4 times as stiffly (`seam_allowance_scale`), in `_rebuild_solver` of `backend/nedo_engine.py`.

- `ClothDescriptor.extraHinges`: hinges as (opp0, opp1, shared0, shared1), appended after the mesh's own hinges, flat at rest, with the rest length of their shared edge.
- `ClothDescriptor.hingeWeightScale`: a multiplier per hinge (mesh hinges, then the extra ones), as an array or as a function that receives that hinge list. It multiplies `edgeKe × rest length` wherever the hinge weights are written (at the build, on a material change, and in the CPU state).
- `withExtraHinges` in `mesh/topology.ts` does both; the bending kernel is unchanged. The GNN graph is unchanged, as in the CUDA engine.
- Which hinges and weights Dresser passes: `src/engine/seams.ts`. Parity: `tests/engine-seams.test.mjs` against the CUDA engine's own `seam_hinges` and `seam_allowance_scale` on four fixture scenes (`tests/fixtures/patch-vectors/p1.json`).

Files: `src/core/mesh/topology.ts`, `src/core/World.ts`, `src/core/types.ts`

### P2 Warp and weft thread stiffness

Applies to `574f9d9`. The library's membrane is isotropic, so it cannot make a woven fabric stiff along its threads and soft on the bias. Dresser's CUDA engine (fabric model 2, `backend/fibre_energy.py`) adds per triangle E = ½ A Σ_d k_d w (|F d| − 1)², with F the deformation gradient against the triangle's flat pattern shape, d the unit warp or weft direction in the pattern frame (turned by the piece's grainline), A the rest area and w = 1 in tension or `compression` when the thread is shortened.

- `ClothMaterial.threads` (`ClothThreads`): 9 floats per triangle (the pattern-frame rest inverse, warp and weft directions, rest area) and the warp and weft stiffness and compression. Omitted or null: none, as upstream. `setMaterial` changes or removes it; the data are checked against the triangle count.
- A new entry point, `cloth_thread_elements` in `shaders/clothThreads.wgsl` (4 storage buffers), dispatched right after `cloth_stretch_elements` in the same compute pass. It adds its gradient to the corner gradients the stretch pass wrote, before the vertex gather, and skips the faces the stretch pass skips (an inactive body). A per-face buffer (48 bytes per triangle) is made at each topology build and refreshed with the materials. The pass is not dispatched unless some cloth has threads with a stiffness above 0.
- Dresser's per-triangle data: `src/engine/threads.ts` (`thread_directions`, `_grain_per_face`). Parity: `tests/engine-threads.test.mjs` finds them bit-for-bit equal to the CUDA engine's on two fixture scenes with a grainline per piece; `scripts/check-patches.mjs` runs `cloth_thread_elements` on those scenes against the CUDA engine's own `FibreEnergy` gradient (`tests/fixtures/patch-vectors/p2.json`, from `tools/reference/warp-vectors.py` in the NeDO container). The library's GPU solver evaluates gradients only, so the energy is not compared.

Files: `src/core/gpu/shaders/clothThreads.wgsl`, `src/core/gpu/GpuSolverBackend.ts`, `src/core/World.ts`, `src/core/types.ts`, `src/core/mesh/validate.ts`

### P3 Bending damping

Applies to `574f9d9`. The library has no material damping of bending, so a small free flap flutters. Dresser's CUDA engine (`backend/bending_damping.py`) makes every hinge, seam hinges included, also resist its rate of bending: over one step, E = ½ (β / dt) w (θ(x) − θ(x_n))², with x_n the positions at the step's start, w the hinge's final bending weight and β = 0.04 s. The turn is taken the shorter way round; a hinge that was degenerate at the step's start is not damped; a rigid motion is not damped.

- `World.setBendingDamping(seconds)`: 0 turns it off, the default.
- `cloth_bend_elements` (`shaders/energyClothBend.wgsl`) reads β / dt from its uniform's spare field and the step's start positions (`posMass`, unchanged until the step ends) as a fifth storage buffer, and adds the damping term to the same hinge gradient. With β = 0 the start positions are not read and the result is upstream's.
- Parity: `scripts/check-patches.mjs` runs `cloth_bend_elements` with and without damping on hand-made hinges (flat then bent, folded through 180°, degenerate at the start, turned as a rigid body), 200 random hinges and a fixture scene's 3,013 hinges, and compares the difference with the CUDA engine's own `BendingDamping` gradient (`tests/fixtures/patch-vectors/p3.json`).

Files: `src/core/gpu/shaders/energyClothBend.wgsl`, `src/core/gpu/GpuSolverBackend.ts`, `src/core/World.ts`, `src/core/types.ts`

### P4 Lift-only springs (the assembly anchors)

Applies to `574f9d9`. While Dresser's CUDA engine carries the held pieces of a sewn garment, each assembly anchor has a one-sided vertical spring to its starting height: E = ½ k min(y − y₀, 0)², k = 30 N/m × the support's weight (`_ExternalPotential` and `_update_external_loads` in `backend/nedo_engine.py`). It holds the pieces up without locking their front-to-back separation. The library's springs pull in every direction.

- `SpringDescriptor.liftOnly`: the spring's gradient is (0, k min(y − target.y, 0), 0). Default false, the full spring.
- The spring record's spare field (`extra.w`, always 0 upstream) carries it; `eval_constraints` reads it. No buffer is added.
- Dresser adds one spring per anchor (`src/engine/session.ts`) and sets its stiffness each batch.
- Parity: `scripts/check-patches.mjs` runs `eval_constraints` on anchors above, at and below their targets against the reference's own `_ExternalPotential._below_anchor` (`tests/fixtures/patch-vectors/p4.json`). The library's GPU solver evaluates gradients only, so the energy is checked as a formula against the reference's `evaluate` term.

Files: `src/core/gpu/shaders/energyConstraints.wgsl`, `src/core/World.ts`, `src/core/types.ts`

### P5 Speed limit before the prediction

Applies to `574f9d9`. Dresser's CUDA engine caps every vertex's velocity at 5 m/s before each step's prediction (`limited_predict` in `backend/nedo_engine.py`), and while a body moves at 10 m/s relative to the body's mean velocity (`relative_predict`). The capped velocity is kept. Without it the assembly start of a sewn garment can fling a vertex through the body, and a seam stays open (Stage 0: one seam of the sewn sample 99 mm open, 0.1 mm with the cap).

- `World.setSpeedLimit(maxSpeed, frameVelocity = [0, 0, 0])`: 0 turns it off, the default.
- The prediction uniform grows from 48 to 64 bytes (`maxSpeed`, `frameVelX/Y/Z`); `predict_step` caps `velCurr` before the pin branch, as the CUDA engine caps every vertex.
- Parity: `scripts/check-patches.mjs` runs `predict_step` on fixed velocities, still and with a frame velocity, against `tests/fixtures/patch-vectors/p5.json` (the CUDA engine's expressions in PyTorch, `tools/reference/patch-vectors.py`).

Files: `src/core/gpu/shaders/predict.wgsl`, `src/core/gpu/GpuSolverBackend.ts`, `src/core/World.ts`, `src/core/types.ts`

### P6 Optimizer stall guard

Applies to `574f9d9`. NeDO's learned step size (each solver group's three log scales) can sink to its floor and stay there, and the cloth then stops converging. Before each step's prediction, Dresser's CUDA engine counts the steps in a row at which the smallest log scale is at or below −19.5 and, at 30, resets the three to the network's initial scale, counts a rescue and starts the count again (`_guard_stall` in `backend/nedo_engine.py`; the history is kept, `STALL_CLEARS_HISTORY = False`). The library has no setter for the scale.

- `World.setStallGuard(steps, floorLogScale)`: 0 steps turns it off, the default. `World.readStallRescues()` reads the count, for the frame's `stallRescues`.
- A new entry point, `stall_guard` in `shaders/stallGuard.wgsl` (one invocation per solver group, 2 storage buffers), dispatched just before `predict_step` in the same compute pass. Its pipeline and buffers are made on first use; a topology rebuild starts the count again.
- The library counts per solver group; the CUDA engine has one counter for its one garment. Dresser's World has one cloth body, so one group, and the two agree.
- Parity: `scripts/check-patches.mjs` runs `stall_guard` step by step on three histories (held at the floor, just above it, at it with one step off) and compares every step's log scales, count and rescues with the CUDA engine's own `_guard_stall` run on the same histories (`tests/fixtures/patch-vectors/p6.json`): resets at steps 30 and 60, never, and at step 51.

Files: `src/core/gpu/shaders/stallGuard.wgsl`, `src/core/gpu/GpuSolverBackend.ts`, `src/core/World.ts`, `src/core/types.ts`

### P7 Friction slip on a live World

Applies to `574f9d9`. The plan kept P7 (a friction slip setting and a live stitch stiffness buffer) for the case where measurement needed it. Stage 3 made neither: friction slip can be set when a World is made (`contact.frictionEps`), and the seam pull's stiffness changes cost 0.24 ms of JavaScript and a 125 KiB upload per batch for 4,000 stitches, against about 100 ms of GPU work per 8-step batch on this PC (2026-12-15). Stage 4 needs the first part: Dresser's CUDA engine drapes trousers with a slip of 0.0003 m/s and records a motion with its own 0.01 (`begin_motion` in `backend/nedo_engine.py`: gripping harder drags the cloth with the moving thighs), then restores the drape's slip.

- `World.setFrictionSlip(frictionEps)`: validated as the option is (finite, above 0); the next step's uniforms carry it, as they carry the option.
- Parity: `scripts/check-world.mjs` sets a slip on a live World and finds the motion equal to a World made with that slip.

Files: `src/core/World.ts`, `src/core/types.ts`

### P8 A deforming mesh collider

Applies to `574f9d9`. A walking body is a mesh that changes shape every step. The library's mesh collider moves only as a rigid body: `updateMeshPositions` rebuilds its tree and buffers from scratch, and its friction measures the cloth's slip against the collider's rigid motion alone, so a skinned body whose shape changes would hold the cloth back instead of carrying it. Dresser's CUDA engine passes each step's body as `body_current` and `body_next`; NeDO refits the body's mesh, finds each cloth vertex's closest point on `body_next`, and takes the body's motion there as `next − current` blended with the closest point's barycentric weights (`contact_point` in `nedo/collision/body.py`). Friction then measures the slip `x − x_n − motion` (`_body_contact_terms` in `nedo/energy/kernels.py`).

- `Collider.moveMesh(positions, previous?)`, trimesh only: the mesh moves from `previous` (omitted: no motion) to `positions` during the next step. The tree keeps its triangles and each box is fitted again around them (`refitFlatBvh` in `gpu/bvhBuilder.ts`, children before parents); each pseudo-normal is computed again with the builder's own arithmetic; the result is written into the collider's existing buffers (`writeTriMeshBvh`), in queue order, so the step already submitted keeps its body.
- Each vertex record grows from two vec4s to three (`BVH_VERT_FLOATS`): the third holds the vertex's motion, zero unless `moveMesh` sets one. `trimesh_bvh_contact` blends it at the closest point with the weights it already uses for the normal, and friction's surface displacement becomes `pos − (prevPos + R_prev (p − motion))`. With zero motion that is upstream's expression, so a collider that is never moved this way contacts as upstream.
- Parity: `scripts/check-patches.mjs` runs `trimesh_bvh_contact` (a) with zero motion against the unpatched pass's expression; (b) with a translation given as per-vertex motion against the same translation given as the collider's rigid motion, upstream's own path; (c) with motion varying linearly over the mesh against NeDO's friction formula at the closest point. `refitFlatBvh` of unmoved positions gives the builder's records and boxes bit for bit, and after a move every box still holds its triangles.

Files: `src/core/gpu/bvhBuilder.ts`, `src/core/gpu/shaders/bvhTrimesh.wgsl`, `src/core/gpu/GpuSolverBackend.ts`, `src/core/World.ts`, `src/core/types.ts`
