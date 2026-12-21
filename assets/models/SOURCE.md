# Female and male mannequin assets

Both mannequins use MakeHuman hm08. The shared model bundle keeps its
original filename, `makehuman-female.json`, for compatibility with the asset
loader. Its `male` block stores the adult male rest mesh, joint landmarks and
eye targets. Both models share triangle indices, UVs and the articulated rig.

## Source and permission

* Repository: https://github.com/makehumancommunity/makehuman
* Pinned source commit: `a8bc2d54ff0ac92e78ff71431b1023eda42bf482`
* Base mesh: https://github.com/makehumancommunity/makehuman/blob/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data/3dobjs/base.obj
* Adult female target: https://github.com/makehumancommunity/makehuman/blob/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data/targets/macrodetails/caucasian-female-young.target
* Adult male target: https://github.com/makehumancommunity/makehuman/blob/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data/targets/macrodetails/caucasian-male-young.target
* Male target SHA-256: `70e228ba7164737dae664454394536fc5935fa48d333c1a97d77e2dc6eacc5f5`
* Breast targets: https://github.com/makehumancommunity/makehuman/tree/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data/targets/breast
* Asset license: https://static.makehumancommunity.org/about/license.html
* Explicit permission to build another character generator from these assets:
  https://static.makehumancommunity.org/mpfb/faq/build_other_chargen.html

The core mesh, targets, skeleton data and weights are **CC0 1.0 Universal**. They
may be used, modified and redistributed commercially. The original full license
is included as `LICENSE.CC0.txt`. This app does not incorporate MakeHuman's GPL/AGPL
application code. It uses only the independently CC0-licensed graphical assets.

## Contents and transformations

* 13,524 vertices and 27,036 triangles, including blank eyeballs.
* 22 original sparse morph targets, plus source skin weights for breasts, arms and thighs, and
  (trousers, 2026-12-11) for each whole leg and foot, used to open the legs at the hip for trousers.
* Each target applied independently to the original base vertices. The retained
  vertices are sorted by original vertex index for both models. Each target's
  landmark and eye coordinates are the means of its joint helper vertices,
  translated and scaled along with the mesh, rounded to seven decimal places.
* Only the `body`, `helper-l-eye` and `helper-r-eye` surfaces are retained. The
  other helper cages, joint boxes, teeth/tongue placeholders and clothing cages are removed.
* Original quad surfaces are triangulated without changing the model's silhouette.
* Coordinates are converted to metres, Y-up, +Z toward the front, soles at Y=0;
  the rest meshes are normalized to 1.68 m. The initial heights are 1.70 m and 1.78 m.
* Runtime controls apply authored shape targets, body measurements and smooth
  skin-weighted pose transforms to this connected mesh.

The original source files are available at the pinned MakeHuman commit linked above.
This distribution contains the converted runtime assets and their full CC0 license.

Runtime JSON SHA-256:
`1525145cf51be94273c5cc1ed7bf8085cceb91a3d638e798fe7f43bf2be88c2c`

## Appearance data (display only)

The runtime JSON also includes display-only blocks. Positions, triangles, morphs,
weights and landmarks are unchanged, and none of these blocks reaches the collider or NeDO:

* `render`: the source texture coordinates. The vertices are split along the UV seams (14,677
  display vertices for 13,524 physics vertices), and each display vertex names the physics vertex
  it copies.
* `eyes`: the helper eyeball vertices, the gaze target (`joint-*-eye-target`) and the upper and
  lower lid weights (`orbicularis03/04`) for each eye.
* `lashes` and `hairCage`: the `helper-*-eyelashes-*` strips and the `helper-hair` cage. They are
  bound to body triangles the `.mhclo` way (three weights and a normal offset), so they follow
  every body the app builds.
* `masks`: `makehuman-female-masks.png`, a 1024² image in body UV space (R lips, G brows,
  B cheeks, A nails). It is painted from rules on the rest-pose surface, not taken from a
  MakeHuman texture.

Masks PNG SHA-256:
`d85fd9fe6cbe74b3f89101452b26c6c35f9a90262b177181f4b3d2cb4d18e6b5`

## Motion rig

`makehuman-female-rig.json` is converted from the CC0 skeleton and skin weights
(`default.mhskel`, `default_weights.mhw`) at the pinned MakeHuman commit. It holds:

* 68 bones from MakeHuman's default skeleton. The first 38 body bones retain their
  original order and joints. Each side adds the first two segments of each finger
  and the first segment of each toe. The fingers attach directly to the wrist.
  Weights for omitted bones go to the nearest retained ancestor.
* Each joint as a fixed blend of body vertices. The app re-fits the skeleton to whatever body
  shape and pose it builds. On the base body each blend gives MakeHuman's own joint
  except at the little toe, where the source pivot falls outside the fitted mesh.
  Its head uses 68% of its original blend and 32% of the adjacent toe's blend.
* Up to four skin weights per vertex, which is the layout three.js renders. Two stray source
  weights per leg, on the opposite leg's shin and foot, are removed.

Rig JSON SHA-256:
`abe3c18d6c7eceeaa80bf9face387968f9405970d19821e9b2649abe2dd90389`
