// Derive replay data from the original extracted research-revision directory.
// No model calls. Verify frozen questions and observed analysis before generating JS.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {gradeEvent,numeric,same,ap} from '../vendor/v2-cf-score-lib.mjs';
const root=process.argv[2];
if(!root) throw Error('Usage: node tools/build-archive.mjs path/to/research-revision');
const dest=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../app');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');
const json=p=>JSON.parse(read(p));
const jl=p=>read(p).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
const hash=s=>createHash('sha256').update(s).digest('hex');
const assert=(x,msg)=>{if(!x)throw Error(msg)};
const pq='review/v2-cf-72-new-probes-QUESTIONS.jsonl', tq='review/v2-cf-36-target-repeats-QUESTIONS.jsonl';
const pkeys=json('review/v2-cf-72-new-probes-PRIVATE-KEYS.json'), tkeys=json('review/v2-cf-12-targets-PRIVATE-KEYS.json');
const qmap=new Map(jl(pq).map(q=>[q.id,q.question])), tmap=new Map(jl(tq).map(q=>[q.id,q.question]));
assert(qmap.size===72&&tmap.size===36&&pkeys.length===72&&tkeys.length===12,'Bank size');
const targets=tkeys.map(t=>{
 const question=tmap.get(t.target+'_R1');
 assert(hash(question)===t.reference_question_sha256,'Target hash '+t.target);
 for(let i=2;i<=3;i++)assert(tmap.get(t.target+'_R'+i)===question,'Repeat mismatch '+t.target);
 const probes=pkeys.filter(p=>p.target===t.target).map(p=>{
  const question=qmap.get(p.id);assert(hash(question)===p.question_sha256,'Probe hash '+p.id);
  return {...p,question};
 });
 assert(probes.filter(p=>p.arm==='C').length===3&&probes.filter(p=>p.arm==='F').length===3,'Arm count');
 return {...t, question,probes};
});
const models={};
const independentAudit=json('evidence/2026-10-30-cf-pilot/independent_audit.json');
for(const id of ['phi','qwen']){
 const pd='runs/v2-cf-'+id+'-probes-20261029-235339',td='runs/v2-cf-'+id+'-targets-20261029-235339',ad='runs/v2-cf-'+id+'-analysis-20261029-235339';
 const pm=json(pd+'/manifest.json'),tm=json(td+'/manifest.json'),analysis=json(ad+'/analysis.json');
 assert(pm.question_sha256===hash(read(pq))&&tm.questions_sha256===hash(read(tq)),'Run question bank checksum');
 assert(pm.model===tm.model&&pm.temperature===tm.temperature,'Run config mismatch');
 const eventMap=(dir,questions,n)=>{
  const all=jl(dir+'/responses.jsonl'),start=all.filter(x=>x.status==='started'),end=all.filter(x=>['finished','failed'].includes(x.status));
  assert(start.length===n&&end.length===n&&new Set(end.map(x=>x.id)).size===n,'Event count/uniqueness');
  for(const e of start)assert(questions.has(e.id)&&hash(questions.get(e.id))===e.question_sha256,'Started question hash '+e.id);
  for(const e of end)assert(questions.has(e.id),'Unknown id');
  return Object.fromEntries(end.map(x=>[x.id,x]));
 };
 const pe=eventMap(pd,qmap,72),te=eventMap(td,tmap,36);
 // Parse exact published CSV (cells are JSON-like quoted scalars with double-quote escaping).
 const csvRows=(p)=>read(p).trim().split(/\r?\n/).slice(1).map(l=>[...l.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)].map(m=>m[1].replaceAll('""','"')));
 const csv=Object.fromEntries(csvRows(pd+'/offline-grades-v2/probe-scores.csv').map(r=>[r[0],{gold:r[4],value:Number(r[5]),status:r[6],parse_status:r[7]}]));
 let cc=0,fc=0,err=0;
 const rows=targets.map(t=>{
  const probes=t.probes.map(p=>{
   const grade=gradeEvent(pe[p.id],numeric(p.gold_answer)); const corrected=csv[p.id];
   assert(corrected&&grade.status===corrected.status&&same(grade.value,corrected.value),'Corrected grader mismatch '+id+'/'+p.id+': '+JSON.stringify({grade,corrected}));
   return {id:p.id,event:pe[p.id],grade,corrected};
  });
  const repeats=[1,2,3].map(i=>({id:t.target+'_R'+i,event:te[t.target+'_R'+i],grade:gradeEvent(te[t.target+'_R'+i],numeric(t.gold))}));
  assert(probes.every(x=>['CORRECT','INCORRECT'].includes(x.grade.status))&&repeats.every(x=>['CORRECT','INCORRECT'].includes(x.grade.status)),'Incomplete archive');
  const c=probes.filter(x=>t.probes.find(p=>p.id===x.id).arm==='C'&&x.grade.status==='CORRECT').length;
  const f=probes.filter(x=>t.probes.find(p=>p.id===x.id).arm==='F'&&x.grade.status==='CORRECT').length;
  const y=Number(repeats[0].grade.status==='INCORRECT');
  cc+=c;fc+=f;err+=y;
  const expected=independentAudit[id].per.find(x=>x.target===t.target);
  assert(expected.C===c&&expected.F===f&&expected.err===y&&same(expected.answer,repeats[0].grade.value),'Individual audit mismatch '+t.target);
  return {target:t.target,probes,repeats};
 });
 assert(cc===independentAudit[id].C_correct&&fc===independentAudit[id].F_correct&&err===analysis.errors,'Audit total mismatch');
 models[id]={label:id==='phi'?'Phi-3 Mini':'Qwen3 4B',model:pm.model,probeManifest:pm,targetManifest:tm,analysis,records:rows,sourcePaths:{probes:pd+'/responses.jsonl',targets:td+'/responses.jsonl',grades:pd+'/offline-grades-v2/probe-scores.csv',analysis:ad+'/analysis.json'},hashes:{probes:hash(read(pd+'/responses.jsonl')),targets:hash(read(td+'/responses.jsonl')),grades:hash(read(pd+'/offline-grades-v2/probe-scores.csv')),analysis:hash(read(ad+'/analysis.json'))}};
}
const data={schema:1,source:'BE_Project_Publication_v1.0.0-rc.1_2026-12-12.zip / final_be_testing/kst/research-revision',auditDate:'2026-10-30',targets,models,questionHashes:{probes:hash(read(pq)),targets:hash(read(tq))}};
fs.writeFileSync(path.join(dest,'archive.json'),JSON.stringify(data));
fs.writeFileSync(path.join(dest,'archive.js'),'globalThis.BE_ARCHIVE = '+JSON.stringify(data).replaceAll('<','\\u003c')+';\n');
console.log('Verified all 216 terminal records, 144 corrected probe grades, 24 individual target audit rows, and frozen question hashes.');
