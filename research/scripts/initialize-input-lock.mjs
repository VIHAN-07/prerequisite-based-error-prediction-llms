// Deliberately separate from reproduction. Run once when creating a new isolated audit.
import { readFile, writeFile } from 'node:fs/promises';
import { sha256 } from '../src/io.mjs';
const files = ['data/reviewed_pilot.jsonl', 'data/raw/gsm8k_test.jsonl', 'data/raw/svamp.json',
  'artifacts/groq_real_runs/pilot_m1_report.json', 'artifacts/groq_real_runs/pilot_m2_report.json',
  'artifacts/groq_real_runs/groq_real_analysis.json',
  'data/manifests/groq_m1_pilot_frozen.json', 'data/manifests/groq_m2_pilot_frozen.json'];
await writeFile('config/pilot-inputs.lock.json', JSON.stringify({kind:'local integrity snapshot; not a preregistration', files:
  Object.fromEntries(await Promise.all(files.map(async p => [p, sha256(await readFile(p))])))},null,2)+'\n',{flag:'wx'});
