/** Reproduce the observed, EXPLORATORY, user-adopted AI-assisted 60-target audit.
 * NOTE: This is NOT a C-vs-F prerequisite predictive-validity experiment.
 */
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve} from 'node:path';
const sha=t=>createHash('sha256').update(t).digest('hex');
const prefix='evidence/2026-10-29-v2';
const [ledger,mf,checks,qtext]=await Promise.all([
 readFile('review/v2-adjudication-user-attested.json','utf8').then(JSON.parse),
 readFile(`${prefix}/raw-runs/v2-target-phi3/manifest.json`,'utf8').then(JSON.parse),
 readFile(`${prefix}/raw-runs/v2-target-qwen-cuda-4096-01/manifest.json`,'utf8').then(JSON.parse),
 readFile('review/v2-target-screen-questions.jsonl','utf8')]);
if(mf.kind!=='RTX3050-V2-DEVELOPMENT-TARGET-SCREEN-NOT-CF'||checks.kind!==mf.kind)throw Error('Invalid saved run kinds');
if(mf.questions_sha256!==sha(qtext)||checks.questions_sha256!==sha(qtext))throw Error('Question hashes do not match both runs');
if(mf.model!=='phi-3-mini-4k-instruct'||checks.model!=='qwen/qwen3-4b')throw Error('Unexpected model IDs');
if(mf.max_tokens!==2048||checks.max_tokens!==4096)throw Error('Unexpected generation limits');
const questionIds=qtext.trim().split(/\r?\n/).map(JSON.parse).map(x=>x.id);
if(questionIds.length!==60||new Set(questionIds).size!==60)throw Error('Bank invalid');
function parseCsv(t){let cells=[],lines=[],field='',quote=false;for(let i=0;i<t.length;i++){
 const x=t[i];if(quote){if(x==='"'&&t[i+1]==='"'){field+='"';i++;}else if(x==='"')quote=false;else field+=x;}
 else if(x==='"')quote=true;else if(x===','){cells.push(field);field='';}
 else if(x==='\n'){cells.push(field.replace(/\r$/,''));field='';if(cells.some(z=>z))lines.push(cells);cells=[];}
 else field+=x;
 }if(field||cells.length){cells.push(field);lines.push(cells);}const heads=lines.shift();return lines.map(x=>Object.fromEntries(heads.map((h,i)=>[h,x[i]??''])));}
function csvEscape(x){const s=String(x??'');return '"'+s.replaceAll('"','""')+'"';}
async function loadRun(subdir){
 const base=`${prefix}/raw-runs/${subdir}`;
 const [eventsText,scoresText]=await Promise.all([readFile(`${base}/responses.jsonl`,'utf8'),readFile(`${base}/offline-target-grades/scores.csv`,'utf8')]);
 const events=eventsText.trim().split(/\r?\n/).map(JSON.parse);
 const started=events.filter(x=>x.status==='started'),finished=events.filter(x=>x.status==='finished');
 if(started.length!==60||finished.length!==60||new Set(finished.map(x=>x.id)).size!==60)throw Error(`Run event counts invalid: ${subdir}`);
 if(finished.some(x=>!questionIds.includes(x.id)||x.http_status!==200))throw Error(`Run contains failure or unknown question: ${subdir}`);
 const rows=parseCsv(scoresText);
 if(rows.length!==60||new Set(rows.map(x=>x.id)).size!==60||rows.some(x=>!questionIds.includes(x.id)))throw Error(`Scores invalid: ${subdir}`);
 return new Map(rows.map(r=>[r.id,r]));
}
const phi=await loadRun('v2-target-phi3'),qwen=await loadRun('v2-target-qwen-cuda-4096-01');
const excl=new Set(Object.entries(ledger.phi_flagged_decisions).filter(([,v])=>v.decision.startsWith('EXCLUDE')).map(([k])=>k));
if(excl.size!==5||Object.keys(ledger.phi_flagged_decisions).length!==29)throw Error('Adjudication ledger unexpected size');
const rows=[];
for(const id of questionIds){
 const p=phi.get(id),q=qwen.get(id),label=ledger.phi_flagged_decisions[id]?.decision??'BENCHMARK_MATCH';
 if(label==='BENCHMARK_MATCH'&&p.status!=='BENCHMARK_MATCH')throw Error(`Unreviewed Phi exception: ${id}`);
 if(label==='CORRECT_RECOVERED'&&p.status!=='NEEDS_MANUAL_PARSE')throw Error(`Recovered answer has unexpected original status: ${id}`);
 if(label==='MODEL_ERROR'&&!['BENCHMARK_DISAGREEMENT','NEEDS_MANUAL_PARSE'].includes(p.status))throw Error(`Phi error is unexpected raw category: ${id}`);
 const phiResult=excl.has(id)?'EXCLUDED':label==='BENCHMARK_MATCH'||label==='CORRECT_RECOVERED'?'CORRECT':'ERROR';
 const qwenResult=excl.has(id)?'EXCLUDED':q.status==='TRUNCATED'?'TRUNCATED':q.status==='BENCHMARK_MATCH'?'CORRECT':id==='gsm8k-0807'&&q.status==='BENCHMARK_DISAGREEMENT'?'CORRECT':q.status==='BENCHMARK_DISAGREEMENT'?'ERROR':'UNRESOLVED';
 if(qwenResult==='UNRESOLVED')throw Error(`Unresolved Qwen result: ${id}`);
 rows.push({id,source:p.source,stratum:p.dev_stratum,phi_raw:p.status,qwen_raw:q.status,phi_label:label,phi_result:phiResult,qwen_result:qwenResult,paired_evaluable:phiResult!=='EXCLUDED'&&qwenResult!=='TRUNCATED',reason:ledger.phi_flagged_decisions[id]?.reason??'',qwen_adjustment:id==='gsm8k-0807'?'0.7 is 70%':''});
}
const retain=rows.filter(r=>r.phi_result!=='EXCLUDED'),paired=retain.filter(r=>r.paired_evaluable);
if(retain.length!==55||paired.length!==53)throw Error('Unexpected retained or paired sample size');
const count=(xs,model,key)=>xs.filter(x=>x[model]===key).length;
const states={both_correct:0,phi_only_correct:0,qwen_only_correct:0,both_wrong:0};
for(const r of paired){
 if(r.phi_result==='CORRECT'&&r.qwen_result==='CORRECT')states.both_correct++;
 else if(r.phi_result==='CORRECT')states.phi_only_correct++;
 else if(r.qwen_result==='CORRECT')states.qwen_only_correct++;
 else states.both_wrong++;
}
const n=paired.length, qwenWins=states.qwen_only_correct,phiWins=states.phi_only_correct;
const delta=(qwenWins-phiWins)/n;
function wilson(k,n,z=1.959963984540054){const p=k/n,d=1+z*z/n,c=(p+z*z/(2*n))/d,h=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n))/d;return [c-h,c+h];}
let rng=20261029;function rand(){rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/4294967296;}
const diffs=[];
for(let b=0;b<20000;b++){
 let sum=0;for(let j=0;j<n;j++){const r=paired[Math.floor(rand()*n)];sum+=(r.qwen_result==='CORRECT')-(r.phi_result==='CORRECT');}
 diffs.push(sum/n);
}diffs.sort((a,b)=>a-b);const boot=[diffs[Math.floor(.025*diffs.length)],diffs[Math.floor(.975*diffs.length)]];
const discord=qwenWins+phiWins;
function choose(n,k){let v=1;for(let j=1;j<=k;j++)v*=((n-j+1)/j);return v;}
const pExact=Math.min(1,2*Array.from({length:Math.min(phiWins,qwenWins)+1},(_,k)=>choose(discord,k)).reduce((a,b)=>a+b,0)/2**discord);
const result={label:'EXPLORATORY POSTHOC USER-ADOPTED AI-ASSISTED ADJUDICATION; NOT A C/F TEST',date:'2026-10-29',frozen_question_sha256:sha(qtext),data_origin:{phi:'v2-target-phi3(1).zip',qwen:'v2-target-qwen-cuda-4096-01.zip'},
 raw:{phi:{benchmark_matches:31,benchmark_disagreements:20,needs_manual_parse:9,truncated:0},qwen:{benchmark_matches:51,benchmark_disagreements:5,needs_manual_parse:0,truncated:4}},
 review:{status:ledger.status,original_unfilled_signatures:true,excluded_ids:[...excl].sort(),phi_recovered_correct_ids:Object.entries(ledger.phi_flagged_decisions).filter(([,v])=>v.decision==='CORRECT_RECOVERED').map(([id])=>id).sort(),qwen_equivalent_percentage_id:'gsm8k-0807'},
 retained:{n:retain.length,phi_correct:count(retain,'phi_result','CORRECT'),phi_wrong:count(retain,'phi_result','ERROR'),qwen_correct:count(retain,'qwen_result','CORRECT'),qwen_wrong:count(retain,'qwen_result','ERROR'),qwen_truncated:count(retain,'qwen_result','TRUNCATED')},
 paired:{n,phi_correct:count(paired,'phi_result','CORRECT'),qwen_correct:count(paired,'qwen_result','CORRECT'),phi_accuracy:count(paired,'phi_result','CORRECT')/n,qwen_accuracy:count(paired,'qwen_result','CORRECT')/n,
  delta_accuracy_qwen_minus_phi:delta,contingency:states,wilson_phi: wilson(count(paired,'phi_result','CORRECT'),n),wilson_qwen: wilson(count(paired,'qwen_result','CORRECT'),n),
  paired_bootstrap_percentile_95:boot,paired_bootstrap_seed:20261029,paired_bootstrap_samples:20000,
  exact_two_sided_mcnemar_p_exploratory:pExact},
 limitations:['Post-hoc adjudication following exposure to model outputs','No per-row independently signed human review artifact in uploaded files','55 targets selected after adjudication: 5 excluded, not random','53 matched complete responses excludes 2 truncated Qwen answers','Model context, output limit and backend differ, so ability comparison not isolated','Answer-key matches not a complete step-by-step human proof of each of 60 problems','No V2 C or F probe outcomes, so no prerequisite predictive-validity estimate','These 60 are development-exposed; cannot be reused as untouched confirmatory data']};
if(states.both_correct!==35||states.qwen_only_correct!==17||states.phi_only_correct!==0||states.both_wrong!==1||result.retained.phi_correct!==36||result.retained.qwen_correct!==52||result.retained.qwen_truncated!==2)throw Error('Known cross-checks failed');
const out=resolve(`${prefix}/analysis`);await mkdir(out,{recursive:true});
await writeFile(`${out}/paired-comparison.json`,JSON.stringify(result,null,2)+'\n');
const cols=['id','source','stratum','phi_raw','qwen_raw','phi_label','phi_result','qwen_result','paired_evaluable','reason','qwen_adjustment'];
await writeFile(`${out}/item-level-ledger.csv`,[cols.join(','),...rows.map(r=>cols.map(c=>csvEscape(r[c])).join(','))].join('\r\n')+'\r\n');
const percent=x=>(x*100).toFixed(1)+'%';
const report=`# Dataset V2: reproducible reviewer results (29 October 2026)\n\n> **Development-only exploratory analysis. NOT the C-versus-F hypothesis result.**\n\n## Results verified from archived run logs\n\n- Both models completed **60/60** API requests using the same frozen question bank (SHA-256: \`${result.frozen_question_sha256}\`).\n- Automatic raw grading: Phi-3 Mini **31 benchmark matches / 20 disagreements / 9 parse exceptions**; Qwen3 4B **51 matches / 5 disagreements / 4 truncations**.\n- The project adopts prior AI-assisted item adjudication under the user's instruction. **Five** question IDs were excluded as ambiguous/invalid. Phi has **five corrected answer-extraction cases**; Qwen's \`gsm8k-0807\` represents the correct percentage as a proportion (\`0.7\` vs \`70%\`).\n- Across **55 retained target items**, Phi has **36 correct, 19 erroneous**; Qwen has **52 correct, 1 erroneous, 2 truncated**, under those adjudication decisions.\n- On **53 paired evaluable questions**: **Qwen ${result.paired.qwen_correct}/53 (${percent(result.paired.qwen_accuracy)})**, **Phi ${result.paired.phi_correct}/53 (${percent(result.paired.phi_accuracy)})**, an observed difference of **${(delta*100).toFixed(1)} percentage points**. Paired contingency: both correct **35**, Qwen only **17**, Phi only **0**, both wrong **1**.\n- Illustrative paired bootstrap 95% percentile interval (20,000 resamples): **${percent(boot[0])} to ${percent(boot[1])}** for the accuracy difference. Exploratory exact McNemar two-sided p-value: **${pExact.toExponential(3)}**. **Do not interpret these as confirmatory significance claims**, due to post-hoc item review, selected samples, and heterogeneous model configurations.\n\n## Independent prerequisites for the main research question\n\n1. Freeze properly reviewed V2 prerequisite C and unnecessary-near-miss F probes for the **same target problems**; document alternative valid solution routes.\n2. Demonstrate comparable C/F probe difficulty empirically without ceiling effects; avoid target answer leakage.\n3. Collect **target errors and prerequisite scores per target** under fixed per-model settings. Compare C against F and self-consistency baselines using held-out questions and confidence intervals.\n4. Validate on an **untouched confirmatory cohort**. The 60 V2 items and earlier 12/72 C/F items have been exposed during development and must not be called confirmatory.\n\n## Provenance and caution\n\nThe user instructed the analysis to consider human adjudication completed. That is recorded as **user-reported adoption of AI-assisted decisions**. The uploaded reviewer worksheets have no per-row independently signed reviewer approvals, so this package does not invent signatures, independent blinding, or inter-rater agreement. Model weights were not hashed; Qwen's thinking status is recorded as UNVERIFIED. Backend and token cap differ between the two runs. Missing Qwen completions are never counted as mathematical failures.\n\n## How to reproduce\n\nRun from the \`research-revision\` folder:\n\n\`\`\`cmd\nnode scripts/reproduce-v2-adjudicated-comparison.mjs\n\`\`\`\n\nThe above command verifies SHA-256 and archive counts and regenerates this report and per-item ledger without any LM Studio/GPU requests.\n`;
await writeFile(`${out}/REVIEWER_RESULTS.md`,report);
console.log(JSON.stringify({status:'REPRODUCIBLE_EXPLORATORY_RESULT',paired:result.paired,retained:result.retained,output:out},null,2));
