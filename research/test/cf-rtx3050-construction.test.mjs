import test from 'node:test';import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {readJSONL,sha256} from '../src/io.mjs';
import {validateDraft,normalized} from '../exploratory/cf-common.mjs';
import {numericAnswer} from '../src/outcomes.mjs';
const draft=JSON.parse(await readFile('review/exploratory-cf-rtx3050-draft-12.json','utf8'));
const candidates=new Map((await readJSONL('review/target-candidates.jsonl')).map(r=>[r.id,r]));
const exposed=await readJSONL('review/exploratory-exposures.jsonl');
test('development manifest is 12 real fresh GSM8K targets with 36+36 candidate probes',()=>{
 assert.equal(draft.targets.length,12);assert.equal(draft.status,'EXPLORATORY_ONLY');assert.ok(validateDraft(draft));
 const prior=new Set(exposed.filter(e=>e.run!=='RTX3050-CF-DRAFT-12-NO-GPU').flatMap(e=>e.ids??[]));
 const ids=new Set();const texts=new Set();for(const t of draft.targets){
  assert.ok(!prior.has(t.id),`prior model exposure: ${t.id}`);assert.ok(!ids.has(t.id));ids.add(t.id);
  assert.equal(t.question,candidates.get(t.id).question);assert.equal(t.gold_answer,candidates.get(t.id).gold_answer);
  assert.equal(t.exploratory_checked,false);assert.equal(t.semantic_family_checked,false);
  assert.equal(t.C.length,3);assert.equal(t.F.length,3);
  const cSkills=new Set(t.C.map(p=>p.skill)),fSkills=new Set(t.F.map(p=>p.skill));assert.equal(cSkills.size,3);assert.equal(fSkills.size,3);
  for(const s of fSkills)assert.ok(!cSkills.has(s),`${t.id}: overlap skill ${s}`);
  for(const p of [...t.C,...t.F]){
   assert.equal(p.human_review,'PENDING');assert.equal(p.difficulty_calibration,'NOT_MEASURED');assert.ok(p.justification.length>15);
   assert.ok(numericAnswer(p.gold_answer)!==null);assert.ok(!texts.has(normalized(p.question)));texts.add(normalized(p.question));
   assert.notEqual(numericAnswer(p.gold_answer),numericAnswer(t.gold_answer));
  }
 }
 assert.equal(texts.size,72);
});
test('separate provenance records 120 existing model exposures and 12 construction-only candidates',()=>{
 const local=exposed.find(e=>e.run==='local-RTX3050-development-120-imported-2026-10-25');
 const design=exposed.find(e=>e.run==='RTX3050-CF-DRAFT-12-NO-GPU');
 assert.equal(new Set(local.ids).size,120);assert.equal(new Set(design.ids).size,12);
 assert.deepEqual(new Set(design.ids),new Set(draft.targets.map(t=>t.id)));
 assert.equal(design.text_sha256.length,12);
 for(let i=0;i<design.ids.length;i++)assert.equal(design.text_sha256[i],sha256(draft.targets[i].question));
});
test('review packets contain question text only, no condition labels or numeric golds',async()=>{
 const tar=await readFile('review/cf-rtx3050-pilot-TARGETS-BLIND.csv','utf8');
 const probes=await readFile('review/cf-rtx3050-pilot-PROBES-BLIND.csv','utf8');
 assert.ok(tar.includes('target_question'));assert.ok(probes.includes('probe_question'));
 assert.ok(!tar.includes('gold_answer'));assert.ok(!probes.includes('gold_answer'));
 assert.ok(!probes.includes(',arm,')&&!probes.includes('near_miss_justification'));
 assert.equal(tar.trim().split(/\r?\n/).length>=13,true);
 assert.equal(probes.trim().split(/\r?\n/).length>=73,true);
});
