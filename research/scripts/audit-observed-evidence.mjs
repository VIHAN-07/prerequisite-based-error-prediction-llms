/** Uses only saved provenance-checked response data; no new LLM calls. */
import { readJSON, writeJSON } from '../src/io.mjs';
const p=await readJSON('derived/pilot-analysis.json');
const n=p.counts.evaluable,x=p.counts.gold_disagreements;
if(n!==31||x!==1||p.counts.gold_dispute_exclusion.evaluable!==30||p.counts.gold_dispute_exclusion.gold_disagreements!==0)throw new Error('Pilot evidence unexpected; manually re-audit provenance');
// For x=0 upper CP endpoint is 1-(alpha/2)^(1/n).
// For x=1 CP lower endpoint solves P(X>=1)=alpha/2; upper solves P(X<=1)=alpha/2.
const alpha=.05;
const upperForOne=(n)=>{
  let lo=0,hi=1;for(let j=0;j<150;j++){const mid=(lo+hi)/2;const cdf=(1-mid)**n+n*mid*(1-mid)**(n-1);if(cdf>alpha/2)lo=mid;else hi=mid;}return (lo+hi)/2;
};
const initial={n:31,gold_disagreements:1,rate:1/31,clopper_pearson_95:[1-(1-alpha/2)**(1/31),upperForOne(31)]};
const conservative={n:30,gold_disagreements:0,rate:0,clopper_pearson_95:[0,1-(alpha/2)**(1/30)]};
const result={kind:'SAVED HISTORICAL PILOT EXPLORATORY',new_external_model_calls:0,origin:'reproduce-pilot saved provider traces with eight SHA256 locked source files',saved_provider_calls:400,model_target_instances:40,
  operationally_unavailable_first_answers:9,initial,excluding_disputed:{...conservative,exclusion:'both responses from ambiguous pilot-gsm8k-0007'},
  inferences_not_supported:['C vs F (no near-miss historical arm)','independent human answer adjudication','confirmatory error prediction utility','population prevalence','causal mathematical competence','80% power or precision for AP difference'],
  uncertainty_note:'Exact Clopper-Pearson intervals require independent Bernoulli trials for population coverage; the convenience target sample and paired model responses violate that assumption. These intervals are descriptive mathematical sensitivity calculations, not population uncertainty bounds.',
  source_integrity:'Verify with npm run pilot:reproduce and npm run audit:readiness; saved request IDs are not authenticated by a third party.'};
await writeJSON('derived/observed-pilot-statistics.json',result);
console.log(JSON.stringify(result,null,2));
