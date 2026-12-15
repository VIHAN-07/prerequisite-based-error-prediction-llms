import test from 'node:test';
import assert from 'node:assert/strict';
import {makeServer} from '../server.mjs';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json'}});
async function withServer(fetchFn,fn){
 const server=makeServer({fetchFn});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 try{await fn(base);}finally{await new Promise(resolve=>server.close(resolve));}
}
async function post(base,path,body,headers={}){
 const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};
}
test('Real HTTP bridge: detect two local models, select each; independent no-leak prompts',async()=>{
 const requests=[];
 const mock=async(url,opts)=>{
  if(url.endsWith('/models'))return json({data:[{id:'mock-phi'},{id:'mock-qwen'}]});
  const b=JSON.parse(opts.body);requests.push(b);return json({model:b.model,choices:[{finish_reason:'stop',message:{content:'Final answer: 51'}}]});
 };
 await withServer(mock,async base=>{
  const list=await post(base,'/api/models',{endpoint:'http://127.0.0.1:1234/v1'});
  assert.deepEqual(list.data.models,['mock-phi','mock-qwen']);
  const common={endpoint:'http://127.0.0.1:1234/v1',temperature:0,maxTokens:256};
  const first=await post(base,'/api/infer',{...common,id:'P008',model:'mock-phi'});assert.equal(first.data.grade.status,'CORRECT');
  const second=await post(base,'/api/infer',{...common,id:'T002_R1',model:'mock-qwen'});assert.equal(second.data.grade.status,'INCORRECT');
  assert.equal(requests.length,2);assert.equal(requests[0].model,'mock-phi');assert.equal(requests[1].model,'mock-qwen');
  for(const r of requests){assert.deepEqual(r.messages.map(m=>m.role),['system','user']);assert.deepEqual(Object.keys(r).sort(),['max_tokens','messages','model','stream','temperature']);}
  assert.ok(!requests[0].messages[1].content.includes('P008'));assert.notEqual(requests[0].messages[1].content,requests[1].messages[1].content);
  assert.ok(!requests[1].messages[1].content.includes('Final answer: 51'));assert.equal(first.data.mode,'LIVE_LOCAL_DEVELOPMENT');
  assert.equal((await fetch(base)).status,200);
 });
});
test('Bridge rejects remote endpoints, arbitrary question IDs, cross-origin and invalid settings',async()=>{
 await withServer(async()=>{throw Error('Unexpected fetch');},async base=>{
  assert.equal((await post(base,'/api/models',{endpoint:'https://evil.example/v1'})).status,400);
  assert.equal((await post(base,'/api/models',{endpoint:'http://127.0.0.1:1234/v1'},{Origin:'https://evil.example'})).status,403);
  assert.equal((await post(base,'/api/infer',{id:'arbitrary',model:'x'})).status,400);
  assert.equal((await post(base,'/api/infer',{id:'P008',model:'x',temperature:4})).status,400);
 });
});
test('API disconnect: helpful error, no false grades',async()=>{
 await withServer(async()=>{throw Error('ECONNREFUSED');},async base=>{
  const m=await post(base,'/api/models',{});assert.equal(m.status,400);assert.match(m.data.error,/unreachable/);
  const x=await post(base,'/api/infer',{id:'P008',model:'x'});assert.equal(x.status,200);assert.equal(x.data.grade.status,'API_ERROR');assert.equal(x.data.event.status,'failed');
 });
});
test('HTTP failure, truncation, model ID mismatch',async()=>{
 let n=0;await withServer(async()=>{
  n++;if(n===1)return json({error:'bad'},400);
  if(n===2)return json({model:'x',choices:[{finish_reason:'length',message:{content:'Final answer: 51'}}]});
  return json({model:'wrong',choices:[{finish_reason:'stop',message:{content:'Final answer: 51'}}]});
 },async base=>{
  for(const expected of ['API_ERROR','TRUNCATED','API_ERROR']){
   const x=await post(base,'/api/infer',{id:'P008',model:'x'});assert.equal(x.data.grade.status,expected);
  }
 });
});
test('Optional live journal creates separate immutable terminal JSON records',async()=>{
 const {mkdtemp,readFile,readdir,rm}=await import('node:fs/promises');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const dir=await mkdtemp(join(tmpdir(),'be-journal-'));
 const server=makeServer({journalDir:dir,fetchFn:async()=>json({model:'fixture',choices:[{finish_reason:'stop',message:{content:'Final answer: 51'}}]})});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const base='http://127.0.0.1:'+server.address().port;
  const a=await post(base,'/api/infer',{id:'P008',model:'fixture',sessionId:'fixture-session'}),b=await post(base,'/api/infer',{id:'P008',model:'fixture',sessionId:'fixture-session'});
  assert.equal(a.data.sessionId,'fixture-session');assert.notEqual(a.data.requestId,b.data.requestId);
  const files=await readdir(dir);assert.equal(files.length,2);
  const record=JSON.parse(await readFile(join(dir,a.data.requestId+'.json'),'utf8'));assert.equal(record.event.content,'Final answer: 51');assert.equal(record.grade.status,'CORRECT');
 }finally{await new Promise(r=>server.close(r));await rm(dir,{recursive:true,force:true});}
});
