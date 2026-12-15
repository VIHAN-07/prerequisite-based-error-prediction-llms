/** Strict provisional benchmark agreement. Every disagreement must be human adjudicated. */
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {parseFinal,numericAnswer} from '../src/outcomes.mjs';
const arg=(key,otherwise)=>{const i=process.argv.indexOf('--'+key);return i<0?otherwise:process.argv[i+1];};
const dir=resolve(arg('run','runs/v2-target-screen-choose-model'));
const out=resolve(arg('out',`${dir}/offline-target-grades`));
const sha=s=>createHash('sha256').update(s).digest('hex');
const [mtext,etext,qtext,ktext]=await Promise.all([
 readFile(`${dir}/manifest.json`,'utf8'),readFile(`${dir}/responses.jsonl`,'utf8'),readFile('review/v2-target-screen-questions.jsonl','utf8'),readFile('review/v2-target-screen-PRIVATE-keys.json','utf8')]);
const m=JSON.parse(mtext),events=etext.trim().split(/\r?\n/).filter(Boolean).map(JSON.parse),q=qtext.trim().split(/\r?\n/).map(JSON.parse),keys=JSON.parse(ktext);
if(m.kind!=='RTX3050-V2-DEVELOPMENT-TARGET-SCREEN-NOT-CF'||m.questions_sha256!==sha(qtext))throw Error('Manifest/question bank mismatch: grading blocked');
if(keys.length!==60||q.length!==60||new Set(q.map(x=>x.id)).size!==60||new Set(keys.map(x=>x.id)).size!==60)throw Error('Question or key count mismatch');
const byQ=new Map(q.map(x=>[x.id,x]));
for(const k of keys){const a=byQ.get(k.id);if(!a||sha(a.question)!==k.question_sha256||numericAnswer(k.gold_answer)===null)throw Error(`Key mismatch ${k.id}`);}
const terminal=events.filter(e=>['finished','failed'].includes(e.status));
if(new Set(terminal.map(e=>e.id)).size!==terminal.length||terminal.some(e=>!byQ.has(e.id)))throw Error('Duplicate/unknown terminal events: do not silently grade');
const byE=new Map(terminal.map(e=>[e.id,e]));
const rows=keys.map(k=>{
 const e=byE.get(k.id),expected=numericAnswer(k.gold_answer);
 let parsed={status:'not_run',value:null},code='NOT_RUN';
 if(e){
  if(e.status!=='finished'||e.http_status!==200)code='API_ERROR';
  else if(e.finish_reason==='length')code='TRUNCATED';
  else if(e.finish_reason!=='stop')code='UNSUPPORTED_FINISH';
  else{parsed=parseFinal(e.content);code=parsed.status==='parsed'&&parsed.value!==null?(parsed.value===expected?'BENCHMARK_MATCH':'BENCHMARK_DISAGREEMENT'):'NEEDS_MANUAL_PARSE';}
 }
 return {id:k.id,source:k.source,dev_stratum:k.dev_stratum,dev_step_proxy:k.dev_step_proxy,
  benchmark_key:k.gold_answer,parsed_answer:parsed.value,status:code,parse_status:parsed.status,
  finish_reason:e?.finish_reason??null,seconds:e?.elapsed_ms===undefined?null:e.elapsed_ms/1000,tokens:e?.completion_tokens??null,
  human_review:'PENDING',question:k.id+' (see fixed bank)',reference_solution:k.reference_solution};
});
const sum=items=>Object.fromEntries(['BENCHMARK_MATCH','BENCHMARK_DISAGREEMENT','NEEDS_MANUAL_PARSE','TRUNCATED','API_ERROR','UNSUPPORTED_FINISH','NOT_RUN'].map(k=>[k,items.filter(x=>x.status===k).length]));
const summary={kind:'DEVELOPMENT_ONLY_TARGET_BENCHMARK_AGREEMENT',model:m.model,run_identity:m.identity,question_sha256:m.questions_sha256,total:rows.length,
 all:sum(rows),by_source:Object.fromEntries([...new Set(rows.map(x=>x.source))].map(s=>[s,sum(rows.filter(x=>x.source===s))])),
 by_stratum:Object.fromEntries([...new Set(rows.map(x=>x.dev_stratum))].map(s=>[s,sum(rows.filter(x=>x.dev_stratum===s))])),
 warning:'BENCHMARK_DISAGREEMENT is NOT a human-confirmed mathematical error. Exclude unparseable/truncated from error-rate denominator, but report all. Study design selection and all 60 targets are development-exposed. No C/F hypothesis tested.'};
const columns=['id','source','dev_stratum','benchmark_key','parsed_answer','status','parse_status','finish_reason','seconds','tokens','human_review'];
function csv(v){let s=String(v??'');if(/^[=+@-]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';}
const toCsv=(heads,arr)=>[heads.join(','),...arr.map(r=>heads.map(h=>csv(r[h])).join(','))].join('\r\n')+'\r\n';
await mkdir(out,{recursive:true});
await writeFile(`${out}/scores.csv`,toCsv(columns,rows));
await writeFile(`${out}/adjudication-queue.csv`,toCsv([...columns,'independent_answer','reviewer_1','reviewer_2','gold_validity','actual_mathematical_error','adjudication_notes'],rows.filter(r=>r.status!=='BENCHMARK_MATCH')));
await writeFile(`${out}/summary.json`,JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify({model:m.model,total:60,all:summary.all,by_source:summary.by_source,output:out,warning:'PROVISIONAL BENCHMARK AGREEMENT; NOT VALIDATED MATH ERRORS OR C/F HYPOTHESIS'},null,2));
