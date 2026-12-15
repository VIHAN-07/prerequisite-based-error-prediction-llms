/** One-command development-only LM Studio feasibility runner; no study approval bypass. */
import {writeFile,readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {args,readJSON,writeJSON,sha256} from '../src/io.mjs';
import {checkLocalModel,validateLocalConfig,localAuthHeaders} from '../src/local-provider.mjs';
const a=args();
const base_url=String(a['base-url']??process.env.LM_STUDIO_BASE_URL??'http://127.0.0.1:1234/v1');
const count=Number(a.count??process.env.LOCAL_TEST_COUNT??6);
const maxMinutes=Number(a['max-minutes']??process.env.LOCAL_MAX_MINUTES??60);
const maxCalls=Number(a['max-calls']??process.env.LOCAL_MAX_CALLS??count);
const seed=String(a.seed??process.env.LOCAL_STUDY_SEED??'20261022-development-feasibility-v1');
const quantization=String(a.quantization??process.env.LM_STUDIO_QUANTIZATION??'UNVERIFIED');
const thinking=String(a.thinking??process.env.LM_STUDIO_THINKING??'UNVERIFIED');
const contextLength=String(a['context-length']??process.env.LM_STUDIO_CONTEXT_LENGTH??'UNVERIFIED');
const targetMaxTokens=Number(a['target-max-tokens']??process.env.LOCAL_TARGET_MAX_TOKENS??4096);
if(!Number.isInteger(count)||count<2||count>200)throw new Error('Count must be from 2 to 200');
if(!Number.isInteger(maxCalls)||maxCalls<1||maxCalls>count*3)throw new Error('max-calls must be from 1 to count*3');
if(!Number.isInteger(targetMaxTokens)||targetMaxTokens<256||targetMaxTokens>8192)throw new Error('target-max-tokens must be 256..8192');
if(!['enabled','disabled','UNVERIFIED'].includes(thinking))throw new Error('thinking must be enabled, disabled or UNVERIFIED');
if(!/^[A-Za-z0-9_-]{4,100}$/.test(seed))throw new Error('Use a short reproducible seed (letters, digits, _ or -)');
if(!(maxMinutes>0&&maxMinutes<=1440))throw new Error('Set a positive --max-minutes (up to 1440)');
let response;
try{response=await fetch(`${base_url}/models`,{headers:localAuthHeaders(),signal:AbortSignal.timeout(10000)});}catch{
  throw new Error('LM Studio not reachable. Load a model and Start Server in LM Studio Developer tab first.');
}
if(!response.ok)throw new Error(`LM Studio server returned HTTP ${response.status}`);
const available=(await response.json()).data?.map(m=>m.id)??[];
const selected=String(a.model??process.env.LM_STUDIO_MODEL_ID??(available.length===1?available[0]:''));
if(!selected||!available.includes(selected))throw new Error(`Multiple/no models visible. Set LM_STUDIO_MODEL_ID to one of: ${available.join(' | ')}`);
const original=await readJSON('config/study.json');
const cfg={...structuredClone(original),provider:'lmstudio',base_url,
  protocol_version:`LOCAL-EXPLORATORY-${original.protocol_version}`,
  status:'DEVELOPMENT-ONLY exploratory feasibility; no human review, C/F or confirmatory results',
  pricing:{currency:'USD',source:'local GPU; no API token fee, hardware/electricity not accounted',checked_on:'not-applicable'},
  models:[{id:selected,input_per_million:0,output_per_million:0,reasoning_effort:'NOT_WIRED_LOCAL'}],
  decoding:{...original.decoding,target_max_tokens:targetMaxTokens},
  execution:{...original.execution,min_interval_ms:0,timeout_ms:300000},
  local:{model_id:selected,quantization,declared_thinking_mode:thinking,declared_context_length:contextLength,
    runtime:'LM Studio OpenAI-compatible API',reasoning_verification:'SELF-REPORTED ONLY: verify actual thinking from model responses; NOT controlled through the API',
    model_weights_sha256:'NOT PROVIDED',wire_reasoning_effort:null,
    note:'Model ID from /v1/models is not evidence of weight hashes, thinking controls or equivalent Groq behavior.'}
};
validateLocalConfig(cfg);
await checkLocalModel(cfg);
const slug=sha256(JSON.stringify({selected,base_url,quantization,thinking,contextLength,targetMaxTokens,seed})).slice(0,12),path=`config/local-study-${slug}.json`;
try {
  const existing=JSON.parse(await readFile(path,'utf8'));
  if(JSON.stringify(existing)!==JSON.stringify(cfg))throw new Error(`Saved local config changed (${path}). Preserve the old config and run; make an explicitly renamed configuration for amendments.`);
} catch(e) {
  if(e.code!=='ENOENT')throw e;
  await writeFile(path,JSON.stringify(cfg,null,2)+'\n',{flag:'wx'});
}
const run=`runs/exploratory-local-${slug}-n${count}`;
console.log(JSON.stringify({notice:'DEVELOPMENT-ONLY: first-answer benchmark agreement, NOT hypothesis C/F test',model:selected,
  configuration:path,run_dir:run,planned_target_calls:count,time_limit_minutes:maxMinutes,max_calls_this_invocation:maxCalls,
  seed,quantization:cfg.local.quantization,declared_thinking_mode:thinking,declared_context_length:contextLength,
  warning:'This is a development-only target-error feasibility experiment. C/F controls, human validation and confirmatory evidence are not included.'},null,2));
const cmd=['exploratory/feasibility.mjs','--mode','live','--config',path,'--count',String(count),
  '--out',run,'--seed',seed,'--authorize-local','I_AUTHORIZE_LOCAL_INFERENCE','--max-calls',String(maxCalls),'--max-minutes',String(maxMinutes)];
const result=spawnSync(process.execPath,cmd,{stdio:'inherit'});
if(result.error)throw result.error;
if(result.status!==0)process.exitCode=result.status||1;
else {
  const summary=await readJSON(`${run}/feasibility-summary.json`);
  await writeJSON(`${run}/local-handoff.json`,{type:'exploratory_feasibility_not_confirmatory',model:selected,
    local_runtime:'LM Studio',quantization:cfg.local.quantization,updated_at:new Date().toISOString(),
    complete:summary.complete,completed:summary.totals.completed,planned:summary.totals.planned,
    limitation:'Human review, actual model artifact fingerprint and verified thinking config still required.'});
  if(!summary.complete)console.log('PARTIAL RUN: rerun same command with unchanged settings to resume; prior completed calls will not be repeated.');
}
