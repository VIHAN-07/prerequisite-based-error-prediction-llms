import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,readFile,writeFile,mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseFinal,classify,targetFeatures,probeFeatures } from '../src/outcomes.mjs';
import { prAuc,auroc } from '../src/metrics.mjs';
import { crossValidate,fitPredictor,predictFrozen,clusterBootstrap,selectThreshold,metrics } from '../src/statistics.mjs';
import { makeJobs,validateTargets,reservedCost } from '../src/study.mjs';
import { executeJobs,authorize } from '../src/runner.mjs';
import { readJSON,readJSONL,sha256 } from '../src/io.mjs';

test('final fields: intermediate numbers, confidence and conflicting answers cannot become final answers',()=>{
  assert.equal(parseFinal('Working: 8 / .5 = 16\nAlternative calculation 8').status,'no_final_field');
  assert.equal(parseFinal('FINAL: 5\nCONFIDENCE: 100').value,'5/1');
  assert.equal(parseFinal('FINAL: 5\nFINAL: 10').status,'ambiguous_final');
  assert.equal(parseFinal('FINAL: 3 + 4 = 7').status,'ambiguous_final');
  assert.equal(parseFinal('FINAL: 1/0').status,'ambiguous_final');
  assert.equal(parseFinal('FINAL: −2').value,'-2/1');
  assert.equal(parseFinal('FINAL: $1,250 dollars').value,'1250/1');
});
test('v2 explicit final fields: recovered local Markdown forms and strict non-scavenging',()=>{
  assert.equal(parseFinal('**Final Answer:** 16.  \n**Confidence:** 100.').value,'16/1');
  assert.equal(parseFinal('**Final Answer:**  \nFINAL: 90  \nCONFIDENCE: 100').value,'90/1');
  assert.equal(parseFinal('**Final Answer:**\n210\n**Confidence:** 100').value,'210/1');
  assert.equal(parseFinal('**Final Answer:**  \nFINAL: 69\nCONFIDENCE: 100').value,'69/1');
  assert.equal(parseFinal('**Final:** $\\boxed{\\dfrac{8}{3}}$').value,'8/3');
  assert.equal(parseFinal('**Final Answer:**\nFINAL: 3\nFINAL: 4').status,'ambiguous_final');
  assert.equal(parseFinal('**Final Answer:**\nIn total there are 16.').status,'ambiguous_final');
  assert.equal(parseFinal('First 5, then 7').status,'no_final_field');
});
test('truncation is unavailable even when text contains a final-looking answer',()=>{
  assert.equal(classify({response_text:'FINAL: 7',finish_reason:'length'},'8').label,null);
  assert.equal(classify({response_text:'We computed 8',usage:{output_tokens:512},request_max_tokens:512},'8').taxonomy,'no_final_at_token_cap');
  assert.equal(classify({response_text:'',error:'transport'},'8').taxonomy,'provider_failure');
});
test('missing probes are not mathematical errors and token failures do not inflate agreement',()=>{
  const f=probeFeatures([{probe_id:'p',response_text:'FINAL: 8'}],[{id:'p',gold_answer:'8'},{id:'q',gold_answer:'1'}]);
  assert.equal(f.pass,1);assert.equal(f.valid_fraction,.5);
  const t=targetFeatures([{response_text:'FINAL: 2'}, {response_text:'3 working'}, {response_text:'FINAL: 2'}, {error:'transport'}]);
  assert.equal(t.consistency,1);assert.equal(t.valid_fraction,.5);
});
test('AP blocks ties and AUROC agrees with pairwise reference',()=>{
  assert.equal(prAuc([1,0,0,1],[.5,.5,.5,.5]),.5);
  assert.equal(prAuc([0,1,1,0],[.5,.5,.5,.5]),.5);
  assert.equal(prAuc([1,0,1,0],[.9,.8,.8,.1]),(1+2/3)/2);
  const y=[1,0,1,0,1],p=[.3,.3,.7,.2,.1];
  let sum=0,n=0;
  y.forEach((a,i)=>y.forEach((b,j)=>{if(a&&!b){n++;sum+=p[i]>p[j]?1:p[i]===p[j]?.5:0;}}));
  assert.equal(auroc(y,p),sum/n);
  assert.equal(metrics([0,0],[.2,.4]).ap,null);
});
test('held-out values and labels cannot alter a fold fit or its fallback prior',()=>{
  const rows=[{target_id:'a',group:'a',x:null,label:1},{target_id:'b',group:'b',x:2,label:0},{target_id:'c',group:'c',x:4,label:0}];
  const a=crossValidate(rows,{M:['x']});
  const b=crossValidate(rows.map(r=>r.group==='a'?{...r,x:1e9,label:0}:r),{M:['x']});
  assert.equal(a.rows[0].scores.M,1/6);assert.equal(b.rows[0].scores.M,1/6);
  assert.deepEqual(a.folds.find(f=>f.group==='a').medians,[3]);
  assert.deepEqual(a.folds.find(f=>f.group==='a'),b.folds.find(f=>f.group==='a'));
});
test('serialization preserves learned predictions and handles missing features',()=>{
  const train=Array.from({length:30},(_,i)=>({label:i%3===0?1:0,x:i%5===0?null:i/30,z:i%2}));
  const fit=fitPredictor(train,['x','z']);
  assert.deepEqual(predictFrozen(JSON.parse(JSON.stringify(fit.audit)),train),fit.predict(train));
});
test('cluster bootstrap exposes skipped single-class samples and degenerate predictions',()=>{
  const rows=[{group:'a',label:1,scores:{a:.7,b:.7}},{group:'b',label:0,scores:{a:.3,b:.3}}];
  const b=clusterBootstrap(rows,'a','b',{iterations:100});
  assert.ok(b.single_class>0);assert.equal(b.degenerate,true);assert.deepEqual(b.ci,[0,0]);
  assert.equal(b.training_variability_included,false);
});
test('threshold selection does not split ties or tune on test labels',()=>{
  const rows=[{label:0},{label:0},{label:1},{label:1}];
  const p=selectThreshold(rows,[.7,.1,.7,.9],0);
  assert.equal(p.threshold,.9);assert.equal(p.caught,1);assert.equal(p.false_alarms,0);
});
test('six arms share one primary answer and require 19 unique calls',async()=>{
  const records=await readJSONL('config/smoke-targets.jsonl');
  const cfg=await readJSON('config/study.json');
  const jobs=makeJobs(records.slice(0,1),cfg.models.slice(0,1),'smoke');
  assert.equal(jobs.length,19);assert.equal(jobs[0].kind,'target');assert.equal(jobs[0].ordinal,0);
  assert.equal(jobs.filter(j=>j.kind==='target').length,7);
  assert.equal(new Set(jobs.map(j=>j.id)).size,19);
  const bad=[records[0],{...records[1],template_group:records[0].template_group,split:'test'}];
  assert.throws(()=>validateTargets(bad),/crosses splits/);
});
test('authorization and cumulative cap prevent any request; mock resume never repeats jobs',async()=>{
  assert.throws(()=>authorize('live',{budgetUsd:1,maxCalls:1}),/authorization/);
  const cfg=await readJSON('config/study.json'),rec=await readJSONL('config/smoke-targets.jsonl');
  const jobs=makeJobs(rec.slice(0,1),cfg.models.slice(0,1),'smoke').slice(0,2);
  const out=await mkdtemp(join(tmpdir(),'kst-mock-'));
  let network=0;
  const first=await executeJobs(jobs,cfg,{mode:'mock',out},{fetchFn:()=>{network++;throw new Error('Unexpected network');}});
  const second=await executeJobs(jobs,cfg,{mode:'mock',out},{fetchFn:()=>{network++;}});
  assert.equal(first.requests,2);assert.equal(second.requests,0);assert.equal(network,0);
  await assert.rejects(()=>executeJobs(jobs,{...cfg,seed:42},{mode:'mock',out}),/changed/);
});
test('live transport records retries and sends no gold metadata; exhausted cap survives resume',async()=>{
  const cfg=await readJSON('config/study.json'),rec=await readJSONL('config/smoke-targets.jsonl');
  cfg.execution.min_interval_ms=0;cfg.execution.tokens_per_minute=1000000;
  const jobs=makeJobs(rec.slice(0,1),cfg.models.slice(0,1),'smoke').slice(0,1);
  const out=await mkdtemp(join(tmpdir(),'kst-provider-test-'));
  const before=process.env.GROQ_API_KEY;process.env.GROQ_API_KEY='unit-test-placeholder';
  try {
    let network=0;
    const options={mode:'live',out,budgetUsd:reservedCost(jobs[0],cfg).usd*.5,maxCalls:5,authorization:'I_AUTHORIZE_PAID_API_CALLS'};
    const stub=async(_url,init)=>{network++;assert.equal(JSON.parse(init.body).gold_answer,undefined);
      return new Response(JSON.stringify({id:'unit-test-response',model:jobs[0].model,choices:[{finish_reason:'stop',message:{content:'FINAL: 221'}}],usage:{prompt_tokens:1,completion_tokens:1}}),{status:200,headers:{'Content-Type':'application/json'}});};
    await executeJobs(jobs,cfg,options,{fetchFn:stub});
    assert.equal(network,0);
    options.budgetUsd=1;
    await executeJobs(jobs,cfg,options,{fetchFn:stub});
    await executeJobs(jobs,cfg,options,{fetchFn:stub});
    assert.equal(network,1);
    const events=await readJSONL(join(out,'events.jsonl'));
    assert.equal(events.filter(e=>e.event==='attempt_started').length,1);
    assert.equal(events.find(e=>e.event==='attempt_finished').response.finish_reason,'stop');
    assert.ok(!(await readFile(join(out,'events.jsonl'),'utf8')).includes('unit-test-placeholder'));
  } finally {if(before===undefined)delete process.env.GROQ_API_KEY;else process.env.GROQ_API_KEY=before;}
});
test('immutable pilot bytes and problematic original responses are preserved',async()=>{
  const lock=await readJSON('config/pilot-inputs.lock.json');
  for(const [path,hash] of Object.entries(lock.files))assert.equal(sha256(await readFile(path)),hash);
  const report=await readJSON('artifacts/groq_real_runs/pilot_m2_report.json');
  for(const id of ['0002','0005','0008']) {
    const c=report.executions.find(e=>e.target_id===`pilot-gsm8k-${id}`).target.primary_output;
    assert.equal(classify(c,'8').evaluable,false);
  }
});

test('validation rejects duplicated, non-independent probe controls before inference',async()=>{
  const records=await readJSONL('config/smoke-targets.jsonl');
  const t=structuredClone(records[0]);
  t.probes.D[0].id=t.probes.C[0].id;
  assert.throws(()=>validateTargets([t]),/Duplicate probe ID/);
  t.probes.D[0].id='new-control-id';
  t.probes.D[0].question=t.probes.C[0].question;
  assert.throws(()=>validateTargets([t]),/Duplicate probe wording/);
  t.probes.D[0].question=t.question;
  assert.throws(()=>validateTargets([t]),/Probe repeats target question/);
});


test('matched near-miss requires reviewed exact forms, route exclusions and valid C pairing',async()=>{
  const original=(await readJSONL('config/smoke-targets.jsonl'))[0],t=structuredClone(original);
  t.necessary_skills=t.probes.C.map(p=>p.skill);
  t.eligible_control_skills=t.probes.D.map(p=>p.skill);
  t.near_miss_skills=t.probes.F.map(p=>p.skill);
  t.near_miss_justifications=t.near_miss_skills.map(s=>`Looks topically relevant but valid routes do not use ${s}.`);
  t.review={status:'APPROVED',reviewer_1:'test-r1',reviewer_2:'test-r2',gold_validated:true,
    prerequisite_relevance:true,alternative_routes_checked:true,control_unrelatedness:true,
    near_miss_same_topic_checked:true,near_miss_exclusion_checked:true,disclosure_checked:true};
  for(const arm of ['C','D','F'])t.probes[arm].forEach((probe,i)=>{
    probe.calibration_key=`${probe.skill}:${probe.level}`;
    probe.human_review='APPROVED';
    if(arm!=='C')probe.paired_id=`${t.id}-C-${i}`;
  });
  assert.equal(validateTargets([t],{live:true}),true);
  const bad=structuredClone(t);bad.review.near_miss_exclusion_checked=false;
  assert.throws(()=>validateTargets([bad],{live:true}),/human review is pending/);
  const bad2=structuredClone(t);bad2.near_miss_justifications[0]='too short';
  assert.throws(()=>validateTargets([bad2],{live:true}),/Near-miss controls/);
  const bad3=structuredClone(t);bad3.probes.F[1].human_review='PENDING';
  assert.throws(()=>validateTargets([bad3],{live:true}),/exact matched probe/i);
  const bad4=structuredClone(t);bad4.probes.F[1].paired_id=bad4.probes.F[0].paired_id;
  assert.throws(()=>validateTargets([bad4],{live:true}),/not paired/);
  const bad5=structuredClone(t);bad5.near_miss_skills[1]=bad5.necessary_skills[0];
  assert.throws(()=>validateTargets([bad5],{live:true}),/Near-miss controls/);
});

test('falsification family is frozen as C-F, C-D and C-E with equal-query contrasts',async()=>{
  const cfg=await readJSON('config/study.json');
  assert.equal(cfg.analysis.primary,'AP(C)-AP(F)');
  assert.deepEqual(cfg.analysis.confirmatory_contrasts,[['C','F'],['C','D'],['C','E']]);
  const targets=await readJSONL('config/smoke-targets.jsonl');
  assert.equal(validateTargets(targets),true);
  const jobs=makeJobs(targets.slice(0,1),cfg.models.slice(0,1),'smoke');
  assert.deepEqual(Object.fromEntries(['B','C','D','F'].map(k=>[k,jobs.filter(j=>j.kind===`probe:${k}`).length])),
    {B:3,C:3,D:3,F:3});
  for(const j of jobs)assert.ok(!j.prompt.includes('221') || j.kind==='target' && j.prompt.includes('221')===false);
});
