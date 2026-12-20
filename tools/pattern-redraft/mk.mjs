// node mk.mjs name '{"param":value}' -> writes name.mjs variant module
import fs from 'node:fs';
const [name, json] = process.argv.slice(2);
fs.writeFileSync(`${name}.mjs`, `import { build } from './gen.mjs';\nconst r = build(${json});\nexport const { pieces, seamLinks, info, edges } = r;\n`);
