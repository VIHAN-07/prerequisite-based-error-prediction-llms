import {reviewerEvidence,checkCalibration} from '../src/publication-gates.mjs';
import { readFile,writeFile } from 'node:fs/promises';
import { args,readJSON,readJSONL,sha256 } from '../src/io.mjs';
import { validateTargets,TARGET_INSTRUCTION,PROBE_INSTRUCTION } from '../src/study.mjs';
import { codeDigest } from '../src/runner.mjs';
import { collectExposures,assertUnexposed,assertAllocation,validateCalibration } from '../src/integrity.mjs';
const a=args(),path=a.manifest??'review/final-targets.jsonl',phase=a.phase??'targets';
const configPath=a.config??'config/study.json';
const cfg=await readJSON(configPath),rows=await readJSONL(path);
const approvals=await readJSON('review/human-approval.json');
if(approvals.status!=='APPROVED'||new Set(approvals.reviewer_ids).size<2||!approvals.evidence_paths?.length)throw new Error('Human approval pending');
const reviewEvidence=await reviewerEvidence(approvals);
let calibrationEvidence=null;
if(phase==='probe_calibration')validateCalibration(rows,cfg);
const exposure=await collectExposures();
if(phase!=='probe_calibration') {
  if(!approvals.exposure_families_validated || !approvals.semantic_groups_validated || !approvals.source_verification)throw new Error('Actual source/semantic/exposure-family review pending');
  assertAllocation(rows,cfg);assertUnexposed(rows,exposure);
}
const hash=sha256(await readFile(path));
if(hash!==(phase==='probe_calibration'?approvals.approved_calibration_manifest_sha256:approvals.approved_target_manifest_sha256))throw new Error('Review hash mismatch');
if(phase!=='probe_calibration') {
  validateTargets(rows,{live:true});
  calibrationEvidence=await checkCalibration(rows,cfg,sha256(await readFile(configPath)),await codeDigest(),a.calibration??'derived/probe-calibration.json');
  for(const [split,n] of Object.entries(cfg.planned_targets))if(rows.filter(r=>r.split===split).length!==n)throw new Error(`Expected ${n} ${split} targets; amend protocol before changing counts`);
  const groups=new Map();
  rows.forEach(r=>{groups.set(r.template_group,(groups.get(r.template_group)??0)+1);});
  if(Math.max(...groups.values())>2)throw new Error('Planning assumes at most two targets per semantic template; select within clusters without target response labels, or revise precision calculation');
}
await writeFile(a.out??'config/study-freeze.json',JSON.stringify({
  status:'LOCAL FREEZE; NOT PUBLIC PREREGISTRATION',phase,manifest_path:path,manifest_sha256:hash,
  config_sha256:sha256(await readFile(configPath)),code_sha256:await codeDigest(),
  prompt_hashes:{target:sha256(TARGET_INSTRUCTION),probe:sha256(PROBE_INSTRUCTION)},
  reviewer_evidence_sha256:reviewEvidence,calibration_evidence:calibrationEvidence,approval_sha256:sha256(await readFile('review/human-approval.json')),seed:cfg.seed,exposure_sha256:exposure.digest,
},null,2)+'\n',{flag:'wx'});
console.log('Local freeze saved; no live experiment or public registration performed.');
