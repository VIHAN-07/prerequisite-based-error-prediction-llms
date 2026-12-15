import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {parseAnswer,numeric,gradeEvent,ap} from '../scripts/v2-cf-score-lib.mjs';
const sha=x=>createHash('sha256').update(x).digest('hex');
const [qp,kp,qt,kt]=await Promise.all(['review/v2-cf-72-new-probes-QUESTIONS.jsonl','review/v2-cf-72-new-probes-PRIVATE-KEYS.json','review/v2-cf-36-target-repeats-QUESTIONS.jsonl','review/v2-cf-12-targets-PRIVATE-KEYS.json'].map(x=>readFile(x,'utf8')));
const p=qp.trim().split(/\r?\n/).map(JSON.parse),k=JSON.parse(kp),t=qt.trim().split(/\r?\n/).map(JSON.parse),ktarget=JSON.parse(kt);
test('72 new probes, unique, unambiguous arm linkage, no keys in questions file',()=>{
 assert.equal(p.length,72);assert.equal(new Set(p.map(z=>z.id)).size,72);assert.equal(new Set(p.map(z=>z.question)).size,72);
 assert.deepEqual(p.map(z=>z.id),Array.from({length:72},(_,i)=>`P${String(i+1).padStart(3,'0')}`));
 const plain=qp.toLowerCase();assert.ok(!plain.includes('gold_answer')&&!plain.includes('"arm"')&&!plain.includes('"skill"'));
 assert.equal(k.length,72);for(const key of k){assert.equal(sha(p.find(q=>q.id===key.id)?.question??''),key.question_sha256);assert.notEqual(numeric(key.gold_answer),null);assert.equal(key.new_probe_human_signoff,'NOT_PROVIDED');}
 for(const v of ktarget){assert.equal(k.filter(a=>a.target===v.target&&a.arm==='C').length,3);assert.equal(k.filter(a=>a.target===v.target&&a.arm==='F').length,3);}
});
test('36 target repeats exactly 3x per development item, no gold in prompts',()=>{
 assert.equal(t.length,36);assert.equal(new Set(t.map(q=>q.id)).size,36);
 for(const k of ktarget){const a=t.filter(q=>q.target===k.target);assert.equal(a.length,3);assert.ok(a.every(q=>sha(q.question)===k.reference_question_sha256));}
 assert.ok(!qt.includes('benchmark_key')&&!qt.includes('gold'));
});
test('strict final number, fraction, equation right-side, parsing failures',()=>{
 assert.equal(parseAnswer('Final answer: 61 - 7 = 54').value,54);
 assert.equal(parseAnswer('Final answer: 6.436').value,6.436);
 assert.equal(parseAnswer('Final answer: 17/50').value,.34);
 assert.equal(parseAnswer('0.34').value,.34);
 assert.equal(parseAnswer('I tried 37 and maybe 46.').value,null);
 assert.equal(gradeEvent({status:'finished',http_status:200,finish_reason:'length',content:'Final answer: 42'},42).status,'TRUNCATED');
});
test('AP: ordered ranking, ties, and unavailable single-risk or zero-error cases',()=>{
 assert.equal(ap([.9,.8,.2],[1,1,0]),1);
 assert.ok(Math.abs(ap([.9,.1,.2],[0,1,1])-7/12)<1e-12);
 assert.equal(ap([0,0,0],[1,0,1]),null);
 assert.equal(ap([1,0],[0,0]),null);
});
test('Question difficulty has not been empirically established and is never claimed as such',()=>{
 assert.ok(k.every(x=>x.difficulty_calibration==='NOT_MEASURED'&&x.status==='AI_DRAFT_DEVELOPMENT_ONLY'));
});

test('V2 target runner dry run has 36 fixed prompt IDs, no model call, no answer keys',async()=>{
 const {spawnSync}=await import('node:child_process');
 const r=spawnSync(process.execPath,['scripts/rtx3050-v2-cf-target-repeats.mjs','--mode','dry-run','--model','phi-3-mini-4k-instruct','--max-calls','6'],{cwd:process.cwd(),encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);
 const data=JSON.parse(r.stdout);assert.equal(data.total,36);assert.equal(data.network_requests,0);
 assert.equal(data.gold_or_arm_labels_sent,false);
});

test('Actual V2 target runner sends only standalone question text and prevents duplicate resume',async()=>{
 const http=await import('node:http'),os=await import('node:os'),path=await import('node:path'),fs=await import('node:fs/promises'),child=await import('node:child_process');
 const local=path.join(await fs.mkdtemp(path.join(os.tmpdir(),'v2cf-run-test-')),'case'),received=[];
 const server=http.createServer(async(req,res)=>{
  const chunks=[];for await(const c of req)chunks.push(c);const body=JSON.parse(Buffer.concat(chunks).toString()||'{}');
  res.setHeader('content-type','application/json');
  if(req.url==='/v1/models')return res.end(JSON.stringify({data:[{id:'phi-3-mini-4k-instruct'}]}));
  received.push(body);res.end(JSON.stringify({model:'phi-3-mini-4k-instruct',choices:[{message:{content:'Final answer: 12'},finish_reason:'stop'}],usage:{completion_tokens:5}}));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
 const run=()=>new Promise((resolve)=>{
  const proc=child.spawn(process.execPath,['scripts/rtx3050-v2-cf-target-repeats.mjs','--mode','live','--model','phi-3-mini-4k-instruct','--out',local,'--max-calls','1','--base-url',`http://127.0.0.1:${port}/v1`,'--authorize-local','I_AUTHORIZE_LOCAL_INFERENCE'],{cwd:process.cwd(),stdio:['ignore','pipe','pipe']});
  let stdout='',stderr='';proc.stdout.on('data',d=>stdout+=d);proc.stderr.on('data',d=>stderr+=d);proc.on('exit',code=>resolve({code,stdout,stderr}));
 });
 try{
  const first=await run();assert.equal(first.code,0,first.stderr);assert.equal(received.length,1);
  const data=received[0];assert.equal(data.model,'phi-3-mini-4k-instruct');
  const messages=JSON.stringify(data.messages).toLowerCase();
  assert.ok(!messages.includes('benchmark_key')&&!messages.includes('gold_answer')&&!messages.includes('near-miss')&&!messages.includes(' arm '));
  const second=await run();assert.equal(second.code,0,second.stderr);assert.equal(received.length,2); // max-calls=1 resumes next untouched question
  const events=(await fs.readFile(local+'/responses.jsonl','utf8')).split(/\r?\n/).filter(Boolean).map(JSON.parse);
  assert.equal(new Set(events.filter(e=>e.status==='finished').map(e=>e.id)).size,2);
 }finally{await new Promise(resolve=>server.close(resolve));await fs.rm(path.dirname(local),{recursive:true,force:true});}
});
