/** Read-only empirical readiness report.  Never asserts scientific authenticity from labels alone. */
import { readFile, access } from 'node:fs/promises';
import { readJSON, readJSONL, sha256, args } from '../src/io.mjs';
import { validateCalibration,collectExposures } from '../src/integrity.mjs';
import { codeDigest } from '../src/runner.mjs';

const cli = args();
const checks = [];
function add(id, ok, detail, blocking=true) {
  checks.push({ id, status:ok?'PASS':'PENDING', blocking, detail });
}
const exists = async path => { try { await access(path); return true; } catch { return false; } };
const lock = await readJSON('config/pilot-inputs.lock.json');
let verified = 0;
for (const [file, digest] of Object.entries(lock.files)) {
  if (!await exists(file) || sha256(await readFile(file)) !== digest) throw new Error(`Historical pilot integrity failure: ${file}`);
  verified++;
}
add('historical_inputs',true,`${verified} saved pilot/raw input file hashes match`,false);
const pilot = await readJSON('derived/pilot-analysis.json');
const counts = pilot.counts;
if (counts.saved_calls !== 400 || counts.evaluable !== 31 || counts.gold_disagreements !== 1 ||
    counts.gold_dispute_exclusion.gold_disagreements !== 0) {
  throw new Error('Conservative pilot summary has changed; reproduce and independently audit before continuing');
}
add('pilot_corrected',true,'400 saved calls; 31 conservatively evaluable; 1 disputed gold disagreement; 0 after excluding disputed target',false);
const approvals = await readJSON('review/human-approval.json');
const actualReview = approvals.status === 'APPROVED' && new Set(approvals.reviewer_ids??[]).size>=2 &&
  (approvals.evidence_paths?.length??0)>=2 && approvals.semantic_groups_validated === true && approvals.exposure_families_validated === true &&
  Boolean(approvals.source_verification) && Boolean(approvals.approved_target_manifest_sha256);
add('independent_review',actualReview,'Requires two independent humans, gold/source/semantic validation, near-miss route review and written justifications, reviewer evidence and final target hash');
const configDigest = sha256(await readFile('config/study.json'));
const codeHash=await codeDigest(),exposure=await collectExposures();
validateCalibration(await readJSONL('review/calibration-candidates.jsonl'),await readJSON('config/study.json'));
add('calibration_bank_unique',true,'2,700 distinct unreviewed forms; selection/validation exact-text overlap excluded',false);
let calibrationOk = false;
if (await exists('derived/probe-calibration.json')) {
  const c=await readJSON('derived/probe-calibration.json');
  calibrationOk=c.synthetic===false && c.config_sha256===configDigest && c.code_sha256===codeHash && Object.keys(c.groups??{}).length>0;
}
add('calibration',calibrationOk,'Real C/D/F calibration with matching configuration, measured groups, separate selection/validation forms, and reviewed near-miss controls required');
let manifestOk = false;
if (await exists('review/final-targets.jsonl') && await exists('config/study-freeze.json')) {
  const manifestBytes=await readFile('review/final-targets.jsonl');
  const f=await readJSON('config/study-freeze.json');
  manifestOk=f.manifest_sha256===sha256(manifestBytes) && f.config_sha256===configDigest && f.code_sha256===codeHash && f.exposure_sha256===exposure.digest &&
    f.approval_sha256===sha256(await readFile('review/human-approval.json')) && actualReview;
}
add('final_manifest',manifestOk,'Hash-bound human-approved final manifest, matching local code/config and approval freeze required');
add('public_preregistration',false,'No public registry record or Stage-1 in-principle acceptance verified; local hashes are not registration');
let developmentOk=false;
if(await exists('derived/development-models.json')) {
  const f=await readJSON('derived/development-models.json');
  developmentOk=f.synthetic===false && f.development_frozen===true && f.config_sha256===configDigest && manifestOk;
}
add('development_fit',developmentOk,'Real frozen development-only predictors and threshold meeting event counts required');
let confirmatoryOk=false;
if(await exists('derived/study-analysis.json')) {
  const f=await readJSON('derived/study-analysis.json');
  confirmatoryOk=f.synthetic===false && f.config_sha256===configDigest &&
    Boolean(f.splits?.test?.metrics?.C && f.splits?.test?.metrics?.F && f.splits?.test?.comparisons?.['C-F'] && f.splits?.test?.comparisons?.['C-D'] && f.splits?.test?.comparisons?.['C-E']) && developmentOk;
}
add('confirmatory_results',confirmatoryOk,'Real complete held-out model responses and analysis required, not simulation/fixture outputs');
const blocking = checks.filter(c=>c.blocking && c.status!=='PASS');
const result={as_of:'2026-10-21',protocol: (await readJSON('config/study.json')).protocol_version,
  overall:blocking.length?'NOT READY FOR CONFIRMATORY FULL-PAPER CLAIMS':'REQUIRES MANUAL SCIENTIFIC AUDIT',
  blocking_count:blocking.length,checks,
  caution:'File existence is only a preliminary check; an actual final audit must inspect content, provenance, model identity, approval records and registry record.'};
console.log(JSON.stringify(result,null,2));
if (cli.strict && blocking.length) process.exitCode=2;
