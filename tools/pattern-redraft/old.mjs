import fs from 'node:fs';
const j = JSON.parse(fs.readFileSync(new URL('../../tests/fixtures/dress-cut-v1.json', import.meta.url), 'utf8'));
export const pieces = j.pieces, seamLinks = j.seamLinks, info = {}, edges = null;
