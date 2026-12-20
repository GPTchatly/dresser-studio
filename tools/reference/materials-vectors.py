"""ONLINE: reference answers of the local engine's fabric mapping.

Runs a table of fabrics through the original backend/nedo_engine.py material_parameters and
thread_parameters (every quality, the 40 g/m2 jersey at precise included) and writes what they returned
or refused to tests/fixtures/materials-parity.json. tests/engine-materials.test.mjs then holds the
TypeScript port in src/engine/materials.ts to the same answers, to 1e-6 relative, without needing Python.

mean_hinge_length is written with PyTorch, which this machine has no copy of; the mesh cases below are
answered by MEAN_HINGE_LENGTH, the same steps in plain Python over float32 coordinates, and checked
first against the original's own test (two triangles sharing their 50 mm diagonal).

Usage (reads the original project, writes only the fixture):
  python -I tools/reference/materials-vectors.py ../dresser-studio
"""
from __future__ import annotations

import json
import math
from pathlib import Path
import random
import struct
import sys

ORIGINAL = Path(sys.argv[1] if len(sys.argv) > 1 else "../dresser-studio").resolve()
OUTPUT = Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "materials-parity.json"
sys.path.insert(0, str(ORIGINAL))
from backend import nedo_engine as engine  # noqa: E402  (importing it does not import PyTorch)

QUALITIES = ("preview", "balanced", "precise")
HINGES = (0.005, 0.017, 0.024, 0.031)


def textile(weight, stiffness, bending, shear, warp, weft, compression, friction, cloth_friction, **extra):
    return {"weightGsm": weight, "drapeStiffness": stiffness, "model": 2, "bendingRigidity": bending,
            "shearModulus": shear, "warpStiffness": warp, "weftStiffness": weft, "compression": compression,
            "friction": friction, "clothFriction": cloth_friction, **extra}


FABRICS = []
# Classic physics over the whole range of both controls, without and with the fabric's own frictions.
for weight in (20, 40, 82, 110, 180, 220, 400, 1200):
    for stiffness in (0, 0.1, 0.25, 0.3, 0.55, 0.72, 1):
        FABRICS.append((f"classic {weight} g/m2, stiffness {stiffness}", {"weightGsm": weight, "drapeStiffness": stiffness}))
FABRICS += [
    ("classic with frictions", {"weightGsm": 110, "drapeStiffness": 0.3, "friction": 0.3, "clothFriction": 0.2}),
    ("classic with zero friction", {"weightGsm": 82, "drapeStiffness": 0.25, "friction": 0, "clothFriction": 1.5}),
    ("classic with one friction", {"weightGsm": 180, "drapeStiffness": 0.55, "friction": 0.6}),
    # The editor's presets in "Woven / knit" physics (src/data/templates.ts), at their own Stiffness.
    ("silk charmeuse (woven)", textile(82, 0.25, 1.5e-6, 15, 41, 35, 0.5, 0.35, 0.25)),
    ("jersey 180 (knit)", textile(180, 0.55, 5e-6, 12, 185, 30, 0.5, 0.6, 0.6)),
    ("linen 220 (woven)", textile(220, 0.72, 2.8e-5, 60, 133, 115, 0.5, 0.5, 0.5)),
    ("satin (woven)", textile(110, 0.3, 6e-6, 25, 77, 66, 0.5, 0.3, 0.2)),
    # A 40 g/m2 jersey: at precise its threads are capped hard (the cap is 48 - 32.7 N/m).
    ("jersey 40 (knit)", textile(40, 0.4, 2e-6, 15, 400, 60, 0.3, 0.6, 0.6)),
    # So light and so firm in shear that the cap is zero at every quality.
    ("jersey 40, shear 60", textile(40, 0.4, 2e-6, 60, 400, 60, 0.3, 0.6, 0.6)),
    ("edges of every textile range", textile(20, 0, 1e-8, 1, 0, 0, 0, 0, 0)),
    ("other edges of every textile range", textile(1200, 1, 1e-3, 500, 20000, 20000, 1, 1.5, 1.5)),
    ("threads exactly at the cap", textile(100, 0.5, 1e-5, 10, 2400 * 0.1 - 4 * 12 * 10 / 22, 0, 0.5, 0.5, 0.5)),
    ("a grainline does not change the material", textile(110, 0.3, 6e-6, 25, 77, 66, 0.5, 0.3, 0.2, grain={"front": 45})),
]

# Refusals, each with the local engine's message.
REFUSALS = [
    ("weight below 20", {"weightGsm": 19.5, "drapeStiffness": 0.5}, 0.02),
    ("weight above 1200", {"weightGsm": 1201, "drapeStiffness": 0.5}, 0.02),
    ("stiffness below 0", {"weightGsm": 200, "drapeStiffness": -0.1}, 0.02),
    ("stiffness above 1", {"weightGsm": 200, "drapeStiffness": 1.1}, 0.02),
    ("a zero hinge", {"weightGsm": 200, "drapeStiffness": 0.5}, 0.0),
    ("a negative hinge", {"weightGsm": 200, "drapeStiffness": 0.5}, -0.01),
    ("classic friction above 1.5", {"weightGsm": 110, "drapeStiffness": 0.3, "friction": 2.0}, 0.02),
    ("classic cloth friction below 0", {"weightGsm": 110, "drapeStiffness": 0.3, "clothFriction": -0.1}, 0.02),
    ("model 2 without its constants", {"weightGsm": 110, "drapeStiffness": 0.3, "model": 2}, 0.02),
    ("model 2 shear below 1", textile(110, 0.3, 6e-6, 0.5, 77, 66, 0.5, 0.3, 0.2), 0.02),
    ("model 2 bending above 1e-3", textile(110, 0.3, 2e-3, 25, 77, 66, 0.5, 0.3, 0.2), 0.02),
    ("model 2 bending below 1e-8", textile(110, 0.3, 1e-9, 25, 77, 66, 0.5, 0.3, 0.2), 0.02),
    ("model 2 friction below 0", textile(110, 0.3, 6e-6, 25, 77, 66, 0.5, -0.1, 0.2), 0.02),
]
THREAD_REFUSALS = [
    ("warp above 20000", textile(110, 0.3, 6e-6, 25, 20001, 66, 0.5, 0.3, 0.2)),
    ("weft below 0", textile(110, 0.3, 6e-6, 25, 77, -1, 0.5, 0.3, 0.2)),
    ("compression above 1", textile(110, 0.3, 6e-6, 25, 77, 66, 1.5, 0.3, 0.2)),
    ("shear above 500", textile(110, 0.3, 6e-6, 501, 77, 66, 0.5, 0.3, 0.2)),
]


def f32(value):
    return struct.unpack("<f", struct.pack("<f", value))[0]


def MEAN_HINGE_LENGTH(rest, triangles):
    """mean_hinge_length's steps in plain Python: unique sorted edges, those of count 2 (all when none)."""
    counts = {}
    for at in range(0, len(triangles), 3):
        a, b, c = triangles[at:at + 3]
        for u, v in ((a, b), (b, c), (c, a)):
            key = (min(u, v), max(u, v))
            counts[key] = counts.get(key, 0) + 1
    hinges = [key for key, count in counts.items() if count == 2] or list(counts)
    total = 0.0
    for u, v in hinges:
        total += math.dist(rest[3 * u:3 * u + 3], rest[3 * v:3 * v + 3])
    return total / len(hinges)


def grid(columns, rows, spacing, jitter, seed):
    """A flat sheet of columns x rows quads split into triangles, its corners moved by up to `jitter`."""
    generator = random.Random(seed)
    rest = []
    for row in range(rows + 1):
        for column in range(columns + 1):
            rest += [f32(column * spacing + generator.uniform(-jitter, jitter)),
                     f32(row * spacing + generator.uniform(-jitter, jitter)), f32(0.0)]
    triangles = []
    for row in range(rows):
        for column in range(columns):
            a = row * (columns + 1) + column
            b, c, d = a + 1, a + columns + 2, a + columns + 1
            triangles += [a, b, c, a, c, d]
    return rest, triangles


def answer(function):
    try:
        return {"result": function()}
    except Exception as error:  # every refusal, whatever its class, as it reads
        return {"error": type(error).__name__, "message": str(error)}


def main():
    # The plain-Python hinge length first answers the original's own test.
    square = [f32(x) for x in (0, 0, 0, 0.03, 0, 0, 0.03, 0.04, 0, 0, 0.04, 0)]
    assert abs(MEAN_HINGE_LENGTH(square, [0, 1, 2, 0, 2, 3]) - 0.05) < 1e-6
    materials = []
    for name, fabric in FABRICS:
        for hinge in HINGES:
            materials.append({"name": f"{name}, hinge {hinge}", "fabric": fabric, "hinge": hinge,
                              "expect": answer(lambda: engine.material_parameters(fabric, hinge))})
    for name, fabric, hinge in REFUSALS:
        materials.append({"name": name, "fabric": fabric, "hinge": hinge,
                          "expect": answer(lambda: engine.material_parameters(fabric, hinge))})
    threads = []
    for name, fabric in FABRICS + THREAD_REFUSALS:
        for quality in QUALITIES:
            threads.append({"name": f"{name}, {quality}", "fabric": fabric, "quality": quality,
                            "expect": answer(lambda: engine.thread_parameters(fabric, quality))})
    hinges = [{"name": "two triangles sharing a diagonal", "rest": square, "triangles": [0, 1, 2, 0, 2, 3]},
              {"name": "one triangle uses all its edges", "rest": square[:9], "triangles": [0, 1, 2]}]
    for columns, rows, spacing, jitter, seed in ((4, 3, 0.02, 0.0, 1), (12, 9, 0.017, 0.004, 2), (30, 20, 0.031, 0.01, 3)):
        rest, triangles = grid(columns, rows, spacing, jitter, seed)
        hinges.append({"name": f"sheet {columns}x{rows} at {spacing} m, jitter {jitter}", "rest": rest, "triangles": triangles})
    for entry in hinges:
        entry["expect"] = MEAN_HINGE_LENGTH(entry["rest"], entry["triangles"])
    capped = sum(1 for entry in threads if entry["expect"].get("result") and entry["expect"]["result"]["capped"])
    text = json.dumps({"source": "backend/nedo_engine.py of the local Dresser engine", "python": sys.version.split()[0],
                       "constants": {"TEXTILE_STRETCH_LIMIT": engine.TEXTILE_STRETCH_LIMIT,
                                     "TEXTILE_BULK_FRACTION": engine.TEXTILE_BULK_FRACTION,
                                     "HINGE_RIGIDITY_FACTOR": engine.HINGE_RIGIDITY_FACTOR,
                                     "SOFTEST_BENDING_RIGIDITY": engine.SOFTEST_BENDING_RIGIDITY,
                                     "CLASSIC_FRICTION": engine.CLASSIC_FRICTION},
                       "materials": materials, "threads": threads, "hinges": hinges},
                      separators=(",", ":"), allow_nan=False)
    OUTPUT.write_text(text, encoding="utf-8", newline="\n")
    print(f"{len(materials)} material cases, {len(threads)} thread cases ({capped} capped), {len(hinges)} hinge cases"
          f" written to {OUTPUT} ({len(text):,} bytes)")


main()
