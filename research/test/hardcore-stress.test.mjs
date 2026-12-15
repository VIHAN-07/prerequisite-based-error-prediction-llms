import test from 'node:test';import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';import {join} from 'node:path';
import {createServer} from 'node:http';import {spawn} from 'node:child_process';
const hash=x=>createHash('sha256').update(x).digest('hex');
const [qsText,mText,kText]=await Promise.all([readFile('hardcore/questions.jsonl','utf8'),readFile('hardcore/manifest.json','utf8'),readFile('hardcore/private_keys.json','utf8')]);
const q=qsText.trim().split(/\r?\n/).map(JSON.parse),m=JSON.parse(mText),keys=JSON.parse(kText);
test('frozen prospective bank has 120 disjoint target IDs and exactly 10 requests per target',()=>{
 assert.equal(q.length,1200);assert.equal(m.question_sha256,hash(qsText));assert.equal(m.keys_sha256,hash(kText));
 assert.equal(new Set(q.map(x=>x.id)).size,1200);
 assert.equal(keys.target_map.length,120);assert.equal(new Set(keys.target_map.map(x=>x.source_id)).size,120);
 assert.equal(keys.target_map.filter(x=>x.phase==='development').length,24);assert.equal(keys.target_map.filter(x=>x.phase==='evaluation').length,96);
 for(const row of keys.target_map){const records=q.filter(x=>x.id.startsWith(row.source_id+'__'));assert.equal(records.length,10);assert.equal(records.filter(x=>x.kind==='probe').length,6);assert.equal(records.filter(x=>x.kind==='target').length,4);}
});
test('no gold answers, arm names or reference solutions embedded in prompt records',()=>{
 for(const a of q){assert.ok(typeof a.question==='string'&&a.question.length>10);assert.ok(!('gold' in a||'arm' in a||'reference_solution' in a));}
 assert.equal(keys.records.length,1200);
});
test('all records have gold hash equality and reference/counterfactual answers differ',()=>{
 const map=new Map(q.map(x=>[x.id,x]));
 for(const k of keys.records){assert.equal(k.question_sha256,hash(map.get(k.id).question));assert.ok(Number.isFinite(k.gold));}
 for(const t of keys.target_map)for(let i=1;i<=3;i++){
  const c=keys.records.find(r=>r.id===t.source_id+'__C'+i),f=keys.records.find(r=>r.id===t.source_id+'__F'+i);
  assert.ok(Math.abs(c.gold-f.gold)>1e-6);
 }
});
async function call(args){return new Promise((resolve,reject)=>{const cp=spawn('node',args,{cwd:process.cwd(),stdio:['ignore','pipe','pipe']});let a='',b='';cp.stdout.on('data',d=>a+=d);cp.stderr.on('data',d=>b+=d);cp.on('error',reject);cp.on('close',code=>resolve({code,stdout:a,stderr:b}));});}
test('mock LM Studio: supervised local runner resumes and analyzer uses saved responses',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'hc-stress-'));
 let calls=0,got=[];
 const srv=createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');if(req.url==='/v1/models'){res.end(JSON.stringify({data:[{id:'mock-local'}]}));return;}
  if(req.url==='/v1/chat/completions'){let b='';for await(const x of req)b+=x;const o=JSON.parse(b);got.push(o);calls++;res.end(JSON.stringify({model:'mock-local',choices:[{finish_reason:'stop',message:{content:'Final answer: 123'}}],usage:{completion_tokens:5,prompt_tokens:90}}));return;}
  res.statusCode=404;res.end('{}');
 });
 try{
  await new Promise(r=>srv.listen(0,'127.0.0.1',r));const url=`http://127.0.0.1:${srv.address().port}/v1`;
  const args=['scripts/hardcore-run.mjs','--mode','live','--phase','development','--model','mock-local','--out',dir,'--base-url',url,'--max-requests','3','--max-tokens','512','--gpu-override','I_AM_SUPERVISING_NO_GPU_CHECK','--authorize-local','I_AUTHORIZE_LOCAL_INFERENCE'];
  let x=await call(args);assert.equal(x.code,0,x.stderr+x.stdout);assert.equal(calls,3);
  x=await call(args);assert.equal(x.code,0,x.stderr+x.stdout);assert.equal(calls,6);
  assert.equal(got.length,6);for(const prompt of got){assert.equal(prompt.model,'mock-local');assert.ok(!JSON.stringify(prompt).includes('gold_answer'));}
  x=await call(['scripts/hardcore-analyze.mjs','--run',dir]);assert.equal(x.code,0,x.stderr+x.stdout);
  const s=JSON.parse(await readFile(join(dir,'analysis/analysis.json'),'utf8'));
  assert.equal(s.terminal_responses,6);assert.equal(s.planned_targets,24);assert.equal(s.primary_evaluable,0);assert.equal(s.prerequisite_reference_arithmetic.C_ap,null);
 }finally{await new Promise(r=>srv.close(r));await rm(dir,{recursive:true,force:true});}
});
