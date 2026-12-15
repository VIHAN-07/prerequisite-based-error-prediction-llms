import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';

test('audited reviewer results reproduce with zero network calls and consistent source hashes',async()=>{
 const cp=spawnSync(process.execPath,['scripts/reproduce-v2-adjudicated-comparison.mjs'],{encoding:'utf8',timeout:45000});
 assert.equal(cp.status,0,cp.stderr||cp.stdout);
 const o=JSON.parse(await readFile('evidence/2026-10-29-v2/analysis/paired-comparison.json','utf8'));
 assert.equal(o.retained.n,55);
 assert.equal(o.paired.n,53);
 assert.deepEqual(o.paired.contingency,{both_correct:35,phi_only_correct:0,qwen_only_correct:17,both_wrong:1});
 assert.equal(o.retained.qwen_truncated,2);
 assert.equal(o.paired.qwen_correct,52);
 assert.equal(o.paired.phi_correct,35);
 assert.equal(o.review.excluded_ids.length,5);
 assert.match(o.label,/NOT A C\/F TEST/);
});

test('V2 development C/F proposal is NOT an approved or runnable C/F probe bank',async()=>{
 const x=JSON.parse(await readFile('review/v2-cf-12-target-balanced-development-design-DRAFT.json','utf8'));
 assert.equal(x.status,'NOT_APPROVED_NOT_RUN');
 assert.equal(x.targets.length,12);
 assert.equal(new Set(x.targets.map(t=>t.target_id)).size,12);
 for(const t of x.targets){assert.equal(t.C_candidate_skills.length,3);assert.equal(t.F_candidate_skills.length,3);assert.match(t.review_state,/NOT REVIEWED/);}
});
