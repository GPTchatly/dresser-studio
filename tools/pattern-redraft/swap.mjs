// Replace the template-0 block in templates.ts with a newly emitted one; refuse unless the current block is exactly the old emit.
import fs from 'node:fs';
const [file, oldBlockFile, newBlockFile, mode] = process.argv.slice(2);
const src = fs.readFileSync(file, 'utf8');
const oldBlock = fs.readFileSync(oldBlockFile, 'utf8').replace(/\n$/, '');
const newBlock = fs.readFileSync(newBlockFile, 'utf8').replace(/\n$/, '');
if (src.includes('\r')) throw new Error('templates.ts has CR characters; expected LF only');
const at = src.indexOf(oldBlock);
if (at < 0 || src.indexOf(oldBlock, at + 1) >= 0) throw new Error(`old block found ${at < 0 ? 0 : 'more than 1'} times`);
console.log('old block found once at', at, 'length', oldBlock.length, '-> new length', newBlock.length);
if (mode === '--write') { fs.writeFileSync(file, src.slice(0, at) + newBlock + src.slice(at + oldBlock.length)); console.log('written'); }
