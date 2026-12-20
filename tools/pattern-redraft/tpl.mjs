// A template of the test build as a variant: TPL=<index>
import path from 'node:path'; import { pathToFileURL } from 'node:url';
const root = decodeURIComponent(new URL('../..', import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1').replace(/\/$/, ''); // the app, two folders up
await import(pathToFileURL(path.join(root, 'tests/nedo-fixtures.mjs')).href);
const { GARMENT_TEMPLATES } = await import(pathToFileURL(path.join(root, '.test-build/src/data/templates.js')).href);
const t = GARMENT_TEMPLATES[+(process.env.TPL ?? 0)];
export const pieces = t.pieces, seamLinks = t.seamLinks, info = { id: t.id }, edges = null;
