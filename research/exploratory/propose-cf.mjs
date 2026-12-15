/** Real LLM proposal only: constructs candidate probes; never approves them. */
import {readFile} from 'node:fs/promises';
import {args,readJSON,sha256} from '../src/io.mjs';
import {executeJobs} from '../src/runner.mjs';
import {validateDraft} from './cf-common.mjs';
const a=args(),path=String(a.draft??'review/exploratory-cf-draft.json');
const mode=String(a.mode??'dry-run'),out=String(a.out??'runs/exploratory-cf-proposal-01');
if(!['dry-run','live'].includes(mode))throw new Error('Choose --mode dry-run or live');
if(!out.startsWith('runs/exploratory-cf-')||out.includes('..'))throw new Error('Use runs/exploratory-cf-* output');
if(!path.startsWith('review/exploratory-')||path.includes('..'))throw new Error('Only exploratory drafts accepted');
const draft=await readJSON(path);validateDraft(draft);
const cfg=await readJSON('config/study.json');
const config={...cfg,protocol_version:'EXPLORATORY-C-F-PROPOSAL-v1',
  status:'MODEL-GENERATED UNREVIEWED SUGGESTIONS, NOT HUMAN APPROVAL',
  models:cfg.models.filter(x=>x.id==='openai/gpt-oss-20b'),
  decoding:{...cfg.decoding,target_max_tokens:2500,temperature:0},
  execution:{...cfg.execution,min_interval_ms:6000,tokens_per_minute:6000,max_retries:2}};
if(config.models.length!==1)throw new Error('Generator model unavailable in configuration');
const prompt=t=>`You are helping DRAFT an EXPLORATORY math reasoning study. These are proposals and MUST be inspected by a competent human. Never claim review or calibration.\n\nTarget problem:\n${t.question}\nBenchmark reference value: ${t.gold_answer}\n\nPropose exactly 3 distinct minimal standalone tests of mathematically necessary operations/skills for a valid solution, and exactly 3 paired, same broad arithmetic topic, similar-difficulty but not necessary skills. F must NOT be an alternative valid solution route for this target. The six questions must use entirely DIFFERENT numbers, settings and names from the target; never embed the original full problem or its answer. Each question must have a verified numeric answer and end as a standalone question. Avoid vague language and ambiguous unit/price/profit definitions.\n\nOUTPUT ONLY one JSON object with this EXACT shape; no markdown fences, no extra text:\n{\"C\":[{\"skill\":\"...\",\"question\":\"...\",\"gold_answer\":\"12\",\"justification\":\"Why this skill is needed for the target\"},{\"skill\":\"...\",\"question\":\"...\",\"gold_answer\":\"8\",\"justification\":\"...\"},{\"skill\":\"...\",\"question\":\"...\",\"gold_answer\":\"6\",\"justification\":\"...\"}],\"F\":[{\"skill\":\"...\",\"question\":\"...\",\"gold_answer\":\"3\",\"justification\":\"Why related but unnecessary on any plausible target solution route\"},{\"skill\":\"...\",\"question\":\"...\",\"gold_answer\":\"5\",\"justification\":\"...\"},{\"skill\":\"...\",\"question\":\"...\",\"gold_answer\":\"11\",\"justification\":\"...\"}]}`;
const jobs=draft.targets.map(t=>({id:sha256('cf-proposal:'+t.id+':'+sha256(t.question)).slice(0,32),
 target_id:t.id,model:config.models[0].id,split:'EXPLORATORY_ONLY',kind:'target',ordinal:0,
 prompt:prompt(t),gold_answer:t.gold_answer}));
const result=await executeJobs(jobs,config,{mode,out,
 authorization:a['authorize-live'],budgetUsd:Number(a['budget-usd']),maxCalls:Number(a['max-calls'])});
console.log(JSON.stringify({...result,status:'UNREVIEWED GENERATOR PROPOSALS; after completion use extract-cf.mjs'},null,2));
