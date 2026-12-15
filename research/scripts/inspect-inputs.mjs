import { readJSON, readJSONL } from '../src/io.mjs';
import { classify } from '../src/outcomes.mjs';
const records = await readJSONL('data/reviewed_pilot.jsonl');
for (const key of ['m1','m2']) {
  const rep = await readJSON(`artifacts/groq_real_runs/pilot_${key}_report.json`);
  console.log(key, JSON.stringify(rep.run_configuration), JSON.stringify(rep.frozen_manifest));
  const calls = rep.executions.flatMap(e => e.calls);
  console.log({models: [...new Set(calls.map(c => c.model))], calls: calls.length, requestIDs: new Set(calls.map(c => c.provider_request_id)).size,
    rawFinishReasons: calls.filter(c => c.finish_reason !== undefined).length,
    synthetic: [...new Set(calls.map(c => c.synthetic))]});
  for (const e of rep.executions) {
    const r = records.find(r => r.id === e.target_id), o = classify(e.target.primary_output, r.target.gold_answer);
    console.log(JSON.stringify({id:r.id,model:key,question:r.target.question,gold:r.target.gold_answer,
      result:o, response:o.taxonomy === 'mathematical_error' || o.taxonomy === 'unparseable' ? e.target.primary_output.response_text : undefined}));
  }
}
