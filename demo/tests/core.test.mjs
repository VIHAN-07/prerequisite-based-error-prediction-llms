import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {armScore,risks,uncertainty,grade,outcome,analyzeModel,simGrade} from '../logic.mjs';
import {ap} from '../vendor/v2-cf-score-lib.mjs';
const archive=JSON.parse(fs.readFileSync(new URL('../app/archive.json',import.meta.url),'utf8'));
const t=archive.targets.find(x=>x.target==='T002'),p=archive.models.phi.records.find(x=>x.target==='T002');
const equal=(a,b)=>assert.ok(Math.abs(a-b)<1e-10,`${a} != ${b}`);
test('12 targets x 3 C + 3 F, 216 recorded responses',()=>{
 assert.equal(archive.targets.length,12);for(const t of archive.targets){assert.equal(t.probes.filter(x=>x.arm==='C').length,3);assert.equal(t.probes.filter(x=>x.arm==='F').length,3);}
 assert.equal(Object.values(archive.models).flatMap(m=>m.records.flatMap(r=>[...r.probes,...r.repeats])).length,216);
});
test('All 144 corrected probes and 72 target repeats recompute using unchanged V2 scorer',()=>{
 for(const model of Object.values(archive.models))for(const record of model.records){
  const t=archive.targets.find(x=>x.target===record.target);
  for(const probe of record.probes){const g=grade(t.probes.find(q=>q.id===probe.id),probe.event);assert.deepEqual(g,probe.grade);assert.equal(g.status,probe.corrected.status);assert.equal(g.value,probe.corrected.value);}
  for(const repeat of record.repeats)assert.deepEqual(grade(t,repeat.event),repeat.grade);
 }
});
test('Phi T002: genuine scores, outcome and entropy',()=>{
 const risk=risks(t,p.probes),u=uncertainty(p.repeats.map(x=>x.grade));
 equal(risk.C.risk,1/3);equal(risk.F.risk,0);equal(u.consistency,2/3);equal(u.disagreement,1/3);equal(u.entropy,0.9182958340544896);equal(u.normalized,0.579380164285695);assert.equal(outcome(p.repeats),1);
 assert.deepEqual(p.repeats.map(x=>x.grade.value),[135,125,135]);
});
test('Risk cannot depend on target gold, outcome, or repeats',()=>{
 const modified={...t,gold:'999',target_error:0,repeats:[]};
 assert.deepEqual(risks(modified,p.probes),risks(t,p.probes));
 assert.deepEqual(risks(t,[...p.probes,...p.repeats.map(x=>({...x,grade:{status:'CORRECT'}}))]),risks(t,p.probes));
});
test('Missing, truncated, ambiguous, API errors excluded from denominator',()=>{
 assert.deepEqual(armScore([{status:'CORRECT'},{status:'INCORRECT'},{status:'TRUNCATED'}]),{expected:3,valid:2,correct:1,failed:1,risk:.5,complete:false});
 assert.equal(armScore([null,{status:'API_ERROR'},{status:'NEEDS_MANUAL_PARSE'}]).risk,null);
});
test('First target attempt is predesignated, not replaced by later valid target',()=>{
 assert.equal(outcome([{id:'T002_R1',grade:{status:'API_ERROR'}},{id:'T002_R2',grade:{status:'INCORRECT'}}]),null);
});
test('Uncertainty baselines: consistent wrong, distinct, missing, synthetic eligibility',()=>{
 const g=v=>({status:'INCORRECT',value:v});
 let u=uncertainty([g(7),g(7),g(7)]);assert.equal(u.consistency,1);assert.equal(u.entropy,0);
 u=uncertainty([g(1),g(2),g(3)]);equal(u.disagreement,2/3);equal(u.normalized,1);
 u=uncertainty([g(5),{status:'TRUNCATED'},undefined]);assert.equal(u.valid,1);assert.equal(u.normalized,null);
 assert.equal(uncertainty([undefined,undefined]).consistency,null);
 assert.equal(uncertainty([{status:'SYNTHETIC_ELIGIBLE',value:8}]).valid,1);
});
test('Genuine Phi/Qwen AP and errors reproduce archived analysis exactly',()=>{
 for(const [key,m] of Object.entries(archive.models)){
  const s=analyzeModel(archive.targets,m);assert.equal(s.paired,12);assert.equal(s.errors,m.analysis.errors);
  assert.equal(s.AP.C,m.analysis.AUPRC_C);assert.equal(s.AP.F,m.analysis.AUPRC_F);assert.equal(s.AP.disagreement,m.analysis.self_consistency_AP);assert.equal(s.AP.entropy,m.analysis.answer_entropy_AP);
  assert.equal(s.Ccorrect,35);assert.equal(s.Fcorrect,key==='phi'?34:36);
 }
 const s=analyzeModel(archive.targets,archive.models.phi);const rest=s.rows.filter(r=>r.id!=='T002');assert.equal(ap(rest.map(r=>r.C.risk),rest.map(r=>r.outcome)),null);assert.deepEqual(s.rows.filter(r=>r.outcome&&r.C.risk===0).map(r=>r.id),['T001','T003','T004']);
});
test('Archive model switching leads to isolated scores',()=>{
 const q=archive.models.qwen.records.find(x=>x.target===t.target);assert.equal(risks(t,q.probes).C.risk,0);assert.equal(outcome(q.repeats),0);assert.equal(outcome(p.repeats),1);
});
test('Live extraction preserves failure taxonomy and does not guess intermediate numbers',()=>{
 const event={status:'finished',http_status:200,finish_reason:'stop',content:'Work: 2 + 3 = 5\nFinal answer: 5'};
 assert.equal(grade({gold:'5'},event).status,'CORRECT');
 assert.equal(grade({gold:'6'},event).status,'INCORRECT');
 assert.equal(grade({gold:'5'},{...event,finish_reason:'length'}).status,'TRUNCATED');
 assert.equal(grade({gold:'5'},{...event,content:'The expression is 2 + 3 = 5.'}).status,'NEEDS_MANUAL_PARSE');
 assert.equal(grade({gold:'5'},undefined).status,'NOT_RUN');
});
test('Browser build runs the same core and archive data without imports',()=>{
 const context=vm.createContext({});vm.runInContext(fs.readFileSync(new URL('../app/core.js',import.meta.url),'utf8'),context);vm.runInContext(fs.readFileSync(new URL('../app/archive.js',import.meta.url),'utf8'),context);
 const v=context.BECore.analyzeModel(context.BE_ARCHIVE.targets,context.BE_ARCHIVE.models.phi);
 assert.equal(v.AP.C,.5);assert.equal(v.AP.F,1/3);assert.equal(v.AP.disagreement,.5);
});
