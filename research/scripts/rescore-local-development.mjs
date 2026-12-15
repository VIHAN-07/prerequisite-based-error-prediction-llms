/** Read-only, post-hoc parser audit of a completed LOCAL development run.
 * Usage: node scripts/rescore-local-development.mjs --run /path/to/extracted/run --out derived/rtx3050-posthoc-v2
 * Never changes the event ledger or the original feasibility summary.
 */
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { parseFinal, classify } from '../src/outcomes.mjs';
import { sha256 } from '../src/io.mjs';
const arg=(flag)=>{const i=process.argv.indexOf(flag); return i<0?null:process.argv[i+1];};
const run=arg('--run'), output=arg('--out');
if(!run||!output)throw new Error('Pass --run <extracted-run-folder> and --out <separate-output-folder>');
const path=resolve(run),out=resolve(output);
if(out===path||out.startsWith(path+'/'))throw new Error('Output must be outside the immutable original run directory.');
const manifestBytes=await readFile(join(path,'manifest.json'));
const ledgerBytes=await readFile(join(path,'events.jsonl'));
const originalBytes=await readFile(join(path,'feasibility-summary.json'));
const manifest=JSON.parse(manifestBytes), historical=JSON.parse(originalBytes);
if(manifest.mode!=='live'||manifest.synthetic!==false||historical.synthetic!==false||historical.hypothesis_tested!==false)throw new Error('Expected real development-only local data.');
const events=ledgerBytes.toString('utf8').trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
const byId=new Map(events.filter(x=>x.event==='attempt_finished'&&x.terminal).map(x=>[x.job_id,x]));
const oldRows=new Map(historical.rows.map(r=>[r.target_id,r]));
const rows=[];
for(const job of manifest.jobs){
 const end=byId.get(job.id),old=oldRows.get(job.target_id);
 if(!end||!old)throw new Error(`Missing saved evidence for ${job.target_id}`);
 const response=end.response ?? {error:end.outcome};
 const verdict=classify(response,job.gold_answer);
 const parsed=parseFinal(response.response_text);
 const finalVisibleDespiteTruncation=verdict.taxonomy==='truncated'&&parsed.status==='parsed';
 rows.push({target_id:job.target_id,source:job.source,original_taxonomy:old.taxonomy,
   revised_taxonomy:verdict.taxonomy,original_evaluable:old.evaluable,
   revised_evaluable:verdict.evaluable, original_reported_answer:old.reported_answer ?? null,
   revised_reported_answer:parsed.status==='parsed'?parsed.value:null,
   benchmark_answer:job.gold_answer,
   finish_reason:response.finish_reason??null,
   has_recoverable_final_in_truncated_response:finalVisibleDespiteTruncation,
   benchmark_disagreement_after_parser:verdict.evaluable?verdict.label:null});
}
const count=(fn)=>rows.filter(fn).length;
const revised={planned:rows.length,completed:byId.size,evaluable:count(r=>r.revised_evaluable),
  unavailable:count(r=>!r.revised_evaluable),
  benchmark_matches:count(r=>r.revised_taxonomy==='correct'),
  provisional_benchmark_disagreements:count(r=>r.revised_taxonomy==='mathematical_error'),
  truncated:count(r=>r.revised_taxonomy==='truncated'),
  recoverable_final_among_truncated:count(r=>r.has_recoverable_final_in_truncated_response),
  unparseable:count(r=>r.revised_taxonomy==='unparseable')};
const provenance={manifest_sha256:sha256(manifestBytes),events_sha256:sha256(ledgerBytes),original_summary_sha256:sha256(originalBytes)};
const result={status:'POST-HOC PARSER-ONLY RESCORING; DEVELOPMENT ONLY; HUMAN LABELS NOT VERIFIED',
  original_summary:historical.totals, revised, provenance,
  caveats:['Results do not change original raw recordings or historical run taxonomy.',
    'A source-reference disagreement is NOT a validated mathematical error, and ambiguity remains unresolved.',
    'Truncated outputs remain unavailable in primary scoring even when a final answer is visible.',
    'All recorded exposures are development only and must stay out of untouched testing.'],rows};
const esc=x=>'"'+String(x??'').replaceAll('"','""')+'"';
const fields=Object.keys(rows[0]);
await mkdir(out,{recursive:true});
await writeFile(join(out,'rescore-v2.json'),JSON.stringify(result,null,2)+'\n');
await writeFile(join(out,'rescore-v2.csv'),[fields.map(esc).join(','),...rows.map(r=>fields.map(f=>esc(r[f])).join(','))].join('\r\n')+'\r\n');
console.log(JSON.stringify({original:historical.totals,revised,changed:rows.filter(r=>r.original_taxonomy!==r.revised_taxonomy).map(({target_id,original_taxonomy,revised_taxonomy})=>({target_id,original_taxonomy,revised_taxonomy})),out},null,2));
