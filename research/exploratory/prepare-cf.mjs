/** Objective exploratory target selection. Does not use model outcomes. */
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {args,readJSONL,sha256} from '../src/io.mjs';
import {exposureIds} from './cf-common.mjs';
const a=args(), count=Number(a.count??6),seed=String(a.seed??'20261020-exploratory-cf-01');
const out=String(a.out??'review/exploratory-cf-draft.json');
if(!Number.isInteger(count)||count<2||count>12)throw new Error('count must be between 2 and 12');
if(!out.startsWith('review/exploratory-')||!out.endsWith('.json')||out.includes('..'))throw new Error('Use review/exploratory-*.json');
const exposure=await exposureIds();
const raw=await readJSONL('review/target-candidates.jsonl');
const eligible=raw.filter(r=>!exposure.has(r.id)&&r.id&&r.question&&r.gold_answer&&r.source==='GSM8K');
// Deterministic textual-complexity proxy. This is NOT difficulty calibration and
// is deliberately independent of LLM answers, which avoids error-cherry-picking.
const complexity=r=>{
  const n=(r.question.match(/\b\d+(?:\.\d+)?\b/g)||[]).length;
  const words=r.question.trim().split(/\s+/).length;
  const cue=(r.question.match(/percent|half|twice|remaining|fraction|per|ratio|rate|discount|profit|total/gi)||[]).length;
  return n*3+words*.08+cue*2;
};
const shortlist=eligible.filter(r=>{const n=(r.question.match(/\b\d+(?:\.\d+)?\b/g)||[]).length;return n>=4 && r.question.split(/\s+/).length>=35});
if(shortlist.length<count)throw new Error('Not enough fresh complex GSM8K candidates');
shortlist.sort((a,b)=>complexity(b)-complexity(a)||sha256(seed+a.id).localeCompare(sha256(seed+b.id)));
// Interleave ranked quartiles so pilot tests a range of reasoning complexity,
// rather than only one narrow highest-complexity slice.
const pool=shortlist.slice(0,Math.min(shortlist.length,count*5));
const pick=[];
for(let i=0;i<count;i++) pick.push(pool[Math.floor(i*pool.length/count)]);
const draft={status:'EXPLORATORY_ONLY',protocol:'development-C-F-draft-v1',seed,
  warning:'UNREVIEWED proposals. NO independent review or calibrated difficulty. Not publishable C-F evidence.',
  selection_method:'GSM8K only; objective text complexity heuristic; excludes recorded prior exploratory IDs; fresh semantic families still require manual check.',
  targets:pick.map(r=>({id:r.id,source:r.source,question:r.question,gold_answer:r.gold_answer,
    gold_ambiguity_flag:false,semantic_family_checked:false,exploratory_checked:false,check_notes:'',
    C:[0,1,2].map(i=>({index:i,skill:'',question:'',gold_answer:'',justification:''})),
    F:[0,1,2].map(i=>({index:i,skill:'',question:'',gold_answer:'',justification:''}))}))};
await mkdir(dirname(out),{recursive:true});
await writeFile(out,JSON.stringify(draft,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({status:'PROBE DRAFT CREATED; DO NOT CALL C/F MODELS YET',out,count,ids:pick.map(t=>t.id),
  next:'Generate candidate C/F probes, manually check each one, then run a separate exploratory study.'},null,2));
