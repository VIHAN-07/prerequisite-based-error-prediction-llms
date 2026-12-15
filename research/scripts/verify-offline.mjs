/** One-command local reproduction. Expected pending research gates remain pending. */
import { spawnSync } from 'node:child_process';
import { writeJSON } from '../src/io.mjs';
import { mkdir,writeFile } from 'node:fs/promises';
import { codeDigest } from '../src/runner.mjs';
const smokeDirectory=`runs/verification-smoke-${(await codeDigest()).slice(0,12)}`;
const commands=[
  ['test',['--test','test/evidence-audit.test.mjs','test/research.test.mjs','test/integrity.test.mjs','test/feasibility.test.mjs']],
  ['pipeline',['scripts/verify-pipeline.mjs']],
  ['pilot',['scripts/reproduce-pilot.mjs']],
  ['observed',['scripts/audit-observed-evidence.mjs']],
  ['archive',['scripts/audit-archive.mjs']],
  ['feasibility',['scripts/audit-cohort-feasibility.mjs']],
  ['budget',['scripts/plan-budget.mjs']],
  ['sample-size',['scripts/plan-sample-size.mjs']],
  ['smoke-dry',['scripts/run-study.mjs','--mode','dry-run','--phase','smoke','--out',smokeDirectory]],
  ['feasibility-dry',['exploratory/feasibility.mjs','--mode','dry-run','--out',`runs/exploratory-feasibility-dry-${(await codeDigest()).slice(0,12)}`]],
  ['readiness',['scripts/audit-readiness.mjs','--strict']],
];
await mkdir('derived/verification-logs',{recursive:true});
const checks=[];
for(const [name,args] of commands) {
  const started=Date.now(),r=spawnSync(process.execPath,args,{encoding:'utf8'});
  await writeFile(`derived/verification-logs/${name}.log`,(r.stdout??'')+(r.stderr??''));
  const expectedPending=name==='readiness'&&r.status===2;
  const row={name,command:[process.execPath,...args],exit_code:r.status,status:expectedPending?'EXPECTED_RESEARCH_BLOCK':r.status===0?'PASS':'FAIL',seconds:(Date.now()-started)/1000};
  checks.push(row);console.log(`${row.name}: ${row.status}`);
}
const report={as_of:new Date().toISOString().slice(0,10),external_inference_calls:0,checks,
  software_passed:checks.every(c=>c.status!=='FAIL'),scientific_readiness:'PENDING independent review, calibration and confirmatory outcomes'};
await writeJSON('derived/offline-verification.json',report);
if(!report.software_passed)process.exitCode=1;
