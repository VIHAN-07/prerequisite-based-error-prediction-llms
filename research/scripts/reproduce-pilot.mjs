import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { readJSON, readJSONL, sha256, writeJSON, writeJSONL } from '../src/io.mjs';
import { classify, targetFeatures, probeFeatures } from '../src/outcomes.mjs';
import { metrics, mean, crossValidate, clusterBootstrap, curves } from '../src/statistics.mjs';
import { parseAnswer } from '../src/answer-parser.mjs';

const INPUTS = ['data/reviewed_pilot.jsonl', 'data/raw/gsm8k_test.jsonl', 'data/raw/svamp.json',
  'artifacts/groq_real_runs/pilot_m1_report.json', 'artifacts/groq_real_runs/pilot_m2_report.json',
  'artifacts/groq_real_runs/groq_real_analysis.json',
  'data/manifests/groq_m1_pilot_frozen.json', 'data/manifests/groq_m2_pilot_frozen.json'];
const hashes = Object.fromEntries(await Promise.all(INPUTS.map(async p => [p, sha256(await readFile(p))])));
const lock = await readJSON('config/pilot-inputs.lock.json');
if (JSON.stringify(hashes) !== JSON.stringify(lock.files)) throw new Error('Immutable pilot input hash mismatch. Investigate; never silently refresh the lock.');
const records = await readJSONL(INPUTS[0]), recordMap = new Map(records.map(r => [r.id, r]));
const rows = [], calls = [], provenance = [], parserAudit = [], probeAudit = [];
const historical = { correct: 0, mathematical_error: 0, empty: 0 }, legacyRows = [];
const duplicateCalls = [];
const count = values => Object.fromEntries([...new Set(values)].sort().map(v => [v, values.filter(x => x === v).length]));
for (const key of ['m1', 'm2']) {
  const report = await readJSON(`artifacts/groq_real_runs/pilot_${key}_report.json`);
  const manifest = await readJSON(`data/manifests/groq_${key}_pilot_frozen.json`);
  const modelCalls = report.executions.flatMap(e => e.calls);
  if (modelCalls.some(c => c.synthetic !== false) || report.executions.some(e => e.synthetic !== false)) throw new Error('Mixed or unknown synthetic status');
  provenance.push({ key, configured: report.run_configuration.model, manifest: manifest.model.id,
    stored_response_models: count(modelCalls.map(c => c.model ?? 'missing')),
    calls: modelCalls.length, unique_response_ids: new Set(modelCalls.map(c => c.provider_request_id).filter(Boolean)).size,
    finish_reason_present: modelCalls.filter(c => c.finish_reason != null).length,
    dataset_hash_matches: manifest.dataset.sha256 === hashes[INPUTS[0]],
    report_manifest_hash_matches: report.frozen_manifest.sha256 === hashes[`data/manifests/groq_${key}_pilot_frozen.json`],
    limitation: 'Normalized call records only; raw provider JSON, HTTP headers, immutable model revision and bill/retry ledger absent. Provider code allowed configured-model fallback when response model was absent; stored model strings are concordant but not independent authentication.' });
  for (const execution of report.executions) {
    const record = recordMap.get(execution.target_id);
    if (!record) throw new Error('Missing target record');
    const targetCalls = execution.calls.filter(c => c.kind === 'target').sort((a, b) => a.ordinal - b.ordinal);
    if (targetCalls.length !== 4 || targetCalls[0].response_text !== execution.target.primary_output.response_text) throw new Error('Target call mismatch');
    const primary = targetCalls[0], outcome = classify(primary, record.target.gold_answer);
    const p = probeFeatures(execution.probe_outputs.prerequisite_probes, record.prerequisite_probes);
    const d = probeFeatures(execution.probe_outputs.matched_controls, record.matched_controls);
    const stored = primary.parsed_answer?.status === 'parsed';
    const oldY = stored ? Number(primary.parsed_answer.value !== parseAnswer(record.target.gold_answer).value) : null;
    historical[oldY === null ? 'empty' : oldY ? 'mathematical_error' : 'correct']++;
    const row = { target_id: record.id, model: report.run_configuration.model, source: record.source,
      group: record.split_group, group_status: 'legacy ordinal grouping; semantic family validity not established',
      ...outcome, ...targetFeatures(targetCalls), pps: p.pass, pps_valid: p.valid_fraction,
      control: d.pass, control_valid: d.valid_fraction,
      question_length: record.target.question.length,
      gold_disputed: record.id === 'pilot-gsm8k-0007' };
    rows.push(row);
    legacyRows.push({ ...row, label: oldY, confidence: execution.target.confidence,
      consistency: execution.target.consistency, entropy: execution.target.answer_entropy,
      pps: mean(execution.probe_outputs.prerequisite_probes.map((c,i) => Number(c.parsed_answer?.value === parseAnswer(record.prerequisite_probes[i].gold_answer).value))),
      control: mean(execution.probe_outputs.matched_controls.map((c,i) => Number(c.parsed_answer?.value === parseAnswer(record.matched_controls[i].gold_answer).value))) });
    if (oldY !== outcome.label || row.gold_disputed) parserAudit.push({
      target_id: record.id, model: row.model, question: record.target.question, gold: record.target.gold_answer,
      stored_parsed: primary.parsed_answer, historical_label: oldY, conservative_outcome: outcome,
      response_text: primary.response_text, output_tokens: primary.usage.output_tokens, cap: primary.request_max_tokens,
      human_adjudication: 'PENDING', gold_disputed: row.gold_disputed,
      concern: row.gold_disputed ? 'Half of the 20 remaining loaves, shared equally over two periods, gives 5; gold 10 uses another reading. Exclude both model responses in sensitivity; do not relabel silently.' : 'No explicit final field; token cap reached. Legacy parser scavenged an intermediate number.',
    });
    probeAudit.push({ target_id: record.id, model: row.model, prerequisite: p, control: d });
    calls.push(...execution.calls);
  }
}
const ids = new Set();
for (const c of calls) { if (ids.has(c.provider_request_id)) duplicateCalls.push(c.provider_request_id); ids.add(c.provider_request_id); }
if (duplicateCalls.length) throw new Error('Duplicate call IDs');
const specs = {
  U4: ['confidence', 'consistency', 'entropy', 'valid_fraction'],
  U4_elementary: ['confidence', 'consistency', 'entropy', 'valid_fraction', 'pps', 'pps_valid'],
  U4_legacy_control: ['confidence', 'consistency', 'entropy', 'valid_fraction', 'control', 'control_valid'],
};
const evaluable = rows.filter(r => r.evaluable);
const cv = crossValidate(evaluable, specs);
const metricTable = Object.fromEntries(Object.keys(specs).map(name => [name, metrics(cv.rows.map(r => r.label), cv.rows.map(r => r.scores[name]))]));
const comparisons = {};
for (const [name, candidate, base] of [['elementary_minus_U4','U4_elementary','U4'], ['elementary_minus_legacy_control','U4_elementary','U4_legacy_control']]) {
  comparisons[name] = clusterBootstrap(cv.rows, candidate, base);
  comparisons[name + '_target_cluster_sensitivity'] = clusterBootstrap(cv.rows, candidate, base, { groupKey: 'target_id' });
}
const historicalSpec = { U4: ['confidence','consistency','entropy'], U4_elementary: ['confidence','consistency','entropy','pps'],
  U4_legacy_control: ['confidence','consistency','entropy','control'] };
const historicalCV = crossValidate(legacyRows.filter(r => r.label !== null), historicalSpec);
const rawGsm = await readJSONL('data/raw/gsm8k_test.jsonl');
const sourceChecks = [...new Set(rows.map(r => r.target_id))].map(id => {
  const r = recordMap.get(id), index = Number(r.source_id.match(/row-(\d+)$/)?.[1]) - 1;
  return { id, source_id: r.source_id, raw_question_matches: rawGsm[index]?.question.trim() === r.target.question.trim(),
    raw_gold_matches: parseAnswer(rawGsm[index]?.answer).value === parseAnswer(r.target.gold_answer).value };
});
const usage = { input: 0, output: 0, latency_ms: 0, recorded_estimated_cost: 0 };
for (const c of calls) { usage.input += c.usage?.input_tokens ?? 0; usage.output += c.usage?.output_tokens ?? 0; usage.latency_ms += c.latency_ms ?? 0; usage.recorded_estimated_cost += c.estimated_cost ?? 0; }
const historicalReport = await readJSON('artifacts/groq_real_runs/groq_real_analysis.json');
const clean = evaluable.filter(r => !r.gold_disputed);
const report = {
  status: 'EXPLORATORY; conservative final-field scoring against unadjudicated benchmark gold',
  protocol: 'revision-1', inputs: hashes,
  counts: { unique_targets: new Set(rows.map(r => r.target_id)).size, instances: rows.length,
    saved_calls: calls.length, unique_response_ids: ids.size, evaluable: evaluable.length,
    gold_disagreements: evaluable.filter(r => r.label).length, taxonomy: count(rows.map(r => r.taxonomy)),
    per_model: Object.fromEntries(provenance.map(p => [p.configured, count(rows.filter(r => r.model === p.configured).map(r => r.taxonomy))])),
    original_groups: new Set(rows.map(r => r.group)).size,
    gold_dispute_exclusion: { evaluable: clean.length, gold_disagreements: clean.filter(r => r.label).length,
      discrimination: new Set(clean.map(r => r.label)).size < 2 ? 'UNDEFINED: single class' : 'estimable' } },
  historical_counts_from_saved_parses: historical,
  provenance, source_checks: sourceChecks, usage,
  feature_profiles: Object.fromEntries(['correct','mathematical_error'].map(t => {
    const rr = rows.filter(r => r.taxonomy === t);
    return [t, Object.fromEntries(['pps','pps_valid','control','control_valid','confidence','consistency','entropy','valid_fraction'].map(f => [f, mean(rr.map(r=>r[f]).filter(v => v !== null))]))];
  })),
  model_specs: specs, metrics: metricTable, bootstrap: comparisons,
  historical_report_values: historicalReport.primary_estimand_math_errors,
  historical_labels_with_repaired_training: Object.fromEntries(Object.keys(historicalSpec).map(name =>
    [name, metrics(historicalCV.rows.map(r=>r.label), historicalCV.rows.map(r=>r.scores[name]))])),
  interpretation: 'The old 4/36 count is reproducible from saved permissive parses, but does not verify four mathematical errors. Conservative scoring leaves one disputed gold disagreement. Excluding the ambiguous target leaves no observed gold disagreements; error-discrimination metrics are undefined. No conclusion about incremental utility or equivalence is supported.',
};
await writeJSON('derived/pilot-analysis.json', report);
await writeJSONL('derived/pilot-rows.jsonl', rows);
await writeJSONL('derived/pilot-oof.jsonl', cv.rows);
await writeJSON('derived/pilot-fold-audit.json', cv.folds);
await writeJSON('derived/pilot-parser-audit.json', parserAudit);
await writeJSON('derived/pilot-probe-audit.json', probeAudit);
await writeJSON('derived/pilot-curves.json', Object.fromEntries(Object.keys(specs).map(name => [name, curves(cv.rows.map(r=>r.label),cv.rows.map(r=>r.scores[name]))])));
const round = n => n === null ? 'undefined' : Number(n).toFixed(4);
const table = '| Predictor | AP | AUROC | Brier | ECE (5 bins) |\n|---|---:|---:|---:|---:|\n' +
  Object.entries(metricTable).map(([k,v])=>`| ${k} | ${round(v.ap)} | ${round(v.auroc)} | ${round(v.brier)} | ${round(v.ece)} |`).join('\n');
await writeFile('derived/pilot-table.md', `# Exploratory reanalysis\n\n${table}\n\nOnly one gold disagreement, itself disputed. These metrics are mechanically reproducible, not reliable validation of a detector.\n`);
await mkdir('derived/figures', {recursive:true});
const colors = ['#126782','#ba4a00','#5b448e'];
const points = Object.keys(specs).map(name => curves(cv.rows.map(r=>r.label),cv.rows.map(r=>r.scores[name])));
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="470" viewBox="0 0 900 470"><rect width="900" height="470" fill="white"/><g font-family="Arial" font-size="13" fill="#222"><text x="35" y="30" font-size="19">Exploratory pilot: one disputed gold disagreement</text><text x="35" y="52">Curves from saved out-of-fold predictions; no validated detection claim</text>`;
for (let panel=0;panel<2;panel++) {
  const ox=70+panel*450, oy=360, w=340,h=255;
  svg+=`<path d="M${ox},${oy-h}V${oy}H${ox+w}" fill="none" stroke="#444"/><text x="${ox+120}" y="405">${panel?'False-positive rate':'Recall'}</text><text x="${ox}" y="82">${panel?'ROC':'Precision–recall'}</text>`;
  for (let t=0;t<=4;t++) svg+=`<text x="${ox+w*t/4-8}" y="380">${t/4}</text><text x="${ox-28}" y="${oy-h*t/4+4}">${t/4}</text>`;
  points.forEach((pp,i)=> { let d=''; pp.forEach((p,j)=>{const x=ox+w*(panel?p.fpr:p.recall),y=oy-h*(panel?p.recall:p.precision);d+=j?` H${x} V${y}`:`M${x},${y}`;});
    svg+=`<path d="${d}" fill="none" stroke="${colors[i]}" stroke-width="${3-i*.5}" ${i?'stroke-dasharray="'+(7-i)+' '+(3+i)+'"':''}/>`;});
}
Object.keys(specs).forEach((name,i)=>svg+=`<text x="${35+i*280}" y="445" fill="${colors[i]}">${name}</text>`);
svg+='</g></svg>';
await writeFile('derived/figures/pilot-curves.svg',svg);
console.log(JSON.stringify({counts:report.counts, metrics:metricTable, bootstrap:comparisons, usage},null,2));
