"""ONLINE: reference results for Dresser's patches to nedo-web-sim that the local CUDA
engine computes with plain PyTorch, on fixed inputs. scripts/check-patches.mjs runs the patched WGSL on the same
inputs in Chrome and compares.

  P1  hinges across sewn seams and the seam allowance's weight: seam_hinges and seam_allowance_scale, on the
      fixture scenes (tests/export-nedo-scenes.mjs writes them; the test builds the same scenes).
  P4  the assembly anchors' one-sided vertical spring: the anchor term of _ExternalPotential.gradient.
  P5  the speed limit before the prediction: limited_predict and relative_predict in backend/nedo_engine.py.
  P6  the optimizer stall guard: NedoEngine._guard_stall itself, on a stand-in engine and optimizer history.

The expressions are those of backend/nedo_engine.py, constants read from it. PyTorch on the CPU, float32, as the
CUDA engine's state. The Warp kernels (thread energy, bending damping) need the NeDO container:
tools/reference/warp-vectors.py.

Usage (reads the original project and the exported scenes, writes only the fixtures):
  node tests/export-nedo-scenes.mjs <scenes>
  python tools/reference/patch-vectors.py ../dresser-studio tests/fixtures/patch-vectors <scenes>
"""
from __future__ import annotations

import hashlib
import json
import math
import struct
import sys
from pathlib import Path
from types import SimpleNamespace

import torch

ORIGINAL = Path(sys.argv[1]).resolve()
OUT = Path(sys.argv[2]).resolve()
SCENES = Path(sys.argv[3]).resolve()
sys.path.insert(0, str(ORIGINAL))
from backend import nedo_engine as engine  # noqa: E402  (importing it does not import PyTorch's CUDA runtime)

OUT.mkdir(parents=True, exist_ok=True)
generator = torch.Generator().manual_seed(20261215)


def floats(tensor) -> list:
    return [float(value) for value in tensor.reshape(-1).tolist()]


def p5() -> dict:
    """Velocities entering the prediction: still (limited_predict) and relative to a moving body (relative_predict)."""
    count = 96
    velocity = torch.randn((count, 3), generator=generator, dtype=torch.float32) * 4.0
    velocity[0] = torch.tensor([0.0, 0.0, 0.0])
    velocity[1] = torch.tensor([engine.MAX_SPEED, 0.0, 0.0])           # exactly at the limit
    velocity[2] = torch.tensor([0.0, -30.0, 0.0])                      # a vertex flung through the body
    velocity[3] = torch.tensor([3.0, 4.0, 0.0]) * 1.0000001            # just over 5 m/s
    velocity[4:12] *= 6.0                                              # well over the limit
    still = velocity.clone()
    # limited_predict:
    still.mul_(engine.MAX_SPEED / still.norm(dim=1, keepdim=True).clamp_min(engine.MAX_SPEED))
    # relative_predict, with the body's mean velocity as (body_next.mean - body_current.mean) / FIXED_DT:
    body_current = torch.randn((40, 3), generator=generator, dtype=torch.float32)
    body = torch.tensor([1.5, 0.25, -2.0], dtype=torch.float32)
    body_next = body_current + body * engine.FIXED_DT
    frame = (body_next.mean(dim=0) - body_current.mean(dim=0)) / engine.FIXED_DT
    moving = velocity.clone() + frame
    relative = moving - frame
    relative.mul_(engine.MOTION_MAX_RELATIVE_SPEED / relative.norm(dim=1, keepdim=True).clamp_min(engine.MOTION_MAX_RELATIVE_SPEED))
    moving_out = torch.add(relative, frame)
    return {
        "maxSpeed": engine.MAX_SPEED, "relativeMaxSpeed": engine.MOTION_MAX_RELATIVE_SPEED, "dt": engine.FIXED_DT,
        "still": {"velocity": floats(velocity), "expected": floats(still)},
        "moving": {"frame": floats(frame), "velocity": floats(velocity + frame), "expected": floats(moving_out)},
    }


def fingerprint(scene: dict) -> str:
    """SHA-256 of the scene's rest (float32), triangles, stitches (uint32) and ratios (float32), little-endian."""
    digest = hashlib.sha256()
    digest.update(struct.pack(f"<{len(scene['rest'])}f", *scene["rest"]))
    digest.update(struct.pack(f"<{len(scene['triangles'])}I", *scene["triangles"]))
    digest.update(struct.pack(f"<{len(scene['stitches'])}I", *scene["stitches"]))
    digest.update(struct.pack(f"<{len(scene['stitchRatios'])}f", *scene["stitchRatios"]))
    return digest.hexdigest()


def mesh_hinges(faces: list) -> list:
    """The mesh's hinges (edges two faces share) as (opposite, opposite, edge, edge); order does not matter here."""
    seen: dict = {}
    hinges = []
    for a, b, c in faces:
        for u, v, w in ((a, b, c), (b, c, a), (c, a, b)):
            key = (min(u, v), max(u, v))
            if key in seen:
                hinges.append((seen[key], w, key[0], key[1]))
            else:
                seen[key] = w
    return hinges


def p1() -> dict:
    """Seam hinges and the allowance scale on each fixture scene, from the CUDA engine's own functions."""
    out = {"width": engine.SEAM_ALLOWANCE_WIDTH, "factor": engine.SEAM_ALLOWANCE_FACTOR, "seamFactor": engine.SEAM_BENDING_FACTOR, "scenes": {}}
    for path in sorted(SCENES.glob("*.json")):
        scene = json.loads(path.read_text(encoding="utf-8"))
        faces = [tuple(scene["triangles"][i:i + 3]) for i in range(0, len(scene["triangles"]), 3)]
        stitches = torch.tensor(scene["stitches"], dtype=torch.int64).reshape(-1, 3)
        ratios = torch.tensor(scene["stitchRatios"], dtype=torch.float32)
        seams = engine.seam_hinges(torch.tensor(faces, dtype=torch.int64), stitches, ratios)
        rest = torch.tensor(scene["rest"], dtype=torch.float32).reshape(-1, 3)
        pieces = [(p["id"], p["startVertex"], p["vertexCount"]) for p in scene.get("pieces", [])]
        hinges = torch.tensor(mesh_hinges(faces) + [tuple(h) for h in seams], dtype=torch.int64).reshape(-1, 4)
        scale = engine.seam_allowance_scale(rest, hinges, stitches, pieces)
        # Each hinge edge's float64 distance to the nearest sewn vertex of its own piece, for the edges within
        # 10 micrometres of the width, where float32 rounding (torch.cdist's matrix path) may decide either way.
        rest64 = rest.double()
        piece = torch.zeros(len(rest), dtype=torch.long)
        for number, (_, start, count) in enumerate(pieces):
            piece[start:start + count] = number
        sewn = stitches.reshape(-1).unique()
        middle = (rest64[hinges[:, 2]] + rest64[hinges[:, 3]]) / 2
        borderline = {}
        for h in range(len(hinges)):
            own = sewn[piece[sewn] == piece[hinges[h, 2]]]
            if len(own):
                d = float((rest64[own] - middle[h]).norm(dim=1).min())
                if abs(d - engine.SEAM_ALLOWANCE_WIDTH) < 1e-5:
                    borderline[f"{int(hinges[h, 2])},{int(hinges[h, 3])}"] = d
        near = sorted({f"{int(hinges[h, 2])},{int(hinges[h, 3])}" for h in range(len(hinges)) if float(scale[h]) != 1.0})
        out["scenes"][path.stem] = {
            "fingerprint": fingerprint(scene), "hingeCount": len(hinges),
            "seamHinges": sorted([list(map(int, h)) for h in seams]),
            "nearEdges": near, "borderline": borderline,
        }
        print(f"p1 {path.stem}: {len(seams)} seam hinges, {len(near)} of {len(hinges)} hinge edges on an allowance, {len(borderline)} borderline")
    return out


def p4() -> dict:
    """The anchor term of _ExternalPotential.gradient, anchor_weights * _below_anchor(candidate, targets), and its
    energy, on anchors above, at and below their targets. Only the Y weights are set, as _update_external_loads does."""
    count = 64
    targets = torch.randn((count, 3), generator=generator, dtype=torch.float32) * 0.3 + torch.tensor([0.0, 1.2, 0.0])
    candidate = targets + torch.randn((count, 3), generator=generator, dtype=torch.float32) * 0.01
    candidate[0] = targets[0]                                          # exactly at the target
    candidate[1, 1] = targets[1, 1] - 0.05                             # well below
    candidate[2, 1] = targets[2, 1] + 0.05                             # well above
    support = 0.62
    weights = torch.zeros_like(candidate)
    weights[:, 1] = 30.0 * support
    below = engine._ExternalPotential._below_anchor(candidate, targets)
    gradient = weights * below
    energy = 0.5 * (weights * below * below).sum()
    return {"stiffness": 30.0 * support, "targets": floats(targets), "candidate": floats(candidate),
            "gradient": floats(gradient), "energy": float(energy)}


def p6() -> dict:
    """The stall guard step by step, through the CUDA engine's own _guard_stall: three optimizer histories whose log
    scales are set before every step (as the network leaves them) and read after the guard."""
    initial_scale = 0.0123
    steps = 65
    floor = engine.STALL_LOG_SCALE
    # Before each step: held at the floor; never quite at it; at it for 20 steps, off for one, then at it again.
    plans = [
        [[-20.0, -3.0, -2.0]] * steps,
        [[floor + 0.01, -1.0, -1.0]] * steps,
        [[-2.0, floor, -2.0] if s != 20 else [-2.0, -2.0, -2.0] for s in range(steps)],
    ]
    groups = []
    for plan in plans:
        guard = SimpleNamespace(
            _stall_steps=torch.zeros((), dtype=torch.int64), _stall_rescues=torch.zeros((), dtype=torch.int64),
            _runtime=SimpleNamespace(network=SimpleNamespace(initial_scale=initial_scale)),
        )
        history = SimpleNamespace(log_scale=torch.zeros(3), last_gradient=torch.ones(4, 3), last_update=torch.ones(4, 3))
        after, counters, rescues = [], [], []
        for before in plan:
            history.log_scale.copy_(torch.tensor(before))
            engine.NedoEngine._guard_stall(guard, SimpleNamespace(history=history))
            after.append(floats(history.log_scale))
            counters.append(int(guard._stall_steps))
            rescues.append(int(guard._stall_rescues))
        groups.append({"before": plan, "after": after, "counter": counters, "rescues": rescues})
    return {"stallSteps": engine.STALL_STEPS, "floorLogScale": floor, "resetLogScale": math.log(initial_scale), "groups": groups}


def write(name: str, data: dict) -> None:
    data = {"generatedBy": "tools/reference/patch-vectors.py", "torch": torch.__version__, **data}
    (OUT / f"{name}.json").write_text(json.dumps(data, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"{name}: written")


write("p1", p1())
write("p4", p4())
write("p5", p5())
write("p6", p6())
