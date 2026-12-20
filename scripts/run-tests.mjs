// ONLINE: runs the unit tests against .test-build/. Tests that need the local CUDA engine's Python code
// cannot run in this project; each is named here with its reason.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
// Stage 2 ported the triangle preflight to the sim worker (src/engine/preflight.ts), so none is left.
export const NEEDS_ENGINE = [];
const args = ['--test', ...NEEDS_ENGINE.map((t) => `--test-skip-pattern=${t.name.source}`), ...process.argv.slice(2)];
if (!process.argv.slice(2).some((a) => !a.startsWith('-'))) args.push('tests/*.test.mjs');
for (const t of NEEDS_ENGINE) console.log(`Not run in this project: tests matching ${t.name} (${t.why}).`);
const run = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
process.exit(run.status ?? 1);
