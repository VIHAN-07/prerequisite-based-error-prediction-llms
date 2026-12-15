import { writeFile } from 'node:fs/promises';
import { readJSON,writeJSON } from '../src/io.mjs';
const c=await readJSON('config/study.json'),t=c.expected_tokens;
const phases=[['smoke',2,7,12],['probe_calibration',15*c.calibration.levels.length*(c.calibration.forms_per_skill_level+c.calibration.validation_forms_per_skill_level),0,1],
  ...Object.entries(c.planned_targets).map(([phase,n])=>[phase,n,7,12])];
const rows=[];
for(const [phase,n,targetN,probeN] of phases)for(const model of c.models) {
  const input=n*(targetN*t.target_input+probeN*t.probe_input),output=n*(targetN*t.target_output+probeN*t.probe_output);
  const expected=(input*model.input_per_million+output*model.output_per_million)/1e6;
  const maxOutput=n*(targetN*c.decoding.target_max_tokens+probeN*c.decoding.probe_max_tokens);
  // Planning ceiling assumes 1,500 input tokens per target call, 1,000 per probe;
  // actual runner uses a per-prompt byte reservation instead.
  const ceilingInput=n*(targetN*1500+probeN*1000);
  rows.push({phase,model:model.id,targets_or_forms:n,target_calls:n*targetN,probe_calls:n*probeN,calls:n*(targetN+probeN),
    expected_input_tokens:input,expected_output_tokens:output,expected_usd:expected,
    with_10_percent_retries_usd:expected*1.1,
    all_three_attempts_token_ceiling_usd:3*(ceilingInput*model.input_per_million+maxOutput*model.output_per_million)/1e6,
    expected_serial_seconds_lower_bound:n*(targetN+probeN)*c.execution.min_interval_ms/1000,
    conservative_TPM_reservation_seconds:60*(ceilingInput+maxOutput)/c.execution.tokens_per_minute});
}
const total=Object.fromEntries(['calls','expected_input_tokens','expected_output_tokens','expected_usd','with_10_percent_retries_usd','all_three_attempts_token_ceiling_usd'].map(k=>[k,rows.reduce((s,r)=>s+r[k],0)]));
const n=Object.values(c.planned_targets).reduce((a,b)=>a+b,0),h=c.human_time;
const humanHours=n*(h.target_review_minutes_per_reviewer*h.reviewers+h.adjudication_fraction*h.adjudication_minutes)/60;
const budget={status:'PROSPECTIVE ESTIMATE, NOT SPENDING OR MEASURED BILLS',pricing:c.pricing,assumptions:t,
  rows,total,human_review:{targets:n,estimated_hours:humanHours,illustrative_usd:humanHours*h.illustrative_hourly_usd,
    excluded:'Recruitment, calibration-bank expert review, final matched-probe re-review, probe redesign, publication fees, taxes; log actual time separately'},
  probe_construction:{api_calls:0,method:'local deterministic candidate generator; human validation and possible redesign required'},
  caveat:'Pricing can change. Model unavailability, prolonged failures or larger prompts require revised authorization. Three attempts are a cap, not a plan to triple every request.'};
await writeJSON('derived/budget.json',budget);
const f=x=>x.toFixed(2);
await writeFile('docs/BUDGET.md',`# Execution budget\n\nPublic Groq prices checked ${c.pricing.checked_on}: [official supported models](${c.pricing.source}). USD per million input/output tokens: gpt-oss-20b 0.075/0.30; qwen3.8-27b 0.80/4.00. Qwen is a preview model. These are estimates; no new model calls were made.\n\nAll six conditions share one primary answer. A uses 4 calls; B/C/D/E/F each use 7. Collecting all conditions requires **19 unique calls per model–target** (7 target calls + 12 probes), not the sum of the arm budgets.\n\n| Phase | Model | Calls | Expected USD | +10% retries USD | Three-attempt planning ceiling USD |\n|---|---|---:|---:|---:|---:|\n${rows.map(r=>`| ${r.phase} | ${r.model} | ${r.calls} | ${f(r.expected_usd)} | ${f(r.with_10_percent_retries_usd)} | ${f(r.all_three_attempts_token_ceiling_usd)} |`).join('\n')}\n\nTotal: **${total.calls} calls, $${f(total.expected_usd)} expected, $${f(total.with_10_percent_retries_usd)} with retry allowance**. Planning token ceiling with all retries: $${f(total.all_three_attempts_token_ceiling_usd)}. This ceiling is conditional on 1,500 target / 1,000 probe input tokens and configured output caps. The runner instead reserves a conservative amount per actual prompt and stops at the user-supplied cap; the amount reserved is deliberately larger than expected billing.\n\nAssumptions: target input/output ${t.target_input}/${t.target_output}; probe ${t.probe_input}/${t.probe_output}; output caps ${c.decoding.target_max_tokens}/${c.decoding.probe_max_tokens}. Re-estimate from smoke and development usage before final authorization. Rate pacing is 20,000 reserved tokens/minute and 1.2 seconds minimum between requests; token reservations dominate. Latency, retries and unavailable final answers are logged. Provider latency sums exclude pacing and are not wall-clock duration.\n\nInitial live smoke: 2 synthetic transport-test questions × 2 models × 19 = 76 calls; about $${f(rows.filter(r=>r.phase==='smoke').reduce((s,r)=>s+r.expected_usd,0))} expected, $2 cumulative cap suggested. It provides no empirical study evidence. No key file is loaded; supply GROQ_API_KEY in the environment.\n\nHuman review planning: ${n} targets at two reviewers × ${h.target_review_minutes_per_reviewer} minutes plus 20% adjudication × 10 minutes gives **${f(humanHours)} hours**, illustrative **$${f(humanHours*h.illustrative_hourly_usd)} at $25/hour**. This excludes calibration-bank and final matched-probe review/redesign; review effort may dominate API spending. No reviewers have been recruited or paid. Local generation currently costs zero API calls.\n`);
console.log(JSON.stringify(total,null,2));
