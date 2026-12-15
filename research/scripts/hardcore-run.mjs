/** Frozen GSM8K reference-step stress run. Prospective EXPLORATORY only. Local LM Studio.
 * Commands: --mode dry-run | live --phase development|evaluation --model EXACT --out PATH
 * Appends fsynced ledger; if interrupted mid-flight, do not silently duplicate requests.
 */
import {readFile,writeFile,mkdir,open,unlink} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
const argv=process.argv.slice(2),flags={};
for(let i=0;i<argv.length;i++)if(argv[i].startsWith('--')){const key=argv[i].slice(2),next=argv[i+1];flags[key]=next&&!next.startsWith('--')?(i++,next):true;}
const opt=(k,f)=>flags[k]===undefined?f:flags[k],sha=s=>createHash('sha256').update(s).digest('hex');
const bound=(key,f,lo,hi)=>{const n=Number(opt(key,f));if(!Number.isInteger(n)||n<lo||n>hi)throw Error(`--${key} must be integer ${lo}..${hi}`);return n;};
const mode=String(opt('mode','dry-run')),phase=String(opt('phase','development'));
if(!['dry-run','live'].includes(mode)||!['development','evaluation'].includes(phase))throw Error('Choose --mode dry-run|live and --phase development|evaluation');
const [questionsText,bankText]=await Promise.all([readFile('hardcore/questions.jsonl','utf8'),readFile('hardcore/manifest.json','utf8')]);
const bank=JSON.parse(bankText),items=questionsText.trim().split(/\r?\n/).map(JSON.parse);
if(bank.question_sha256!==sha(questionsText)||items.length!==1200||new Set(items.map(q=>q.id)).size!==1200)throw Error('FROZEN BANK INTEGRITY ERROR');
const order=items.filter(x=>x.phase===phase).sort((a,b)=>sha(bank.seed+'|'+phase+'|'+a.id).localeCompare(sha(bank.seed+'|'+phase+'|'+b.id)));
if(order.length!==(phase==='development'?240:960))throw Error('Wrong phase size');
const model=String(opt('model','MUST_SELECT_MODEL'));
const out=resolve(String(opt('out',`runs/hardcore-${phase}-CHOOSE-MODEL`)));
const maxRequests=bound('max-requests',40,1,960),maxTokens=bound('max-tokens',4096,256,4096),maxMinutes=bound('max-minutes',120,1,1440),timeoutSeconds=bound('timeout-seconds',600,30,1800);
const tempSample=Number(opt('sample-temperature',0.7));if(!Number.isFinite(tempSample)||tempSample<0.1||tempSample>1.2)throw Error('Bad --sample-temperature');
const temperatureCeiling=bound('gpu-stop-temperature',82,60,90);
const base=String(opt('base-url','http://127.0.0.1:1234/v1')).replace(/\/$/,'');let parsed;
try{parsed=new URL(base);}catch{throw Error('Invalid base-url');}
if(parsed.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(parsed.hostname))throw Error('Only local HTTP LM Studio endpoints');
if(mode==='dry-run'){
 console.log(JSON.stringify({status:'FROZEN_PROSPECTIVE_EXPLORATORY_DRY_RUN',phase,planned_requests:order.length,model,question_sha256:bank.question_sha256,first_requests:order.slice(0,5).map(q=>({id:q.id,kind:q.kind})),gpu_stop_temperature:temperatureCeiling,exposes_gold:false,network_requests:0},null,2));process.exit(0);
}
if(opt('authorize-local','')!=='I_AUTHORIZE_LOCAL_INFERENCE')throw Error('Live execution needs explicit --authorize-local I_AUTHORIZE_LOCAL_INFERENCE');
if(phase==='evaluation'&&opt('acknowledge-gate','')!=='I_ACCEPT_EXPLORATORY_ONLY')throw Error('Evaluation bank is unreviewed, NOT confirmatory; pass --acknowledge-gate I_ACCEPT_EXPLORATORY_ONLY after independent review');
const isTestOverride=opt('gpu-override','')==='I_AM_SUPERVISING_NO_GPU_CHECK';
function gpu(){
 try{
  const txt=execFileSync('nvidia-smi',['--query-gpu=temperature.gpu,memory.used,utilization.gpu','--format=csv,noheader,nounits'],{encoding:'utf8',timeout:10000});
  const values=txt.trim().split(/\r?\n/)[0].split(',').map(z=>Number(z.trim()));
  if(values.length<3||values.some(z=>!Number.isFinite(z)))throw Error('Malformed GPU readings');
  return {temp:values[0],vram:values[1],utilization:values[2]};
 }catch(e){if(isTestOverride)return {temp:0,vram:9999,utilization:0,overridden:true};throw Error('Cannot read nvidia-smi; GPU safety check unavailable: '+e.message);}
}
const initial=gpu();if(initial.temp>=temperatureCeiling)throw Error(`GPU already ${initial.temp}°C; cool laptop before starting (limit ${temperatureCeiling}°C)`);
if(!isTestOverride&&initial.vram<1600)throw Error(`Only ${initial.vram} MiB GPU memory allocated. Check model is actually CUDA loaded, not CPU-only`);
const models=await fetch(base+'/models',{signal:AbortSignal.timeout(10000)}).then(async r=>{if(!r.ok)throw Error('LM Studio /models HTTP '+r.status);return (await r.json()).data?.map(x=>x.id)??[];});
if(!models.includes(model))throw Error(`Exact loaded model ID ${model} not advertised by LM Studio; found: ${models.join(' | ')}`);
const system='Solve the following question independently. Show only concise essential calculations. Finish with a line in exactly this format: Final answer: <number>. Use digits (not words) and no units on the final line.';
const m={kind:'FROZEN_GSM8K_REFERENCE_STEP_EXPLORATORY_STRESS_V1',phase,model,base_url:base,questions_sha256:bank.question_sha256,
 model_quantization_declared:String(opt('quantization','UNVERIFIED')),model_context_declared:String(opt('context-length','UNVERIFIED')),model_thinking_declared:String(opt('thinking','UNVERIFIED')),
 temp_primary:0,temp_probes:0,temp_samples:tempSample,max_tokens:maxTokens,timeout_seconds:timeoutSeconds,system,
 warning:'Unreviewed reference-route calculation controls, NOT skill-level necessity and NOT confirmatory. Public GSM8K may be pretrained.'};
const identity=sha(JSON.stringify(m));
await mkdir(out,{recursive:true});let lock;
try{lock=await open(out+'/.hardcore.lock','wx');}catch{throw Error('Run locked; do not run twice concurrently. If stale lock, inspect process before removing.');}
let stopped=false;process.on('SIGINT',()=>{stopped=true;console.log('Safe stop requested: finishing current request first');});
try{
 let previous;try{previous=JSON.parse(await readFile(out+'/manifest.json','utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
 if(previous&&previous.identity!==identity)throw Error('RESUME CONFIG DIFFERENT! Never mix settings; use new --out.');
 if(!previous)await writeFile(out+'/manifest.json',JSON.stringify({...m,identity,created_at:new Date().toISOString()},null,2)+'\n',{flag:'wx'});
 let events=[];try{events=(await readFile(out+'/responses.jsonl','utf8')).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);}catch(e){if(e.code!=='ENOENT')throw e;}
 const terminal=events.filter(e=>['finished','failed'].includes(e.status)),completed=new Set(terminal.map(e=>e.id)),started=new Set(events.filter(e=>e.status==='started').map(e=>e.id));
 if(completed.size!==terminal.length)throw Error('Duplicate finished IDs, manual review required');
 const missing=[...started].filter(id=>!completed.has(id));if(missing.length)throw Error(`Interrupted unknown calls ${missing.join(',')} — preserve old run, decide on a NEW --out for explicit retry`);
 const log=async record=>{const h=await open(out+'/responses.jsonl','a');try{await h.writeFile(JSON.stringify({...record,timestamp:new Date().toISOString()})+'\n');await h.sync();}finally{await h.close();}};
 const t0=Date.now();let count=0,stoppedForHeat=false;
 for(const q of order){
  if(completed.has(q.id))continue;
  if(stopped||count>=maxRequests||Date.now()-t0>maxMinutes*60000)break;
  // Conservative thermal guard, before EVERY request. No automatic bypass of a hot GPU.
  const metrics=gpu();if(metrics.temp>=temperatureCeiling){stoppedForHeat=true;console.log(`THERMAL STOP ${metrics.temp}°C >= ${temperatureCeiling}°C; laptop cool-down required. All completed responses saved.`);break;}
  const temperature=q.sampling==='self_consistency'?tempSample:0;
  await log({id:q.id,status:'started',question_sha256:sha(q.question),temperature});count++;const start=Date.now();
  try{
   const r=await fetch(base+'/chat/completions',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model,temperature,max_tokens:maxTokens,stream:false,messages:[{role:'system',content:system},{role:'user',content:q.question}]}),signal:AbortSignal.timeout(timeoutSeconds*1000)});
   let payload;const body=await r.text();try{payload=JSON.parse(body);}catch{payload={raw_text:body.slice(0,1000)};}
   const msg=payload.choices?.[0]?.message??{};
   const content=typeof msg.content==='string'?msg.content:Array.isArray(msg.content)?msg.content.map(y=>y.text??'').join(''):'';
   const event={id:q.id,status:r.ok?'finished':'failed',http_status:r.status,finish_reason:payload.choices?.[0]?.finish_reason??null,model_returned:payload.model??null,content,reasoning_content:msg.reasoning_content??null,
    elapsed_ms:Date.now()-start,completion_tokens:payload.usage?.completion_tokens??null,temperature,error:r.ok?null:JSON.stringify(payload).slice(0,1200)};
   await log(event);
   console.log(`${q.id} ${r.status} ${event.finish_reason} ${(event.elapsed_ms/1000).toFixed(1)}s ${event.completion_tokens??'?'} tokens`);
  }catch(e){await log({id:q.id,status:'failed',error:String(e),elapsed_ms:Date.now()-start});console.log(`${q.id} request failed: ${e}`);}
 }
 let after=(await readFile(out+'/responses.jsonl','utf8')).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse).filter(e=>['finished','failed'].includes(e.status));
 const summary={status:stoppedForHeat?'THERMAL_STOP':after.length===order.length?'COMPLETE':'PARTIAL',phase,model,finished:after.filter(e=>e.status==='finished').length,failed:after.filter(e=>e.status==='failed').length,total:order.length,attempted_this_invocation:count,seconds_this_invocation:Math.round((Date.now()-t0)/1000),out,development_only_or_exploratory:true};
 await writeFile(out+'/last-status.json',JSON.stringify(summary,null,2)+'\n');console.log(JSON.stringify(summary,null,2));
}finally{await lock.close();await unlink(out+'/.hardcore.lock');}
