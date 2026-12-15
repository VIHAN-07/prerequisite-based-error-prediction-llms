import {testAuthorization} from '../src/publication-gates.mjs';
import { readFile,writeFile } from 'node:fs/promises';
import { args,readJSON,readJSONL,writeJSON,writeJSONL,sha256 } from '../src/io.mjs';
import { STUDY_SPECS,makeJobs,validateTargets } from '../src/study.mjs';
import { classify,targetFeatures,probeFeatures } from '../src/outcomes.mjs';
import { metrics,fitPredictor,predictFrozen,selectThreshold,operatingPoint,clusterBootstrap,clusterIntervals } from '../src/statistics.mjs';
import { codeDigest } from '../src/runner.mjs';
import { calibration } from '../src/metrics.mjs';
import { assertRunProvenance,assertCohortJobs,assertAllocation,collectExposures,assertUnexposed } from '../src/integrity.mjs';
const a=args(),phase=a.phase;
const currentCode=await codeDigest();
const allJobs=[];
if(!['fit','evaluate'].includes(phase)||!a.runs)throw new Error('--phase fit|evaluate and --runs dir1,dir2 required');
const configPath=a.config??'config/study.json';
const cfg=await readJSON(configPath),path=a.manifest??'review/final-targets.jsonl';
const targets=await readJSONL(path);validateTargets(targets);
const targetMap=new Map(targets.map(t=>[t.id,t])),data=[],runIDs=[];
let synthetic=null;
const finalBindings=[];
const seen=new Set();
for(const run of a.runs.split(',')) {
  const manifest=await readJSON(`${run}/manifest.json`),events=await readJSONL(`${run}/events.jsonl`);
  if(manifest.mode==='dry-run')throw new Error('Cannot analyze a dry run');
  const isMock=manifest.mode==='mock';
  assertRunProvenance(manifest,events,cfg,currentCode);
  if(!isMock&&phase==='evaluate')finalBindings.push(manifest.publication_authorization);
  allJobs.push(...manifest.jobs);
  if(synthetic!==null&&synthetic!==isMock)throw new Error('Mixed synthetic/empirical runs');
  synthetic=isMock;
  if(JSON.stringify(manifest.config)!==JSON.stringify(cfg))throw new Error('Run configuration differs from analysis');
  runIDs.push({identity:manifest.identity,events_sha256:sha256(await readFile(`${run}/events.jsonl`))});
  const allowed=phase==='fit'?['development_fit','development_threshold']:['test','transfer'];
  if(manifest.jobs.some(j=>!allowed.includes(j.split)))throw new Error(`Wrong data phase in ${phase}`);
  const expectedJobs=new Map(makeJobs(targets,cfg.models,'all').map(j=>[j.id,j]));
  for(const job of manifest.jobs)if(JSON.stringify(job)!==JSON.stringify(expectedJobs.get(job.id)))throw new Error('Manifest/job mismatch');
  const items=new Map();
  for(const job of manifest.jobs) {
    if(seen.has(job.id))throw new Error('Duplicate job across input runs');seen.add(job.id);
    const key=`${job.target_id}:${job.model}`;
    if(!items.has(key))items.set(key,[]);
    const event=events.find(e=>e.event==='attempt_finished'&&e.job_id===job.id&&e.terminal);
    if(!event)throw new Error('Incomplete run; resume before analysis');
    if(event.synthetic!==isMock)throw new Error('Synthetic provenance mismatch');
    items.get(key).push({...job,...(event.response??{}),error:event.response?null:event.outcome});
  }
  for(const calls of items.values()) {
    if(calls.length!==19)throw new Error('Exactly 19 logical calls required per item-model instance');
    const t=targetMap.get(calls[0].target_id),tc=calls.filter(c=>c.kind==='target').sort((x,y)=>x.ordinal-y.ordinal);
    const o=classify(tc[0],t.gold_answer),f4=targetFeatures(tc.slice(0,4)),f7=targetFeatures(tc);
    const row={target_id:t.id,model:calls[0].model,model_index:cfg.models.findIndex(m=>m.id===calls[0].model),group:t.template_group,
      split:t.split,source:t.source,...o,confidence:f4.confidence,consistency4:f4.consistency,entropy4:f4.entropy,valid4:f4.valid_fraction,
      consistency7:f7.consistency,entropy7:f7.entropy,valid7:f7.valid_fraction,primary_agreement4:f4.primary_agreement,primary_agreement7:f7.primary_agreement};
    for(const set of ['B','C','D','F']) {
      const f=probeFeatures(calls.filter(c=>c.kind===`probe:${set}`),t.probes[set]);
      row[`${set}_pass`]=f.pass;row[`${set}_valid`]=f.valid_fraction;
    }
    row.costs={};
    for(const name of Object.keys(STUDY_SPECS)) {
      const used=calls.filter(call=>call.kind==='target'?(name==='E'||call.ordinal<4):call.kind===`probe:${name}`);
      const ids=new Set(used.map(j=>j.id)),ev=events.filter(e=>ids.has(e.job_id));
      const starts=ev.filter(e=>e.event==='attempt_started'),ends=ev.filter(e=>e.event==='attempt_finished');
      row.costs[name]={logical_calls:used.length,attempts:starts.length,
        reserved_usd:starts.reduce((s,e)=>s+e.reserved_usd,0),reported_cost_usd:ends.reduce((s,e)=>s+(e.reported_cost_usd??0),0),
        missing_usage_attempts:ends.filter(e=>!e.response?.usage).length,
        input_tokens:ends.reduce((s,e)=>s+(e.response?.usage?.prompt_tokens??0),0),
        output_tokens:ends.reduce((s,e)=>s+(e.response?.usage?.completion_tokens??0),0),
        provider_latency_ms:ends.reduce((s,e)=>s+(e.latency_ms??0),0)};
    }
    data.push(row);
  }
}
assertCohortJobs(allJobs,targets,cfg,phase);
if(!synthetic) {
  validateTargets(targets,{live:true});assertAllocation(targets,cfg);
  assertUnexposed(targets,await collectExposures());
}
if(synthetic&&!a['allow-mock'])throw new Error('Synthetic data require --allow-mock and are saved separately');
const prefix=a['derived-dir']??(synthetic?'derived/mock':'derived');
if(!/^(?:derived)(?:\/[a-zA-Z0-9_-]+)*$/.test(prefix))throw new Error('Use a separate directory under derived/ for this configuration');
if(synthetic && prefix==='derived')throw new Error('Synthetic results cannot be written into real derived/');
const configHash=sha256(await readFile(configPath)),manifestHash=sha256(await readFile(path));
const eligible=data.filter(r=>r.evaluable);
if(phase==='fit') {
  const train=eligible.filter(r=>r.split==='development_fit'),dev=eligible.filter(r=>r.split==='development_threshold');
  if(!train.length||!dev.length)throw new Error('Separate fit and threshold sets required');
  const frozen={synthetic,development_frozen:false,config_sha256:configHash,manifest_sha256:manifestHash,code_sha256:await codeDigest(),
    run_inputs:runIDs,specs:STUDY_SPECS,train_n:train.length,train_errors:train.filter(r=>r.label).length,
    threshold_n:dev.length,threshold_errors:dev.filter(r=>r.label).length,models:{},thresholds:{},
    training_groups:[...new Set(data.map(r=>r.group))]};
  for(const [name,fields] of Object.entries(STUDY_SPECS)) {
    const fit=fitPredictor(train,fields,cfg.analysis),scores=fit.predict(dev);
    const op=selectThreshold(dev,scores,cfg.analysis.development_max_false_alarm_rate);
    frozen.models[name]=fit.audit;frozen.thresholds[name]={...op,threshold:op.threshold===Infinity?'Infinity':op.threshold};
  }
  frozen.development_frozen=frozen.train_errors>=20&&frozen.train_n>frozen.train_errors&&frozen.threshold_errors>=20&&dev.filter(r=>!r.label).length>=100;
  frozen.readiness=frozen.development_frozen?'FROZEN FOR TEST':'INSUFFICIENT DEVELOPMENT EVENTS; amend before any final test calls';
  // Write-once prevents post-test refitting into the same model artifact.
  await import('node:fs/promises').then(m=>m.mkdir(prefix,{recursive:true}));
  await writeFile(`${prefix}/development-models.json`,JSON.stringify(frozen,null,2)+'\n',{flag:'wx'});
  console.log(frozen.readiness);
} else {
  const fit=await readJSON(`${prefix}/development-models.json`);
  if(!synthetic){const binding=await testAuthorization({registrationPath:a.registration??'config/public-registration.json',freezePath:a.freeze??'config/study-freeze.json',fitPath:`${prefix}/development-models.json`,configHash,manifestHash,codeHash:currentCode});
    if(finalBindings.some(b=>JSON.stringify(b)!==JSON.stringify(binding)))throw new Error('Final run authorization or development fit changed');}
  if(fit.code_sha256!==currentCode||fit.synthetic!==synthetic||fit.config_sha256!==configHash||fit.manifest_sha256!==manifestHash||!fit.development_frozen)throw new Error('Frozen development artifact mismatch/not ready');
  if(data.some(r=>fit.training_groups.includes(r.group)))throw new Error('Held-out template leakage');
  for(const r of eligible)r.scores={};
  for(const name of Object.keys(STUDY_SPECS))predictFrozen(fit.models[name],eligible).forEach((p,i)=>eligible[i].scores[name]=p);
  const results={synthetic,config_sha256:configHash,manifest_sha256:manifestHash,code_sha256:currentCode,run_inputs:runIDs,models_sha256:sha256(await readFile(`${prefix}/development-models.json`)),
    primary_estimand:'AP(C)-AP(F) on eligible primary answers in held-out GSM8K template groups, conditional on frozen development fit',splits:{}};
  for(const split of ['test','transfer']) {
    const all=data.filter(r=>r.split===split),rows=eligible.filter(r=>r.split===split);
    if(!all.length)continue;
    const errors=rows.filter(r=>r.label).length,errorClusters=new Set(rows.filter(r=>r.label).map(r=>r.group)).size;
    const enough=errors>=cfg.analysis.minimum_test_errors_for_inference&&errorClusters>=cfg.analysis.minimum_error_clusters_for_inference;
    const s={attempted:all.length,evaluable:rows.length,errors,operational_failure_rate:1-rows.length/all.length,error_clusters:errorClusters,error_prevalence:rows.length?errors/rows.length:null,
      inference_status:split==='transfer'?'EXPLORATORY TRANSFER ONLY':enough?'conditional inference eligible':'DESCRIPTIVE ONLY: rare errors or too few error clusters',metrics:{},operating:{},comparisons:{},subgroups:{}};
    s.costs=Object.fromEntries(Object.keys(STUDY_SPECS).map(name=>[name,Object.fromEntries(Object.keys(all[0].costs[name]).map(k=>[k,all.reduce((sum,r)=>sum+r.costs[name][k],0)]))]));
    s.operational_intervals=clusterIntervals(all,sample=>({unavailable_rate:sample.filter(r=>!r.evaluable).length/sample.length,
      end_to_end_failure_rate:sample.filter(r=>r.taxonomy!=='correct').length/sample.length}),{iterations:cfg.analysis.bootstrap_iterations,seed:`${cfg.seed}:${split}:operational`});
    for(const name of Object.keys(STUDY_SPECS)) {
      s.metrics[name]=metrics(rows.map(r=>r.label),rows.map(r=>r.scores[name]));
      s.metrics[name].calibration_bins=rows.length?calibration(rows.map(r=>r.label),rows.map(r=>r.scores[name]),5).bins:[];
      const threshold=fit.thresholds[name].threshold==='Infinity'?Infinity:fit.thresholds[name].threshold;
      s.operating[name]=operatingPoint(rows,rows.map(r=>r.scores[name]),threshold);
      s.operating[name].intervals=clusterIntervals(rows,sample=>{
        const op=operatingPoint(sample,sample.map(r=>r.scores[name]),threshold);
        return {recall:op.recall,fpr:op.fpr,precision:op.precision,flag_rate:op.flagged/op.n};
      },{iterations:cfg.analysis.bootstrap_iterations,seed:`${cfg.seed}:${split}:${name}:operating`});
    }
    for(const [candidate,baseline] of cfg.analysis.confirmatory_contrasts) {
      const boot=clusterBootstrap(rows,candidate,baseline,{iterations:cfg.analysis.bootstrap_iterations,alpha:cfg.analysis.family_alpha/cfg.analysis.confirmatory_contrasts.length,seed:`${cfg.seed}:${split}:${candidate}:${baseline}`});
      s.comparisons[`${candidate}-${baseline}`]={...boot,claim:split==='transfer'?'exploratory transfer; no confirmatory claim':!synthetic&&enough&&!boot.degenerate&&boot.valid/cfg.analysis.bootstrap_iterations>=0.95&&boot.ci[0]>0?'positive simultaneous lower bound':'no confirmatory improvement established'};
      s.comparisons[`${candidate}-${baseline}`].marginal_95=clusterBootstrap(rows,candidate,baseline,{iterations:cfg.analysis.bootstrap_iterations,seed:`${cfg.seed}:${split}:${candidate}:${baseline}`}).ci;
    }
    s.exploratory_comparisons={};
    for(const [candidate,baseline] of [['C','A'],['B','A'],['B','C']]){
      const boot=clusterBootstrap(rows,candidate,baseline,{iterations:cfg.analysis.bootstrap_iterations,seed:`${cfg.seed}:${split}:exploratory:${candidate}:${baseline}`});
      s.exploratory_comparisons[`${candidate}-${baseline}`]={...boot,claim:'exploratory only; no confirmatory inference'};
    }
    const groups={high_agreement:rows.filter(r=>r.valid4===1&&r.consistency4>=0.75),
      complete_auxiliary:rows.filter(r=>r.valid7===1&&r.B_valid===1&&r.C_valid===1&&r.D_valid===1&&r.F_valid===1),
      ...Object.fromEntries(cfg.models.map(m=>[m.id,rows.filter(r=>r.model===m.id)]))};
    for(const [key,subset] of Object.entries(groups))s.subgroups[key]={n:subset.length,errors:subset.filter(r=>r.label).length,
      metrics:new Set(subset.map(r=>r.label)).size<2?null:Object.fromEntries(Object.keys(STUDY_SPECS).map(name=>[name,metrics(subset.map(r=>r.label),subset.map(r=>r.scores[name]))]))};
    results.splits[split]=s;
  }
  await writeJSON(`${prefix}/study-analysis.json`,results);
  await writeJSONL(`${prefix}/study-predictions.jsonl`,eligible);
  console.log(`Saved ${prefix}/study-analysis.json`);
}
