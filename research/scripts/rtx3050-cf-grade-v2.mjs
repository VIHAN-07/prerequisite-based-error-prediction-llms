/**
 * Posthoc revision v2 of the exploratory calibration grader.
 * Retains frozen question-hash validation, answer keys and C/F separation.
 * v2 recognizes strictly formatted "Final answer: <expression> = <number>" lines
 * and unambiguous standalone "The larger count is <number>." replies.
 * Writes to offline-grades-v2 by default; does not overwrite primary grading.
 * Do not apply this scoring change selectively across model cohorts.
 */
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {createHash} from 'node:crypto';
const argv=process.argv.slice(2);
const opt=k=>{const i=argv.indexOf(`--${k}`);return i<0?null:argv[i+1];};
const dir=resolve(opt('run')??'runs/cf-calibration-development');
const output=resolve(opt('out')??`${dir}/offline-grades-v2`);
const keyPath=resolve(opt('keys')??'review/rtx3050-cf-calibration-PRIVATE-answers.json');
const questionPath=resolve(opt('questions')??'review/rtx3050-cf-calibration-questions.jsonl');
const sha=x=>createHash('sha256').update(x).digest('hex');
const [mstr,estr,kstr,qstr]=await Promise.all([readFile(`${dir}/manifest.json`,'utf8'),readFile(`${dir}/responses.jsonl`,'utf8'),readFile(keyPath,'utf8'),readFile(questionPath,'utf8')]);
const manifest=JSON.parse(mstr);if(manifest.question_sha256!==sha(qstr))throw Error('Question hash differs from run; grading forbidden');
const keys=JSON.parse(kstr),events=estr.split(/\r?\n/).filter(Boolean).map(JSON.parse);
const allQuestions=qstr.trim().split(/\r?\n/).map(JSON.parse);
const qById=new Map(allQuestions.map(q=>[q.id,q.question]));
if(qById.size!==72 || keys.some(k=>!qById.has(k.id)||k.question_sha256!==sha(qById.get(k.id))))
 throw Error('Private key and frozen question text hashes disagree; grading forbidden');
const lookup=new Map(keys.map(k=>[k.id,k]));
if(lookup.size!==72||keys.length!==72)throw Error('Bad key file: expected 72 unique probes');
const results=events.filter(e=>['finished','failed'].includes(e.status));
if(new Set(results.map(e=>e.id)).size!==results.length)throw Error('Duplicate terminal events: manual investigation required');
const byId=new Map(results.map(r=>[r.id,r]));
function parseFinal(s){
 if(!s)return {kind:'EMPTY_RESPONSE',value:null};
 const numeric=String.raw`[-+]?\d[\d,]*(?:\.\d+)?(?:[eE][-+]?\d+)?`;
 // A labelled final line with a whole-number/arithmetic equation, such as "Final answer: 61 - 7 = 54."
 // The rightmost equality operand, rather than the first operand, is the stated answer.
 const lines=[...s.matchAll(/final\s+answer\s*[:=\-]\s*([^\r\n]*)/gi)];
 if(lines.length){
   const payload=lines.at(-1)[1].trim().replace(/^\*\*\s*/,'');
   const eq=payload.match(new RegExp(`^\\s*[0-9+\\-().,\\s/*]+\\s*=\\s*(${numeric})[.!]?\\s*(?:\\*\\*)?\\s*$`,'i'));
   if(eq && /\s[-+*/]\s/.test(payload.split('=')[0]))
     return {kind:'FINAL_EQUATION_RHS',value:Number(eq[1].replaceAll(',',''))};
 }
 // Existing strict label parser, unchanged for ordinary model outputs.
 const candidates=[...s.matchAll(/final\s+answer\s*[:=\-]\s*(?:\$+\s*|\\boxed\s*\{\s*|\*\*\s*)?\s*([-+]?\d[\d,]*(?:\.\d+)?(?:[eE][-+]?\d+)?)/gi)];
 if(candidates.length){let x=candidates.at(-1)[1];return {kind:'FINAL_LABEL',value:Number(x.replaceAll(',',''))};}
 const clean=s.trim().replace(/\$|\\boxed|[{}]/g,'').trim();
 if(/^[-+]?\d[\d,]*(?:\.\d+)?(?:[eE][-+]?\d+)?\.?$/.test(clean))return {kind:'NUMERIC_ONLY',value:Number(clean.replaceAll(',',''))};
 // Recognize an unambiguous, entire standalone comparison answer. Do NOT use a generic last-number fallback.
 const comparison=clean.match(new RegExp(`^the larger count is\\s*(${numeric})\\.?$`,'i'));
 if(comparison)return {kind:'STANDALONE_COMPARISON',value:Number(comparison[1].replaceAll(',',''))};
 return {kind:'NEEDS_MANUAL_REVIEW',value:null};
}
function compare(got,gold){return Math.abs(got-Number(gold))<=1e-7*Math.max(1,Math.abs(Number(gold)));}
const rows=keys.map(k=>{
 const r=byId.get(k.id);
 if(!r)return {...k,parsed:null,parse_status:'NOT_RUN',status:'NOT_RUN',seconds:null,tokens:null};
 if(r.status!=='finished'||r.http_status!==200)return {...k,parsed:null,parse_status:'HTTP_OR_RUNTIME_FAILURE',status:'INVALID',seconds:r.elapsed_ms/1000,tokens:r.completion_tokens};
 if(r.finish_reason==='length')return {...k,parsed:null,parse_status:'TRUNCATED',status:'INVALID',seconds:r.elapsed_ms/1000,tokens:r.completion_tokens};
 const p=parseFinal(r.content);
 const status=p.value===null?'INVALID':compare(p.value,k.gold_answer)?'CORRECT':'INCORRECT';
 return {...k,parsed:p.value,parse_status:p.kind,status,seconds:r.elapsed_ms/1000,tokens:r.completion_tokens};
});
const valid=rows.filter(r=>['CORRECT','INCORRECT'].includes(r.status));
const summarize=r=>({total:r.length,valid:r.filter(x=>['CORRECT','INCORRECT'].includes(x.status)).length,correct:r.filter(x=>x.status==='CORRECT').length,incorrect:r.filter(x=>x.status==='INCORRECT').length,invalid:r.filter(x=>x.status==='INVALID').length,not_run:r.filter(x=>x.status==='NOT_RUN').length,accuracy_among_valid:r.filter(x=>['CORRECT','INCORRECT'].includes(x.status)).length?r.filter(x=>x.status==='CORRECT').length/r.filter(x=>['CORRECT','INCORRECT'].includes(x.status)).length:null});
const groups=Object.fromEntries(['C','F'].map(arm=>[arm,summarize(rows.filter(r=>r.arm===arm))]));
const byTarget=Array.from({length:12},(_,i)=>{const target=`T${String(i+1).padStart(3,'0')}`;return {target,C:summarize(rows.filter(r=>r.target===target&&r.arm==='C')),F:summarize(rows.filter(r=>r.target===target&&r.arm==='F'))};});
const all=summarize(rows);
const summary={kind:'DEVELOPMENT_ONLY_DIFFICULTY_SCREEN',model:manifest.model,question_sha256:manifest.question_sha256,run_identity:manifest.identity,
 n_total:all,by_arm:groups,by_target:byTarget,valid_fraction:all.valid/72,
 raw_C_minus_F_accuracy:groups.C.accuracy_among_valid===null||groups.F.accuracy_among_valid===null?null:groups.C.accuracy_among_valid-groups.F.accuracy_among_valid,
 warning:'Single-attempt model accuracies are NOT proof of matched difficulty, adequate power, independence, or construct validity. These 72 new candidate probe forms are not independently human-approved or empirically difficulty-matched. No C/F predictive hypothesis was tested.'};
function csvCell(v){const s=v===null||v===undefined?'':String(v);const escaped=/^[=+@-]/.test(s)?`'${s}`:s;return '"'+escaped.replaceAll('"','""')+'"';}
const cols=['id','target','arm','skill','gold_answer','parsed','status','parse_status','seconds','tokens','decision','human_resigned_new_wording'];
await mkdir(output,{recursive:true});
await writeFile(`${output}/probe-scores.csv`,[cols.join(','),...rows.map(r=>cols.map(c=>csvCell(r[c])).join(','))].join('\n')+'\n');
await writeFile(`${output}/difficulty-summary.json`,JSON.stringify(summary,null,2)+'\n');
console.log(JSON.stringify({model:summary.model,all,by_arm:groups,raw_C_minus_F_accuracy:summary.raw_C_minus_F_accuracy,flag:'EXPLORATORY DIFFICULTY SCREEN — NOT C/F HYPOTHESIS VALIDATION',outputs:output},null,2));
