/** Paired exploratory C/F: equal 3-probe arms, fresh target response, no confirmatory claims. */
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {args,readJSON,sha256} from '../src/io.mjs';
import {TARGET_INSTRUCTION,PROBE_INSTRUCTION} from '../src/study.mjs';
import {executeJobs} from '../src/runner.mjs';
import {validateDraft,exposureIds} from './cf-common.mjs';
const a=args(),mode=String(a.mode??'dry-run'),out=String(a.out??'runs/exploratory-cf-data-01'),
 path=String(a.draft??'review/exploratory-cf-reviewed.json');
if(!['dry-run','live'].includes(mode))throw new Error('Only live/dry-run');
if(!out.startsWith('runs/exploratory-cf-')||out.includes('..')||out.includes('proposal'))throw new Error('Use a separate runs/exploratory-cf-data-* directory');
if(!path.startsWith('review/exploratory-')||path.includes('..'))throw new Error('Use an exploratory review draft');
const draft=await readJSON(path);validateDraft(draft,{forLive:mode==='live'});
if(mode==='live') for(const t of draft.targets){
  if(!t.semantic_family_checked || t.gold_ambiguity_flag)throw new Error(`${t.id}: check semantic family and exclude questionable gold`);
}
const base=await readJSON('config/study.json');
const cfg={...base,protocol_version:'EXPLORATORY-C-F-PAIRED-v1',
 status:'PROVISIONAL UNCALIBRATED HUMAN-CHECKED EXPLORATION; NOT CONFIRMATORY; NO AP P-VALUE',
 decoding:{...base.decoding,target_max_tokens:2048,probe_max_tokens:1024,temperature:0.2},
 execution:{...base.execution,min_interval_ms:6000,tokens_per_minute:6000,max_retries:3}};
const jobs=[];
for(const t of draft.targets)for(const m of cfg.models){
  const one=[{kind:'target',ordinal:0,prompt:`${TARGET_INSTRUCTION}\n\n${t.question}`,
   gold_answer:t.gold_answer}];
  for(const kind of ['C','F'])for(const [i,p] of t[kind].entries())one.push({kind:`probe:${kind}`,ordinal:i,
   probe_id:`${t.id}-${kind}-${i}`,prompt:`${PROBE_INSTRUCTION}\n\n${p.question}`,gold_answer:p.gold_answer});
  one.splice(1,6,...one.slice(1).sort((a,b)=>sha256(`${t.id}:${m.id}:${a.kind}:${a.ordinal}`).localeCompare(sha256(`${t.id}:${m.id}:${b.kind}:${b.ordinal}`))));
  for(const j of one)jobs.push({...j,target_id:t.id,model:m.id,split:'EXPLORATORY_ONLY',
    id:sha256(JSON.stringify([t.id,m.id,j.kind,j.ordinal,j.prompt])).slice(0,32)});
}
if(mode==='live'){
  // Every target used in a live run must be excluded prospectively from held-out confirmation.
  const exp='review/exploratory-exposures.jsonl';
  let prev='';try{prev=await readFile(exp,'utf8')}catch(e){if(e.code!=='ENOENT')throw e}
  const lines=prev.split(/\r?\n/).filter(Boolean).map(JSON.parse);
  if(!lines.some(x=>x.run===out)){
    const record={run:out,recorded_at:new Date().toISOString(),source:'exploratory C/F paired pilot',
       ids:draft.targets.map(t=>t.id),text_sha256:draft.targets.map(t=>sha256(t.question)),
       status:'EXCLUDE exact IDs and semantic families from any held-out test'};
    await writeFile(exp,JSON.stringify(record)+'\n',{flag:'a'});
  }
}
const result=await executeJobs(jobs,cfg,{mode,out,
 authorization:a['authorize-live'],budgetUsd:Number(a['budget-usd']),maxCalls:Number(a['max-calls'])});
console.log(JSON.stringify({...result,status:'EXPLORATORY C/F ONLY; uncalibrated; not publishable confirmation',
  target_count:draft.targets.length,unique_model_target_pairs:draft.targets.length*cfg.models.length},null,2));
