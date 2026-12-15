import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,readdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {numericAnswer} from '../src/outcomes.mjs';
const run=promisify(execFile),sha=s=>createHash('sha256').update(s).digest('hex');
const root=process.cwd();
test('V2 fixed bank excludes known exposed and reviewed-main questions, answers are private',async()=>{
 const [b,raw,keyText,exposureText,mainText]=await Promise.all([
  readFile('review/v2-target-screen-manifest.json','utf8'),readFile('review/v2-target-screen-questions.jsonl','utf8'),
  readFile('review/v2-target-screen-PRIVATE-keys.json','utf8'),readFile('review/exploratory-exposures.jsonl','utf8'),readFile('data/reviewed_main.jsonl','utf8')]);
 const manifest=JSON.parse(b),questions=raw.trim().split('\n').map(JSON.parse),keys=JSON.parse(keyText),exposure=exposureText.trim().split('\n').map(JSON.parse);
 assert.equal(questions.length,60);assert.equal(keys.length,60);assert.equal(new Set(questions.map(x=>x.id)).size,60);
 assert.equal(sha(raw),manifest.questions_sha256);assert.deepEqual(questions.map(x=>x.id),manifest.selected_ids);
 assert.ok(questions.every(x=>Object.keys(x).sort().join('|')==='id|question|source'));
 const oldIds=new Set(exposure.filter(e=>e.run!=='V2-TARGET-SCREEN-FIXED-60-DESIGN-ONLY').flatMap(e=>e.ids??[]));
 const oldTexts=new Set(mainText.trim().split('\n').map(x=>JSON.parse(x).target.question));
 assert.ok(questions.every(x=>!oldIds.has(x.id)&&!oldTexts.has(x.question)));
 assert.ok(keys.every(x=>sha(questions.find(q=>q.id===x.id).question)===x.question_sha256));
});
test('V2 runner resumes safely; endpoint sees only questions; grader flags errors for manual review',async()=>{
 const tmp=await mkdtemp(join(tmpdir(),'v2-screen-'));
 const questions=(await readFile('review/v2-target-screen-questions.jsonl','utf8')).trim().split('\n').map(JSON.parse);
 const keys=JSON.parse(await readFile('review/v2-target-screen-PRIVATE-keys.json','utf8'));
 const byQuestion=new Map(questions.map(q=>[q.question,keys.find(k=>k.id===q.id)]));
 const seen=[];
 const server=createServer(async(req,res)=>{
  if(req.url==='/v1/models') {res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({data:[{id:'v2-test-model'}]}));return;}
  assert.equal(req.url,'/v1/chat/completions');
  let str='';for await(const chunk of req)str+=chunk;
  const body=JSON.parse(str);seen.push(body);let k=byQuestion.get(body.messages[1].content);
  assert.ok(k,'Unknown question');assert.equal(body.messages.length,2);
  assert.ok(!body.messages[0].content.includes('GSM8K_'));
  const num=numericAnswer(k.gold_answer);
  res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:`The answer is calculated.\nFinal answer: ${seen.length===2?'999999/1':num}`}}],model:'v2-test-model',usage:{completion_tokens:18,prompt_tokens:100}}));
 });
 try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const port=server.address().port;
  const args=['scripts/rtx3050-v2-target-screen.mjs','--mode','live','--model','v2-test-model','--base-url',`http://127.0.0.1:${port}/v1`,
    '--out',tmp,'--max-calls','3','--max-tokens','512','--authorize-local','I_AUTHORIZE_LOCAL_INFERENCE'];
  const first=await run(process.execPath,args,{cwd:root});assert.match(first.stdout,/"total_finished": 3/);assert.equal(seen.length,3);
  const second=await run(process.execPath,args,{cwd:root});assert.match(second.stdout,/"total_finished": 6/);assert.equal(seen.length,6);
  const graded=await run(process.execPath,['scripts/rtx3050-v2-target-grade.mjs','--run',tmp],{cwd:root});
  const summary=JSON.parse(await readFile(join(tmp,'offline-target-grades','summary.json'),'utf8'));
  assert.equal(summary.all.BENCHMARK_MATCH,5);assert.equal(summary.all.BENCHMARK_DISAGREEMENT,1);assert.equal(summary.all.NOT_RUN,54);
  assert.match(graded.stdout,/PROVISIONAL BENCHMARK AGREEMENT/);
 }finally{await new Promise(resolve=>server.close(resolve));await rm(tmp,{recursive:true,force:true});}
});
