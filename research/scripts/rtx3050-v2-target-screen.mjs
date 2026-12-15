/** Fixed, target-only development screen for local LM Studio. No C/F and no gold in requests. */
import {readFile,mkdir,writeFile,open,unlink,appendFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
const argv=process.argv.slice(2);
function flag(name,fallback){const i=argv.indexOf('--'+name);return i<0?fallback:argv[i+1]&&!argv[i+1].startsWith('--')?argv[i+1]:true;}
const sha=s=>createHash('sha256').update(s).digest('hex');
function bound(name,fallback,lo,hi){const n=Number(flag(name,fallback));if(!Number.isInteger(n)||n<lo||n>hi)throw Error(`--${name} must be ${lo}..${hi}`);return n;}
const base=String(flag('base-url','http://127.0.0.1:1234/v1')).replace(/\/$/,'');
const url=new URL(base);
if(url.protocol!=='http:'||!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw Error('Only LOCAL http LM Studio endpoints are allowed');
const raw=await readFile('review/v2-target-screen-questions.jsonl','utf8');
const questions=raw.trim().split(/\r?\n/).map(JSON.parse);
const bank=JSON.parse(await readFile('review/v2-target-screen-manifest.json','utf8'));
if(questions.length!==60||new Set(questions.map(q=>q.id)).size!==60||bank.questions_sha256!==sha(raw)||questions.some(q=>!q.id||!q.question||!q.source))throw Error('Frozen 60-target bank/hash mismatch');
const temperature=Number(flag('temperature',0));if(!Number.isFinite(temperature)||temperature<0||temperature>1.5)throw Error('temperature out of range');
const maxCalls=bound('max-calls',6,1,60),maxTokens=bound('max-tokens',2048,256,4096),timeoutSeconds=bound('timeout-seconds',300,30,1800),maxMinutes=bound('max-minutes',120,1,1440);
async function models(){const r=await fetch(base+'/models',{signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error(`LM Studio /models HTTP ${r.status}`);return (await r.json()).data?.map(x=>x.id).filter(Boolean)??[];}
if(flag('list-models',false)){console.log(JSON.stringify({loaded_models:await models()},null,2));process.exit(0);}
const mode=flag('mode','dry-run');if(!['live','dry-run'].includes(mode))throw Error('Choose --mode live or dry-run');
const modelName=String(flag('model','MUST_SELECT_EXACT_MODEL'));
const seed=String(flag('seed','TARGET-V2-ORDER-2026-10-27'));
if(!/^[A-Za-z0-9_-]{5,80}$/.test(seed))throw Error('Bad seed');
const order=questions.map(q=>({...q})).sort((a,b)=>sha(seed+':'+a.id).localeCompare(sha(seed+':'+b.id)));
const system='Solve the following mathematical word problem on its own. Show concise relevant working. End with a separate line in the exact format: Final answer: <number>. If the answer is a fraction, use numerator/denominator; do not put units on this final line.';
if(mode==='dry-run'){
 console.log(JSON.stringify({status:'DEVELOPMENT_TARGET_SCREEN_ONLY',questions:questions.length,source_groups:bank.counts,question_sha256:bank.questions_sha256,gold_in_requests:false,cf_in_requests:false,model:modelName,first_six:order.slice(0,6).map(q=>q.id),calls_limit:maxCalls},null,2));process.exit(0);
}
if(flag('authorize-local','')!=='I_AUTHORIZE_LOCAL_INFERENCE')throw Error('Explicit --authorize-local I_AUTHORIZE_LOCAL_INFERENCE required for live requests');
const available=await models();if(!available.includes(modelName))throw Error(`Select an exact loaded --model ID. Available: ${available.join(' | ')}`);
// Register design exposure in an existing user's ledger without overwriting previous run history.
const exposureFile='review/exploratory-exposures.jsonl';
const ownExposureRun='V2-TARGET-SCREEN-FIXED-60-DESIGN-ONLY';
const allExposure=(await readFile(exposureFile,'utf8')).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
const ownExposure=allExposure.filter(e=>e.run===ownExposureRun);
const expectedIds=questions.map(q=>q.id);
if(ownExposure.length>1||ownExposure.length===1&&JSON.stringify(ownExposure[0].ids)!==JSON.stringify(expectedIds))throw Error('V2 exposure ledger conflicts with frozen bank');
if(!ownExposure.length){
 const otherExposed=new Set(allExposure.flatMap(e=>e.ids??[]));
 if(expectedIds.some(id=>otherExposed.has(id)))throw Error('V2 bank overlaps newly exposed IDs: do not run without review');
 await appendFile(exposureFile,JSON.stringify({run:ownExposureRun,seed:bank.seed,recorded_at:new Date().toISOString(),ids:expectedIds,
  text_sha256:questions.map(q=>sha(q.question)),status:'DESIGN EXPOSED: EXCLUDE FROM UNTOUCHED CONFIRMATORY; SEMANTIC FAMILY REVIEW PENDING'})+'\n');
}

const out=resolve(String(flag('out','runs/v2-target-screen-choose-model')));
const manifest={kind:'RTX3050-V2-DEVELOPMENT-TARGET-SCREEN-NOT-CF',research_status:'EXPLORATORY_ONLY',model:modelName,base_url:base,seed,order:order.map(q=>q.id),
 questions_sha256:sha(raw),questions:questions.length,temperature,max_tokens:maxTokens,timeout_seconds:timeoutSeconds,system_prompt:system,
 declared_quantization:String(flag('quantization','UNVERIFIED')),declared_context_length:String(flag('context-length','UNVERIFIED')),
 declared_thinking:String(flag('thinking','UNVERIFIED')),weights_sha256:'NOT_VERIFIED',prompt_version:'TARGET-V2-1',
 note:'No keys, reference answers, C/F labels or preceding probes in model messages. Developer-selected high-complexity sample; benchmark disagreements require blinded adjudication.'};
const identity=sha(JSON.stringify(manifest));
await mkdir(out,{recursive:true});
let lock;try{lock=await open(`${out}/.v2target.lock`,'wx');}catch{throw Error('Run directory already locked. Do not run concurrently.');}
try{
 let prior;try{prior=JSON.parse(await readFile(`${out}/manifest.json`,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 if(prior&&prior.identity!==identity)throw Error('Cannot resume with changed settings, model or question bank; use a NEW --out directory');
 if(!prior)await writeFile(`${out}/manifest.json`,JSON.stringify({...manifest,identity,created_at:new Date().toISOString()},null,2)+'\n',{flag:'wx'});
 let events=[];try{events=(await readFile(`${out}/responses.jsonl`,'utf8')).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);}catch(e){if(e.code!=='ENOENT')throw e;}
 const done=events.filter(e=>['finished','failed'].includes(e.status));
 if(new Set(done.map(e=>e.id)).size!==done.length)throw Error('Duplicate terminal events; stop and inspect run');
 const completed=new Set(done.map(e=>e.id)),started=new Set(events.filter(e=>e.status==='started').map(e=>e.id));
 const unknown=[...started].filter(id=>!completed.has(id));if(unknown.length)throw Error(`Interrupted unfinished requests: ${unknown.join(', ')}; preserve evidence and rerun with new --out`);
 const record=async e=>{const fh=await open(`${out}/responses.jsonl`,'a');try{await fh.writeFile(JSON.stringify({...e,timestamp:new Date().toISOString()})+'\n');await fh.sync();}finally{await fh.close();}};
 const t0=Date.now();let attempted=0;
 for(const q of order){
  if(completed.has(q.id))continue;
  if(attempted>=maxCalls || Date.now()-t0>maxMinutes*60000)break;
  await record({id:q.id,status:'started',question_sha256:sha(q.question)});attempted++;const start=Date.now();
  try{
   const r=await fetch(base+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({model:modelName,temperature,max_tokens:maxTokens,stream:false,messages:[{role:'system',content:system},{role:'user',content:q.question}]}),
    signal:AbortSignal.timeout(timeoutSeconds*1000)});
   const body=await r.text();let obj;try{obj=JSON.parse(body);}catch{obj={raw_response:body.slice(0,1000)};}
   const m=obj.choices?.[0]?.message??{};
   const content=typeof m.content==='string'?m.content:Array.isArray(m.content)?m.content.map(z=>z.text??'').join(''):'';
   const rec={id:q.id,status:r.ok?'finished':'failed',http_status:r.status,model_returned:obj.model??null,
    finish_reason:obj.choices?.[0]?.finish_reason??null,content,reasoning_content:m.reasoning_content??null,
    completion_tokens:obj.usage?.completion_tokens??null,prompt_tokens:obj.usage?.prompt_tokens??null,
    elapsed_ms:Date.now()-start,error:r.ok?null:JSON.stringify(obj).slice(0,1000)};
   await record(rec);console.log(`${q.id} HTTP ${r.status} | ${(rec.elapsed_ms/1000).toFixed(2)}s | ${rec.finish_reason} | ${rec.completion_tokens??'?'} tokens`);
  }catch(e){await record({id:q.id,status:'failed',elapsed_ms:Date.now()-start,error:String(e)});console.log(`${q.id} ERROR ${e}`);}
 }
 const now=(await readFile(`${out}/responses.jsonl`,'utf8')).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse).filter(e=>['finished','failed'].includes(e.status));
 console.log(JSON.stringify({research_status:'EXPLORATORY_TARGET_SCREEN',model:modelName,total:60,total_finished:now.filter(e=>e.status==='finished').length,failures:now.filter(e=>e.status==='failed').length,attempted_this_invocation:attempted,remaining:60-now.length,out,not_a_C_F_test:true},null,2));
}finally{await lock.close();await unlink(`${out}/.v2target.lock`);}
