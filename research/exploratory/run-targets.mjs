/** Independently budget-capped exploratory real-target experiment.
 *  Copy exploratory/ into research-revision/ and run from research-revision/.
 *  Does NOT authorize confirmatory research, fabricate reviews, or generate C/F probes.
 */
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {args,readJSON,readJSONL,sha256} from '../src/io.mjs';
import {executeJobs} from '../src/runner.mjs';
import {TARGET_INSTRUCTION} from '../src/study.mjs';
import {selectExploratoryTargets} from './sample.mjs';

const a=args();
const mode=a.mode??'dry-run';
if(!['dry-run','live'].includes(mode)) throw new Error('Only dry-run and live modes are supported');
const count=Number(a.count??10),seed=String(a.seed??'20261020-exploratory-targets-v1');
const out=String(a.out??`runs/exploratory-targets-${mode}-01`);
if(!out.startsWith('runs/exploratory-') || out.includes('..'))throw new Error('Output must be a fresh path under runs/exploratory-...');
const cfg=await readJSON('config/study.json');
// A separate configuration object: never change the preregistration candidate's config/study.json.
const config={...cfg,protocol_version:`EXPLORATORY-ONLY-${cfg.protocol_version}`,
  status:'UNREVIEWED DEVELOPMENT TARGET RESPONSES; NOT CONFIRMATORY; NO C/F PROBES',
  decoding:{...cfg.decoding,target_max_tokens:1024},
  execution:{...cfg.execution,min_interval_ms:4000,tokens_per_minute:6000,max_retries:2}};
const targets=selectExploratoryTargets(await readJSONL('review/target-candidates.jsonl'),count,seed);
const jobs=targets.flatMap(t=>config.models.map(m=>({
  id:sha256(`explore:${seed}:${t.id}:${m.id}`).slice(0,32),
  target_id:t.id,model:m.id,split:'EXPLORATORY_ONLY',kind:'target',ordinal:0,
  prompt:`${TARGET_INSTRUCTION}\n\n${t.question}`,gold_answer:t.gold_answer,
  prompt_sha256:sha256(`${TARGET_INSTRUCTION}\n\n${t.question}`),
})));
await mkdir(out,{recursive:true});
const selectionFile=join(out,'selected-targets.json');
const planned={status:'EXPLORATORY ONLY; EXCLUDE ID AND SEMANTIC FAMILY FROM CONFIRMATORY DATA',
  selected_at:new Date().toISOString(),seed,count,
  targets:targets.map(({id,source,source_row,question,gold_answer,review_status})=>({id,source,source_row,question,gold_answer,review_status}))};
try {
  const previous=JSON.parse(await readFile(selectionFile,'utf8'));
  if(previous.seed!==seed||previous.count!==count||
     JSON.stringify(previous.targets)!==JSON.stringify(planned.targets)) throw new Error('Selection changed; use a new output directory');
} catch(e) {
  if(e.code==='ENOENT') await writeFile(selectionFile,JSON.stringify(planned,null,2)+'\n',{flag:'wx'});
  else throw e;
}
if(mode==='live') {
  // Log exposures BEFORE a request is made. This append-only ledger is a conservative
  // contamination record; only actual live runs are written here.
  const exclusionPath='review/exploratory-exposures.jsonl';
  const line={run:out,recorded_at:new Date().toISOString(),seed,ids:targets.map(t=>t.id),
    text_sha256:targets.map(t=>sha256(t.question)),status:'EXCLUDE FROM CONFIRMATORY COHORTS; semantic families require manual screening'};
  let prior='';try{prior=await readFile(exclusionPath,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
  if(!prior.split(/\r?\n/).filter(Boolean).some(s=>{const x=JSON.parse(s);return x.run===out&&x.seed===seed;}))
    await writeFile(exclusionPath,JSON.stringify(line)+'\n',{flag:'a'});
}
const result=await executeJobs(jobs,config,{mode,out,
  authorization:a['authorize-live'],budgetUsd:Number(a['budget-usd']),maxCalls:Number(a['max-calls'])});
console.log(JSON.stringify({...result,study_status:'EXPLORATORY TARGET-ONLY. NOT A C-F HYPOTHESIS TEST.',
  excluded_ids:targets.map(t=>t.id)},null,2));
