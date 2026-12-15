/** End-to-end synthetic integration exercise. Never calls a provider or supplies scientific evidence. */
import { mkdtemp,cp,mkdir,writeFile,readFile,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { readJSON,readJSONL,sha256 } from '../src/io.mjs';
import { makeJobs,reservedCost } from '../src/study.mjs';
import { requestSeed } from '../src/integrity.mjs';
import { codeDigest } from '../src/runner.mjs';

const root=await mkdtemp(join(tmpdir(),'kst-pipeline-'));
const writeJSON=async(path,data)=>{await mkdir(join(root,path,'..'),{recursive:true});await writeFile(join(root,path),JSON.stringify(data)+'\n');};
const writeJSONL=async(path,data)=>{await mkdir(join(root,path,'..'),{recursive:true});await writeFile(join(root,path),data.map(x=>JSON.stringify(x)).join('\n')+'\n');};
try {
  await cp('src',join(root,'src'),{recursive:true});await cp('scripts',join(root,'scripts'),{recursive:true});
  await cp('exploratory',join(root,'exploratory'),{recursive:true});
  const config=await readJSON('config/study.json');
  config.planned_targets={development_fit:40,development_threshold:80,test:80,transfer:80};
  config.analysis.bootstrap_iterations=100;
  const base=(await readJSONL('config/smoke-targets.jsonl'))[0],targets=[];
  for(const [split,n] of Object.entries(config.planned_targets))for(let i=0;i<n;i++) {
    const t=structuredClone(base);t.id=`${split}-${i}`;t.split=split;t.template_group=`${split}-group-${Math.floor(i/2)}`;
    t.source=split==='transfer'?'SVAMP':'GSM8K';t.question=`SYNTHETIC SOFTWARE FIXTURE ${split} ${i}. ${base.question}`;
    for(const arm of ['B','C','D','F'])t.probes[arm].forEach((p,j)=>p.id=`${t.id}-${arm}-${j}`);
    targets.push(t);
  }
  await writeJSON('config/study.json',config);await writeJSONL('review/final-targets.jsonl',targets);
  const digest=await codeDigest();let generated=0;
  for(const split of Object.keys(config.planned_targets)) {
    const jobs=makeJobs(targets,config.models,split),mode='mock';
    const manifest={mode,synthetic:true,code_sha256:digest,config,jobs,
      identity:sha256(JSON.stringify({jobs,config,mode,code:digest}))};
    const events=[];
    for(const j of jobs) {
      const i=Number(j.target_id.split('-').at(-1));
      const wrong=j.kind==='target'?i%4===0&&(j.ordinal===0||j.ordinal>2):j.ordinal===0;
      const answer=wrong?String(Number(j.gold_answer)+1):j.gold_answer;
      const reserve=reservedCost(j,config),attempt_id=`${j.id}:0`;
      const request={model:j.model,messages:[{role:'user',content:j.prompt}],temperature:config.decoding.temperature,
        top_p:config.decoding.top_p,max_tokens:reserve.output,seed:requestSeed(j,config),reasoning_effort:config.models.find(m=>m.id===j.model).reasoning_effort};
      const payload={id:`synthetic-${j.id}`,model:j.model,choices:[{finish_reason:'stop',message:{content:`FINAL: ${answer}\nCONFIDENCE: ${i%4===0?70:90}`}}],usage:{prompt_tokens:5,completion_tokens:5}};
      events.push({event:'attempt_started',job_id:j.id,attempt_id,synthetic:true,request,reserved_usd:reserve.usd,reserved_tokens:reserve.input+reserve.output});
      events.push({event:'attempt_finished',job_id:j.id,attempt_id,synthetic:true,terminal:true,outcome:'response',http_status:200,latency_ms:1,reported_cost_usd:0,
        response:{response_text:payload.choices[0].message.content,finish_reason:'stop',model:j.model,raw_response:payload,usage:payload.usage,request_max_tokens:reserve.output}});
    }
    generated+=jobs.length;
    await writeJSON(`runs/${split}/manifest.json`,manifest);await writeJSONL(`runs/${split}/events.jsonl`,events);
  }
  const run=(args,success=true)=>{
    const result=spawnSync(process.execPath,['scripts/analyze-study.mjs',...args,'--allow-mock'],{cwd:root,encoding:'utf8'});
    if(success&&result.status!==0)throw new Error(result.stderr);
    if(!success&&result.status===0)throw new Error('Invalid incomplete cohort was accepted');
    return result;
  };
  run(['--phase','fit','--runs','runs/development_fit,runs/development_threshold']);
  run(['--phase','evaluate','--runs','runs/test,runs/transfer']);
  const fit=JSON.parse(await readFile(join(root,'derived/mock/development-models.json'),'utf8'));
  const report=JSON.parse(await readFile(join(root,'derived/mock/study-analysis.json'),'utf8'));
  assert.equal(fit.development_frozen,true);assert.equal(report.synthetic,true);
  assert.equal(report.splits.test.attempted,160);assert.equal(report.splits.test.errors,40);
  assert.equal(report.splits.test.comparisons['C-F'].degenerate,true);
  assert.equal(report.splits.test.comparisons['C-F'].claim,'no confirmatory improvement established');
  assert.equal(report.splits.transfer.comparisons['C-F'].claim,'exploratory transfer; no confirmatory claim');
  // Delete a complete model-target block: individual completion checks alone would miss this.
  const path=join(root,'runs/test/manifest.json'),manifest=JSON.parse(await readFile(path,'utf8'));
  const first=manifest.jobs[0],removed=new Set(manifest.jobs.filter(j=>j.target_id===first.target_id&&j.model===first.model).map(j=>j.id));
  manifest.jobs=manifest.jobs.filter(j=>!removed.has(j.id));
  manifest.identity=sha256(JSON.stringify({jobs:manifest.jobs,config:manifest.config,mode:manifest.mode,code:manifest.code_sha256}));
  await writeJSON('runs/test/manifest.json',manifest);
  const ev=(await readFile(join(root,'runs/test/events.jsonl'),'utf8')).trim().split('\n').map(JSON.parse).filter(e=>!removed.has(e.job_id));
  await writeJSONL('runs/test/events.jsonl',ev);
  const rejected=run(['--phase','evaluate','--runs','runs/test'],false);
  assert.match(rejected.stderr,/Incomplete planned cohort/);
  console.log(JSON.stringify({status:'PASS',synthetic:true,network_calls:0,constructed_logical_jobs:generated,
    checks:['fit/threshold separation','frozen score serialization','full six-arm evaluation','degenerate difference has no improvement claim','transfer cannot make a confirmatory claim','omitted complete model-target block rejected']}));
} finally {await rm(root,{recursive:true,force:true});}
