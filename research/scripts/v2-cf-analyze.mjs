/** Actual 12-target V2 development C/F pilot analysis; refuses to manufacture missing results. */
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {numeric,gradeEvent,ap,same} from './v2-cf-score-lib.mjs';
const options=Object.fromEntries(process.argv.slice(2).flatMap((a,i,x)=>a.startsWith('--')?[[a.slice(2),x[i+1]]]:[]));
const arg=(k,d)=>options[k]??d;
const probeDir=resolve(arg('probe-run','runs/v2-cf-phi-probes')),targetDir=resolve(arg('target-run','runs/v2-cf-phi-targets')),out=resolve(arg('out',targetDir+'/v2-cf-analysis'));
const sha=x=>createHash('sha256').update(x).digest('hex');
const files={probeQuestions:'review/v2-cf-72-new-probes-QUESTIONS.jsonl',probeKeys:'review/v2-cf-72-new-probes-PRIVATE-KEYS.json',targetQuestions:'review/v2-cf-36-target-repeats-QUESTIONS.jsonl',targetKeys:'review/v2-cf-12-targets-PRIVATE-KEYS.json'};
const [pq,pk,tq,tk]=await Promise.all(Object.values(files).map(p=>readFile(p,'utf8')));
const probeQuestions=pq.trim().split(/\r?\n/).map(JSON.parse),probeKeys=JSON.parse(pk),targetQuestions=tq.trim().split(/\r?\n/).map(JSON.parse),targetKeys=JSON.parse(tk);
if(probeQuestions.length!==72||probeKeys.length!==72||targetQuestions.length!==36||targetKeys.length!==12)throw Error('Unexpected bank size');
const pmap=new Map(probeQuestions.map(q=>[q.id,q]));const tmap=new Map(targetQuestions.map(q=>[q.id,q]));
for(const k of probeKeys){if(sha(pmap.get(k.id)?.question??'')!==k.question_sha256||numeric(k.gold_answer)===null)throw Error('Probe key/hash mismatch '+k.id);}
for(const k of targetKeys){const q=tmap.get(`${k.target}_R1`);if(!q||sha(q.question)!==k.reference_question_sha256||numeric(k.gold)===null)throw Error('Target key/hash mismatch '+k.target);}
async function readRun(dir,filehash,number,kind){
 const m=JSON.parse(await readFile(dir+'/manifest.json','utf8'));
 if(m.kind!==kind||((m.question_sha256??m.questions_sha256)!==filehash))throw Error('Run manifest hash/kind mismatch at '+dir);
 const events=(await readFile(dir+'/responses.jsonl','utf8')).trim().split(/\r?\n/).filter(Boolean).map(JSON.parse);
 const terminal=events.filter(e=>['finished','failed'].includes(e.status));const emap=new Map(terminal.map(e=>[e.id,e]));
 if(emap.size!==terminal.length||terminal.length>number)throw Error('Duplicate terminal records in '+dir);
 const started=new Set(events.filter(e=>e.status==='started').map(e=>e.id));
 const unfinished=[...started].filter(id=>!emap.has(id));
 return {m,emap,unfinished,terminal:terminal.length};
}
const probe=await readRun(probeDir,sha(pq),72,'RTX3050-CF-DEVELOPMENT-STANDALONE-PROBE-CALIBRATION');
const target=await readRun(targetDir,sha(tq),36,'V2_CF_DEVELOPMENT_TARGET_REPEATS');
if(probe.m.model!==target.m.model)throw Error('Model ID mismatch. Never compare probes and targets from different models');
if(probe.m.temperature!==target.m.temperature)throw Error('Temperature mismatch; rerun with matched configurations');
const matchedConfig={model:probe.m.model,temperature:probe.m.temperature,probe_context:probe.m.declared_context_length,target_context:target.m.declared_context_length,probe_thinking:probe.m.declared_thinking_mode,target_thinking:target.m.declared_thinking,probe_quant:probe.m.declared_quantization,target_quant:target.m.declared_quantization};
if(matchedConfig.probe_context!==matchedConfig.target_context||matchedConfig.probe_thinking!==matchedConfig.target_thinking||matchedConfig.probe_quant!==matchedConfig.target_quant)throw Error('Probe/target declared inference configs differ: requires matched runs');
const targetById=new Map(targetKeys.map(x=>[x.target,x]));
const rows=targetKeys.map(t=>{
 const ps=probeKeys.filter(k=>k.target===t.target);const pC=ps.filter(k=>k.arm==='C'),pF=ps.filter(k=>k.arm==='F');
 if(pC.length!==3||pF.length!==3)throw Error('Wrong 3 C / 3 F per target: '+t.target);
 const scores={};for(const arm of ['C','F'])scores[arm]=(arm==='C'?pC:pF).map(k=>gradeEvent(probe.emap.get(k.id),numeric(k.gold_answer)));
 const repeats=Array.from({length:3},(_,i)=>gradeEvent(target.emap.get(`${t.target}_R${i+1}`),numeric(t.gold)));
 const complete=arm=>scores[arm].every(x=>['CORRECT','INCORRECT'].includes(x.status));
 const r1valid=['CORRECT','INCORRECT'].includes(repeats[0].status);
 const fullTargets=repeats.every(x=>['CORRECT','INCORRECT'].includes(x.status));
 const vals=repeats.map(x=>x.value);
 let modal=null,entropy=null;
 if(fullTargets){const groups=[];for(const v of vals){const g=groups.find(x=>same(x.value,v));if(g)g.n++;else groups.push({value:v,n:1});}
 modal=Math.max(...groups.map(g=>g.n))/3;entropy=-groups.reduce((s,g)=>s+(g.n/3)*Math.log2(g.n/3),0)/Math.log2(3);}
 return {target:t.target,target_id:t.target_id,target_gold:numeric(t.gold),C_correct:scores.C.filter(x=>x.status==='CORRECT').length,F_correct:scores.F.filter(x=>x.status==='CORRECT').length,
  C_valid:complete('C'),F_valid:complete('F'),C_status:scores.C.map(x=>x.status).join(';'),F_status:scores.F.map(x=>x.status).join(';'),
  target_R1:repeats[0].status,target_R2:repeats[1].status,target_R3:repeats[2].status,target_r1_answer:repeats[0].value,
  target_error:r1valid?Number(repeats[0].status==='INCORRECT'):null, target_modal_agreement:modal,target_entropy:entropy,
  complete_for_primary:complete('C')&&complete('F')&&r1valid};
});
const ready=rows.filter(r=>r.complete_for_primary),errors=ready.reduce((s,r)=>s+r.target_error,0),nonerrors=ready.length-errors;
const risksC=ready.map(r=>1-r.C_correct/3),risksF=ready.map(r=>1-r.F_correct/3),y=ready.map(r=>r.target_error);
const apC=errors&&nonerrors?ap(risksC,y):null,apF=errors&&nonerrors?ap(risksF,y):null;
const paired=(apC!==null&&apF!==null)?apC-apF:null;
const casesWithSelf=ready.filter(r=>r.target_modal_agreement!==null),apSelf=ap(casesWithSelf.map(r=>1-r.target_modal_agreement),casesWithSelf.map(r=>r.target_error));
const apEntropy=ap(casesWithSelf.map(r=>r.target_entropy),casesWithSelf.map(r=>r.target_error));
let rng=20261029;function rand(){rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/2**32;}
const bootstrap=[];if(ready.length>=8&&errors>=3&&nonerrors>=3&&paired!==null){for(let b=0;b<2000;b++){
 const sampled=Array.from({length:ready.length},()=>ready[Math.floor(rand()*ready.length)]),lab=sampled.map(r=>r.target_error);
 const a=ap(sampled.map(r=>1-r.C_correct/3),lab),d=ap(sampled.map(r=>1-r.F_correct/3),lab);
 if(a!==null&&d!==null)bootstrap.push(a-d);
}}
bootstrap.sort((a,b)=>a-b);
const ci=bootstrap.length>100?[bootstrap[Math.floor(.025*bootstrap.length)],bootstrap[Math.floor(.975*bootstrap.length)]]:null;
const summary={status:ready.length<12?'INCOMPLETE_DEVELOPMENT_PILOT':'COMPLETE_EXPLORATORY_PILOT_NOT_CONFIRMATORY',model:probe.m.model,
  inputs:{probe_dir:probeDir,target_dir:targetDir,probe_terminal:probe.terminal,target_terminal:target.terminal,unfinished_probe_requests:probe.unfinished,unfinished_target_requests:target.unfinished,sha256_probes:sha(pq),sha256_targets:sha(tq)},
  n_targets:12,paired_evaluable:ready.length,errors,nonerrors,positives_chosen_posthoc_phi_outcome:true,
  AUPRC_C:apC,AUPRC_F:apF,delta_AP_C_minus_F:paired,self_consistency_AP:apSelf,answer_entropy_AP:apEntropy,
  paired_bootstrap_95_percentile_exploratory:ci,bootstrap_valid_draws:bootstrap.length,
  warnings:['These twelve target items were deliberately selected using earlier Phi results: post-selection development sample, not representative or confirmatory.',
  'New C and F probes are AI-authored, not independently signed/route-verified, and are uncalibrated for difficulty.',
  'Probe/target design is not budget-comparable with the original registered six-condition study; do not label this the full confirmatory experiment.',
  'Missing responses or truncated answers are excluded from primary analysis, not counted as mathematical errors.',
  'Target label is the first of three responses; self-consistency uses all three answers, including the first. Compare it only as exploratory descriptive baseline.',
  'If any C/F score is constant, AP is reported null because there is no discrimination.',
  'No confirmatory p-value, novelty guarantee or publication acceptance claim is warranted.'],configuration:matchedConfig};
const cols=['target','target_id','target_gold','C_correct','F_correct','C_valid','F_valid','C_status','F_status','target_R1','target_R2','target_R3','target_r1_answer','target_error','target_modal_agreement','target_entropy','complete_for_primary'];
const esc=x=>'"'+String(x??'').replaceAll('"','""')+'"';
await mkdir(out,{recursive:true});await writeFile(out+'/per-target-results.csv',[cols.join(','),...rows.map(r=>cols.map(c=>esc(r[c])).join(','))].join('\r\n')+'\r\n');
await writeFile(out+'/analysis.json',JSON.stringify(summary,null,2)+'\n');
const fmt=x=>x===null?'Not estimable':x.toFixed(3);
await writeFile(out+'/REPORT.md',`# V2 C/F exploratory developmental pilot\n\n**Status: ${summary.status}. Not a confirmatory paper result.**\n\n- Local model: ${summary.model}\n- Matched C/F/target cases: ${ready.length}/12; first-attempt target failures: ${errors}; correct: ${nonerrors}\n- AUPRC (necessary C): ${fmt(apC)}\n- AUPRC (near-miss F): ${fmt(apF)}\n- Delta AP(C)-AP(F): ${fmt(paired)}\n- Self-consistency baseline AP (where 3 targets complete): ${fmt(apSelf)}\n- Target answer entropy baseline AP (where complete): ${fmt(apEntropy)}\n- Bootstrap 95% percentile interval (illustrative, selected development targets only): ${ci?ci.map(fmt).join(' to '):'Not estimable'}\n\n## Limitations\n\n${summary.warnings.map(x=>'- '+x).join('\n')}\n\nRead analysis.json for provenance, hashes and exact counts.\n`);
console.log(JSON.stringify(summary,null,2));
