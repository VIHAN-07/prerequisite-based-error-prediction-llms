import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readJSON,readJSONL} from '../src/io.mjs';
import {makeJobs} from '../src/study.mjs';
import {authorize,executeJobs} from '../src/runner.mjs';
import {validateLocalConfig,toWireBody,checkLocalModel} from '../src/local-provider.mjs';
const config=async()=>({...(await readJSON('config/study.json')),provider:'lmstudio',base_url:'http://127.0.0.1:1234/v1',
  models:[{id:'loaded-exact-model-id',input_per_million:0,output_per_million:0,reasoning_effort:'none'}],
  execution:{min_interval_ms:0,tokens_per_minute:0,timeout_ms:10000,max_retries:0}});
const opts=out=>({mode:'live',out,authorization:'I_AUTHORIZE_LOCAL_INFERENCE',maxCalls:2,maxMinutes:10});
test('LM Studio rejects remote endpoints and requires explicit bounded local authorization',async()=>{
  const cfg=await config();
  for(const url of ['https://example.com/v1','http://192.168.1.20:1234/v1','http://127.0.0.1:1234/api','http://user:pass@localhost:1234/v1'])
    assert.throws(()=>validateLocalConfig({...cfg,base_url:url}),/loopback/);
  assert.throws(()=>authorize('live',{authorization:'I_AUTHORIZE_PAID_API_CALLS',maxCalls:2,maxMinutes:1},cfg),/Local live/);
  assert.throws(()=>authorize('live',{authorization:'I_AUTHORIZE_LOCAL_INFERENCE',maxCalls:2},cfg),/Local live/);
  assert.doesNotThrow(()=>authorize('live',opts('x'),cfg));
  const logical={model:cfg.models[0].id,seed:42,reasoning_effort:'none',messages:[{role:'user',content:'test'}]};
  assert.equal(toWireBody(logical,cfg).reasoning_effort,undefined);
  assert.equal(logical.reasoning_effort,'none');
});
test('LM Studio local live inference preflights exact model, runs without Groq key, and resumes',async()=>{
  const cfg=await config(),records=await readJSONL('config/smoke-targets.jsonl');
  const jobs=makeJobs(records.slice(0,1),cfg.models,'smoke').slice(0,2);
  const dir=await mkdtemp(join(tmpdir(),'kst-local-'));
  const originalKey=process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  let count=0;
  const stub=async(url,init)=>{
    if(url.endsWith('/models'))return new Response(JSON.stringify({data:[{id:cfg.models[0].id}]}),{status:200});
    assert.equal(url,'http://127.0.0.1:1234/v1/chat/completions');
    count++;
    const h=new Headers(init.headers);
    assert.equal(h.get('Authorization'),null);
    const request=JSON.parse(init.body);
    assert.equal(request.reasoning_effort,undefined);
    assert.equal(request.gold_answer,undefined);
    return new Response(JSON.stringify({id:`local-${count}`,model:cfg.models[0].id,
      choices:[{finish_reason:'stop',message:{content:'FINAL: 10\nCONFIDENCE: 70'}}],
      usage:{prompt_tokens:80,completion_tokens:20,total_tokens:100}}),{status:200});
  };
  try{
    await checkLocalModel(cfg,{fetchFn:stub});
    const first=await executeJobs(jobs,cfg,opts(dir),{fetchFn:stub});
    assert.equal(first.requests,2);assert.equal(first.reserved_usd,0);
    const resumed=await executeJobs(jobs,cfg,opts(dir),{fetchFn:stub});
    assert.equal(resumed.requests,0);assert.equal(count,2);
    const events=await readJSONL(join(dir,'events.jsonl'));
    assert.ok(events.filter(x=>x.event==='attempt_finished').every(x=>x.response.model===cfg.models[0].id));
    assert.ok(events.filter(x=>x.event==='attempt_finished').every(x=>x.reported_cost_usd===null));
  } finally{
    if(originalKey===undefined)delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY=originalKey;
    await rm(dir,{recursive:true,force:true});
  }
});
test('LM Studio refuses a server missing the explicitly selected model',async()=>{
  const cfg=await config();
  await assert.rejects(()=>checkLocalModel(cfg,{fetchFn:async()=>new Response(JSON.stringify({data:[{id:'other'}]}),{status:200})}),/not advertised/);
});
