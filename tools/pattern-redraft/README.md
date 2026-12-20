# Default dress redraft (2026-12-16)

Working files behind the new default pattern of `src/data/templates.ts`
(template `long-dress-1`). The scripts
find the app two folders up, run from any working folder, and are never deployed (`.vercelignore`). What they write
(`out/`, `app-out/`, `app-walk/`) is not kept in git.

- `gen.mjs`: the parametric draft. `build(params)` returns pieces and seam links. `armCtl: [t, drop]` shapes the front
  armhole: a small `t` makes it drop straight down from the strap before it curves out to the side seam.
- `final.mjs`: the parameters of the shipped draft (second version, same day: 300 mm straps, `armCtl [0.03, 13]`).
  `node emit.mjs final.mjs` prints the template block; `node swap.mjs <templates.ts> <old block> <new block> --write`
  replaces it only if the old block is found exactly once. `final-first-cut.mjs` is the first version (330 mm straps).
- Why the second version: the first one showed a "loop" in a side view. Its front armhole left the strap sideways and
  stood 25–28 mm off the body in front of the armpit, and its 330 mm straps stretched about 17% in the soft Classic
  silk, so the whole front hung about 3 cm low (bust point 1211 instead of 1240). Judge such things with `armgap.mjs`
  (gap of each armhole point to the padded body: touching reads 6.4–6.5 mm at balanced), `landmarks.mjs` (3D height of
  the bust point, CF top, CB top), `render2.mjs` (close shoulder views, each piece its own colour) and
  `appcompare.mjs` (the real app, headless, with variants swapped in). The remaining thin sliver at the strap's outer
  corner is the bodice spanning from the engine's padded bust: cloth over the bust stays 11–26 mm off the visible skin
  by design of `src/physics/bodyProxy.ts`.
- `run.mjs`: drape and walk harness. It runs the built `dist` sim worker in headless Chrome with a temporary profile
  and a random port, and reports seams, gaps, stretch, side-seam plumb line, strap anchors and walk drift.
  Usage: `node run.mjs final.mjs --walk [--quality preview|balanced|precise] [--tag name]`. Pass `current` instead of a
  file to run the template as built. It needs `npm run build` and `npm run build:tests` in the app's folder
  first, and writes to `out/`.
- `meshcheck.mjs`, `short.mjs`: mesher checks (shortest edge, NaN, darts recognised, seam pair lengths).
- `arcs.mjs`, `hull.mjs`, `body2.mjs`, `geo.mjs`: measurements of the default mannequin (half girths per side-seam
  plane, convex-hull girths, path lengths).
- `renders/before-after.png`: the old default against the new one, balanced quality.
- `renders/app-side-first-cut-vs-shipped.png`, `renders/shoulder-by-piece-first-cut-vs-shipped.png`: the loop in the
  first version against the shipped one.

Third version (2026-12-16, evening): `final.mjs` now has `pivotDeg: 36` (was 25); the second version is kept as
`final-v2-v10a.mjs`. Everything else is unchanged, including the point count, so seam numbering stays the same.
- Why: the second version folded sharply on the front armhole just below the strap's outer corner (crease 111° at
  balanced). The strap pulls the bodice up and in, the underarm edge wraps the body and pulls back, and the armhole
  edge between them was about 4 mm longer than the 3D distance it had to span, so it buckled into a hook where the body
  falls away in front of the armpit. A bigger pivot moves that armhole gape into the side bust dart: the armhole is
  almost level in the flat pattern and swings into one straight diagonal when the dart is sewn. Crease 43° balanced,
  26° precise; armhole gap to the padded body 12.4 mm (was 20.1); walk seams 1.06 mm, straps drift 4.2–4.5 mm sideways.
  Variants 13a–15c (pivot 28–36, other armhole curves, narrower straps) were tried; only the pivot helped.
- The starting arrangement had a crumpled top in this cut (creases up to 124° before Simulate). That was the oval wrap
  in `src/physics/clothMesh.ts`: each row's half width jumps where the dart tip, the steep armhole and the stepped
  hem end a row early. The wrap now never lets a row be narrower than a wider row nearby less 1 mm per mm of height
  (`wrapHalfWidthMm`). The first default dress and the tee start exactly as before (0.0000 mm change). This cut's worst
  starting crease is 66–74°. The settled drape does not depend on it: a smoothed start gave the same drape.
- Tools added: `fold.mjs <variant> <drape.f32|init|init-ss> [quality] [minDeg]` (crease angles with pattern
  coordinates), `regions.sh` (worst crease per region), `section.mjs` (cross-sections through cloth, skin and padded
  body), `render3.mjs` (close renders), `smoothstart.mjs`, `dumpstart.mjs`, `startdiff.mjs` (starting positions),
  `flipped.mjs`, `xycheck.mjs` (folded-over triangles), `appclose.mjs` and `appside.mjs` (the real app, headless:
  close views before Simulate and after Settled), `crop2.mjs`, `side.mjs` (picture crops and pairs).
  `renders-v3/` holds the fold and the start before and after, and `cmp-34.png` (second against third version).

The parity tests keep the first cut as `tests/fixtures/dress-cut-v1.json` (fixture kind `dress-v1`). The local
engine's references in `tests/fixtures/patch-vectors/p1.json` and `p2.json` were recorded on that cut.

Look of the sheets (2026-12-18): the scripts draw in the app's "Pattern Sheet" look (`DESIGN.md`). `sheet-style.mjs` holds the colours, the mark, the sheet with its ink-blue bar, figures and captions, the
key, and the piece colours of `render2.mjs` and `render3.mjs`; `run.mjs` `draw()` repeats the few values it needs
because it runs inside the page. `side.mjs` takes the sheet's title from `TITLE`; `section.mjs` puts `LABEL` in its key.
- The five side-by-side sheets (`renders/before-after.png`, `renders/app-side-first-cut-vs-shipped.png`,
  `renders-v3/fold-before-after.png`, `start-before-after.png`, `cmp-34.png`) were re-made from the pictures already in
  them, pixel for pixel. The raw renders stay as recorded.
- `render2.mjs` and `render3.mjs` shade the cloth's other side darker. Both tell the sides apart by triangle winding,
  which differs between front and back pieces, so one side's outside can show as "other side".
