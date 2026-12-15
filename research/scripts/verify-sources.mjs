import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { sha256, writeJSON } from '../src/io.mjs';
const specs=[
  {local:'data/raw/gsm8k_test.jsonl',url:'https://raw.githubusercontent.com/openai/grade-school-math/master/grade_school_math/data/test.jsonl',kind:'jsonl'},
  {local:'data/raw/svamp.json',url:'https://raw.githubusercontent.com/arkilpatel/SVAMP/main/SVAMP.json',kind:'json'},
];
await mkdir('derived/source-verification',{recursive:true});
const report=[];
for(const s of specs) {
  const response=await fetch(s.url,{signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw new Error(`Source download failed: ${response.status}`);
  const body=await response.text(),local=await readFile(s.local,'utf8');
  const parse=x=>s.kind==='jsonl'?x.trim().split(/\r?\n/).map(JSON.parse):JSON.parse(x);
  const official=parse(body),saved=parse(local);
  const normalized=x=>JSON.stringify(x);
  report.push({source:s.url,checked_on:new Date().toISOString().slice(0,10),etag:response.headers.get('etag'),
    upstream_sha256:sha256(body),local_sha256:sha256(local),byte_identical:sha256(body)===sha256(local),
    records_identical:normalized(official)===normalized(saved),upstream_records:official.length,local_records:saved.length,
    limitation:'Read-only comparison with current official branch; no original download receipt or commit is claimed'});
  await writeFile(`derived/source-verification/${s.local.split('/').at(-1)}`,body);
}
await writeJSON('derived/source-verification.json',report);
console.log(JSON.stringify(report,null,2));
