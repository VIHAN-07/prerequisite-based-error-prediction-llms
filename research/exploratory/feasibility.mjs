/** Small fixed development trial. Never changes human approval or final-study data. */
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {args,readJSON,readJSONL,sha256,writeJSON} from '../src/io.mjs';
import {authorize,executeJobs,codeDigest} from '../src/runner.mjs';
import {providerKind} from '../src/local-provider.mjs';
import {collectExposures,assertUnexposed,assertCompleteJobs} from '../src/integrity.mjs';
import {makeFeasibilityPlan,feasibilityConfig,feasibilityJobs,summarizeFeasibility,FEASIBILITY_SEED} from '../src/feasibility.mjs';

const a=args(),mode=a.mode??'dry-run',count=Number(a.count??20),seed=String(a.seed??FEASIBILITY_SEED);
if(!['dry-run','live'].includes(mode))throw new Error('Use dry-run or live; synthetic results cannot enter this workflow');
const out=String(a.out??`runs/exploratory-feasibility-${mode}-r41`);
if(!/^runs\/exploratory-[A-Za-z0-9_-]+$/.test(out))throw new Error('Use one run directory under runs/exploratory-');
const config=await readJSON(a.config??'config/study.json');
const local=providerKind(config)==='lmstudio';
const options={mode,out,authorization:local?a['authorize-local']:a['authorize-live'],
  budgetUsd:Number(a['budget-usd']),maxCalls:Number(a['max-calls']),maxMinutes:Number(a['max-minutes'])};
if(!a.summarize){
  authorize(mode,options,config);
  if(mode==='live'&&!local&&!process.env.GROQ_API_KEY)throw new Error('Set GROQ_API_KEY in this local session. Do not paste it into chat or a project file.');
}
const code=await codeDigest();
const candidateBytes=await readFile('review/target-candidates.jsonl');
const inputHash=sha256(candidateBytes),planFile=join(out,'feasibility-plan.json');
let plan;
try{plan=await readJSON(planFile);}catch(e){if(e.code!=='ENOENT')throw e;}
if(plan){
  if(plan.count!==count||plan.seed!==seed||plan.candidate_sha256!==inputHash||plan.code_sha256!==code||
    JSON.stringify(plan.config)!==JSON.stringify(feasibilityConfig(config)))throw new Error('Plan/code/config changed; preserve this run and use a new documented directory');
  assertCompleteJobs(plan.jobs,feasibilityJobs(plan.targets,plan.config,plan.seed));
}else{
  if(a.summarize)throw new Error('No existing feasibility plan at this path');
  plan={...makeFeasibilityPlan(candidateBytes.toString().trim().split(/\r?\n/).map(JSON.parse),await collectExposures(),config,{count,seed}),
    candidate_sha256:inputHash,code_sha256:code,created_at:new Date().toISOString()};
  await mkdir(out,{recursive:true});
  await writeFile(planFile,JSON.stringify(plan,null,2)+'\n',{flag:'wx'});
  const quote=value=>'"'+String(value??'').replaceAll('"','""')+'"';
  const columns=['target_id','source','question','reviewer_id','review_date','independent_answer','independent_solution','semantic_family','ambiguity','decision','notes'];
  const csv=[columns.join(','),...plan.targets.map(t=>[t.id,t.source,t.question,...Array(8).fill('')].map(quote).join(','))].join('\r\n')+'\r\n';
  await writeFile(join(out,'independent-review.csv'),csv,{flag:'wx'});
}
if(mode==='live'&&!a.summarize){
  const path='review/exploratory-exposures.jsonl';
  let ledger=[];try{ledger=await readJSONL(path);}catch(e){if(e.code!=='ENOENT')throw e;}
  const own=ledger.find(e=>e.run===out);
  if(own){
    if(own.seed!==seed||JSON.stringify(own.ids)!==JSON.stringify(plan.targets.map(t=>t.id)))throw new Error('Run/exposure mismatch');
  }else{
    assertUnexposed(plan.targets,await collectExposures());
    await writeFile(path,JSON.stringify({run:out,recorded_at:new Date().toISOString(),seed,
      ids:plan.targets.map(t=>t.id),text_sha256:plan.targets.map(t=>sha256(t.question)),
      status:'EXPLORATORY FEASIBILITY: EXCLUDE IDs AND SEMANTIC FAMILIES FROM UNTOUCHED COHORTS'})+'\n',{flag:'a'});
  }
}
let execution;
if(!a.summarize)execution=await executeJobs(plan.jobs,plan.config,options);
if(mode==='dry-run'&&!a.summarize){
  console.log(JSON.stringify({execution,targets:plan.targets.length,calls:plan.jobs.length,budget:plan.budget,
    review_sheet:join(out,'independent-review.csv'),warning:plan.status},null,2));
}else{
  const manifest=await readJSON(join(out,'manifest.json'));
  if(manifest.mode!=='live')throw new Error('Only real live outcomes can be summarized by this command');
  if(JSON.stringify(manifest.config)!==JSON.stringify(plan.config))throw new Error('Manifest differs from fixed plan');
  assertCompleteJobs(manifest.jobs,plan.jobs);
  let events=[];try{events=await readJSONL(join(out,'events.jsonl'));}catch(e){if(e.code!=='ENOENT')throw e;}
  const summary=summarizeFeasibility(manifest,events,code);
  await writeJSON(join(out,'feasibility-summary.json'),summary);
  console.log(JSON.stringify({execution,totals:summary.totals,by_model:summary.by_model,
    complete:summary.complete,recommendation:summary.recommendation,output:join(out,'feasibility-summary.json')},null,2));
}
