/** Descriptive, equal-budget C vs F comparison. No CIs, p-values or success claims. */
import {writeFile} from 'node:fs/promises';
import {args,readJSON,readJSONL} from '../src/io.mjs';
import {classify} from '../src/outcomes.mjs';
import {prAuc,auroc} from '../src/metrics.mjs';
const a=args(),dir=String(a.run??'runs/exploratory-cf-data-01');
if(!dir.startsWith('runs/exploratory-cf-')||dir.includes('..'))throw new Error('Use a paired exploratory run directory');
const manifest=await readJSON(`${dir}/manifest.json`),events=await readJSONL(`${dir}/events.jsonl`);
if(manifest.mode!=='live'||manifest.protocol!=='EXPLORATORY-C-F-PAIRED-v1')throw new Error('Only real paired exploratory runs');
const keys=new Map();
for(const j of manifest.jobs){const key=`${j.target_id}|${j.model}`;if(!keys.has(key))keys.set(key,[]);keys.get(key).push(j)}
const rows=[];let completed=0,unparseable=0;
for(const [key,jobs] of keys){
 const output=[];
 for(const j of jobs){
   const finish=events.filter(x=>x.event==='attempt_finished'&&x.job_id===j.id&&x.terminal).at(-1);
   const response=finish?.outcome==='response'?finish.response:null;
   const result=finish?classify(response?{response_text:response.response_text,finish_reason:response.finish_reason,
     usage:response.usage,request_max_tokens:response.request_max_tokens}:{error:finish.outcome},j.gold_answer):null;
   completed+=Boolean(finish);
   if(finish&&!result?.evaluable)unparseable++;
   output.push({kind:j.kind,ordinal:j.ordinal,terminal:Boolean(finish),taxonomy:result?.taxonomy??'pending',
    evaluable:result?.evaluable??false,label:result?.label??null,answer:result?.parsed?.value??null});
 }
 const [target_id,model]=key.split('|');const target=output.find(x=>x.kind==='target');
 const C=output.filter(x=>x.kind==='probe:C'),F=output.filter(x=>x.kind==='probe:F');
 const paired=target.evaluable&&C.length===3&&F.length===3&&[...C,...F].every(x=>x.evaluable);
 const risk=probes=>probes.every(p=>p.evaluable)?1-probes.filter(p=>p.label===0).length/3:null;
 rows.push({target_id,model,target_error:target.evaluable?target.label:null,target_taxonomy:target.taxonomy,
   C_valid:C.filter(x=>x.evaluable).length,F_valid:F.filter(x=>x.evaluable).length,
   C_risk:risk(C),F_risk:risk(F),paired_evaluable:paired,outcomes:output});
}
const paired=rows.filter(x=>x.paired_evaluable),labels=paired.map(x=>x.target_error);
const positives=labels.filter(x=>x===1).length,negatives=labels.filter(x=>x===0).length;
const viable=positives>0&&negatives>0;
const AP_C=viable?prAuc(labels,paired.map(x=>x.C_risk)):null,
 AP_F=viable?prAuc(labels,paired.map(x=>x.F_risk)):null;
const summary={status:'EXPLORATORY, UNCALIBRATED, SELF-CHECKED PROBE DRAFTS. NOT A CONFIRMATORY HYPOTHESIS TEST.',
 jobs_completed:completed,total_jobs:manifest.jobs.length,output_operationally_unevaluable:unparseable,
 model_target_pairs:rows.length,paired_evaluable:paired.length,
 errors_in_paired:positives,correct_in_paired:negatives,
 average_precision:{C:AP_C,F:AP_F,delta_C_minus_F:viable?AP_C-AP_F:null},
 auroc:viable?{C:auroc(labels,paired.map(x=>x.C_risk)),F:auroc(labels,paired.map(x=>x.F_risk))}:null,
 warning:viable?'Descriptive pilot only; no preregistration, independent probe review, matched calibration, or uncertainty claims.':
   'C-F prediction metrics NOT IDENTIFIABLE: requires both incorrect and correct target answers with all six probes evaluable.',rows};
await writeFile(`${dir}/exploratory-cf-summary.json`,JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify({...summary,rows:undefined,output:`${dir}/exploratory-cf-summary.json`},null,2));
