/** Reproducible, DEVELOPMENT-ONLY screened target cohort. Never use for heldout confirmation. */
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {numericAnswer} from '../src/outcomes.mjs';
const sha=s=>createHash('sha256').update(s).digest('hex');
const norm=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').replace(/\s+/g,' ').trim();
const toks=s=>new Set(norm(s).split(' ').filter(w=>w.length>2));
const sim=(a,b)=>{const both=[...a].filter(w=>b.has(w)).length;return both/Math.max(1,a.size+b.size-both)};
const seed='TARGET-V2-2026-10-27-FROZEN';
const candidatesText=await readFile('review/target-candidates.jsonl','utf8');
const candidates=candidatesText.trim().split(/\r?\n/).map(JSON.parse);
const exposureText=await readFile('review/exploratory-exposures.jsonl','utf8');
const exposures=exposureText.trim().split(/\r?\n/).map(JSON.parse);
const ownRun='V2-TARGET-SCREEN-FIXED-60-DESIGN-ONLY';
const external=exposures.filter(x=>x.run!==ownRun);
const usedIds=new Set(external.flatMap(x=>x.ids??[]));
const usedTexts=new Set(external.flatMap(x=>x.ids??[]).map(id=>candidates.find(q=>q.id===id)?.question).filter(Boolean).map(norm));
const protectedText=[];
for(const f of ['data/reviewed_main.jsonl','data/reviewed_pilot.jsonl']){
 const rows=(await readFile(f,'utf8')).trim().split(/\r?\n/).map(JSON.parse);
 for(const x of rows)protectedText.push(x.target?.question??x.question);
}
for(const s of protectedText)usedTexts.add(norm(s));
const usedTokens=[...usedTexts].map(toks);
const eligible=candidates.filter(r=>{
 if(usedIds.has(r.id)||usedTexts.has(norm(r.question)))return false;
 if(numericAnswer(r.gold_answer)===null)return false;
 return true;
});
const steps=r=>r.source==='GSM8K'?(r.reference_solution.match(/<</g)??[]).length:(r.reference_solution.match(/\s[+*/-]\s/g)??[]).length;
// SVAMP equations frequently lack spaces around operators. Count arithmetic signs rather than unary decimal signs.
const svampOps=r=>(String(r.reference_solution).match(/\s[+*/-]\s/g)??[]).length;
const ordered=(items,label)=>items.sort((a,b)=>sha(`${seed}:${label}:${a.id}`).localeCompare(sha(`${seed}:${label}:${b.id}`)));
const specs=[
 {label:'GSM8K_6plus',n:18,filter:r=>r.source==='GSM8K'&&steps(r)>=6},
 {label:'GSM8K_5step',n:30,filter:r=>r.source==='GSM8K'&&steps(r)===5},
 {label:'SVAMP_2ops',n:12,filter:r=>r.source==='SVAMP'&&svampOps(r)>=2},
];
const selected=[],clusters=[];
for(const spec of specs){
 const pool=ordered(eligible.filter(spec.filter),spec.label);
 let n=0;
 for(const r of pool){
  const nt=toks(r.question);
  // Approximate family-level screening, NOT validated semantic deduplication.
  if(usedTokens.some(t=>sim(nt,t)>0.80)||clusters.some(t=>sim(nt,t)>0.80))continue;
  selected.push({...r,dev_stratum:spec.label,dev_step_proxy:steps(r)});clusters.push(nt);n++;
  if(n===spec.n)break;
 }
 if(n!==spec.n)throw Error(`Insufficient eligible candidates in ${spec.label}: ${n}/${spec.n}`);
}
if(selected.length!==60||new Set(selected.map(r=>r.id)).size!==60)throw Error('Bad screen sample');
const qs=selected.map(r=>({id:r.id,source:r.source,question:r.question}));
const qstr=qs.map(x=>JSON.stringify(x)).join('\n')+'\n';
const key=selected.map(r=>({id:r.id,source:r.source,question_sha256:sha(r.question),gold_answer:r.gold_answer,reference_solution:r.reference_solution,dev_stratum:r.dev_stratum,dev_step_proxy:r.dev_step_proxy,source_row:r.source_row,semantic_family_status:'NOT_INDEPENDENTLY_VERIFIED',human_review:'PENDING'}));
const manifest={kind:'RTX3050-EXPLORATORY-TARGET-V2-FIXED-BANK',status:'DEVELOPMENT_ONLY_NOT_CONFIRMATORY',seed,
 counts:Object.fromEntries(specs.map(s=>[s.label,s.n])),n:qs.length,
 source_candidates_sha256:sha(candidatesText),prior_exposure_snapshot_sha256:sha(external.map(x=>JSON.stringify(x)).join('\n')+'\n'),
 questions_sha256:sha(qstr),gold_not_in_prompts:true,selected_ids:qs.map(q=>q.id),
 exclusion_policy:'Exclude existing reviewed_main, reviewed_pilot, previously exposed candidate IDs/texts, plus >0.80 lexical Jaccard near-duplicates as heuristic; full semantic-family checks still pending.',
 risk:'Benchmark keys are NOT independently reviewed; errors are provisional disagreements, not verified math mistakes. Sample selected for high complexity and is not representative. These 60 are development-exposed.'};
const own=exposures.find(x=>x.run===ownRun);
if(own && JSON.stringify(own.ids)!==JSON.stringify(qs.map(x=>x.id)))throw Error('Frozen V2 exposure cohort changed; preserve original');
const targets=[
 ['review/v2-target-screen-questions.jsonl',qstr],
 ['review/v2-target-screen-PRIVATE-keys.json',JSON.stringify(key,null,2)+'\n'],
 ['review/v2-target-screen-manifest.json',JSON.stringify(manifest,null,2)+'\n']
];
for(const [path,bytes] of targets){
 let old=null;try{old=await readFile(path,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
 if(old!==null && old!==bytes)throw Error(`${path} differs from frozen version; do not overwrite`);
 if(old===null)await writeFile(path,bytes,{flag:'wx'});
}
if(!own){await writeFile('review/exploratory-exposures.jsonl',JSON.stringify({run:ownRun,seed,recorded_at:'2026-10-27',ids:qs.map(q=>q.id),text_sha256:qs.map(q=>sha(q.question)),status:'DESIGN EXPOSED: EXCLUDE FROM UNTOUCHED CONFIRMATORY; SEMANTIC FAMILY REVIEW PENDING'})+'\n',{flag:'a'});}
console.log(JSON.stringify({result:'FROZEN_DEVELOPMENT_BANK',count:qs.length,groups:manifest.counts,question_sha256:manifest.questions_sha256,preview:qs.slice(0,3).map(q=>({id:q.id,source:q.source})),human_review:'PENDING'},null,2));
