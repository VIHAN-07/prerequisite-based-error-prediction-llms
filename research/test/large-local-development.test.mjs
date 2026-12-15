import test from 'node:test';
import assert from 'node:assert/strict';
import {readJSON,readJSONL} from '../src/io.mjs';
import {collectExposures,exposureReason} from '../src/integrity.mjs';
import {makeFeasibilityPlan} from '../src/feasibility.mjs';
import {selectExploratoryTargets} from '../exploratory/sample.mjs';
import {toWireBody,validateLocalConfig} from '../src/local-provider.mjs';

test('large development cohort is exactly 60 GSM8K and 60 SVAMP and excludes two prior six-question local runs',async()=>{
  const config=await readJSON('config/study.json');
  const records=await readJSONL('review/target-candidates.jsonl');
  const exposure=await collectExposures();
  const opts={count:120,seed:'local-20261025-development-120-v1'};
  const left=makeFeasibilityPlan(records,exposure,{...config,models:[config.models[0]]},opts);
  const right=makeFeasibilityPlan([...records].reverse(),exposure,{...config,models:[config.models[1]]},opts);
  assert.deepEqual(left.targets.map(t=>t.id),right.targets.map(t=>t.id));
  assert.equal(left.jobs.length,120);
  assert.equal(left.targets.filter(t=>t.source==='GSM8K').length,60);
  assert.equal(left.targets.filter(t=>t.source==='SVAMP').length,60);
  assert.ok(left.targets.every(t=>!exposureReason(t,exposure)));
  const old=new Set(['gsm8k-0490','gsm8k-0613','gsm8k-0506','svamp-0662','svamp-0273','svamp-0458']);
  assert.ok(left.targets.every(t=>!old.has(t.id)));
  assert.throws(()=>selectExploratoryTargets(records,201,opts.seed),/between 2 and 200/);
});

test('LM Studio local endpoint permits user-configurable loopback 1235 and does not pretend thinking is off',async()=>{
  const root=await readJSON('config/study.json');
  const config={...root,provider:'lmstudio',base_url:'http://127.0.0.1:1235/v1',
    models:[{id:'qwen3-4b',reasoning_effort:'NOT_WIRED_LOCAL',input_per_million:0,output_per_million:0}],
    local:{wire_reasoning_effort:null,declared_thinking_mode:'UNVERIFIED'}};
  assert.doesNotThrow(()=>validateLocalConfig(config));
  const sent=toWireBody({model:'qwen3-4b',reasoning_effort:'NOT_WIRED_LOCAL',max_tokens:4096},config);
  assert.equal(Object.hasOwn(sent,'reasoning_effort'),false);
});
