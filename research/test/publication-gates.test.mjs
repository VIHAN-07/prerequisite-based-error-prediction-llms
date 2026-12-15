import test from 'node:test';
import assert from 'node:assert/strict';
import {validateRegistration,validateMatchedForms,requireSameEvidence} from '../src/publication-gates.mjs';
import {readJSON} from '../src/io.mjs';
import {assertAllocation} from '../src/integrity.mjs';
const registration={status:'ATTESTED_BY_INVESTIGATORS',registry_url:'https://example.org/test-fixture',registration_id:'SYNTHETIC',registered_at:'2000-01-01T00:00:00Z',attested_by:'synthetic fixture',manual_verification_completed:true,precision_approved:true,no_final_outcomes_seen:true,development_models_sha256:'fixture'};
test('registration gate rejects pending, mismatched fit and future registration',()=>{
  assert.doesNotThrow(()=>validateRegistration(registration,{development_models_sha256:'fixture'}));
  assert.throws(()=>validateRegistration({...registration,status:'PENDING'},{}),/pending/);
  assert.throws(()=>validateRegistration(registration,{development_models_sha256:'changed'}),/binding mismatch/);
  assert.throws(()=>validateRegistration({...registration,registered_at:'2999-01-01'},{}),/future/);
});
test('reviewer evidence cannot be changed after freeze',()=>{
  assert.doesNotThrow(()=>requireSameEvidence({b:'2',a:'1'},{a:'1',b:'2'}));
  assert.throws(()=>requireSameEvidence({a:'2'},{a:'1'}),/changed/);
});
test('exact normalized duplicate targets rejected across cohorts',()=>{
  assert.throws(()=>assertAllocation([{id:'a',split:'test',source:'GSM8K',template_group:'a',question:'A  B'},{id:'b',split:'test',source:'GSM8K',template_group:'b',question:' a b '}],{planned_targets:{test:2}}),/Duplicate normalized/);
});
test('calibration gate rejects saturated, leaked, mismatched and unavailable forms',async()=>{
  const cfg=await readJSON('config/study.json');
  const mk=(skill,question)=>({skill,level:0,question,calibration_key:`${skill}:0`});
  const c=mk('addition','Calculate 15 + 12.'),d=mk('division','Calculate 36 / 12.'),f=mk('subtraction','Calculate 15 - 12.');
  const targets=[{id:'fixture',probes:{C:[c,c,c],D:[d,d,d],F:[f,f,f]}}];
  const groups={};for(const m of cfg.models)for(const role of ['selection','validation'])for(const p of [c,d,f])groups[`${role}:${p.calibration_key}:${m.id}`]={valid:30,pass_rate:.6};
  assert.doesNotThrow(()=>validateMatchedForms(targets,cfg,groups,[]));
  assert.throws(()=>validateMatchedForms(targets,cfg,groups,[c]),/reuses/);
  const k=`selection:${f.calibration_key}:${cfg.models[0].id}`;
  assert.throws(()=>validateMatchedForms(targets,cfg,{...groups,[k]:{valid:30,pass_rate:1}},[]),/ceiling/);
  assert.throws(()=>validateMatchedForms(targets,cfg,{...groups,[k]:{valid:30,pass_rate:.4}},[]),/mismatch/);
  assert.throws(()=>validateMatchedForms(targets,cfg,{...groups,[k]:{valid:2,pass_rate:.6}},[]),/Missing valid/);
});
