import { args,readJSON,readJSONL,writeJSON,sha256 } from '../src/io.mjs';
import { readFile } from 'node:fs/promises';
import { classify } from '../src/outcomes.mjs';
import { codeDigest } from '../src/runner.mjs';
import { makeCalibrationJobs } from '../src/study.mjs';
import { validateCalibration,assertCompleteJobs,assertRunProvenance } from '../src/integrity.mjs';
const a=args(),run=a.run;
if(!run)throw new Error('--run is required');
const manifest=await readJSON(`${run}/manifest.json`),events=await readJSONL(`${run}/events.jsonl`);
if(manifest.mode!=='live'||manifest.jobs.some(j=>j.split!=='probe_calibration'))throw new Error('Calibration requires real development-only probe observations');
const configPath=a.config??'config/study.json',config=await readJSON(configPath);
const input=a.manifest??'review/calibration-candidates.jsonl';
const probes=await readJSONL(input);validateCalibration(probes,config);
assertRunProvenance(manifest,events,config,await codeDigest());
assertCompleteJobs(manifest.jobs,makeCalibrationJobs(probes,config.models));
const groups={};
for(const job of manifest.jobs) {
  const done=events.find(e=>e.job_id===job.id&&e.event==='attempt_finished'&&e.terminal);
  if(!done)throw new Error('Incomplete calibration run');
  if(done.synthetic)throw new Error('Synthetic calibration prohibited');
  const o=classify(done.response,job.gold_answer);
  const key=`${job.calibration_role}:${job.calibration_key}:${job.model}`;
  groups[key]??={n:0,valid:0,correct:0,lengths:[]};
  const g=groups[key];g.n++;g.valid+=Number(o.evaluable);g.correct+=Number(o.evaluable&&o.label===0);g.lengths.push(job.prompt.length);
}
const wilson=(k,n)=>{if(!n)return [null,null];const z=1.96,p=k/n,den=1+z*z/n,c=(p+z*z/(2*n))/den,h=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/den;return [c-h,c+h];};
for(const g of Object.values(groups)) {g.pass_rate=g.valid?g.correct/g.valid:null;g.wilson_95=wilson(g.correct,g.valid);g.failure_rate=1-g.valid/g.n;}
await writeJSON(a.out??'derived/probe-calibration.json',{status:'MEASURED DEVELOPMENT PROBE RESPONSES',synthetic:false,run_identity:manifest.identity,
  run_path:run,calibration_manifest_path:input,manifest_sha256:sha256(await readFile(input)),code_sha256:await codeDigest(),events_sha256:sha256(await readFile(`${run}/events.jsonl`)),config_sha256:sha256(await readFile(configPath)),groups});
console.log('Calibration saved; matching feasibility still has to pass.');
