/** Descriptive report only. No target-error claims before independent gold adjudication. */
import {readdir,readFile,writeFile,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {args} from '../src/io.mjs';
const argv=args();
const root=argv.root??'runs';
const dirs=(await readdir(root,{withFileTypes:true})).filter(d=>d.isDirectory()&&d.name.startsWith('exploratory-local-')).map(d=>d.name).sort();
if(!dirs.length){console.log('No local development runs yet.');process.exit(0);}
const results=[];
for(const dir of dirs){
 const path=join(root,dir);
 let plan,events,summary;
 try{
  plan=JSON.parse(await readFile(join(path,'feasibility-plan.json'),'utf8'));
  events=(await readFile(join(path,'events.jsonl'),'utf8')).split(/\r?\n/).filter(Boolean).map(JSON.parse);
  summary=JSON.parse(await readFile(join(path,'feasibility-summary.json'),'utf8'));
 }catch(e){console.warn(`${dir}: incomplete inputs (run may still be in progress)`);continue;}
 const ended=events.filter(e=>e.event==='attempt_finished');
 const completed=ended.filter(e=>e.terminal),successful=completed.filter(e=>e.outcome==='response');
 const response=successful.map(e=>e.response).filter(Boolean);
 const total=key=>response.reduce((s,r)=>s+(r.usage?.[key]??0),0);
 const reasons=response.reduce((a,r)=>(a[r.finish_reason??'missing']=(a[r.finish_reason??'missing']??0)+1,a),{});
 const reasoning=response.reduce((s,r)=>s+(r.usage?.completion_tokens_details?.reasoning_tokens??0),0);
 const latency=successful.reduce((s,e)=>s+(e.latency_ms??0),0);
 const avail=summary.totals.evaluable||0;
 const row={run:dir,model:plan.config.models?.[0]?.id??null,provider:plan.config.provider,
  model_quantization:plan.config.local?.quantization??'UNVERIFIED',
  declared_thinking:plan.config.local?.declared_thinking_mode??'UNVERIFIED',
  declared_context_length:plan.config.local?.declared_context_length??'UNVERIFIED',
  first_answer_only:true,unreviewed_reference:true,no_cf_probes:true,
  planned:plan.jobs.length,complete:summary.complete,completed:summary.totals.completed,
  evaluable:avail,unavailable:summary.totals.unavailable,
  provisional_benchmark_disagreements:summary.totals.benchmark_disagreements,
  provisional_disagreement_rate:summary.totals.disagreement_rate,
  finish_reasons:reasons,total_output_tokens:total('completion_tokens'),reported_reasoning_tokens:reasoning,
  mean_response_latency_seconds:successful.length?Math.round(latency/successful.length/100)/10:null,
  total_response_latency_minutes:Math.round(latency/60000*10)/10,
  sources:summary.by_source,limitation:'No independent gold validation or C/F comparison; results may not enter confirmatory held-out inference.'};
 results.push(row);
 await writeFile(join(path,'descriptive-report.json'),JSON.stringify(row,null,2)+'\n');
}
const fmt=n=>n===null||n===undefined?'N/A':String(n);
const md=['# Local LLM development feasibility — descriptive only','','**NOT** a C/F experiment or a confirmatory study. Benchmark disagreements require independent mathematical adjudication.','','| Model | Planned | Complete | Evaluable | Unavailable | Disagreements* | Output tokens | Reasoning tokens | Response latency (min) |',
'|---|---:|---:|---:|---:|---:|---:|---:|---:|',
...results.map(r=>`| ${r.model} | ${r.planned} | ${r.complete?'Yes':'No'} | ${r.evaluable} | ${r.unavailable} | ${r.provisional_benchmark_disagreements} | ${r.total_output_tokens} | ${r.reported_reasoning_tokens} | ${r.total_response_latency_minutes} |`),'',
'*Provisional disagreements against benchmark keys, not independently established model errors.*','',
'## Research gates still required','',
'- Independent solution, gold-answer and C/F skill-route validation by actual reviewers',
'- Disjoint calibration of matched C, F and D probes (difficulty and response validity)',
'- Sufficient adjudicated errors and independent semantic-family clusters',
'- Locked model configurations, study dataset, statistical protocol and frozen development detector',
'- Held-out six-arm C/F, C/D and C/E comparison; independent uncertainty intervals','',
'## Reproducibility','',
'All raw attempt ledgers, request parameters, and reference answers remain in their run folders. Do not pool results from different models/quantizations/runtimes as repeated observations of the same model.'];
await writeFile(join(root,'LOCAL_DEVELOPMENT_SUMMARY.md'),md.join('\n')+'\n');
await writeFile(join(root,'LOCAL_DEVELOPMENT_SUMMARY.json'),JSON.stringify({report_type:'DEVELOPMENT_ONLY',runs:results},null,2)+'\n');
console.log(`Created descriptive summaries for ${results.length} local runs. No C/F inference or human validation claimed.`);
