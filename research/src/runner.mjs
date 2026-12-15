import { readFile, mkdir, open, unlink, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { sha256, readJSONL } from './io.mjs';
import { reservedCost } from './study.mjs';
import { requestSeed } from './integrity.mjs';
import { providerKind,validateLocalConfig,toWireBody,localAuthHeaders,checkLocalModel } from './local-provider.mjs';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export async function codeDigest() {
  const files=[];
  for(const dir of ['src','scripts','exploratory']) {
    let names;
    try {names=await readdir(dir);}catch(e){if(dir==='exploratory'&&e.code==='ENOENT')continue;throw e;}
    for(const name of names.filter(n=>n.endsWith('.mjs')).sort())files.push(`${dir}/${name}`);
  }
  return sha256((await Promise.all(files.map(async p=>`${p}:${sha256(await readFile(p))}`))).join('\n'));
}
export function authorize(mode,options,config={}) {
  if(!['dry-run','mock','live'].includes(mode)) throw new Error('mode must be dry-run, mock or live');
  if(mode==='live' && providerKind(config)==='lmstudio') {
    validateLocalConfig(config);
    if(options.authorization!=='I_AUTHORIZE_LOCAL_INFERENCE' || !Number.isInteger(options.maxCalls) || options.maxCalls<=0 ||
      !Number.isFinite(options.maxMinutes) || options.maxMinutes<=0)
      throw new Error('Local live inference requires I_AUTHORIZE_LOCAL_INFERENCE, positive --max-calls and --max-minutes');
  } else if(mode==='live' && (options.authorization!=='I_AUTHORIZE_PAID_API_CALLS' || !Number.isFinite(options.budgetUsd) || !(options.budgetUsd>0) || !Number.isInteger(options.maxCalls) || !(options.maxCalls>0))) {
    throw new Error('Live calls require explicit authorization, a positive cumulative dollar cap and a positive per-invocation call cap');
  }
}
export async function executeJobs(jobs,config,options,{fetchFn=globalThis.fetch,wait=sleep,now=Date.now}={}) {
  authorize(options.mode,options,config);
  const {mode,out}=options;
  const local=providerKind(config)==='lmstudio';
  if(local)validateLocalConfig(config);
  if(!jobs.length) throw new Error('No jobs');
  const digest=await codeDigest();
  const binding=options.publicationAuthorization??null;
  if(mode==='live'&&jobs.some(j=>['test','transfer'].includes(j.split))&&!binding)throw new Error('Final inference requires publication authorization binding');
  const identity=sha256(JSON.stringify({jobs,config,mode,code:digest,...(binding?{publication_authorization:binding}:{})}));
  await mkdir(out,{recursive:true});
  let lock;
  try { lock=await open(join(out,'.run.lock'),'wx'); }
  catch { throw new Error('Run directory is locked. Check for another active process; remove stale lock only after confirming it has stopped.'); }
  try {
    const manifestPath=join(out,'manifest.json'), ledgerPath=join(out,'events.jsonl');
    let manifest;
    try { manifest=JSON.parse(await readFile(manifestPath,'utf8')); }
    catch(e) { if(e.code!=='ENOENT')throw e; }
    if(manifest && manifest.identity!==identity) throw new Error('Cannot resume with changed mode, jobs, config or code. Create a new run directory and document amendment.');
    if(!manifest) {
      const f=await open(manifestPath,'wx');
      await f.writeFile(JSON.stringify({identity,mode,synthetic:mode==='mock',protocol:config.protocol_version,
        code_sha256:digest,config,jobs,...(binding?{publication_authorization:binding}:{}),created_at:new Date(now()).toISOString()},null,2)+'\n'); await f.close();
    }
    if(mode==='dry-run') return {mode,identity,jobs:jobs.length,network_calls:0,maximum_attempt_reservation_usd:
      jobs.reduce((s,j)=>s+reservedCost(j,config).usd*(1+config.execution.max_retries),0)};
    if(mode==='live' && !local && !process.env.GROQ_API_KEY) throw new Error('GROQ_API_KEY environment variable is required; .env files are never loaded');
    if(mode==='live' && local) await checkLocalModel(config,{fetchFn});
    let events=[];
    try { events=await readJSONL(ledgerPath); } catch(e) { if(e.code!=='ENOENT')throw e; }
    if(events.some(e=>e.synthetic!==(mode==='mock'))) throw new Error('Synthetic/live ledger mixing prohibited');
    const modelByJob=new Map(jobs.map(j=>[j.id,j.model]));
    if(events.some(e=>e.response && e.response.model!==modelByJob.get(e.job_id))) throw new Error('Prior provider model identity mismatch; resume prohibited');
    const append=async event=>{
      const row={...event,synthetic:mode==='mock',at:new Date(now()).toISOString()};
      const file=await open(ledgerPath,'a');await file.writeFile(JSON.stringify(row)+'\n');await file.sync();await file.close();
      events.push(row);
    };
    const starts=()=>events.filter(e=>e.event==='attempt_started');
    let charged=starts().reduce((s,e)=>s+e.reserved_usd,0), requests=0, lastAt=0;
    const invocationStart=now();
    const window=starts().filter(e=>now()-Date.parse(e.at)<60000).map(e=>({at:Date.parse(e.at),tokens:e.reserved_tokens}));
    // An attempt recorded before a crash may have reached the provider. Treat
    // as terminal ambiguous outcome; do not silently send it twice.
    for(const e of [...starts()]) if(!events.some(x=>x.event==='attempt_finished'&&x.attempt_id===e.attempt_id)) {
      await append({event:'attempt_finished',attempt_id:e.attempt_id,job_id:e.job_id,terminal:true,
        outcome:'interrupted_unknown',response:null,error:'Provider outcome unknown after interruption; no automatic resend'});
    }
    for(const job of jobs) {
      if(events.some(e=>e.job_id===job.id&&e.event==='attempt_finished'&&e.terminal)) continue;
      const attempts=events.filter(e=>e.job_id===job.id&&e.event==='attempt_started').length;
      const lastFinish=events.filter(e=>e.job_id===job.id&&e.event==='attempt_finished').at(-1);
      if(mode==='live'&&lastFinish?.retry_not_before&&Date.parse(lastFinish.retry_not_before)>now()) {
        const remaining=Date.parse(lastFinish.retry_not_before)-now();
        if(remaining>60000)return {mode,stopped:'long_retry_after',resume_after_ms:remaining,requests,reserved_usd:charged};
        await wait(remaining);
      }
      for(let retry=attempts;retry<=config.execution.max_retries;retry++) {
        const reserve=reservedCost(job,config);
        if(mode==='live' && (requests>=options.maxCalls || (!local && charged+reserve.usd>options.budgetUsd))) {
          return {mode,stopped:'budget_or_call_cap',requests,reserved_usd:charged,total_jobs:jobs.length};
        }
        if(mode==='live' && local && now()-invocationStart>=options.maxMinutes*60_000)
          return {mode,stopped:'local_time_cap',requests,reserved_usd:0,total_jobs:jobs.length};
        if(mode==='live' && !local) {
          if(reserve.input+reserve.output>config.execution.tokens_per_minute) throw new Error('A request exceeds the configured TPM cap');
          while(true) {
            while(window.length && now()-window[0].at>=60000)window.shift();
            const pace=Math.max(0,lastAt+config.execution.min_interval_ms-now());
            const tokens=window.reduce((s,e)=>s+e.tokens,0);
            const tokenWait=tokens+reserve.input+reserve.output>config.execution.tokens_per_minute ? Math.max(1,60001-(now()-window[0].at)) : 0;
            const delay=Math.max(pace,tokenWait);
            if(!delay)break;
            await wait(Math.min(delay,60000));
          }
        }
        const started=now(), attemptID=`${job.id}:${retry}`;
        const body={model:job.model,messages:[{role:'user',content:job.prompt}],
          temperature:config.decoding.temperature,top_p:config.decoding.top_p,
          max_tokens:reserve.output,seed:requestSeed(job,config),reasoning_effort:config.models.find(m=>m.id===job.model).reasoning_effort};
        // No references or correctness labels are included in the request body.
        await append({event:'attempt_started',job_id:job.id,attempt_id:attemptID,model:job.model,
          backend:local?'lmstudio':'groq',reserved_usd:reserve.usd,reserved_tokens:reserve.input+reserve.output,request:body});
        charged+=reserve.usd; requests++;lastAt=started;window.push({at:started,tokens:reserve.input+reserve.output});
        let payload=null,httpStatus=null,responseID=null,outcome='provider_failure',retryAfter=0,terminal=false;
        try {
          if(mode==='mock') {
            payload={id:`synthetic-${attemptID}`,model:job.model,choices:[{finish_reason:'stop',message:{content:`FINAL: ${job.gold_answer}\nCONFIDENCE: 100`}}],
              usage:{prompt_tokens:100,completion_tokens:25,total_tokens:125}};
            httpStatus=200;
          } else {
            const response=await fetchFn(`${config.base_url}/chat/completions`,{method:'POST',
              headers:local?localAuthHeaders():{Authorization:`Bearer ${process.env.GROQ_API_KEY}`,'Content-Type':'application/json'},
              body:JSON.stringify(toWireBody(body,config)),signal:AbortSignal.timeout(config.execution.timeout_ms)});
            httpStatus=response.status;responseID=response.headers.get('x-request-id');
            const ra=response.headers.get('retry-after');
            retryAfter=ra ? (Number.isFinite(Number(ra))?Number(ra)*1000:Math.max(0,Date.parse(ra)-now())):0;
            // Never persist error bodies: providers sometimes echo request data.
            if(response.ok)payload=await response.json();
            else if(response.status!==429&&response.status<500)terminal=true;
          }
          if(payload) {outcome='response';terminal=true;}
        } catch {
          // Deliberately omit error text that could contain a URL/header.
          outcome='transport_failure';
        }
        terminal ||= retry===config.execution.max_retries;
        const usage=payload?.usage,price=config.models.find(m=>m.id===job.model);
        const actual=local?null:usage?.prompt_tokens!=null&&usage?.completion_tokens!=null
          ?(usage.prompt_tokens*price.input_per_million+usage.completion_tokens*price.output_per_million)/1e6:null;
        const responseRecord=payload?{
          response_text:payload.choices?.[0]?.message?.content ?? '',
          finish_reason:payload.choices?.[0]?.finish_reason ?? null,
          model:payload.model ?? null,provider_request_id:payload.id ?? responseID,system_fingerprint:payload.system_fingerprint ?? null,
          usage:payload.usage ?? null,request_max_tokens:reserve.output,raw_response:payload,
        }:null;
        await append({event:'attempt_finished',job_id:job.id,attempt_id:attemptID,terminal,outcome,http_status:httpStatus,
          latency_ms:now()-started,reported_cost_usd:actual,response:responseRecord,
          retry_not_before:retryAfter?new Date(now()+retryAfter).toISOString():null});
        if(mode==='live' && payload && payload.model!==job.model) throw new Error('Missing or changed provider model identity; stopped, no substitution');
        if(actual!==null&&actual>reserve.usd)throw new Error('Reported usage exceeded cost reservation; stopped for budget audit');
        if(httpStatus===401||httpStatus===403)throw new Error('Provider authentication/authorization failed; stopped');
        if(terminal)break;
        if(mode==='live') {
          if(retryAfter>60000) return {mode,stopped:'long_retry_after',resume_after_ms:retryAfter,requests,reserved_usd:charged};
          await wait(Math.max(retryAfter,1000*2**retry));
        }
      }
    }
    return {mode,identity,requests,reserved_usd:charged,jobs:jobs.length,completed_jobs:events.filter(e=>e.event==='attempt_finished'&&e.terminal).length};
  } finally {await lock.close();await unlink(join(out,'.run.lock'));}
}
