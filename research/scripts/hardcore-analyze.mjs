/** Frozen prospective exploratory arithmetic-step diagnostic analysis: no selection on outcomes. */
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {gradeEvent,ap,same} from './v2-cf-score-lib.mjs';
const f={};for(let i=2;i<process.argv.length;i++)if(process.argv[i].startsWith('--')){const k=process.argv[i].slice(2);f[k]=process.argv[++i];}
const run=resolve(f.run??'runs/hardcore-development-CHOOSE-MODEL'),out=resolve(f.out??run+'/analysis'),sha=s=>createHash('sha256').update(s).digest('hex');
const [raw,manifestText,keyText,runText,eventText]=await Promise.all([readFile('hardcore/questions.jsonl','utf8'),readFile('hardcore/manifest.json','utf8'),readFile('hardcore/private_keys.json','utf8'),readFile(run+'/manifest.json','utf8'),readFile(run+'/responses.jsonl','utf8')]);
const bank=JSON.parse(manifestText),keys=JSON.parse(keyText),m=JSON.parse(runText),qs=raw.trim().split(/\r?\n/).map(JSON.parse),events=eventText.trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
if(sha(raw)!==bank.question_sha256||sha(keyText)!==bank.keys_sha256||m.questions_sha256!==bank.question_sha256)throw Error('Bank or key SHA mismatch');
const targets=keys.target_map.filter(k=>k.phase===m.phase),km=new Map(keys.records.filter(k=>k.phase===m.phase).map(k=>[k.id,k]));
if(targets.length!==(m.phase==='development'?24:96)||km.size!==targets.length*10)throw Error('Wrong phase counts');
const qmap=new Map(qs.map(q=>[q.id,q]));for(const k of km.values())if(k.question_sha256!==sha(qmap.get(k.id)?.question??''))throw Error('Key/question hash conflict '+k.id);
const terminal=events.filter(e=>['finished','failed'].includes(e.status)),em=new Map(terminal.map(e=>[e.id,e]));
if(terminal.length!==em.size||[...em.keys()].some(k=>!km.has(k)))throw Error('Duplicate, unknown, or cross-phase response IDs');
const outrows=[],grades=[];
for(const t of targets){
 const id=t.source_id;
 const get=x=>{const k=km.get(x);if(!k)throw Error('No key '+x);const g=gradeEvent(em.get(x),k.gold);grades.push({id:x,source_id:id,phase:m.phase,arm:k.arm??null,kind:k.kind,role:k.sample??null,status:g.status,model_value:g.value,gold:k.gold});return g;};
 const main=get(id+'__primary'),samples=['sample1','sample2','sample3'].map(s=>get(id+'__'+s));
 const c=[1,2,3].map(i=>get(id+'__C'+i)),n=[1,2,3].map(i=>get(id+'__F'+i));
 const valid=g=>['CORRECT','INCORRECT'].includes(g.status);
 const count=x=>x.filter(g=>g.status==='CORRECT').length;
 const cs=c.every(valid),fs=n.every(valid),targetValid=valid(main),sampleValid=samples.every(valid);
 const riskC=cs?1-count(c)/3:null,riskF=fs?1-count(n)/3:null;
 // Self-consistency risk: fraction of 3 fresh samples disagreeing with the primary answer.
 const modal=sampleValid?1-Math.max(...samples.reduce((groups,g)=>{let d=groups.find(z=>same(z.v,g.value));if(d)d.n++;else groups.push({v:g.value,n:1});return groups;},[]).map(g=>g.n))/3:null;
 const dis=sampleValid&&targetValid?1-samples.filter(g=>same(g.value,main.value)).length/3:null;
 const entropy=sampleValid?(()=>{const bins=[];for(const g of samples){const z=bins.find(x=>same(x.v,g.value));if(z)z.n++;else bins.push({v:g.value,n:1});}return -bins.reduce((s,x)=>s+(x.n/3)*Math.log2(x.n/3),0)/Math.log2(3);})():null;
 outrows.push({source_id:id,phase:m.phase,steps:t.steps??null,target_gold:km.get(id+'__primary').gold,target_status:main.status,target_error:targetValid?Number(main.status==='INCORRECT'):null,
  C_right:count(c),F_right:count(n),C_valid:cs,F_valid:fs,risk_C:riskC,risk_F:riskF,self_consistency_risk:dis,sampled_modal_disagreement:modal,answer_entropy_risk:entropy,
  complete_for_primary:targetValid&&cs&&fs,complete_for_baselines:targetValid&&cs&&fs&&sampleValid});
}
const primary=outrows.filter(x=>x.complete_for_primary),common=outrows.filter(x=>x.complete_for_baselines);
const getScores=(rs,k)=>rs.map(r=>r[k]),getY=rs=>rs.map(r=>r.target_error);
const eventsError=primary.filter(r=>r.target_error===1).length;
function auroc(scores,y){if(scores.length!==y.length||!scores.length||new Set(y).size!==2||new Set(scores.map(s=>s.toFixed(9))).size===1)return null;let hits=0,total=0;for(let i=0;i<y.length;i++)for(let j=0;j<y.length;j++)if(y[i]===1&&y[j]===0){hits+=scores[i]>scores[j]?1:Math.abs(scores[i]-scores[j])<1e-10?.5:0;total++;}return hits/total;}
function metric(rows,field){const a=getScores(rows,field),y=getY(rows);return {ap:ap(a,y),auroc:auroc(a,y)};}
const a=metric(primary,'risk_C'),b=metric(primary,'risk_F'),s=metric(common,'self_consistency_risk'),e=metric(common,'answer_entropy_risk');
const delta=a.ap!==null&&b.ap!==null?a.ap-b.ap:null;
// Cluster bootstrap resamples questions, not repeated responses. Pre-specified seed, no tuning.
let seed=20261030;const rand=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
let boot=[],permutation=[];
if(primary.length>=20&&eventsError>=10&&primary.length-eventsError>=10&&delta!==null){
 for(let j=0;j<5000;j++){
  const sample=Array.from({length:primary.length},()=>primary[Math.floor(rand()*primary.length)]),ys=getY(sample),x=ap(getScores(sample,'risk_C'),ys),z=ap(getScores(sample,'risk_F'),ys);
  if(x!==null&&z!==null)boot.push(x-z);
 }
 for(let j=0;j<5000;j++){
  const rs=primary.map(r=>rand()<0.5?{...r,risk_C:r.risk_F,risk_F:r.risk_C}:r),ys=getY(rs),x=ap(getScores(rs,'risk_C'),ys),z=ap(getScores(rs,'risk_F'),ys);
  if(x!==null&&z!==null)permutation.push(x-z);
 }
}
boot.sort((a,b)=>a-b);
const ci=boot.length>=100?[boot[Math.floor(boot.length*.025)],boot[Math.floor(boot.length*.975)]]:null;
const p=permutation.length>=100?(1+permutation.filter(x=>Math.abs(x)>=Math.abs(delta)-1e-12).length)/(permutation.length+1):null;
const summary={status:'PROSPECTIVE_EXPLORATORY_NOT_CONFIRMATORY',phase:m.phase,model:m.model,
 bank_question_sha256:bank.question_sha256,planned_targets:targets.length,planned_requests:targets.length*10,terminal_responses:terminal.length,failed_requests:terminal.filter(x=>x.status==='failed').length,
 primary_evaluable:primary.length,baseline_evaluable:common.length,target_errors:eventsError,target_nonerrors:primary.length-eventsError,error_prevalence:primary.length?eventsError/primary.length:null,
 prerequisite_reference_arithmetic:{C_ap:a.ap,F_ap:b.ap,delta_AP_C_minus_F:delta,C_auroc:a.auroc,F_auroc:b.auroc,paired_cluster_bootstrap_95:ci,bootstrap_valid:boot.length,paired_label_swap_permutation_p_exploratory:p},
 baselines:{primary_sample_agreement:s,sampled_entropy:e},probe_correct:{C:grades.filter(x=>x.arm==='C'&&x.status==='CORRECT').length,F:grades.filter(x=>x.arm==='F'&&x.status==='CORRECT').length},
 probe_usable:{C:grades.filter(x=>x.arm==='C'&&['CORRECT','INCORRECT'].includes(x.status)).length,F:grades.filter(x=>x.arm==='F'&&['CORRECT','INCORRECT'].includes(x.status)).length},
 possible_ceiling:grades.filter(x=>x.arm==='C'&&['CORRECT','INCORRECT'].includes(x.status)).every(x=>x.status==='CORRECT'),
 cautions:['F is a counterfactual arithmetic calculation with changed operands, not a validated truly unnecessary mathematical skill; this C/F contrast does NOT by itself test the original skill-level hypothesis.',
 'Reference-step C belongs to a benchmark reference solution, but alternative correct solution routes may not use it.',
 'Public benchmark data may have been in model training; exact same model question exposures previously screened, but pretraining cannot be ruled out.',
 'Probe validity and difficulty have not received signed independent human verification.',
 'Comparing query costs of 3 C, 3 F and 3 sample baseline responses does not equate token costs.',
 'If fewer than 10 mathematical errors, inferential bootstrap/permutation suppressed as underpowered.',
 'Every model response labeled INCORRECT remains subject to item-level human validity review.',
 'Do not cherry-pick a favorable result or claim the original hypothesis is proved.']};
await mkdir(out,{recursive:true});
const fields=Object.keys(outrows[0]??{});const cell=x=>'"'+String(x??'').replaceAll('"','""')+'"';
await writeFile(out+'/per-target.csv',[fields.join(','),...outrows.map(r=>fields.map(k=>cell(r[k])).join(','))].join('\n')+'\n');
await writeFile(out+'/per-response-grading.jsonl',grades.map(x=>JSON.stringify(x)).join('\n')+'\n');
await writeFile(out+'/analysis.json',JSON.stringify(summary,null,2)+'\n');
await writeFile(out+'/REPORT.md',`# Prospective exploratory calculation-step stress analysis\n\n**${m.model} | ${m.phase} | NOT confirmatory.**\n\nTarget questions with valid primary and six probes: ${primary.length}/${targets.length}. Errors: ${eventsError}.\n\nAP: C=${a.ap??'unavailable'}, F=${b.ap??'unavailable'}, delta=${delta??'unavailable'}. Self-consistency=${s.ap??'unavailable'}; sampled answer entropy=${e.ap??'unavailable'}.\n\nBootstrap CI: ${ci?.join(' to ')??'Unavailable/underpowered'}. Exploratory label-swap p: ${p??'Unavailable/underpowered'}.\n\n## Interpretation limits\n${summary.cautions.map(x=>'- '+x).join('\n')}\n`);
console.log(JSON.stringify(summary,null,2));
