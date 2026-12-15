import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,writeFile,mkdir,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { readJSON,readJSONL,sha256 } from '../src/io.mjs';
import { makeJobs } from '../src/study.mjs';
import { makeCalibrationBank } from '../src/calibration-bank.mjs';
import { executeJobs,codeDigest,authorize } from '../src/runner.mjs';
import { requestSeed,validateCalibration,assertCohortJobs,assertRunProvenance,collectExposures,assertUnexposed } from '../src/integrity.mjs';
import { classify } from '../src/outcomes.mjs';

test('repeated target requests have different reproducible recorded seeds; resume sends none',async()=>{
  const cfg=await readJSON('config/study.json'),targets=await readJSONL('config/smoke-targets.jsonl');
  const jobs=makeJobs(targets.slice(0,1),cfg.models.slice(0,1),'smoke').filter(j=>j.kind==='target');
  assert.equal(new Set(jobs.map(j=>requestSeed(j,cfg))).size,7);
  const dir=await mkdtemp(join(tmpdir(),'kst-seed-'));
  try {
    await executeJobs(jobs,cfg,{mode:'mock',out:dir});
    const manifest=await readJSON(join(dir,'manifest.json')),events=await readJSONL(join(dir,'events.jsonl'));
    assert.equal(new Set(events.filter(e=>e.event==='attempt_started').map(e=>e.request.seed)).size,7);
    assert.equal(assertRunProvenance(manifest,events,cfg,await codeDigest()),true);
    assert.equal((await executeJobs(jobs,cfg,{mode:'mock',out:dir})).requests,0);
    const bad=structuredClone(events);bad.find(e=>e.event==='attempt_finished').response.model='different-provider-model';
    assert.throws(()=>assertRunProvenance(manifest,bad,cfg,manifest.code_sha256),/identity mismatch/);
    assert.throws(()=>assertRunProvenance(manifest,events,cfg,'changed-code'),/code\/configuration/);
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('all calibration forms are distinct, including across independent selection and validation',async()=>{
  const cfg=await readJSON('config/study.json'),forms=makeCalibrationBank(cfg);
  assert.equal(forms.length,2700);assert.equal(validateCalibration(forms,cfg),true);
  const bad=structuredClone(forms),v=bad.find(p=>p.calibration_role==='validation');v.question=bad[0].question;
  assert.throws(()=>validateCalibration(bad,cfg),/Duplicate calibration question/);
  assert.throws(()=>validateCalibration(forms.slice(1),cfg),/Incomplete calibration cell/);
});

test('dropping a fully completed target or a model cannot create an apparently complete cohort',async()=>{
  const cfg=await readJSON('config/study.json'),t=(await readJSONL('config/smoke-targets.jsonl')).map(r=>({...r,split:'test'}));
  const jobs=makeJobs(t,cfg.models,'test');
  assert.equal(assertCohortJobs(jobs,t,cfg,'evaluate'),true);
  assert.throws(()=>assertCohortJobs(jobs.filter(j=>j.target_id!==t[0].id),t,cfg,'evaluate'),/Incomplete planned cohort/);
  assert.throws(()=>assertCohortJobs(jobs.filter(j=>j.model===cfg.models[0].id),t,cfg,'evaluate'),/Incomplete planned cohort/);
});

test('exposure screen catches proposal runs, renamed repeated text and declared semantic families',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'kst-exposure-'));
  try {
    await mkdir(join(dir,'review'),{recursive:true});await mkdir(join(dir,'runs/exploratory-proposal'),{recursive:true});
    await writeFile(join(dir,'review/target-candidates.jsonl'),JSON.stringify({id:'seen',question:'How many widgets?'})+'\n');
    await writeFile(join(dir,'runs/exploratory-proposal/manifest.json'),JSON.stringify({mode:'live',jobs:[{target_id:'seen'}]}));
    await writeFile(join(dir,'review/exploratory-exposures.jsonl'),JSON.stringify({ids:[],semantic_groups:['exposed-family']})+'\n');
    const e=await collectExposures(dir);
    assert.throws(()=>assertUnexposed([{id:'seen',question:'Other text'}],e),/exposed ID/);
    assert.throws(()=>assertUnexposed([{id:'renamed',question:' HOW  MANY widgets? '}],e),/exposed question text/);
    assert.throws(()=>assertUnexposed([{id:'fresh',question:'New',template_group:'exposed-family'}],e),/semantic family/);
    assert.doesNotThrow(()=>assertUnexposed([{id:'fresh',question:'New',template_group:'fresh-family'}],e));
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('non-stop filtered or tool responses cannot be scored as normal final answers',()=>{
  assert.equal(classify({response_text:'FINAL: 9',finish_reason:'content_filter'},'8').evaluable,false);
  assert.equal(classify({response_text:'FINAL: 9',finish_reason:'tool_calls'},'8').evaluable,false);
  assert.equal(classify({response_text:'FINAL: 9',finish_reason:'stop'},'8').label,1);
});

test('live execution rejects unbounded or fractional spending/call limits',()=>{
  for(const opts of [{budgetUsd:Infinity,maxCalls:2},{budgetUsd:1,maxCalls:Infinity},{budgetUsd:1,maxCalls:1.5}])
    assert.throws(()=>authorize('live',{authorization:'I_AUTHORIZE_PAID_API_CALLS',...opts}),/authorization/);
});
