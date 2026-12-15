/** Three prospective, stateless target attempts per development item; no answers/probe labels sent. */
import {readFile,mkdir,writeFile,open,unlink} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
const args=Object.fromEntries(process.argv.slice(2).flatMap((a,i,ar)=>a.startsWith('--')?[[a.slice(2),ar[i+1]&&!ar[i+1].startsWith('--')?ar[i+1]:true]]:[]));
const f=(k,d)=>args[k]===undefined?d:args[k];
const sha=s=>createHash('sha256').update(s).digest('hex');
const int=(k,d,lo,hi)=>{const v=Number(f(k,d));if(!Number.isInteger(v)||v<lo||v>hi)throw Error('Invalid --'+k);return v;};
const base=String(f('base-url','http://127.0.0.1:1234/v1')).replace(/\/$/,'');
const baseUrl=new URL(base);
if(baseUrl.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(baseUrl.hostname))throw Error('LOCALHOST ONLY: no remote model calls');
const questionPath=resolve('review/v2-cf-36-target-repeats-QUESTIONS.jsonl');
const raw=await readFile(questionPath,'utf8');const questions=raw.trim().split(/\r?\n/).map(JSON.parse);
if(questions.length!==36||new Set(questions.map(q=>q.id)).size!==36||questions.some(q=>!/^T\d{3}_R[123]$/.test(q.id)||q.id.split('_')[0]!==q.target))throw Error('Invalid 12x3 target bank');
const model=String(f('model','')),out=resolve(String(f('out','runs/v2-cf-target-repeats')));
const maxCalls=int('max-calls',6,1,36),maxTokens=int('max-tokens',4096,256,8192),timeoutSeconds=int('timeout-seconds',600,30,1800);
const temperature=Number(f('temperature',0)),seed=String(f('seed','V2-CF-TARGET-20261029'));
if(!Number.isFinite(temperature)||temperature<0||temperature>1.5)throw Error('Invalid temperature');
const system='Solve this mathematical word problem independently. Show your reasoning briefly. End your solution with exactly one line: Final answer: <number>. Use a plain integer or decimal, no units in that line.';
let x=parseInt(sha(seed).slice(0,8),16)>>>0;function rand(){x^=x<<13;x^=x>>>17;x^=x<<5;return (x>>>0);}
const order=[...questions];for(let i=order.length-1;i>0;i--){const j=rand()%(i+1);[order[i],order[j]]=[order[j],order[i]];}
const mode=String(f('mode','dry-run'));
if(mode==='dry-run'){console.log(JSON.stringify({mode,model,total:36,order:order.map(q=>q.id),question_sha256:sha(raw),gold_or_arm_labels_sent:false,network_requests:0},null,2));process.exit(0);}
if(mode!=='live')throw Error('mode must be dry-run or live');
if(f('authorize-local','')!=='I_AUTHORIZE_LOCAL_INFERENCE')throw Error('Explicit local-inference authorization required');
const available=(await (await fetch(base+'/models',{signal:AbortSignal.timeout(10000)})).json()).data.map(m=>m.id);
if(!available.includes(model))throw Error('Requested model unavailable: '+model+'; available: '+available.join(', '));
const manifest={kind:'V2_CF_DEVELOPMENT_TARGET_REPEATS',development_only:true,model,questions_sha256:sha(raw),seed,order:order.map(q=>q.id),temperature,max_tokens:maxTokens,timeout_seconds:timeoutSeconds,system,
  declared_quantization:String(f('quantization','UNVERIFIED')),declared_context_length:String(f('context-length','UNVERIFIED')),declared_thinking:String(f('thinking','UNVERIFIED')),weights_sha256:'NOT_VERIFIED',backend_declared:String(f('backend','UNVERIFIED'))};
const identity=sha(JSON.stringify(manifest));
await mkdir(out,{recursive:true});let lock;
try{lock=await open(out+'/.v2cf.lock','wx');}catch{throw Error('Run directory locked; do not run concurrently');}
try{
 let prior;try{prior=JSON.parse(await readFile(out+'/manifest.json','utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 if(prior&&prior.identity!==identity)throw Error('Run identity mismatch: choose a new output directory');
 if(!prior)await writeFile(out+'/manifest.json',JSON.stringify({...manifest,identity,created_at:new Date().toISOString()},null,2)+'\n',{flag:'wx'});
 let events=[];try{events=(await readFile(out+'/responses.jsonl','utf8')).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);}catch(e){if(e.code!=='ENOENT')throw e;}
 const terminal=events.filter(e=>['finished','failed'].includes(e.status));const done=new Set(terminal.map(e=>e.id));
 if(done.size!==terminal.length||terminal.some(e=>!order.some(q=>q.id===e.id)))throw Error('Duplicate or unknown records; preserve evidence');
 const pending=[...new Set(events.filter(e=>e.status==='started').map(e=>e.id))].filter(id=>!done.has(id));
 if(pending.length)throw Error('Interrupted requests: '+pending.join(', ')+'; preserve this run; restart with new --out');
 async function record(e){const h=await open(out+'/responses.jsonl','a');try{await h.writeFile(JSON.stringify({...e,timestamp:new Date().toISOString()})+'\n');await h.sync();}finally{await h.close();}}
 let attempted=0;for(const q of order){if(done.has(q.id)||attempted>=maxCalls)continue;attempted++;await record({id:q.id,status:'started',question_sha256:sha(q.question)});const t0=Date.now();
  try{const response=await fetch(base+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model,temperature,max_tokens:maxTokens,stream:false,messages:[{role:'system',content:system},{role:'user',content:q.question}]}),signal:AbortSignal.timeout(timeoutSeconds*1000)});
   const payload=await response.json(),m=payload.choices?.[0]?.message??{};
   const content=typeof m.content==='string'?m.content:Array.isArray(m.content)?m.content.map(z=>z.text??'').join(''):'';
   const e={id:q.id,status:response.ok?'finished':'failed',http_status:response.status,finish_reason:payload.choices?.[0]?.finish_reason??null,content,reasoning_content:m.reasoning_content??null,
    elapsed_ms:Date.now()-t0,completion_tokens:payload.usage?.completion_tokens??null,prompt_tokens:payload.usage?.prompt_tokens??null,error:response.ok?null:JSON.stringify(payload).slice(0,600)};
   await record(e);console.log(`${q.id} HTTP ${response.status} | ${(e.elapsed_ms/1000).toFixed(1)}s | ${e.finish_reason} | ${e.completion_tokens} tokens`);
  }catch(err){await record({id:q.id,status:'failed',elapsed_ms:Date.now()-t0,error:String(err)});console.log(q.id+' ERROR '+err);}
 }
 const latest=(await readFile(out+'/responses.jsonl','utf8')).split(/\r?\n/).filter(Boolean).map(JSON.parse).filter(e=>['finished','failed'].includes(e.status));
 console.log(JSON.stringify({status:'DEVELOPMENT_ONLY',model,finished:latest.filter(e=>e.status==='finished').length,failures:latest.filter(e=>e.status==='failed').length,remaining:36-latest.length,out},null,2));
}finally{await lock.close();await unlink(out+'/.v2cf.lock');}
