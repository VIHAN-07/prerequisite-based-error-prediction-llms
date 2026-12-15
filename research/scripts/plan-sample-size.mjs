import { writeFile } from 'node:fs/promises';
import { rng,writeJSON } from '../src/io.mjs';
import { prAuc } from '../src/metrics.mjs';
import { mean,quantile } from '../src/statistics.mjs';
const cfg=JSON.parse((await (await import('node:fs/promises')).readFile('config/study.json')).toString());
const finalTargets=cfg.planned_targets.test;
const random=rng('planning-revision-3-CF-not-measured'),M=75;
const normal=()=>Math.sqrt(-2*Math.log(Math.max(1e-12,random())))*Math.cos(2*Math.PI*random());
const rows=[];
for(const targets of [...new Set([240,finalTargets,960])].sort((a,b)=>a-b))for(const prevalence of [0.05,0.10,0.20])for(const rho of [0,0.3,0.6]) {
  const instances=cfg.models.length*targets,designEffect=1+3*rho,effectiveErrors=instances*prevalence/designEffect;
  rows.push({targets,instances,prevalence,cluster_size:4,rho,design_effect:designEffect,
    expected_errors:instances*prevalence,effective_errors_approx:effectiveErrors,
    worst_case_recall_half_width_95:1.96*Math.sqrt(0.25/effectiveErrors),
    targets_for_recall_half_width_010:Math.ceil((1.96**2*0.25/0.1**2)*designEffect/prevalence/2),
    targets_for_recall_half_width_005:Math.ceil((1.96**2*0.25/0.05**2)*designEffect/prevalence/2)});
}
const simulations=[];
for(const prevalence of [0.05,0.1,0.2])for(const signal of [0,0.25,0.5]) {
  const deltas=[],baseAP=[],candidateAP=[];
  for(let rep=0;rep<M;rep++) {
    const labels=[],base=[],candidate=[];
    for(let cluster=0;cluster<finalTargets/2;cluster++) {
      const shared=random()<0.3,clusterLabel=Number(random()<prevalence),noise=normal();
      for(let j=0;j<4;j++) {
        const y=shared?clusterLabel:Number(random()<prevalence);
        const z=Math.sqrt(0.3)*noise+Math.sqrt(0.7)*normal();
        labels.push(y);base.push(y+z);candidate.push((1+signal)*y+z);
      }
    }
    const b=prAuc(labels,base),c=prAuc(labels,candidate);
    if(b!==null&&c!==null) {baseAP.push(b);candidateAP.push(c);deltas.push(c-b);}
  }
  simulations.push({instances:2*finalTargets,prevalence,label_icc:0.3,score_noise_icc:0.3,added_signal:signal,M,
    mean_baseline_ap:mean(baseAP),mean_candidate_ap:mean(candidateAP),mean_delta:mean(deltas),
    sampling_interval_delta_95:[quantile(deltas,0.025),quantile(deltas,0.975)],
    sd_delta:Math.sqrt(mean(deltas.map(x=>(x-mean(deltas))**2))),
    caveat:'Synthetic fixed-score sensitivity; shared noise deliberately makes scores strongly paired. Not power of the trained detector, not confidence intervals for observed data.'});
}
await writeJSON('derived/sample-size.json',{synthetic:true,seed:'planning-revision-3-CF-not-measured',precision_scenarios:rows,fixed_score_scenarios:simulations,
  decision:`CONDITIONAL final ${finalTargets} targets × ${cfg.models.length} models = ${finalTargets*cfg.models.length} instances; prior 960-target plan was unreviewably close to the GSM8K pool ceiling. Precision depends on unobserved event prevalence and ICC. No AP power claim.`});
await writeFile('docs/SAMPLE_SIZE.md',`# Sample size and precision\n\nThe old 2,400-instance choice and power claims are not retained as established. The repaired pilot has no reliable error-prevalence estimate. Planning spans 5%, 10%, 20% mathematical error prevalence; within-template response dependence rho 0, .3, .6; and up to 2 targets × 2 fixed models per template (cluster size 4).\n\nFor recall among errors, a conservative binomial planning approximation uses effective errors = N × prevalence / [1 + 3 rho] and half-width = 1.96 sqrt(.25/effective errors). This is an approximation, not a clustered coverage guarantee. For N=${finalTargets*cfg.models.length}, prevalence=.10, and rho=.30, approximately ${(finalTargets*cfg.models.length*.10/1.9).toFixed(0)} effective errors yield about ±${(1.96*Math.sqrt(.25/(finalTargets*cfg.models.length*.10/1.9))).toFixed(3)} recall precision. This is a hypothetical binomial heuristic, not AP power or proof of sufficient semantic clusters.\n\nConditional pre-registration amendment: **200 development-fit + 100 development-threshold + ${finalTargets} final GSM8K targets**, each on two fixed models. Separate **200 SVAMP transfer targets** receive the frozen detector without tuning. Final templates are disjoint from development and the prior 80-item pilot pool. Human semantic grouping is pending; the revised target is conditional on enough eligible, reviewed groups. If not feasible, amend before any final target inference rather than splitting families to force the count.\n\n**Revision-3 caveat: these simulated scores were not calibrated to new C-F contrast; no measured C-F effect or validated power.** The operationally small gain of interest is +.03 AP, but no equivalence boundary or guaranteed AP power is asserted. The accompanying synthetic simulation examines score-signal increments 0, .25, .50; realized AP differences and sampling variability are reported in derived/sample-size.json. It uses 75 repetitions at N=${finalTargets*cfg.models.length}, label ICC .3, score ICC .3, and strongly paired scores. It excludes training/calibration uncertainty and is deliberately not an achieved-power certificate. A null constructed with identical scorers necessarily gives degenerate differences and does not validate a significance test.\n\nBefore test execution, development must supply at least 20 errors in each of fit and threshold cohorts, at least 100 correct threshold answers, feasible calibration matches, and acceptable completion rates. If these fail, stop and amend recruitment/difficulty/caps using development only; do not inspect test errors. Do not keep sampling final data until significance. In final data, fewer than 30 errors or 20 error-bearing template groups means descriptive-only reporting. A zero-error cohort has undefined discrimination.\n\nAll scenario calculations: node scripts/plan-sample-size.mjs. No model API calls or empirical outputs are generated by this script.\n`);
console.log('Saved precision scenarios and explicitly synthetic fixed-score simulations.');
