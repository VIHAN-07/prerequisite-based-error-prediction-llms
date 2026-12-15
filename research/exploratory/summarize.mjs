/** Read completed provider responses and produce exploratory descriptive summary. */
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {args,readJSON,readJSONL} from '../src/io.mjs';
import {classify} from '../src/outcomes.mjs';

const a=args(),dir=a.run??'runs/exploratory-targets-live-01';
if(!dir.startsWith('runs/exploratory-') || dir.includes('..'))throw new Error('Run path must be under runs/exploratory-...');
const manifest=await readJSON(join(dir,'manifest.json')),
  events=await readJSONL(join(dir,'events.jsonl'));
if(manifest.mode!=='live') throw new Error('Only real live exploratory responses can be summarized here');
if(manifest.jobs.some(j=>j.split!=='EXPLORATORY_ONLY'||j.kind!=='target'))throw new Error('Not an exploratory target-only run');
const rows=[];
for(const j of manifest.jobs) {
  const finished=events.filter(e=>e.event==='attempt_finished'&&e.job_id===j.id).at(-1);
  const terminal=events.filter(e=>e.event==='attempt_finished'&&e.job_id===j.id&&e.terminal).at(-1);
  const response=terminal?.response;
  const result=terminal?classify(response?{
    response_text:response.response_text,finish_reason:response.finish_reason,
    usage:response.usage,request_max_tokens:response.request_max_tokens,
  }:{error:terminal.outcome},j.gold_answer):null;
  rows.push({target_id:j.target_id,model:j.model,status:!terminal?'pending':terminal.outcome,
    taxonomy:result?.taxonomy??'not_completed',evaluable:result?.evaluable??false,
    incorrect:result?.label??null,reported_answer:result?.parsed?.value??null,gold_answer:j.gold_answer,
    provider_model:response?.model??null,finish_reason:response?.finish_reason??null,
    last_http_status:finished?.http_status??null});
}
const complete=rows.filter(r=>r.status==='response').length;
const evaluable=rows.filter(r=>r.evaluable),incorrect=evaluable.filter(r=>r.incorrect===1).length;
const byModel=Object.fromEntries([...new Set(rows.map(r=>r.model))].map(model=>{
  const mr=rows.filter(r=>r.model===model),ev=mr.filter(r=>r.evaluable);
  return [model,{completed:mr.filter(r=>r.status==='response').length,total:mr.length,evaluable:ev.length,
    errors:ev.filter(r=>r.incorrect===1).length,error_rate_on_evaluable:ev.length?ev.filter(r=>r.incorrect===1).length/ev.length:null}];
}));
const summary={status:'EXPLORATORY OBSERVATIONS ONLY; NO PREREQUISITE/NEAR-MISS TEST',
  completed:complete,total:rows.length,evaluable:evaluable.length,errors:incorrect,
  error_rate_on_evaluable:evaluable.length?incorrect/evaluable.length:null,by_model:byModel,
  explanation:incorrect===0?'No observed mathematical errors; impossible to evaluate error prediction with this sample.':
    'Observed errors are descriptive only. No C/F probes, fitted predictors, or inferential comparison exist.',rows};
await writeFile(join(dir,'exploratory-summary.json'),JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify({completed:summary.completed,total:summary.total,evaluable:summary.evaluable,
  errors:summary.errors,error_rate_on_evaluable:summary.error_rate_on_evaluable,
  by_model:summary.by_model,warning:summary.status,output:join(dir,'exploratory-summary.json')},null,2));
