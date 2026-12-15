/** Pre-test arithmetic feasibility. Never assigns people or authenticates reviews. */
import { readJSON,readJSONL,writeJSON } from '../src/io.mjs';
import { collectExposures,exposureReason } from '../src/integrity.mjs';
const cfg=await readJSON('config/study.json');
const rows=await readJSONL('review/target-candidates.jsonl');
const exposure=await collectExposures();
const unexposed=rows.filter(t=>!exposureReason(t,exposure));
const remaining=Object.fromEntries([...new Set(rows.map(r=>r.source))].map(s=>[s,unexposed.filter(r=>r.source===s).length]));
const counts=Object.fromEntries([...new Set(rows.map(r=>r.source))].map(source=>[source,rows.filter(r=>r.source===source).length]));
const gsmNeeds=cfg.planned_targets.development_fit+cfg.planned_targets.development_threshold+cfg.planned_targets.test;
const transferNeeds=cfg.planned_targets.transfer;
const acceptance=[.30,.40,.50,.60,.70,.80,.90,1];
const result={kind:'CANDIDATE POOL AND SCENARIO AUDIT; NO HUMAN REVIEW COMPLETED',protocol:cfg.protocol_version,candidates:counts,
 targets:cfg.planned_targets,exact_unexposed_candidates:remaining,excluded_exposed_candidates:rows.filter(t=>exposureReason(t,exposure)).map(t=>t.id),
 gsm_required_fraction_after_known_exposures:gsmNeeds/remaining.GSM8K,exposure_sha256:exposure.digest, gsm_required:gsmNeeds, gsm_required_fraction:gsmNeeds/counts.GSM8K,
 previous_gsm_required:200+100+960,previous_gsm_required_fraction:(200+100+960)/counts.GSM8K,
 transfer_required_fraction:transferNeeds/counts.SVAMP,
 acceptance_scenarios:acceptance.map(f=>({fraction:f,gsm_eligible_if_no_group_duplicates:Math.floor(counts.GSM8K*f),gsm_shortfall:Math.max(0,gsmNeeds-Math.floor(counts.GSM8K*f)),
   available_test_after_fixed_development:Math.max(0,Math.floor(counts.GSM8K*f)-cfg.planned_targets.development_fit-cfg.planned_targets.development_threshold)})),
 maximum_allowed_rejection_count_if_grouping_perfect:counts.GSM8K-gsmNeeds,
 readiness:'UNKNOWN: semantic-family de-duplication, exact probes, near-miss reviewer agreement and cross-model calibration can only lower usable counts',
 alert:'Even a reduced cohort is not proven feasible and has weaker error-event precision. Do not start test phase until quotas are met without reshuffling on test responses.',
 not_empirical_power:true};
await writeJSON('derived/cohort-feasibility.json',result);
console.log(JSON.stringify(result,null,2));
