import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
test('historical audit computes actual observed counts and does not claim independent review',async()=>{
  execFileSync(process.execPath,['scripts/audit-observed-evidence.mjs']);
  const r=JSON.parse(await readFile('derived/observed-pilot-statistics.json','utf8'));
  assert.equal(r.initial.n,31);assert.equal(r.initial.gold_disagreements,1);
  assert.equal(r.excluding_disputed.n,30);assert.equal(r.excluding_disputed.gold_disagreements,0);
  assert.ok(r.excluding_disputed.clopper_pearson_95[1]>.1);
  assert.equal(r.new_external_model_calls,0);
});
test('candidate feasibility is based on manifest pool rather than simulated outcomes',async()=>{
  execFileSync(process.execPath,['scripts/audit-cohort-feasibility.mjs']);
  const r=JSON.parse(await readFile('derived/cohort-feasibility.json','utf8'));
  assert.equal(r.candidates.GSM8K,1279);
  assert.equal(r.gsm_required,780);
  assert.ok(r.previous_gsm_required_fraction>.98);
  assert.equal(r.not_empirical_power,true);
});
test('readiness checks require C-F as primary contrast',async()=>{
  const s=await readFile('scripts/audit-readiness.mjs','utf8');
  for(const str of ["['C-F']","['C-D']","['C-E']"])assert.ok(s.includes(str));
});
