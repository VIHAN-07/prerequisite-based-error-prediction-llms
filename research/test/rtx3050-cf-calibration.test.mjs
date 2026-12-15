import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
const sha=x=>createHash('sha256').update(x).digest('hex');
const data='review/rtx3050-cf-calibration-questions.jsonl';
const key='review/rtx3050-cf-calibration-PRIVATE-answers.json';
test('72 candidate probes are blind to arm and gold; offline key joins by stable hash',async()=>{
 const questions=(await readFile(data,'utf8')).trim().split(/\r?\n/).map(JSON.parse), keys=JSON.parse(await readFile(key,'utf8'));
 assert.equal(questions.length,72);assert.equal(new Set(questions.map(x=>x.id)).size,72);
 assert.ok(questions.every(q=>Object.keys(q).sort().join(',')==='id,question'));
 assert.equal(keys.length,72);assert.equal(keys.filter(x=>x.arm==='C').length,36);assert.equal(keys.filter(x=>x.arm==='F').length,36);
 for(const k of keys)assert.equal(sha(questions.find(q=>q.id===k.id)?.question??''),k.question_sha256);
 assert.equal(keys.filter(x=>x.human_resigned_new_wording===false).length,9);
});
test('no-network dry run returns 72 questions and correct development label',()=>{
 const p=JSON.parse(execFileSync(process.execPath,['scripts/rtx3050-cf-calibrate.mjs','--mode','dry-run'],{encoding:'utf8'}));
 assert.equal(p.questions,72);assert.equal(p.no_network_requests,true);assert.equal(p.status,'DEVELOPMENT_ONLY');
});
