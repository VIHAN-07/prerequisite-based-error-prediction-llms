/** Inventory saved evidence without presenting software fixtures or proposal calls as target results. */
import { readdir, readFile } from 'node:fs/promises';
import { readJSON, readJSONL, sha256, writeJSON } from '../src/io.mjs';
import { classify } from '../src/outcomes.mjs';
import { collectExposures, exposureReason, normalizedQuestion } from '../src/integrity.mjs';
const count = xs => Object.fromEntries([...new Set(xs)].sort().map(x=>[x,xs.filter(y=>x===y).length]));
const runs=[];
for(const name of (await readdir('runs')).sort()) {
  let m,events;
  try { m=await readJSON(`runs/${name}/manifest.json`); } catch(e) {if(e.code==='ENOENT')continue;throw e;}
  if(m.mode!=='live')continue;
  try {events=await readJSONL(`runs/${name}/events.jsonl`);}catch(e){if(e.code!=='ENOENT')throw e;events=[];}
  const terminal=events.filter(e=>e.event==='attempt_finished'&&e.terminal),starts=events.filter(e=>e.event==='attempt_started');
  const role=name.includes('proposal')?'probe-authoring responses':m.jobs.every(j=>j.split==='smoke')?'software fixture responses':
    m.jobs.every(j=>j.split==='EXPLORATORY_ONLY'&&j.kind==='target')?'exploratory benchmark target responses':'other saved live run';
  const rows=role==='exploratory benchmark target responses'?m.jobs.map(j=>({target_id:j.target_id,model:j.model,
    ...classify(terminal.find(e=>e.job_id===j.id)?.response,j.gold_answer)})):[];
  const primarySeeds={};
  for(const model of new Set(m.jobs.map(j=>j.model))) {
    const js=m.jobs.filter(j=>j.kind==='target'&&j.model===model);
    const grouped=new Map();
    for(const j of js){if(!grouped.has(j.target_id))grouped.set(j.target_id,[]);grouped.get(j.target_id).push(j);}
    primarySeeds[model]=[...grouped].filter(([,js])=>js.length>1).map(([id,js])=>({target_id:id,target_samples:js.length,
      distinct_recorded_seeds:new Set(starts.filter(e=>js.some(j=>j.id===e.job_id)).map(e=>e.request.seed)).size}));
  }
  runs.push({run:name,role,manifest_sha256:sha256(await readFile(`runs/${name}/manifest.json`)),
    events_sha256:events.length?sha256(await readFile(`runs/${name}/events.jsonl`)):null,
    logical_jobs:m.jobs.length,attempts:starts.length,terminal:terminal.length,
    outcomes:count(terminal.map(e=>e.outcome)),http_statuses:count(events.filter(e=>e.event==='attempt_finished').map(e=>String(e.http_status))),
    requested_models:[...new Set(m.jobs.map(j=>j.model))],provider_models:count(terminal.filter(e=>e.response).map(e=>e.response.model)),
    saved_reported_cost_usd:terminal.reduce((s,e)=>s+(e.reported_cost_usd??0),0),
    target_outcomes:rows.length?count(rows.map(r=>r.taxonomy)):null,primary_seeds:primarySeeds});
}
const calibration=await readJSONL('review/calibration-candidates.jsonl');
const groups=new Map();for(const p of calibration){const k=normalizedQuestion(p.question);if(!groups.has(k))groups.set(k,[]);groups.get(k).push(p);}
const exposure=await collectExposures(),pool=await readJSONL('review/target-candidates.jsonl');
const excluded=pool.filter(t=>exposureReason(t,exposure));
const result={as_of:'2026-10-21',new_provider_inference_calls:0,
  provenance:'Recomputed from supplied saved files; response IDs are not independently authenticated against provider billing.',
  historical:(await readJSON('derived/pilot-analysis.json')).counts,runs,
  calibration:{forms:calibration.length,unique_question_texts:groups.size,duplicate_groups:[...groups.values()].filter(g=>g.length>1).length,
    cross_role_duplicate_groups:[...groups.values()].filter(g=>new Set(g.map(p=>p.calibration_role)).size>1).length,human_review:'PENDING'},
  exposure:{digest:exposure.digest,excluded_candidates:excluded.map(t=>t.id),exact_unexposed_by_source:count(pool.filter(t=>!exposureReason(t,exposure)).map(t=>t.source)),semantic_family_review:'PENDING'},
  interpretation:'No completed calibrated C/F experiment exists. Software smoke and probe-authoring responses are not benchmark first-answer observations.'};
await writeJSON('derived/archive-audit.json',result);
console.log(JSON.stringify(result,null,2));
