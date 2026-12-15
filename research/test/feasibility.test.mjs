import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readJSON,readJSONL} from '../src/io.mjs';
import {makeFeasibilityPlan,summarizeFeasibility} from '../src/feasibility.mjs';
import {freshCalibratedProbe,makeProbe,probeTextKey} from '../src/probes.mjs';
import {collectExposures,exposureReason,assertRunProvenance} from '../src/integrity.mjs';
import {executeJobs,codeDigest} from '../src/runner.mjs';

test('matched probes use the calibration range while elementary generation stays unchanged',async()=>{
  const config=await readJSON('config/study.json');
  const target={question:'A symbolic example has no numerical constants.',gold_answer:'-1'};
  const values=[];
  for(let i=0;i<100;i++){
    const p=freshCalibratedProbe('unit_conversion',0,`range-audit-${i}`,target,config,new Set());
    const n=Number(p.question.match(/\d+/)[0]);values.push(n);
    assert.ok(n>=11&&n<131);
    const original=makeProbe('unit_conversion',0,`range-audit-${i}`);
    assert.ok(Number(original.question.match(/\d+/)[0])<41);
  }
  assert.ok(values.some(n=>n>=41),'matched probes must cover the expanded calibrated range');
});

test('fresh matched forms cannot reuse calibration questions and fail on an exhausted pool',async()=>{
  const config=await readJSON('config/study.json');
  const target={question:'A symbolic example.',gold_answer:'-1'};
  const excluded=new Set((await readJSONL('review/calibration-candidates.jsonl')).map(p=>probeTextKey(p.question)));
  for(let i=0;i<20;i++){
    const p=freshCalibratedProbe('unit_conversion',0,`fresh-${i}`,target,config,excluded);
    assert.ok(p);assert.equal(excluded.has(probeTextKey(p.question)),false);
  }
  const all=new Set(Array.from({length:120},(_,i)=>probeTextKey(`Convert ${i+11} weeks to days using 7 days per week.`)));
  assert.equal(freshCalibratedProbe('unit_conversion',0,'exhausted',target,config,all),null);
});

test('small development plan is deterministic and excludes all recorded exposures',async()=>{
  const config=await readJSON('config/study.json'),candidates=await readJSONL('review/target-candidates.jsonl'),exposure=await collectExposures();
  const plan=makeFeasibilityPlan(candidates,exposure,config);
  assert.deepEqual(plan,makeFeasibilityPlan([...candidates].reverse(),exposure,config));
  assert.equal(plan.targets.length,20);assert.equal(plan.jobs.length,40);
  assert.equal(plan.targets.filter(t=>t.source==='GSM8K').length,10);
  assert.ok(plan.targets.every(t=>!exposureReason(t,exposure)));
  assert.ok(plan.jobs.every(j=>j.kind==='target'&&j.split==='EXPLORATORY_FEASIBILITY'));
  assert.equal(plan.config.decoding.target_max_tokens,config.decoding.target_max_tokens);
});

test('feasibility summaries distinguish partial, synthetic, unavailable and zero-event outcomes',async()=>{
  const config=await readJSON('config/study.json'),candidates=await readJSONL('review/target-candidates.jsonl');
  const plan=makeFeasibilityPlan(candidates,await collectExposures(),config,{count:2});
  const dir=await mkdtemp(join(tmpdir(),'kst-feasibility-'));
  try{
    await executeJobs(plan.jobs,plan.config,{mode:'mock',out:dir});
    const manifest=await readJSON(join(dir,'manifest.json')),events=await readJSONL(join(dir,'events.jsonl')),code=await codeDigest();
    const complete=summarizeFeasibility(manifest,events,code);
    assert.equal(complete.synthetic,true);assert.equal(complete.hypothesis_tested,false);
    assert.equal(complete.complete,true);assert.match(complete.recommendation,/NO DISAGREEMENTS/);
    const pending=events.filter(e=>e.job_id!==plan.jobs[0].id);
    assert.throws(()=>assertRunProvenance(manifest,pending,plan.config,code),/Incomplete run/);
    const partial=summarizeFeasibility(manifest,pending,code);
    assert.equal(partial.complete,false);assert.match(partial.recommendation,/PARTIAL/);
    const truncated=structuredClone(events);
    truncated.find(e=>e.event==='attempt_finished').response.finish_reason='length';
    const unavailable=summarizeFeasibility(manifest,truncated,code);
    assert.equal(unavailable.totals.unavailable,1);assert.equal(unavailable.totals.benchmark_disagreements,0);
    const tampered=structuredClone(events);tampered.find(e=>e.event==='attempt_started').request.seed+=1;
    assert.throws(()=>summarizeFeasibility(manifest,tampered,code),/frozen job/);
  }finally{await rm(dir,{recursive:true,force:true});}
});
