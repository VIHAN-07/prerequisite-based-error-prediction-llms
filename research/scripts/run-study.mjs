import {reviewerEvidence,requireSameEvidence,checkCalibration,testAuthorization} from '../src/publication-gates.mjs';
import { args, readJSON, readJSONL, sha256 } from '../src/io.mjs';
import { readFile } from 'node:fs/promises';
import { validateTargets, makeJobs, makeCalibrationJobs } from '../src/study.mjs';
import { executeJobs, codeDigest } from '../src/runner.mjs';
import {providerKind} from '../src/local-provider.mjs';
import { collectExposures,assertUnexposed,assertAllocation,validateCalibration } from '../src/integrity.mjs';
const a=args(),config=await readJSON(a.config ?? 'config/study.json'),mode=a.mode ?? 'dry-run',phase=a.phase ?? 'smoke';
const input=a.manifest ?? (phase==='smoke'?'config/smoke-targets.jsonl':'review/final-targets.jsonl');
const records=await readJSONL(input);
let publicationAuthorization=null;
if(!['smoke','probe_calibration','all','development_fit','development_threshold','test','transfer'].includes(phase))throw new Error('Unknown study phase');
if(phase==='probe_calibration')validateCalibration(records,config);
if(mode==='live' && phase!=='smoke') {
  const approvals=await readJSON(a.approval ?? 'review/human-approval.json');
  const expected=phase==='probe_calibration'?approvals.approved_calibration_manifest_sha256:approvals.approved_target_manifest_sha256;
  if(approvals.status!=='APPROVED'||!expected||expected!==sha256(await readFile(input)) ||
     new Set(approvals.reviewer_ids).size<2 || !approvals.evidence_paths?.length) throw new Error('Human review evidence and manifest approval are pending');
  const reviewerHashes=await reviewerEvidence(approvals);
  if(phase!=='probe_calibration' && (!approvals.semantic_groups_validated || !approvals.exposure_families_validated || !approvals.source_verification)) throw new Error('Source and template validation pending');
  const freeze=await readJSON(a.freeze ?? 'config/study-freeze.json');
  requireSameEvidence(reviewerHashes,freeze.reviewer_evidence_sha256);
  if(freeze.phase!==(phase==='probe_calibration'?'probe_calibration':'targets'))throw new Error('Wrong freeze phase');
  if(phase!=='probe_calibration') {
    assertAllocation(records,config);
    const measured=await checkCalibration(records,config,sha256(await readFile(a.config??'config/study.json')),await codeDigest(),a.calibration??'derived/probe-calibration.json');
    if(JSON.stringify(measured)!==JSON.stringify(freeze.calibration_evidence))throw new Error('Calibration evidence changed after freeze');
    const exposure=await collectExposures();assertUnexposed(records,exposure);
    if(freeze.exposure_sha256!==exposure.digest)throw new Error('Exposure inventory changed after freeze');
  }
  if(freeze.config_sha256!==sha256(await readFile(a.config ?? 'config/study.json')) ||
     freeze.manifest_sha256!==sha256(await readFile(input)) || freeze.code_sha256!==await codeDigest() ||
     freeze.approval_sha256!==sha256(await readFile(a.approval ?? 'review/human-approval.json')))throw new Error('Code/configuration/manifest/approval freeze mismatch');
}
if(phase!=='probe_calibration')validateTargets(records,{live:mode==='live'&&phase!=='smoke'});
if(mode==='live'&&phase==='all')throw new Error('Run phases separately; test execution requires frozen development artifacts');
if(mode==='live'&&['test','transfer'].includes(phase)) {
  const derived=a['derived-dir']??'derived';
  if(!/^derived(?:\/[A-Za-z0-9_-]+)*$/.test(derived))throw new Error('Invalid --derived-dir');
  publicationAuthorization=await testAuthorization({registrationPath:a.registration??'config/public-registration.json',freezePath:a.freeze??'config/study-freeze.json',fitPath:`${derived}/development-models.json`,configHash:sha256(await readFile(a.config??'config/study.json')),manifestHash:sha256(await readFile(input)),codeHash:await codeDigest()});
}
const jobs=phase==='probe_calibration'?makeCalibrationJobs(records,config.models):makeJobs(records,config.models,phase);
console.log(JSON.stringify(await executeJobs(jobs,config,{mode,out:a.out ?? `runs/${mode}-${phase}`,
  publicationAuthorization,authorization:providerKind(config)==='lmstudio'?a['authorize-local']:a['authorize-live'],
  budgetUsd:Number(a['budget-usd']),maxCalls:Number(a['max-calls']),maxMinutes:Number(a['max-minutes'])}),null,2));
