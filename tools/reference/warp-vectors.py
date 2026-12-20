"""ONLINE: reference results for Dresser's patches to nedo-web-sim whose CUDA versions are Warp
kernels. It runs the local engine's own kernels, so it needs the NeDO container (CUDA, Warp, the vendored nedo).
scripts/check-patches.mjs runs the patched WGSL on the same inputs in Chrome and compares; tests/engine-threads.test.mjs
compares the engine's per-triangle thread data.

  P2  the warp/weft thread energy: fibre_energy.thread_directions, NedoEngine._grain_per_face and the
      FibreEnergy gradient and energy, on fixture scenes with a grainline per piece.
  P3  bending damping: the BendingDamping gradient and energy, on hand-made hinges (a flat one, one folded
      through 180 degrees, a degenerate start, a rigid turn) and on a fixture scene's hinges.

Usage, from PowerShell, in a one-off container that is removed when it ends (the original project and the scenes
read-only; only <out> is written):
  podman run --rm --device /dev/dxg -v /usr/lib/wsl:/usr/lib/wsl:ro -v dresser-nedo-cache:/root/.cache `
    -v <original>:/app:ro -v <scenes>:/scenes:ro -v <this folder>:/tools:ro -v <out>:/out `
    localhost/dresser-nedo:1.6 /opt/conda/envs/dresser-nedo/bin/python /tools/warp-vectors.py /scenes /out tee dress
"""
from __future__ import annotations

import hashlib
import json
import math
import struct
import sys
from pathlib import Path
from types import SimpleNamespace

sys.path.insert(0, "/app/vendor/nedo")    # the vendored nedo package (nedo.warp_utils), as VENDOR_ROOT
sys.path.insert(0, "/app/backend")
import torch  # noqa: E402

import bending_damping  # noqa: E402
import fibre_energy  # noqa: E402
import nedo_engine as engine  # noqa: E402

SCENES = Path(sys.argv[1])
OUT = Path(sys.argv[2])
NAMES = sys.argv[3:] or ["tee", "dress"]
DEVICE = torch.device("cuda")
generator = torch.Generator().manual_seed(20261216)
GRAINS = [0.0, 30.0, -45.0, 90.0, 12.3, 0.0, 200.0]     # cycled over each scene's pieces; 12.3 is not a float32
THREADS = {"warp": 400.0, "weft": 60.0, "compression": 0.3}


def floats(tensor) -> list:
    return [float(value) for value in tensor.detach().cpu().reshape(-1).tolist()]


def fingerprint(scene: dict) -> str:
    """As patch-vectors.py: SHA-256 of rest (float32), triangles, stitches (uint32) and ratios (float32)."""
    digest = hashlib.sha256()
    digest.update(struct.pack(f"<{len(scene['rest'])}f", *scene["rest"]))
    digest.update(struct.pack(f"<{len(scene['triangles'])}I", *scene["triangles"]))
    digest.update(struct.pack(f"<{len(scene['stitches'])}I", *scene["stitches"]))
    digest.update(struct.pack(f"<{len(scene['stitchRatios'])}f", *scene["stitchRatios"]))
    return digest.hexdigest()


def mesh_hinges(faces: list) -> list:
    """The mesh's hinges (edges two faces share) as (opposite, opposite, edge, edge)."""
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


def p2() -> dict:
    out = {"threads": THREADS, "scenes": {}}
    for name in NAMES:
        scene = json.loads((SCENES / f"{name}.json").read_text(encoding="utf-8"))
        rest = torch.tensor(scene["rest"], dtype=torch.float32).reshape(-1, 3)
        faces = torch.tensor(scene["triangles"], dtype=torch.int64).reshape(-1, 3)
        pieces = [(piece["id"], piece["startVertex"], piece["vertexCount"]) for piece in scene.get("pieces", [])]
        grain = {identifier: GRAINS[index % len(GRAINS)] for index, (identifier, _, _) in enumerate(pieces)}
        # The CUDA engine's own _grain_per_face, on a stand-in engine.
        stand_in = SimpleNamespace(_runtime=SimpleNamespace(torch=torch, device=DEVICE), fabric={"grain": grain},
                                   faces=faces.to(DEVICE), _pieces=pieces)
        grain_per_face = engine.NedoEngine._grain_per_face(stand_in)
        energy = fibre_energy.FibreEnergy(rest.to(DEVICE), faces.to(DEVICE), grain_per_face,
                                          THREADS["warp"], THREADS["weft"], THREADS["compression"])
        # thread_directions, as the engine built it: 9 floats per face.
        packed = torch.cat((energy.inverse, energy.directions, energy.area[:, None]), dim=1).cpu().contiguous()
        # The draped starting placement stretches some threads and shortens others.
        candidate = torch.tensor(scene["positions"], dtype=torch.float32, device=DEVICE).reshape(-1, 3)
        gradient = torch.zeros_like(candidate)
        energy.add_gradient(candidate, gradient)
        value = energy.energy(candidate)
        torch.cuda.synchronize()
        out["scenes"][name] = {
            "fingerprint": fingerprint(scene), "grain": grain,
            "grainPerFace": floats(grain_per_face),
            "facesSha256": hashlib.sha256(packed.numpy().astype("<f4").tobytes()).hexdigest(),
            "facesSample": floats(packed[:4]),
            "gradient": floats(gradient), "energy": float(value),
        }
    return out


def hinge_vertices(psi: float, flat_side: float = 1.0) -> list:
    """A hinge on the x axis: x2 = origin, x3 = (1, 0, 0), x0 on +y, x1 turned by psi around the edge from flat."""
    return [[0.5, flat_side, 0.0], [0.5, -math.cos(psi), -math.sin(psi)], [0.0, 0.0, 0.0], [1.0, 0.0, 0.0]]


def p3() -> dict:
    coefficient_scale = engine.BENDING_DAMPING_SECONDS / engine.FIXED_DT
    cases = {}
    # Hand-made hinges, four vertices each: (start, now).
    made = [
        ("flat, then bent by 0.3 rad", hinge_vertices(0.0), hinge_vertices(0.3)),
        ("folded through 180 degrees", hinge_vertices(math.pi - 0.05), hinge_vertices(math.pi + 0.05)),
        ("degenerate at the start", [[0.5, 0.0, 0.0], [0.5, -1.0, 0.0], [0.0, 0.0, 0.0], [1.0, 0.0, 0.0]], hinge_vertices(0.2)),
        ("turned as a rigid body", hinge_vertices(0.4), None),
    ]
    start, now, hinges = [], [], []
    rotate = torch.tensor([[math.cos(0.7), -math.sin(0.7), 0.0], [math.sin(0.7), math.cos(0.7), 0.0], [0.0, 0.0, 1.0]])
    for index, (_, before, after) in enumerate(made):
        before_t = torch.tensor(before, dtype=torch.float32)
        after_t = before_t @ rotate.T + torch.tensor([0.1, 0.2, 0.3]) if after is None else torch.tensor(after, dtype=torch.float32)
        start.append(before_t)
        now.append(after_t)
        hinges.append([4 * index, 4 * index + 1, 4 * index + 2, 4 * index + 3])
    # Random hinges, disjoint vertices: near-flat pairs bent and moved a little.
    for index in range(len(made), len(made) + 200):
        base = torch.randn((4, 3), generator=generator) * 0.02
        base[2:] = torch.tensor([[0.0, 0.0, 0.0], [0.02, 0.0, 0.0]]) + base[2:] * 0.1
        start.append(base)
        now.append(base + torch.randn((4, 3), generator=generator) * 0.003)
        hinges.append([4 * index, 4 * index + 1, 4 * index + 2, 4 * index + 3])
    cases["made"] = {"names": [name for name, _, _ in made], "start": torch.cat(start), "now": torch.cat(now), "hinges": hinges}
    # A fixture scene's hinges, shared vertices: the draped start and a slightly moved copy.
    scene = json.loads((SCENES / f"{NAMES[0]}.json").read_text(encoding="utf-8"))
    positions = torch.tensor(scene["positions"], dtype=torch.float32).reshape(-1, 3)
    faces = torch.tensor(scene["triangles"]).reshape(-1, 3).tolist()
    cases["scene"] = {"names": [NAMES[0]], "fingerprint": fingerprint(scene), "start": positions,
                      "now": positions + torch.randn(positions.shape, generator=generator) * 0.002, "hinges": mesh_hinges(faces)}
    out = {"dampFactor": coefficient_scale, "cases": {}}
    for key, case in cases.items():
        count = len(case["hinges"])
        weight = (torch.rand(count, generator=generator) * 9.9e-4 + 1e-5).float()       # edge_ke x rest length
        rest_angle = ((torch.rand(count, generator=generator) - 0.5) * 0.4).float()     # the library's own term only
        damping = bending_damping.BendingDamping(torch.tensor(case["hinges"], device=DEVICE), (coefficient_scale * weight).to(DEVICE))
        start_d, now_d = case["start"].to(DEVICE), case["now"].to(DEVICE)
        gradient = torch.zeros_like(now_d)
        damping.add_gradient(now_d, start_d, gradient)
        value = damping.energy(now_d, start_d)
        torch.cuda.synchronize()
        out["cases"][key] = {
            "names": case["names"], "fingerprint": case.get("fingerprint"),
            "hinges": [v for hinge in case["hinges"] for v in hinge], "weight": floats(weight), "restAngle": floats(rest_angle),
            "start": floats(case["start"]), "now": floats(case["now"]), "gradient": floats(gradient), "energy": float(value),
        }
    return out


def write(name: str, data: dict) -> None:
    (OUT / f"{name}.json").write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    print(f"{name}: written")


write("p2", p2())
write("p3", p3())
