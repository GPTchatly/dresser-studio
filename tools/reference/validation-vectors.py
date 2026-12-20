"""ONLINE: reference answers of the local engine's backend/validation.py.

Runs every case below through the original Python (validate_scene, validate_step, validate_motion,
initial_preflight) and writes what it returned or refused, word for word, to
tests/fixtures/validation-parity.json. tests/engine-validation.test.mjs then holds the TypeScript port in
src/engine/ to the same answers, without needing Python.

The cases are those of backend/tests/test_validation.py, plus the refusals Stage 2's acceptance names
(60,001 vertices, a non-finite coordinate, a stitch or triangle index out of range). Cases that only
Python can express are left out: an integral float such as 1.0 is an integer in JavaScript, as it is in
the JSON the browser sends.

Usage (reads the original project, writes only the fixture):
  python -I tools/reference/validation-vectors.py ../dresser-studio
"""
from __future__ import annotations

from copy import deepcopy
import json
import math
from pathlib import Path
import sys
from unittest.mock import patch

ORIGINAL = Path(sys.argv[1] if len(sys.argv) > 1 else "../dresser-studio").resolve()
OUTPUT = Path(__file__).resolve().parents[2] / "tests" / "fixtures" / "validation-parity.json"
sys.path.insert(0, str(ORIGINAL))
from backend import validation as v  # noqa: E402


def scene(points=None, triangles=None):
    points = points if points is not None else [0, 0, 0, 1, 0, 0, 0, 1, 0]
    triangles = triangles if triangles is not None else [0, 1, 2]
    return {
        "protocol": 1, "rest": points.copy(), "positions": points.copy(), "triangles": triangles.copy(),
        "stitches": [], "stitchRatios": [], "pins": [], "pinTargets": [],
        "assemblyAnchors": [], "assemblyHold": [], "body": {"positions": [], "triangles": []},
        "fabric": {"weightGsm": 180, "drapeStiffness": 0.6}, "quality": "balanced", "windStrength": 0,
    }


def two_triangles(first, second):
    return scene([coordinate for point in first + second for coordinate in point], [0, 1, 2, 3, 4, 5])


def cube_body():
    return {
        "positions": [-1,-1,-1, 1,-1,-1, 1,1,-1, -1,1,-1, -1,-1,1, 1,-1,1, 1,1,1, -1,1,1],
        "triangles": [0,2,1, 0,3,2, 4,5,6, 4,6,7, 0,1,5, 0,5,4, 3,7,6, 3,6,2, 0,4,7, 0,7,3, 1,2,6, 1,6,5],
    }


def with_(data, **changes):
    data = deepcopy(data)
    for key, value in changes.items():
        data[key] = value
    return data


def edit(data, path, value):
    data = deepcopy(data)
    target = data
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value
    return data


def packed(code, values):
    from array import array
    import base64
    data = array(code, values)
    if sys.byteorder != "little":
        data.byteswap()
    return base64.b64encode(data.tobytes()).decode("ascii")


def motion(steps=2, bones=2, vertices=3, matrices=None, indices=None, weights=None):
    identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]
    return {"boneCount": bones, "steps": steps,
            "matrices": packed("f", matrices if matrices is not None else identity * ((steps + 1) * bones)),
            "skinIndices": packed("H", indices if indices is not None else [0, 1, 0, 0] * vertices),
            "skinWeights": packed("f", weights if weights is not None else [0.75, 0.25, 0, 0] * vertices)}


def grid(columns, rows, z):
    positions = [coordinate for y in range(rows + 1) for x in range(columns + 1) for coordinate in (x * 0.01, y * 0.01, z)]
    triangles = []
    for y in range(rows):
        for x in range(columns):
            a = y * (columns + 1) + x; b = a + 1; c = a + columns + 1; d = c + 1
            triangles.extend([a, b, c, b, d, c])
    return positions, triangles


# Large inputs are stored as recipes the test expands the same way (see expand() and the test's own copy).
def grid_recipe(columns, rows, z):
    return {"$grid": [columns, rows, z]}, {"$gridTriangles": [columns, rows]}


def repeat(value, count):
    return {"$repeat": [value, count]}


def expand(value):
    if isinstance(value, dict):
        if "$grid" in value:
            return grid(*value["$grid"])[0]
        if "$gridTriangles" in value:
            return grid(value["$gridTriangles"][0], value["$gridTriangles"][1], 0)[1]
        if "$repeat" in value:
            return [value["$repeat"][0]] * value["$repeat"][1]
        return {key: expand(item) for key, item in value.items()}
    if isinstance(value, list):
        return [expand(item) for item in value]
    return value


CASES: list[dict] = []


def case(name, kind, value, **options):
    CASES.append({"name": name, "kind": kind, "input": value, **options})


# --- validate_scene (SceneTests) ------------------------------------------------------------------
valid = scene()
valid.update(pins=[2, 0], pinTargets=[0, 1.1, 0, 0, 0.1, 0], assemblyAnchors=[1], assemblyHold=[0, 1, 2],
             pieces=[{"id": "front", "startVertex": 0, "vertexCount": 3}])
case("valid scene preserves all coordinates", "scene", valid)
for index, bad in enumerate([None, [], "scene", {"protocol": 1}]):
    case(f"missing or non-object request {index}", "scene", bad)
for index, bad in enumerate([True, math.nan, math.inf, -math.inf, "0", [0], 10**400, 1001]):
    case(f"bad coordinate {index}", "scene", edit(scene(), ["positions", 0], bad))
popped = scene(); popped["positions"].pop()
case("coordinates not in threes", "scene", popped)
case("triangle collapses at float32", "scene", scene([1,0,0, 1 + 1e-8,0,0, 1,1,0]))
for index, bad in enumerate([True, -1, 3, 1.5]):
    case(f"bad triangle index {index}", "scene", edit(scene(), ["triangles", 0], bad))
for key, bad in [("protocol", True), ("protocol", 2), ("quality", "ultra"), ("quality", 3)]:
    case(f"bad {key} {bad!r}", "scene", with_(scene(), **{key: bad}))
for key in ["rest", "positions"]:
    data = scene(); data[key][6:9] = [2, 0, 0]
    case(f"degenerate {key} triangle", "scene", data)
case("triangle repeats a vertex", "scene", with_(scene(), triangles=[0, 0, 1]))
case("unused vertex", "scene", scene([0,0,0, 1,0,0, 0,1,0, 3,3,3]))
case("non-manifold edge", "scene", scene([0,0,0, 1,0,0, 0,1,0, 0,-1,0, 0,0,1], [0,1,2, 1,0,3, 0,1,4]))
case("duplicate triangle", "scene", scene(triangles=[0,1,2, 2,1,0]))
case("duplicate pins", "scene", with_(scene(), pins=[1, 1], pinTargets=[1,0,0,1,0,0]))
case("pin without targets", "scene", with_(scene(), pins=[1]))
case("anchor outside hold", "scene", with_(scene(), assemblyAnchors=[1]))
anchored = with_(scene(), assemblyAnchors=[1], assemblyHold=[0, 1, 2])
case("anchor inside hold", "scene", anchored)
unpinned = deepcopy(anchored); del unpinned["pins"]; del unpinned["pinTargets"]
case("pins omitted", "scene", unpinned)
stitched = with_(scene(), stitches=[0, 1, 2], stitchRatios=[0.25])
case("valid stitch", "scene", stitched)
for index, ratios in enumerate([[], [True], [-0.1], [1.01], [math.nan]]):
    case(f"bad stitch ratios {index}", "scene", with_(stitched, stitchRatios=ratios))
textile = {"weightGsm": 82, "drapeStiffness": 0.25, "model": 2, "bendingRigidity": 1.5e-6, "shearModulus": 15,
           "warpStiffness": 120, "weftStiffness": 100, "compression": 0.5, "friction": 0.35, "clothFriction": 0.25,
           "grain": {"front": 45, "back": -90}}
case("woven fabric", "scene", with_(scene(), fabric=deepcopy(textile)))
case("woven fabric without grain", "scene", with_(scene(), fabric={k: val for k, val in textile.items() if k != "grain"}))
for key, value in [("model", 3), ("bendingRigidity", 0), ("shearModulus", 600), ("warpStiffness", -1),
                   ("compression", 1.5), ("friction", math.nan), ("grain", {"front": 400}), ("grain", []), ("grain", {"": 0}),
                   ("grain", {"it's": 400}), ("grain", {"x" * 257: 1}), ("bendingRigidity", 2e-3)]:
    case(f"bad woven {key} {str(value)[:20]}", "scene", with_(scene(), fabric={**deepcopy(textile), key: value}))
case("woven fabric without shearModulus", "scene", with_(scene(), fabric={k: val for k, val in textile.items() if k != "shearModulus"}))
classic = {"weightGsm": 110, "drapeStiffness": 0.3, "friction": 0.3, "clothFriction": 0.2}
case("classic fabric frictions kept, others dropped", "scene", with_(scene(), fabric={**classic, "shearModulus": 25}))
for key, value in (("friction", 1.6), ("clothFriction", -0.1), ("friction", math.nan)):
    case(f"bad classic {key} {value}", "scene", with_(scene(), fabric={**classic, key: value}))
for weight in [20, 1200]:
    case(f"weight {weight}", "scene", edit(scene(), ["fabric", "weightGsm"], weight))
for key, value in [("weightGsm", 0), ("weightGsm", 1201), ("drapeStiffness", -0.1), ("drapeStiffness", True)]:
    case(f"bad fabric {key} {value}", "scene", edit(scene(), ["fabric", key], value))
case("fabric missing weight", "scene", with_(scene(), fabric={"drapeStiffness": 0.5}))
case("fabric not an object", "scene", with_(scene(), fabric=[1]))
for value in [-1, 2.1, False]:
    case(f"bad wind {value}", "scene", with_(scene(), windStrength=value))
case("cloth vertex limit patched to 2", "scene", scene(), limits={"maxClothVertices": 2})
for value in v.FRICTION_SLIP_RANGE + (0.001,):
    case(f"friction slip {value}", "scene", with_(scene(), drapeFrictionSlip=value))
for value in [0, 0.00005, 0.02, True, "0.001"]:
    case(f"bad friction slip {value!r}", "scene", with_(scene(), drapeFrictionSlip=value))
case("body with points and no triangles", "scene", edit(scene(), ["body", "positions"], [0, 0, 0]))
overlap = with_(scene(), pieces=[{"id": "a", "startVertex": 0, "vertexCount": 2}, {"id": "b", "startVertex": 1, "vertexCount": 2}])
case("overlapping pieces", "scene", overlap)
case("piece beyond the cloth", "scene", edit(overlap, ["pieces", 1, "startVertex"], 2))
case("duplicate piece id", "scene", with_(scene(), pieces=[{"id": "a", "startVertex": 0, "vertexCount": 1}, {"id": "a", "startVertex": 1, "vertexCount": 1}]))
case("piece id with a quote", "scene", with_(scene(), pieces=[{"id": "it's", "startVertex": 1, "vertexCount": 3}]))
case("piece missing id", "scene", with_(scene(), pieces=[{"startVertex": 0, "vertexCount": 3}]))
case("pieces not a list", "scene", with_(scene(), pieces={"a": 1}))
# Stage 2 acceptance: refused before anything reaches the GPU, each with its message.
case("60,001 vertices", "scene", with_(scene(), rest=repeat(0, 60_001 * 3), positions=repeat(0, 60_001 * 3)))
case("60,000 vertices pass the size limit", "scene", with_(scene(), rest=repeat(0, 60_000 * 3), positions=repeat(0, 60_000 * 3)))
case("non-finite rest coordinate", "scene", edit(scene(), ["rest", 4], math.inf))
case("stitch index out of range", "scene", with_(scene(), stitches=[0, 1, 3], stitchRatios=[0]))
case("stitch triple incomplete", "scene", with_(scene(), stitches=[0, 1], stitchRatios=[0]))
case("triangle index out of range", "scene", with_(scene(), triangles=[0, 1, 7]))
case("body triangle index out of range", "scene", with_(scene(), body={"positions": [0,0,0, 1,0,0, 0,0,1], "triangles": [0, 1, 3]}))
case("body coordinate beyond 1000 m", "scene", with_(scene(), body={"positions": [0,0,0, 1,0,0, 0,0,1001], "triangles": [0, 1, 2]}))
case("missing body", "scene", {k: val for k, val in scene().items() if k != "body"})
case("missing triangles", "scene", {k: val for k, val in scene().items() if k != "triangles"})

# --- validate_step (StepTests) --------------------------------------------------------------------
case("minimal step", "step", {"steps": 4}, vertexCount=3)
case("complete controls", "step", {"steps": 8, "pins": [2,0], "pinTargets": [0,1,0,0,0,0], "grab": {"vertex": 1, "target": [1,0.2,0]},
                                   "fabric": {"weightGsm": 1200, "drapeStiffness": 1}, "windStrength": 2}, vertexCount=3)
case("explicit release", "step", {"steps": 1, "grab": None, "pins": []}, vertexCount=3)
case("woven fabric step", "step", {"steps": 1, "fabric": textile}, vertexCount=3)
for steps in [0, 9, True, 1.5]:
    case(f"bad steps {steps}", "step", {"steps": steps}, vertexCount=3)
for index, grab in enumerate([{"vertex": 3, "target": [0,0,0]}, {"vertex": 0, "target": [0,0]}, {"vertex": False, "target": [0,0,0]},
                              {"vertex": 0}, [1], {"vertex": 0, "target": [0, 0, math.nan]}]):
    case(f"bad grab {index}", "step", {"steps": 1, "grab": grab}, vertexCount=3)
case("pin targets without pins", "step", {"steps": 1, "pinTargets": [0,0,0]}, vertexCount=3)
case("step not an object", "step", [1], vertexCount=3)
case("step missing steps", "step", {}, vertexCount=3)
case("bad step wind", "step", {"steps": 1, "windStrength": 3}, vertexCount=3)

# --- validate_motion (MotionTests) ----------------------------------------------------------------
case("valid motion", "motion", motion(), bodyVertexCount=3)
bad_motions = [
    ("one pose short", motion(matrices=[1.0] * 60)), ("one vertex short", motion(indices=[0, 1, 0, 0] * 2)),
    ("weights not base64", dict(motion(), skinWeights="not base64!")), ("matrices not text", dict(motion(), matrices=[1, 2, 3])),
    ("zero steps", dict(motion(), steps=0)), ("too many steps", dict(motion(), steps=v.MAX_MOTION_STEPS + 1)),
    ("boolean bone count", dict(motion(), boneCount=True)), ("no skin indices", {k: val for k, val in motion().items() if k != "skinIndices"}),
    ("bad padding", dict(motion(), skinWeights=motion()["skinWeights"][:-1])),
]
for name, request in bad_motions:
    case(f"motion {name}", "motion", request, bodyVertexCount=3)
identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] * 6
case("motion with a NaN pose", "motion", motion(matrices=[math.nan] + identity[1:]), bodyVertexCount=3)
case("motion beyond 1000 m", "motion", motion(matrices=[2000.0] + identity[1:]), bodyVertexCount=3)
case("motion with an unknown bone", "motion", motion(indices=[0, 2, 0, 0] * 3), bodyVertexCount=3)
for index, weights in enumerate(([0.5, 0.25, 0, 0] * 3, [1.5, -0.5, 0, 0] * 3, [math.inf, 0, 0, 0] * 3)):
    case(f"motion with bad weights {index}", "motion", motion(weights=weights), bodyVertexCount=3)
case("motion with leg relief", "motion", dict(motion(), legRelief={"left": [0], "right": [1, 2]}), bodyVertexCount=3)
for index, relief in enumerate(({"left": [0]}, {"left": [], "right": [1]}, {"left": [0, 1], "right": [1]},
                                {"left": [0, 0], "right": [1]}, {"left": [0], "right": [3]}, {"left": [0.5], "right": [1]}, [0, 1])):
    case(f"motion with bad leg relief {index}", "motion", dict(motion(), legRelief=relief), bodyVertexCount=3)

# --- initial_preflight (PreflightTests) -----------------------------------------------------------
case("separated layers", "preflight", two_triangles([(0,0,0),(1,0,0),(0,1,0)], [(0,0,0.006),(1,0,0.006),(0,1,0.006)]))
case("float32 coplanar layers", "preflight", two_triangles([(0,0,1),(1,0,1),(0,1,1)], [(0,0,1 + 1e-8),(1,0,1 + 1e-8),(0,1,1 + 1e-8)]))
coplanar = two_triangles([(0,0,0),(1,0,0),(0,1,0)], [(0.1,0.1,0),(0.7,0.1,0),(0.1,0.7,0)])
coplanar["pieces"] = [{"id": "front", "startVertex": 0, "vertexCount": 3}, {"id": "back", "startVertex": 3, "vertexCount": 3}]
case("coplanar overlap", "preflight", coplanar)
case("non-coplanar crossing", "preflight", two_triangles([(0,0,0),(1,0,0),(0,1,0)], [(0.2,0.2,-1),(0.2,0.2,1),(0.8,0.2,0)]))
case("boxes alone", "preflight", two_triangles([(0,0,0),(1,0,0),(0,1,0)], [(0.8,0.8,0),(1.2,0.8,0),(0.8,1.2,0)]))
for index, (pts, faces) in enumerate([([0,0,0, 1,0,0, 0,1,0, 1,1,0], [0,1,2, 1,3,2]), ([0,0,0, 1,0,0, 0,1,0, 0,0,1], [0,1,2, 1,0,3]),
                                      ([0,0,0, 1,0,0, 0,1,0, -1,0,0, 0,-1,1], [0,1,2, 0,3,4])]):
    case(f"shared edge or point {index}", "preflight", scene(pts, faces))
case("nearly coplanar neighbours", "preflight", scene([0.20175039768218994,0.8617857098579407,0.0957244411110878,
    0.20891810953617096,0.8199999928474426,0.09554905444383621, 0.19992412626743317,0.8703571557998657,0.09572441130876541,
    0.20357665419578552,0.8532142639160156,0.09572446346282959], [0,1,2, 3,1,0]))
fan = scene([-0.18707355856895447,0.8617857098579407,-0.03563423827290535, -0.19573873281478882,0.8199999928474426,-0.035546477884054184,
             -0.18902930617332458,0.8532142639160156,-0.03563424199819565, -0.18316203355789185,0.878928542137146,-0.03563423082232475,
             -0.18511779606342316,0.8703571557998657,-0.03563423454761505], [0,1,2, 3,1,4])
fan["body"] = {"positions": [-3,0,-3, -3,0,3, 3,0,3, 3,0,-3], "triangles": [0,1,2, 0,2,3]}
case("nearly coplanar boundary fan", "preflight", fan)
case("exact coplanarity of a narrow overlap", "preflight", scene([0,0,0, 1,1,1, 0.5,0.5000001192092896,0.5, 0.25,0.2500000298023224,0.25], [0,1,2, 1,0,3]))
case("neighbour face overlap", "preflight", scene([0,0,0, 1,0,0, 0,1,0, 0.2,0.2,0], [0,1,2, 1,0,3]))
case("shared vertex and a crossing segment", "preflight", scene([0,0,0, 1,0,0, 0,1,0, 0.5,0.5,-1, 0.5,0.5,1], [0,1,2, 0,3,4]))
unsewn = two_triangles([(0,0,0),(1,0,0),(0,1,0)], [(1,0,0),(1,1,0),(0,1,0)])
case("unsewn coincident boundary", "preflight", unsewn)
case("sewn coincident boundary", "preflight", with_(unsewn, stitches=[1,3,4, 2,4,5], stitchRatios=[0, 1]))
case("interpolated stitch T-junction", "preflight", with_(two_triangles([(0,0,0),(1,0,0),(0,1,0)], [(0.5,0.5,0),(1.5,0.5,0),(0.5,1.5,0)]),
                                                         stitches=[3,1,2], stitchRatios=[0.5]))
for index, body_points in enumerate([[0.2,0.2,-1, 0.2,0.2,1, 0.8,0.2,0], [0.1,0.1,0, 0.7,0.1,0, 0.1,0.7,0]]):
    case(f"cloth through body {index}", "preflight", with_(scene(), body={"positions": body_points, "triangles": [0,1,2]}))
case("panel inside a closed body", "preflight", with_(scene([0,0,0, 0.2,0,0, 0,0.2,0]), body=cube_body()))
outside = with_(scene([2,0,0, 2,0.2,0, 2,0,0.2]), body=cube_body())
outside["body"]["positions"].extend([-5,-2,-5, 5,-2,-5, 5,-2,5, -5,-2,5])
outside["body"]["triangles"].extend([8,10,9, 8,11,10])
case("outside a closed body over an open floor", "preflight", outside)
case("pair limit patched to 0", "preflight", scene([0,0,0, 1,0,0, 0,1,0, 1,1,0], [0,1,2, 1,3,2]), limits={"maxPairs": 0})
cloth_points, cloth_faces = grid_recipe(40, 25, 0.02)
body_points, body_faces = grid_recipe(150, 90, 0)
broad = with_(scene(), body={"positions": body_points, "triangles": body_faces})
broad["rest"] = broad["positions"] = cloth_points
broad["triangles"] = cloth_faces
case("broad phase separates large planar meshes", "preflight", broad)
# Extra: a panel that straddles a closed body (ambiguous), a cloth through the floor, a dense crumpled sheet.
straddle = with_(scene([0.5,0,0, 1.5,0,0, 0.5,0.3,0]), body=cube_body())
case("panel half inside a closed body", "preflight", straddle)
floored = with_(scene([0,-0.1,0, 1,0.1,0, 0,0.1,1]), body={"positions": [-3,0,-3, -3,0,3, 3,0,3, 3,0,-3], "triangles": [0,1,2, 0,2,3]})
case("cloth through the floor", "preflight", floored)
wave_points, wave_faces = grid(20, 20, 0)
for index in range(0, len(wave_points), 3):
    wave_points[index + 2] = round(0.02 * math.sin(wave_points[index] * 40) * math.cos(wave_points[index + 1] * 30), 6)
case("folded sheet clears", "preflight", scene(wave_points, wave_faces))
folded = scene(wave_points + [0.05, 0.05, -0.05, 0.15, 0.05, 0.05, 0.05, 0.15, 0.05], wave_faces + [441, 442, 443])
case("a loose triangle through a folded sheet", "preflight", folded)


def encode(value):
    """JSON with the numbers JSON cannot spell (NaN, infinities, integers beyond a double) tagged."""
    if isinstance(value, bool) or value is None or isinstance(value, str):
        return value
    if isinstance(value, int):
        return value if abs(value) < 2**53 else {"$number": "Infinity" if value > 0 else "-Infinity"}
    if isinstance(value, float):
        if math.isnan(value):
            return {"$number": "NaN"}
        if math.isinf(value):
            return {"$number": "Infinity" if value > 0 else "-Infinity"}
        return value
    if isinstance(value, dict):
        return {key: encode(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [encode(item) for item in value]
    if hasattr(value, "tolist"):
        return encode(value.tolist())
    raise TypeError(f"cannot encode {type(value).__name__}")


def run(entry):
    kind, value = entry["kind"], expand(deepcopy(entry["input"]))
    limits = entry.get("limits", {})
    patches = []
    if "maxClothVertices" in limits:
        patches.append(patch.object(v, "MAX_CLOTH_VERTICES", limits["maxClothVertices"]))
    if "maxPairs" in limits:
        patches.append(patch.object(v, "MAX_PREFLIGHT_PAIRS", limits["maxPairs"]))
    for item in patches:
        item.start()
    try:
        if kind == "scene":
            result = v.validate_scene(value)
        elif kind == "step":
            result = v.validate_step(value, entry["vertexCount"])
        elif kind == "motion":
            result = v.validate_motion(value, entry["bodyVertexCount"])
        else:
            result = v.initial_preflight(v.validate_scene(value))
            result.pop("seconds")
        return {"result": encode(result)}
    except Exception as error:  # every refusal, whatever its class, is recorded as it reads
        answer = {"error": type(error).__name__, "message": str(error)}
        if hasattr(error, "report"):
            answer["report"] = encode(error.report)
        return answer
    finally:
        for item in patches:
            item.stop()


def main():
    names = [entry["name"] for entry in CASES]
    duplicates = {name for name in names if names.count(name) > 1}
    if duplicates:
        raise SystemExit(f"duplicate case names: {sorted(duplicates)}")
    output = []
    for entry in CASES:
        output.append({**{key: encode(value) for key, value in entry.items()}, "expect": run(entry)})
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps({"source": "backend/validation.py of the local Dresser engine", "python": sys.version.split()[0],
                       "cases": output}, separators=(",", ":"), allow_nan=False)
    OUTPUT.write_text(text, encoding="utf-8", newline="\n")
    refused = sum(1 for entry in output if "error" in entry["expect"])
    print(f"{len(output)} cases ({refused} refused) written to {OUTPUT} ({len(text):,} bytes)")


main()
