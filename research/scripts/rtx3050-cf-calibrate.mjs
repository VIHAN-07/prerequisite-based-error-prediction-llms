/** Development-only standalone-probe calibration. No target prompts, C/F labels or golds are sent to the model. */
import {readFile,mkdir,writeFile,open} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {createHash} from 'node:crypto';
const flags=Object.fromEntries(process.argv.slice(2).flatMap((arg,i,a)=>arg.startsWith('--') ? [[arg.slice(2),a[i+1]&&!a[i+1].startsWith('--')?a[i+1]:true]]:[]));
const val=(k,f)=>flags[k]===undefined?f:flags[k];
const sha=x=>createHash('sha256').update(x).digest('hex');
const int=(k,d,min,max)=>{const n=Number(val(k,d));if(!Number.isInteger(n)||n<min||n>max)throw Error(`--${k} must be ${min}..${max}`);return n;};
const base=String(val('base-url','http://127.0.0.1:1234/v1')).replace(/\/$/,'');
const url=new URL(base);
if(!['http:','https:'].includes(url.protocol)||!['127.0.0.1','localhost','[::1]'].includes(url.hostname))throw Error('Only local LM Studio endpoints are allowed');
const questionPath=resolve(String(val('questions','review/rtx3050-cf-calibration-questions.jsonl')));
const raw=await readFile(questionPath,'utf8');
const questions=raw.trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
if(questions.length!==72||new Set(questions.map(q=>q.id)).size!==72||questions.some(q=>!/^P\d{3}$/.test(q.id)||typeof q.question!=='string'||!q.question.trim()))throw Error('Expected exactly 72 unique P### question-only records');
const maxCalls=int('max-calls',6,1,72),maxTokens=int('max-tokens',256,64,2048),timeoutSec=int('timeout-seconds',300,30,1800),maxMinutes=int('max-minutes',180,1,1440),temperature=Number(val('temperature',0));
if(!Number.isFinite(temperature)||temperature<0||temperature>1.5)throw Error('temperature must be in [0,1.5]');
const promptVersion='RTX3050-CF-CALIBRATION-1';
const systemPrompt='Solve each standalone arithmetic or mathematical word problem independently. Do not refer to any other problem. Give a brief calculation if helpful. End with exactly one line: Final answer: <number>. Use a decimal or integer, without units on the final line.';
const shuffle=(arr,seed)=>{
 let x=parseInt(sha(seed).slice(0,8),16)>>>0;
 const next=()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return x>>>0;};
 for(let i=arr.length-1;i>0;i--){const j=next()%(i+1);[arr[i],arr[j]]=[arr[j],arr[i]];}
 return arr;
};
async function models(){
 const r=await fetch(`${base}/models`,{signal:AbortSignal.timeout(10000)});
 if(!r.ok)throw Error(`LM Studio /models HTTP ${r.status}`);
 return (await r.json()).data?.map(x=>x.id).filter(Boolean)??[];
}
if(flags['list-models']){console.log(JSON.stringify({local_endpoint:base,loaded_models:await models()},null,2));process.exit(0);}
const modelName=String(val('model','auto'));
const output=resolve(String(val('out','runs/cf-calibration-development')));
const seed=String(val('seed','CF-PILOT-2026-10-25'));
if(!/^[\w-]{5,90}$/.test(seed))throw Error('seed must be 5..90 letters/digits/_/-');
const order=shuffle(questions.map(q=>({...q})),seed);
const mode=flags['mode']===undefined?'dry-run':String(flags['mode']);
if(!['dry-run','live'].includes(mode))throw Error('--mode dry-run or live');
if(mode==='dry-run'){
 console.log(JSON.stringify({mode,status:'DEVELOPMENT_ONLY',model:modelName,questions:questions.length,max_calls_per_invocation:maxCalls,generated_order:order.map(q=>q.id),question_sha256:sha(raw),contains_gold_or_arm_labels:false,no_network_requests:true},null,2));
 process.exit(0);
}
if(val('authorize-local','')!=='I_AUTHORIZE_LOCAL_INFERENCE')throw Error('Live local calls require --authorize-local I_AUTHORIZE_LOCAL_INFERENCE');
const available=await models();
const selected=modelName==='auto' && available.length===1?available[0]:modelName;
if(!available.includes(selected))throw Error(`Model not loaded/ambiguous: ${modelName}. Available: ${available.join(' | ')}`);
const manifest={kind:'RTX3050-CF-DEVELOPMENT-STANDALONE-PROBE-CALIBRATION', status:'NOT_CONFIRMATORY',
 prompt_version:promptVersion,question_sha256:sha(raw),model:selected,base_url:base,seed,temperature,max_tokens:maxTokens,timeout_seconds:timeoutSec,
 system_prompt:systemPrompt,question_count:questions.length,order:order.map(q=>q.id),
 declared_quantization:String(val('quantization','UNVERIFIED')),declared_context_length:String(val('context-length','UNVERIFIED')),
 declared_thinking_mode:String(val('thinking','UNVERIFIED')),actual_weight_hash:'NOT_VERIFIED',
 warning:'Only standalone probes were sent. Keys and C/F arms are offline. This is exploratory and NOT difficulty-match certification.'};
const identity=sha(JSON.stringify(manifest));
await mkdir(output,{recursive:true});
const manifestFile=`${output}/manifest.json`,ledgerFile=`${output}/responses.jsonl`;
let lock;
try{lock=await open(`${output}/.calibration.lock`,'wx');}catch{throw Error('Run directory locked; do not run concurrently');}
try{
 let prior;
 try{prior=JSON.parse(await readFile(manifestFile,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 if(prior&&prior.identity!==identity)throw Error('Cannot resume after model, question, or decoding settings changed. Choose a new --out directory.');
 if(!prior)await writeFile(manifestFile,JSON.stringify({identity,...manifest,created_at:new Date().toISOString()},null,2)+'\n',{flag:'wx'});
 let events=[];
 try{events=(await readFile(ledgerFile,'utf8')).split(/\r?\n/).filter(Boolean).map(JSON.parse);}catch(e){if(e.code!=='ENOENT')throw e;}
 const completed=new Set(events.filter(e=>e.status==='finished'||e.status==='failed').map(e=>e.id));
 const started=new Set(events.filter(e=>e.status==='started').map(e=>e.id));
 const unknown=[...started].filter(id=>!completed.has(id));
 if(unknown.length)throw Error(`Interrupted unknown requests detected (${unknown.join(', ')}); preserve evidence; use a new --out for explicit rerun, never silently duplicate.`);
 async function record(x){const h=await open(ledgerFile,'a');try{await h.writeFile(JSON.stringify({...x,timestamp:new Date().toISOString()})+'\n');await h.sync();}finally{await h.close();}}
 const begun=Date.now();let attempted=0;
 for(const q of order){
  if(completed.has(q.id))continue;
  if(attempted>=maxCalls||Date.now()-begun>=maxMinutes*60_000)break;
  await record({status:'started',id:q.id,question_sha256:sha(q.question),model:selected});
  attempted++;
  const t0=Date.now();
  try{
   const response=await fetch(`${base}/chat/completions`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:selected,messages:[{role:'system',content:systemPrompt},{role:'user',content:q.question}],temperature,max_tokens:maxTokens,stream:false}),signal:AbortSignal.timeout(timeoutSec*1000)});
   const body=await response.text();let payload;try{payload=JSON.parse(body);}catch{payload={raw_response:body.slice(0,1200)};}
   const msg=payload.choices?.[0]?.message??{};
   const content=typeof msg.content==='string'?msg.content:Array.isArray(msg.content)?msg.content.map(x=>x.text??'').join(''):'',
     finishReason=payload.choices?.[0]?.finish_reason??null;
   await record({status:response.ok?'finished':'failed',id:q.id,http_status:response.status,model:selected,model_returned:payload.model??null,
    finish_reason:finishReason,content,reasoning_content:msg.reasoning_content??null,completion_tokens:payload.usage?.completion_tokens??null,
    prompt_tokens:payload.usage?.prompt_tokens??null,elapsed_ms:Date.now()-t0,error:response.ok?null:JSON.stringify(payload).slice(0,1200)});
   console.log(`${q.id} HTTP ${response.status} | ${(Date.now()-t0)/1000}s | ${String(finishReason)} | ${payload.usage?.completion_tokens??'?'} tokens`);
  }catch(error){await record({status:'failed',id:q.id,elapsed_ms:Date.now()-t0,error:String(error)});console.log(`${q.id} ERROR ${String(error)}`);}
 }
 const nowEvents=(await readFile(ledgerFile,'utf8')).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
 const terminal=nowEvents.filter(e=>['finished','failed'].includes(e.status));
 console.log(JSON.stringify({status:'EXPLORATORY',model:selected,out:output,attempted_this_invocation:attempted,total_finished:terminal.filter(x=>x.status==='finished').length,total_failures:terminal.filter(x=>x.status==='failed').length,total:questions.length,remaining:questions.length-terminal.length,not_a_C_vs_F_hypothesis_test:true},null,2));
}finally{await lock.close();await (await import('node:fs/promises')).unlink(`${output}/.calibration.lock`);}
