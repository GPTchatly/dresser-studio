// NEW: production geometry fixtures for NeDO input validation; no simulation is mocked here.
import { readFile } from 'node:fs/promises';
import { register } from 'node:module';
register('./offline-loader.mjs', import.meta.url);
const { createClothSimulationState } = await import('../.test-build/src/physics/clothMesh.js');
const { buildNedoScene } = await import('../.test-build/src/physics/nedoScene.js');
const body = await import('../.test-build/src/mannequin/mannequin.js');
const { createProject, validatePiece } = await import('../.test-build/src/project/project.js');
const { GARMENT_TEMPLATES } = await import('../.test-build/src/data/templates.js');
// ONLINE (default pattern redraft): "dress" is the current default dress; "dress-v1" is its first cut, the scene the
// local-engine references in fixtures/patch-vectors (p1, p2) were recorded on. Both go through createProject's steps.
const dressCutV1 = JSON.parse(await readFile(new URL('./fixtures/dress-cut-v1.json', import.meta.url), 'utf8'));
const withCut = (project, cut) => ({ ...project,
  pieces: cut.pieces.map((piece, index) => validatePiece({ ...piece, seamAllowanceMode: 'outside' }, index)),
  seamLinks: cut.seamLinks.map((seam) => ({ ...seam, reverse: seam.reverse === true })) });
const assets = body.parseMannequinAssets(JSON.parse(await readFile(new URL('../assets/models/makehuman-female.json', import.meta.url), 'utf8')));
// NEW: quality selects the exact production mesh spacing used by Viewport3D.
export async function makeNedoFixture(kind = 'automatic', quality = 'balanced', mannequinBody) {
  const gridStepMm = { preview: 36, balanced: 26, precise: 18 }[quality];
  if (!gridStepMm) throw new Error('Fixture quality must be preview, balanced, or precise.');
  const project = kind === 'automatic' || kind === 'sewn'
    ? JSON.parse(await readFile(new URL(`../examples/${kind === 'automatic' ? 'sample-auto-body' : 'sample-dress'}.dresser.json`, import.meta.url), 'utf8'))
    : kind === 'dress-v1' ? withCut(createProject(GARMENT_TEMPLATES[0].id), dressCutV1)
    : createProject(GARMENT_TEMPLATES[kind === 'tee' ? 1 : 0].id);
  if (mannequinBody) project.body = mannequinBody;
  const geometry = body.createMannequinGeometry(assets, project.body, project.pose);
  const collider = body.buildBodyCollider(geometry);
  const state = createClothSimulationState(project.pieces, project.seamLinks, project.fabric, gridStepMm,
    { bodyCollider: collider, bodyHeightCm: project.body.measurements.heightCm, quality, windStrength: 0 });
  const preparationStarted = performance.now();
  const prepared = buildNedoScene(state, geometry, project.fabric);
  const preparationMilliseconds = performance.now() - preparationStarted;
  return { project, state, geometry, prepared, quality, gridStepMm, preparationMilliseconds };
}
