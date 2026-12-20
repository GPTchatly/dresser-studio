// NEW: export actual browser-generated input for independent preflight and optional GPU tests.
// Pass --all-qualities to export each production mesh resolution; the default filenames stay unchanged.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { makeNedoFixture } from './nedo-fixtures.mjs';
const args = process.argv.slice(2);
const output = args.find((argument) => !argument.startsWith('--'));
const allQualities = args.includes('--all-qualities');
if (!output || args.some((argument) => argument !== output && argument !== '--all-qualities')) {
  throw new Error('Provide an output directory, optionally followed by --all-qualities.');
}
await mkdir(output, { recursive: true });
for (const kind of ['automatic', 'sewn', 'dress', 'tee']) for (const quality of allQualities ? ['preview', 'balanced', 'precise'] : ['balanced']) {
  const { prepared, geometry, gridStepMm } = await makeNedoFixture(kind, quality);
  try {
    const name = allQualities ? `${kind}-${quality}` : kind;
    await writeFile(path.join(output, `${name}.json`), JSON.stringify(prepared.scene));
    console.log(JSON.stringify({ kind, quality, gridStepMm, vertices: prepared.scene.positions.length / 3,
      triangles: prepared.scene.triangles.length / 3, stitches: prepared.scene.stitchRatios.length, separated: prepared.separatedPieceIds }));
  } finally { geometry.dispose(); }
}
