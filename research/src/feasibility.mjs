import { sha256 } from './io.mjs';
import { TARGET_INSTRUCTION,reservedCost } from './study.mjs';
import { exposureReason,assertRunProvenance } from './integrity.mjs';
import { classify } from './outcomes.mjs';
import { selectExploratoryTargets } from '../exploratory/sample.mjs';

export const FEASIBILITY_SEED='20261022-development-feasibility-v1';

export function feasibilityConfig(config) {
  return {...structuredClone(config),protocol_version:`EXPLORATORY-FEASIBILITY-${config.protocol_version}`,
    status:'UNREVIEWED BENCHMARK AGREEMENT FEASIBILITY ONLY; NO C/F COMPARISON'};
}

export function feasibilityJobs(targets,config,seed) {
  return targets.flatMap(t=>config.models.map(m=>{
    const prompt=`${TARGET_INSTRUCTION}\n\n${t.question}`;
    return {id:sha256(`feasibility:${seed}:${t.id}:${m.id}:${prompt}`).slice(0,32),
      target_id:t.id,model:m.id,split:'EXPLORATORY_FEASIBILITY',kind:'target',ordinal:0,
      source:t.source,prompt,prompt_sha256:sha256(prompt),gold_answer:t.gold_answer};
  }));
}

export function makeFeasibilityPlan(candidates,exposure,config,{count=20,seed=FEASIBILITY_SEED}={}) {
  const eligible=candidates.filter(t=>!exposureReason(t,exposure));
  const targets=selectExploratoryTargets(eligible,count,seed);
  const runConfig=feasibilityConfig(config),jobs=feasibilityJobs(targets,runConfig,seed);
  const reserved=jobs.reduce((sum,j)=>sum+reservedCost(j,runConfig).usd,0);
  return {status:'EXPLORATORY FEASIBILITY; NOT A HYPOTHESIS TEST',count,seed,
    targets,config:runConfig,jobs,
    budget:{first_attempt_reservation_usd:reserved,
      all_attempt_reservation_usd:reserved*(1+runConfig.execution.max_retries),
      caveat:'Conservative token reservations, not expected or observed bills'},
    warning:'Selection is fixed before responses. Exclude live-exposed IDs and semantic families from untouched cohorts. References have not been independently adjudicated.'};
}

export function summarizeFeasibility(manifest,events,codeHash) {
  if(manifest.jobs.some(j=>j.kind!=='target'||j.split!=='EXPLORATORY_FEASIBILITY'||j.ordinal!==0))
    throw new Error('Not a target-only feasibility run');
  assertRunProvenance(manifest,events,manifest.config,codeHash,{allowIncomplete:true});
  const rows=manifest.jobs.map(job=>{
    const terminal=events.find(e=>e.job_id===job.id&&e.event==='attempt_finished'&&e.terminal);
    const result=terminal?classify(terminal.response,job.gold_answer):null;
    return {target_id:job.target_id,source:job.source,model:job.model,
      completed:Boolean(terminal),outcome:terminal?.outcome??'pending',
      evaluable:result?.evaluable??false,benchmark_disagreement:result?.evaluable?result.label:null,
      taxonomy:result?.taxonomy??'pending',reference:job.gold_answer,
      reported_answer:result?.parsed?.value??null};
  });
  const summarize=selected=>{
    const usable=selected.filter(r=>r.evaluable),done=selected.filter(r=>r.completed);
    const disagreements=usable.filter(r=>r.benchmark_disagreement===1).length;
    return {planned:selected.length,completed:done.length,evaluable:usable.length,
      unavailable:done.length-usable.length,benchmark_disagreements:disagreements,
      disagreement_rate:usable.length?disagreements/usable.length:null};
  };
  const totals=summarize(rows),complete=totals.completed===totals.planned;
  const recommendation=!complete?'PARTIAL: resume the same fixed run, or disclose incomplete collection. No readiness conclusion.':
    totals.evaluable<0.8*totals.planned?'LOW COMPLETION: investigate transport, formatting and token limits; unavailable outputs are not mathematical errors.':
    totals.benchmark_disagreements===0?'NO DISAGREEMENTS OBSERVED: this setting has not demonstrated the events needed for error prediction. Plan any harder-task/model amendment before final collection.':
    'ADJUDICATION NEEDED: independently review benchmark disagreements, then use development evidence for feasibility and precision planning. No C/F effectiveness conclusion.';
  return {as_of:new Date().toISOString(),status:manifest.mode==='live'?'REAL EXPLORATORY OBSERVATIONS':'SYNTHETIC SOFTWARE CHECK',
    synthetic:manifest.mode!=='live',hypothesis_tested:false,human_validation:false,complete,
    totals,by_model:Object.fromEntries([...new Set(rows.map(r=>r.model))].map(m=>[m,summarize(rows.filter(r=>r.model===m))])),
    by_source:Object.fromEntries([...new Set(rows.map(r=>r.source))].map(s=>[s,summarize(rows.filter(r=>r.source===s))])),
    cost:{attempts:events.filter(e=>e.event==='attempt_started').length,
      reserved_usd:events.filter(e=>e.event==='attempt_started').reduce((s,e)=>s+(e.reserved_usd??0),0),
      reported_usd:events.filter(e=>e.event==='attempt_finished'&&Number.isFinite(e.reported_cost_usd)).reduce((s,e)=>s+e.reported_cost_usd,0)},
    recommendation,rows,limitation:'Benchmark disagreement is not independently verified mathematical error. No probes, learned detector, AP comparison or publication-readiness inference is available.'};
}
