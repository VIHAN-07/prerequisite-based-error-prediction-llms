import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { dirname } from 'node:path';

export const sha256 = data => createHash('sha256').update(data).digest('hex');
export const readJSON = async path => JSON.parse(await readFile(path, 'utf8'));
export const readJSONL = async path => (await readFile(path, 'utf8')).split(/\r?\n/).filter(Boolean).map(JSON.parse);
export async function writeJSON(path, data) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(data, null, 2) + '\n');
}
export async function writeJSONL(path, data) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data.map(x => JSON.stringify(x)).join('\n') + '\n');
}
export function args(argv = process.argv.slice(2)) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) throw new Error(`Expected option, received ${argv[i]}`);
    const key = argv[i].slice(2);
    out[key] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  }
  return out;
}
export function rng(seed = 20261020) {
  let a = typeof seed === 'number' ? seed : parseInt(sha256(seed).slice(0, 8), 16);
  return () => {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
