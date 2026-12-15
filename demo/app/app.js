'use strict';
(()=>{
const D=globalThis.BE_ARCHIVE, C=globalThis.BECore, $=id=>document.getElementById(id), main=$('main');
const escape=s=>String(s??'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const fmt=(n,d=3)=>Number.isFinite(n)?n.toFixed(d):'N/A';
const pretty=s=>String(s||'').replaceAll('_',' ');
const statuses={CORRECT:'Correct',INCORRECT:'Incorrect',NOT_RUN:'Not run',TRUNCATED:'Truncated',API_ERROR:'API failure',NEEDS_MANUAL_PARSE:'Needs review',UNSUPPORTED_FINISH:'Unsupported finish'};
const opts=(arr,val)=>arr.map(([id,label])=>'<option value="'+escape(id)+'" '+(id===val?'selected':'')+'>'+escape(label)+'</option>').join('');
const pill=(v,type='neutral')=>'<span class="pill '+type+'">'+escape(v)+'</span>';
const gradePill=g=>pill(statuses[g?.status]??'Not run',g?.status==='CORRECT'?'ok':g?.status==='INCORRECT'?'bad':'warn');
const sv=(g)=>g?.value===null||g?.value===undefined?'—':escape(g.value);
const p=()=>D.targets.find(t=>t.target===state.target);
const titles=['Select','Run 6 probes','Extract answers','Grade probes','C/F risk','Target repeats','Review outcome'];
const state={page:'lab',mode:'archive',archModel:'phi',target:'T002',evidenceModel:'phi',reveal:false,stage:4,busy:false,endpoint:'http://127.0.0.1:1234/v1',models:[],liveModel:'',temperature:0,maxTokens:2048,connection:'',liveError:'',liveRuns:[],sim:{},simValues:['135','125','135'],simOutcome:'1',simReady:true};
let toastTimer,runSerial=0,cancelRequested=false;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function notify(s){$('toast').textContent=s;$('toast').classList.add('show');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').classList.remove('show'),3500);}
function currentLive(){return state.liveRuns.slice().reverse().find(r=>r.target===state.target&&r.model===state.liveModel);}
function simulationRecord(){let t=p();return {target:t.target,probes:t.probes.map(q=>({id:q.id,grade:C.simGrade(state.sim[q.id]??'CORRECT')})),repeats:state.simValues.map((v,i)=>({id:t.target+'_R'+(i+1),grade:{status:v.trim()!==''&&Number.isFinite(C.numeric(v))?'SYNTHETIC_ELIGIBLE':'NOT_RUN',value:Number.isFinite(C.numeric(v))?C.numeric(v):null,parse_reason:'INSTRUCTIONAL_INPUT_NOT_GRADED'}}))};}
function rec(){
 const t=p();
 if(state.mode==='archive')return D.models[state.archModel].records.find(x=>x.target===t.target);
 if(state.mode==='simulation')return simulationRecord();
 return currentLive()??{target:t.target,probes:[],repeats:[]};
}
function measurement(){
 const t=p(),r=rec(),risk=C.risks(t,r.probes);
 const repeatGrades=[1,2,3].map(i=>r.repeats.find(x=>x.id===t.target+'_R'+i)?.grade);
 return {risk,u:C.uncertainty(repeatGrades),y:state.mode==='simulation'?(state.simOutcome===''?null:Number(state.simOutcome)):C.outcome(r.repeats),r};
}
function resetView(){
 state.reveal=false;
 state.stage=state.mode==='live'?(currentLive()?4:0):4;
 state.liveError='';
}
function setPage(page){
 if(state.busy){notify('Wait for the current execution, or stop after the current request.');return;}
 state.page=page;render();window.scrollTo({top:0,behavior:'instant'});
}
function header(eyebrow,title,sub,extra=''){
 return '<div class="hero"><div><span class="eyebrow head">'+eyebrow+'</span><h1>'+title+'</h1><p class="sub">'+sub+'</p></div>'+extra+'</div>';
}
function render(){
 document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.page===state.page));
 $('connection').textContent=state.models.length?'LOCAL MODELS DETECTED':'OFFLINE READY';
 if(state.page==='overview')main.innerHTML=overview();
 else if(state.page==='lab')main.innerHTML=lab();
 else if(state.page==='evidence')main.innerHTML=evidence();
 else main.innerHTML=progress();
}
function overview(){
 return header('01 / RESEARCH OVERVIEW','Can skill failures warn us about LLM errors?','A Knowledge Space Theory–motivated exploratory study of multi-step mathematical reasoning, with independently posed probes and matched-control goals.')+
 '<div class="card"><div class="row between"><h2>Problem & objective</h2>'+pill('RESEARCH QUESTION','blue')+'</div><p class="qtext">A language model can produce a convincing answer and still be wrong. Can separate tests of the skills a target problem appears to require provide an early warning?</p><div class="grid cols2"><div class="stat-block"><h3>C · Candidate necessary skill</h3><p>Assess a skill that appears on a documented solution route, in a standalone question with different content.</p><b>Goal: prerequisite-specific signal.</b></div><div class="stat-block"><h3>F · Near-miss / negative control</h3><p>Assess a related but intended-to-be-unnecessary skill. Difficulty and wording must eventually be matched.</p><b>Goal: distinguish general difficulty.</b></div></div><div class="notice warn"><b>Important</b><span>A step used by one solution is not proof of logical necessity across alternative routes. The current C/F bank is candidate-only and not independently certified.</span></div></div>'+
 '<div class="grid cols2 section-gap"><section class="card h1-card"><span class="eyebrow">HYPOTHESIS 1</span><h2>AP(C) &gt; AP(F)</h2><p>Necessary-skill failure scores rank target errors better than near-miss controls.</p>'+pill('NOT ESTABLISHED','warn')+'</section><section class="card h2-card"><span class="eyebrow">HYPOTHESIS 2</span><h2>Uncertainty + C improves AP</h2><p>Validated prerequisite performance adds predictive information beyond uncertainty-only baselines on held-out targets.</p>'+pill('PROSPECTIVE TEST PENDING','warn')+'</section></div>'+
 '<section class="card"><h2>Proposed architecture</h2><div class="architecture">'+[['01','Benchmark','GSM8K selected targets; SVAMP future transfer.'],['02','Probe bank','Frozen IDs, independent questions and private keys.'],['03','Local inference','Node.js → LM Studio → loaded local model.'],['04','Evaluation','Parse numeric final answer, classify, compute risk before target label.'],['05','Analysis','Target-level AP, uncertainty comparators, JSON/CSV evidence.']].map(a=>'<div class="arch-card"><b>'+a[0]+'</b><h3>'+a[1]+'</h3><p>'+a[2]+'</p></div>').join('')+'</div><div class="divider"></div><p><b>Isolation invariant:</b> no target solution, answer, probe key, C/F label, previous prompt or previous completion is sent to the model for another prompt. Only the question and shared formatting instructions are sent.</p><button class="primary" data-action="go-lab">Explore the experiment →</button></section>'+
 '<section class="card"><h2>Research scope & design</h2><div class="grid cols3"><div><h3>12 selected targets</h3><p>Same pilot bank on two models; 3 C and 3 F checks per item.</p></div><div><h3>3 target attempts</h3><p>First attempt defines outcome in the archived V2 analysis; repeated answers provide uncertainty.</p></div><div><h3>216 measured requests</h3><p>Completed 30 October 2026. Development selection and deterministic repeats limit inference.</p></div></div><p class="small">Sources: Phase-I report §§3–6; supplied PPT slides 4–15; audited 30 October pilot archive and exact V2 analysis implementation.</p></section>';
}
function modeCard(id,icon,title,desc){
 return '<button class="mode '+(id===state.mode?'active':'')+' '+(id==='simulation'?'sim':'')+'" data-mode="'+id+'" '+(state.busy?'disabled':'')+' aria-pressed="'+(id===state.mode)+'"><span class="mode-icon">'+icon+'</span><span><strong>'+title+'</strong><small>'+desc+'</small></span></button>';
}
function pipeline(){
 return '<div class="pipeline" aria-label="Execution pipeline">'+titles.map((x,i)=>'<div class="step '+(i<state.stage?'done':i===state.stage&&state.busy?'active':i===state.stage?'done':'')+'"><b>'+(i<state.stage?'✓':String(i+1).padStart(2,'0'))+'</b>'+x+'</div>').join('')+'</div>';
}
function score(name,value,label,ratio=value,failed=false){
 return '<div class="score '+(failed?'fail':'')+'"><div class="name">'+name+'</div><strong>'+fmt(value)+'</strong><div class="track"><span style="width:'+Math.max(0,Math.min(100,(ratio??0)*100))+'%"></span></div><div class="label">'+label+'</div></div>';
}
function gradeFor(r,id){return r.probes.find(x=>x.id===id)?.grade??{status:'NOT_RUN',value:null};}
function graph(t,r){
 const node=(q)=>{let g=gradeFor(r,q.id);return '<button class="node '+(g.status==='CORRECT'?'good':g.status==='INCORRECT'?'bad':'missing')+'" data-probe="'+escape(q.id)+'"><span class="id">'+escape(q.id)+' · '+escape(q.arm)+'</span><span class="skill">'+escape(pretty(q.skill))+'</span>'+gradePill(g)+'</button>';};
 return '<section class="card"><div class="row between"><h2>Prerequisite graph</h2>'+pill('CANDIDATE EDGES','blue')+'</div><p class="small">Solid arrows: proposed skill-to-target relationships (not independently proven). Click any skill to inspect its standalone question and response. F checks are controls, not target prerequisites.</p><div class="graph"><div class="nodes">'+t.probes.filter(q=>q.arm==='C').map(node).join('')+'</div><svg class="graph-edges" viewBox="0 0 64 210" preserveAspectRatio="none" role="img" aria-label="Three proposed prerequisite links to target"><defs><marker id="arrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto"><path d="M0 0L6 3L0 6Z" fill="#168b80"/></marker></defs>'+[35,105,175].map(y=>'<path d="M2 '+y+' C28 '+y+',30 105,60 105" fill="none" stroke="#168b80" stroke-width="2" marker-end="url(#arrow)"/>').join('')+'</svg><div class="graph-target"><span class="eyebrow">TARGET</span><strong>'+escape(t.target)+'</strong><small>'+escape(t.target_id)+'<br>Multi-step mathematical problem</small></div></div><div class="divider"></div><h3>F · Related near-miss controls</h3><div class="control-nodes">'+t.probes.filter(q=>q.arm==='F').map(node).join('')+'</div></section>';
}
function probeCard(q,r){
 const record=r.probes.find(x=>x.id===q.id),g=record?.grade;
 const ambiguous=q.id==='P021';
 let response='';
 if(state.mode==='simulation'){
  response='<label for="sim-'+q.id+'">Hypothetical outcome · no model response</label><select id="sim-'+q.id+'" data-sim="'+q.id+'" '+(state.busy?'disabled':'')+'>'+opts([['CORRECT','Pass'],['INCORRECT','Fail'],['NOT_RUN','Missing'],['TRUNCATED','Truncated'],['NEEDS_MANUAL_PARSE','Unparseable']],state.sim[q.id]??'CORRECT')+'</select>';
 }else{
  response='<div class="row between"><div><b>Extracted:</b> '+sv(g)+' · <b>Key:</b> '+escape(q.gold_answer)+'</div>'+gradePill(g)+'</div>';
  if(record?.event)response+='<p class="small">Parser: '+escape(record.corrected?.parse_status??g?.parse_reason??'Not available')+' · finish: '+escape(record.event.finish_reason??'unknown')+' · '+(record.event.elapsed_ms??0)+' ms</p><pre>'+escape(record.event.content||record.event.error||'No response text.')+'</pre>'+(record.event.reasoning_content?'<details><summary>Optional recorded reasoning field</summary><pre>'+escape(record.event.reasoning_content)+'</pre></details>':'');
  else response+='<p class="small">No completion has been recorded in this live session.</p>';
 }
 return '<details class="probe" id="probe-'+q.id+'"><summary><span class="probe-id">'+q.id+' · '+q.arm+'</span><span class="probe-title">'+escape(pretty(q.skill))+'</span>'+gradePill(g)+'</summary><div class="probe-body"><p><b>Standalone probe:</b> '+escape(q.question)+'</p><p class="small">'+escape(q.route_note)+'</p>'+response+(ambiguous?'<div class="notice warn"><b>Ambiguity</b><span>P021 (utensils) has an unresolved semantic interpretation. The historical automated grade remains visible, not a certified mathematical error.</span></div>':'')+'</div></details>';
}
function simulationControls(t){
 return '<div class="simulation-box"><div class="row between"><h3>Instructional controls</h3>'+pill('SIMULATED ONLY','warn')+'</div><p class="small">Set each probe outcome independently. A missing, truncated or unparseable response is excluded from the valid denominator, never counted as a mathematical failure.</p><div class="sim-fields">'+t.probes.map(q=>'<div><label for="quick-'+q.id+'">'+q.id+' · '+q.arm+'</label><select id="quick-'+q.id+'" data-sim="'+q.id+'" '+(state.busy?'disabled':'')+'>'+opts([['CORRECT','Pass'],['INCORRECT','Fail'],['NOT_RUN','Missing'],['TRUNCATED','Truncated'],['NEEDS_MANUAL_PARSE','Unparseable']],state.sim[q.id]??'CORRECT')+'</select></div>').join('')+'</div><div class="row" style="margin-top:12px"><button data-action="sim-pass" '+(state.busy?'disabled':'')+'>All pass</button><button data-action="sim-signal" '+(state.busy?'disabled':'')+'>C warning + target error</button><button data-action="sim-miss" '+(state.busy?'disabled':'')+'>Missed error</button></div><div class="divider"></div><h3>Uncertainty & hypothetical target outcome</h3><p class="small">Three synthetic numerical answers affect only uncertainty (blank or nonnumeric inputs are missing); the separate hypothetical R1 outcome is an instructional knob, not computed from a real gold answer.</p><div class="sim-fields">'+state.simValues.map((v,i)=>'<div><label for="simval'+i+'">Repeat '+(i+1)+' (blank = missing)</label><input id="simval'+i+'" data-sim-value="'+i+'" value="'+escape(v)+'" inputmode="decimal" '+(state.busy?'disabled':'')+'></div>').join('')+'</div><div style="margin-top:10px"><label for="simout">Hypothetical target outcome</label><select id="simout" '+(state.busy?'disabled':'')+'>'+opts([['1','Incorrect · Y = 1'],['0','Correct · Y = 0'],['','Unavailable · no label']],state.simOutcome)+'</select></div></div>';
}
function liveControls(){
 const rr=currentLive();
 return '<div class="notice '+(location.protocol==='file:'?'warn':'')+'"><b>Live mode</b><span>'+(location.protocol==='file:'?'You opened the offline HTML directly. Run START_DEMO.bat and open the local server URL to enable inference.':'Uses only LM Studio on this computer. Load one instruction model; nine sequential requests (6 probes + 3 target repeats). No API credits.')+'</span></div><div class="row"><div class="field target"><label for="endpoint">LM Studio endpoint</label><input id="endpoint" value="'+escape(state.endpoint)+'" '+(state.busy?'disabled':'')+'></div><button data-action="detect" '+(state.busy||location.protocol==='file:'?'disabled':'')+'>Detect models</button></div>'+
 '<div class="row" style="margin-top:12px"><div class="field target"><label for="livemodel">Advertised model ID</label><select id="livemodel" '+(state.busy||!state.models.length?'disabled':'')+'>'+opts(state.models.length?state.models.map(v=>[v,v]):[['','Detect models first']],state.liveModel)+'</select></div><div class="field"><label for="temperature">Temperature (0–1)</label><input type="number" id="temperature" min="0" max="1" step=".1" value="'+state.temperature+'" '+(state.busy?'disabled':'')+'></div><div class="field"><label for="maxtokens">Max output tokens</label><input type="number" id="maxtokens" min="64" max="2048" step="64" value="'+state.maxTokens+'" '+(state.busy?'disabled':'')+'></div></div><p class="small">RTX 3050 6 GB: load one 3–4B quantized model (e.g. Q4_K_M), use context around 4096 and disable thinking if supported in LM Studio. Model listing may include downloaded models, not only loaded ones. Live results are new development evidence, not merged into the locked pilot.</p>'+
 (state.connection?'<p class="small">'+escape(state.connection)+'</p>':'')+(state.liveError?'<div class="notice error"><b>Connection / execution</b><span>'+escape(state.liveError)+'</span></div>':'')+(rr?'<div class="notice"><b>Session record</b><span>'+escape(rr.model)+' · '+rr.probes.length+' / 6 probe requests, '+rr.repeats.length+' / 3 target requests · '+escape(rr.status)+' · temperature '+rr.settings.temperature+' · max tokens '+rr.settings.maxTokens+'</span></div>':'');
}
function lab(){
 const t=p(),m=measurement(),r=(state.busy&&state.stage<3&&state.mode!=='live')?{probes:[],repeats:[]}:m.r,mode=state.mode,arch=mode==='archive',sim=mode==='simulation';
 const modeLabel=arch?'ARCHIVED MEASURED PILOT':sim?'INSTRUCTIONAL SIMULATION':'LIVE LOCAL DEVELOPMENT';
 const targetOpts=D.targets.map(x=>[x.target,x.target+' · '+x.target_id]);
 const mLabel=arch?D.models[state.archModel].label:sim?'Hypothetical model':state.liveModel||'No model selected';
 const showScores=state.stage>=4&&!((state.busy)&&(state.stage<4));
 const scoreArm=arm=>{const a=m.risk[arm];return score(arm+'-risk',showScores?a.risk:null,showScores?a.failed+' failed / '+a.valid+' valid · '+a.expected+' expected': 'Await probe grading',showScores?a.risk:null,showScores&&a.risk>0);};
 return header('02 / EXPERIMENT LAB','Explore the complete execution pipeline','Choose a frozen benchmark target, inspect its candidate C/F skill checks, calculate warning scores and then reveal the target outcome.',pill(modeLabel,sim?'warn':arch?'ok':'blue'))+
 '<section class="card"><div class="modes">'+modeCard('archive','A','Archive replay','216 genuine recorded completions')+modeCard('live','L','Live inference','Local LM Studio · no cloud calls')+modeCard('simulation','S','Simulation','Hypothetical controls and missingness')+'</div>'+
 (arch?'<div class="notice"><b>Recorded evidence</b><span>Replaying the audited 30 Oct 2026 pilot; no model is called. C/F assignments are candidate labels, not independently validated necessities.</span></div>':sim?'<div class="notice warn"><b>SIMULATION — not experimental evidence</b><span>Controls are teaching aids only. No fabricated results enter the measured dashboard.</span></div>':liveControls())+
 '<div class="row"><div class="field target"><label for="target">Benchmark target (GSM8K)</label><select id="target" '+(state.busy?'disabled':'')+'>'+opts(targetOpts,state.target)+'</select></div>'+
 (arch?'<div class="field"><label for="archmodel">Archived model</label><select id="archmodel" '+(state.busy?'disabled':'')+'>'+opts([['phi','Phi-3 Mini'],['qwen','Qwen3 4B']],state.archModel)+'</select></div>':'')+
 '<button class="primary" id="execute" data-action="execute" '+(state.busy||(mode==='live'&&(!state.liveModel||location.protocol==='file:'))?'disabled':'')+'>'+(arch?'▶ Replay pipeline':sim?'▶ Animate simulation':'▶ Run selected target')+'</button>'+(state.busy&&mode==='live'?'<button class="danger" data-action="cancel">Stop after request</button>':'')+'</div>'+
 (arch?'<div class="row" style="margin-top:10px"><button class="secondary" data-action="signal" '+(state.busy?'disabled':'')+'>T002 · aligned C warning</button><button class="secondary" data-action="miss" '+(state.busy?'disabled':'')+'>T001 · missed error</button></div>':'')+
 pipeline()+'<p class="small" style="margin:10px 0 0" aria-live="polite">'+(state.busy?'Executing · '+escape(titles[state.stage]??'Finishing'):state.reveal?'Complete · target evaluation revealed':state.stage>=4?'Risk ready · target outcome concealed':'Ready to execute')+'</p></section>'+
 '<section class="card"><div class="target-meta">'+pill(t.target,'blue')+pill(t.target_id)+pill(mLabel)+pill('3 C + 3 F')+'</div><h2>Selected target question</h2><p class="qtext">'+escape(t.question)+'</p><p class="small">The target’s gold answer is not an input to either C-risk or F-risk. The archived primary label is R1, not a later cherry-picked attempt.</p></section>'+
 (sim?'<section class="card">'+simulationControls(t)+'</section>':'')+
 '<section class="card"><div class="row between"><h2>Predictive warning scores</h2>'+pill('NOT PROBABILITIES','warn')+'</div><div class="grid cols2">'+scoreArm('C')+scoreArm('F')+'</div><p class="small" style="margin-top:12px">Each risk = 1 − (correct probes ÷ valid probes). N/A when no valid response exists. Partial scores are descriptive; the archived AP analysis requires all six evaluable probes and valid R1. No target label is passed into the C/F scoring function.</p></section>'+
 graph(t,r)+
 '<section class="card"><h2>Standalone probe bank & responses</h2><div class="grid cols2"><div><h3>C · candidate necessary</h3><div class="probe-list">'+t.probes.filter(x=>x.arm==='C').map(q=>probeCard(q,r)).join('')+'</div></div><div><h3>F · near-miss control</h3><div class="probe-list">'+t.probes.filter(x=>x.arm==='F').map(q=>probeCard(q,r)).join('')+'</div></div></div><p class="small" style="margin-top:11px">Raw completions are preserved unmodified in the archive. Live grades use the same V2 analysis scorer; unparseable finals are flagged. Semantic ambiguity and parser edge cases require review.</p></section>'+
 '<section class="card"><div class="row between"><h2>Target evaluation & uncertainty baselines</h2><button class="primary" data-action="reveal" '+(state.busy||state.stage<4?'disabled':'')+'>'+(state.reveal?'Hide target outcome':'Reveal target outcome')+'</button></div>'+
 (!state.reveal?'<div class="notice"><b>Outcome concealed</b><span>Reveal the designated primary target result only after discussing the probe scores.</span></div>':targetResult(t,m))+'</section>'+
 '<section class="card"><div class="row between"><div><h2>Export this experiment</h2><p class="small">Includes mode, source, selected model, prompts, grades, raw records, risk and uncertainty. Concealed outcomes are present in the exported evaluation record.</p></div><div class="row"><button data-action="json">JSON record</button><button data-action="csv">CSV grades</button><button data-action="report">HTML report</button></div></div><button data-action="go-evidence" class="secondary">View measured cohort dashboard →</button></section>';
}
function targetResult(t,m){
 const y=m.y,u=m.u,r=m.r,sim=state.mode==='simulation';
 const R1=r.repeats.find(x=>x.id===t.target+'_R1');
 const rows=[1,2,3].map(i=>{
  const x=r.repeats.find(x=>x.id===t.target+'_R'+i),g=x?.grade;
  return '<details class="probe"><summary><span class="probe-title">Attempt R'+i+(i===1?' · primary label':' · baseline repeat')+'</span><b>'+sv(g)+'</b>'+(sim?pill('SYNTHETIC','warn'):gradePill(g))+'</summary><div class="probe-body">'+(sim?'<p>Instructional numeric input, not an inference.</p>':'<p class="small">Finish: '+escape(x?.event?.finish_reason??'not available')+' · Parser: '+escape(g?.parse_reason??'not available')+'</p><pre>'+escape(x?.event?.content||x?.event?.error||'No recorded response.')+'</pre>')+'</div></details>';
 }).join('');
 let interpretation=y===null?'No evaluable primary label.':y===1&&m.risk.C.risk===0?'Missed error: all valid C probes passed, yet the target failed.':y===1&&m.risk.C.risk>0?'Aligned warning: target failed and at least one valid C probe failed.':y===0&&m.risk.C.risk>0?'Potential false alarm: a C check failed even though the target succeeded.':'Target succeeded; no positive C warning.';
 if(m.risk.C.risk===null&&y!==null)interpretation='Primary outcome is available, but no valid C score is available.';
 return '<div class="target-result">'+pill(y===null?'NO LABEL':y?'TARGET INCORRECT':'TARGET CORRECT',y===null?'warn':y?'bad':'ok')+'<span class="big">Y = '+(y??'N/A')+'</span>'+(!sim?'<span>R1 answer <b>'+sv(R1?.grade)+'</b> · benchmark gold <b>'+escape(C.numeric(t.gold))+'</b></span>':'<span>Hypothetical outcome only</span>')+'</div><p>'+interpretation+' This observation alone does not establish prediction performance.</p><div class="grid cols4">'+score('Self-consistency',u.consistency,u.valid+' / 3 valid answers')+score('Disagreement',u.disagreement,'1 − modal agreement')+score('Entropy (bits)',u.entropy,'−Σ p log₂ p',u.normalized)+score('Normalized entropy',u.normalized,'H / log₂(valid attempts)')+'</div><p class="small" style="margin-top:10px">'+(u.valid<3?'Partial repeats: descriptive only; original pilot AP requires all three target repeats. ':'')+'Answer counts: '+(u.groups.length?u.groups.map(g=>escape(g.value)+' × '+g.count).join(' · '):'none')+'. Identical answers can all be wrong.</p><div class="probe-list">'+rows+'</div>';
}
const summaries=Object.fromEntries(Object.entries(D.models).map(([k,v])=>[k,C.analyzeModel(D.targets,v)]));
function evidence(){
 const k=state.evidenceModel,s=summaries[k],model=D.models[k],phi=summaries.phi,qwen=summaries.qwen,baseline=s.errors/s.paired;
 const entries=[['C-risk',s.AP.C],['F-risk',s.AP.F],['Disagreement',s.AP.disagreement],['Entropy',s.AP.entropy]];
 const metric=(label,value,sub)=>'<div class="stat-block"><div class="small">'+label+'</div><div class="number">'+value+'</div><div class="small">'+sub+'</div></div>';
 const errors=s.rows.filter(r=>r.outcome===1);
 const misses=errors.filter(r=>r.C.risk===0);
 return header('03 / MEASURED EVIDENCE','What the completed pilot tells us','Recomputed from 216 genuine terminal records in the frozen October 2026 archive. No live or instructional records are mixed into these metrics.',pill('EXPLORATORY ONLY','warn'))+
 '<div class="grid cols4 section-gap">'+metric('Recorded completions','216','72 target repeats + 144 probes')+metric('Selected targets','12','Same targets on both models')+metric('Phi first-attempt errors',phi.errors+' / '+phi.paired,'35/36 C · 34/36 F passed')+metric('Qwen first-attempt errors',qwen.errors+' / '+qwen.paired,'35/36 C · 36/36 F passed')+'</div>'+
 '<div class="grid cols2"><section class="card"><div class="row between"><h2>Average Precision</h2><div><label class="hidden" for="evidencemodel">AP model</label><select id="evidencemodel">'+opts([['phi','Phi-3 Mini'],['qwen','Qwen3 4B']],k)+'</select></div></div><p class="small">Higher AP ranks target errors earlier. Ties handled by the original V2 scoring function. Dashed line: observed error prevalence.</p><div class="ap-chart">'+entries.map(([name,val])=>'<div class="ap-row"><span>'+name+'</span><div class="ap-track"><div class="baseline" style="left:'+(baseline*100)+'%"></div>'+(val===null?'':'<span style="width:'+(val*100)+'%"></span>')+'</div><span>'+fmt(val)+'</span></div>').join('')+'</div><div class="notice '+(s.errors===0?'warn':'')+'"><b>'+ (s.errors===0?'Not estimable':'Descriptive ΔAP')+'</b><span>'+(s.errors===0?'No positive target-error cases, so AP is not estimable. This is not detector perfection.':'C − F = '+fmt(s.AP.C-s.AP.F)+'. C ties both uncertainty comparators; no additional benefit over uncertainty is established.')+'</span></div><p class="small">Entropy AP uses normalized entropy, exactly as the source analysis. Temperature was 0, and R1 is included in uncertainty repeats.</p></section>'+
 '<section class="card"><h2>Model comparison</h2><div class="table-wrap"><table style="min-width:350px"><thead><tr><th>Measurement</th><th>Phi-3</th><th>Qwen3</th></tr></thead><tbody><tr><td>C probe correct</td><td>'+phi.Ccorrect+'/36</td><td>'+qwen.Ccorrect+'/36</td></tr><tr><td>F probe correct</td><td>'+phi.Fcorrect+'/36</td><td>'+qwen.Fcorrect+'/36</td></tr><tr><td>First target errors</td><td>'+phi.errors+'/12</td><td>'+qwen.errors+'/12</td></tr><tr><td>AP(C)</td><td>'+fmt(phi.AP.C)+'</td><td>'+fmt(qwen.AP.C)+'</td></tr><tr><td>AP(F)</td><td>'+fmt(phi.AP.F)+'</td><td>'+fmt(qwen.AP.F)+'</td></tr><tr><td>AP(disagreement)</td><td>'+fmt(phi.AP.disagreement)+'</td><td>'+fmt(qwen.AP.disagreement)+'</td></tr><tr><td>AP(entropy)</td><td>'+fmt(phi.AP.entropy)+'</td><td>'+fmt(qwen.AP.entropy)+'</td></tr></tbody></table></div><p class="small" style="margin-top:10px">Qwen P021 is an unresolved semantic ambiguity. Counts reproduce the archived automatic grading, not certified mathematical errors.</p></section></div>'+
 '<section class="card"><div class="row between"><h2>'+escape(model.label)+' · all 12 target outcomes</h2><button data-action="cohort-csv">Export cohort CSV</button></div><p class="small">Click a target row to replay the exact raw responses. The primary outcome is the predetermined R1.</p><div class="table-wrap"><table><thead><tr><th>Target</th><th>Source</th><th>R1 / gold</th><th>C correct</th><th>F correct</th><th>C-risk</th><th>F-risk</th><th>Disagree.</th><th>Outcome</th></tr></thead><tbody>'+s.rows.map(r=>'<tr data-target="'+r.id+'"><td><button data-target="'+r.id+'" class="secondary" style="padding:5px 8px;min-height:30px">'+r.id+'</button></td><td>'+escape(r.source)+'</td><td>'+escape(r.answer)+' / '+escape(r.gold)+'</td><td>'+r.C.correct+'/'+r.C.valid+'</td><td>'+r.F.correct+'/'+r.F.valid+'</td><td>'+fmt(r.C.risk)+'</td><td>'+fmt(r.F.risk)+'</td><td>'+fmt(r.uncertainty.disagreement)+'</td><td>'+pill(r.outcome?'Incorrect':'Correct',r.outcome?'bad':'ok')+'</td></tr>').join('')+'</tbody></table></div></section>'+
 '<section class="card"><h2>Failure cases, sensitivity & limitations</h2><div class="grid cols3"><div class="stat-block"><h3>One aligned warning</h3><p>Phi T002: one of three C probes failed (P008), target 135 vs. 145. Removing T002 leaves constant C scores; AP(C) is not estimable under the V2 implementation.</p><button data-action="signal">Inspect T002</button></div><div class="stat-block"><h3>Three missed target errors</h3><p>Phi T001, T003 and T004 each passed all C probes but had incorrect R1 answers. Passing checks is not sufficient.</p><button data-action="miss">Inspect T001</button></div><div class="stat-block"><h3>Near ceiling & selection</h3><p>Very few probe errors; development targets selected using prior Phi outcomes. No matched-difficulty certification or prospective holdout.</p><button data-action="go-progress">See next phase</button></div></div><div class="divider"></div><p><b>Conclusion:</b> Phase-I feasibility established. Neither research hypothesis is established. Future testing requires independent route-level annotation, empirical difficulty calibration, fair uncertainty sampling and a frozen untouched cohort.</p><p class="small">Source: evidence/2026-10-30-cf-pilot/REPORT.md and independent_audit.json, preserved in this package; archive run files are contained in the unchanged upstream ZIP.</p><details><summary>Run provenance & exact hashes</summary><pre>'+escape(JSON.stringify({model:model.model,sourcePaths:model.sourcePaths,sha256:model.hashes,configuration:model.analysis.configuration},null,2))+'</pre></details></section>';
}
function progress(){
 const row=(title,status,desc,source)=>'<div class="progress-item"><div><h3>'+title+'</h3>'+pill(status,status==='COMPLETED'?'ok':status==='PARTIAL'?'warn':'neutral')+'</div><div><p>'+desc+'</p><div class="small"><b>Evidence:</b> '+source+'</div></div></div>';
 return header('04 / IMPLEMENTATION STATUS','What is genuinely complete?','Status is evidence-based, not a percentage. The working demonstrator is deliberately separate from unresolved scientific validation.')+
 '<section class="card"><h2>Implementation and research modules</h2>'+
 row('Benchmark selection & frozen pilot bank','COMPLETED','12 selected GSM8K targets; 72 standalone candidate C/F questions with stable IDs and SHA-256 mappings.','review/v2-cf-* files; all hashes checked while building archive.')+
 row('Local inference & immutable records','COMPLETED','Two locally run models, 216 terminal completions. Node runner and LM Studio interface; raw response, model and termination metadata retained.','Four responses.jsonl and manifests in upstream release; audited 30 Oct report.')+
 row('Extraction, grading & risk calculation','COMPLETED','V2 code grades recorded numeric answers and computes C/F failure fractions; invalid responses excluded. Corrected mapping and ambiguity recorded.','scripts/v2-cf-score-lib.mjs; corrected probe CSVs; 144 grades cross-checked.')+
 row('Archive metrics & offline demonstration','COMPLETED','Replays measured records, recomputes AP from target-level scores, exposes counterexamples and separates simulation.','analysis.json, per-target-results.csv, independent_audit.json; demo tests.')+
 row('Live demonstration interface','PARTIAL','Local model detection and sequential call integration implemented; mock API and error-path testing can verify the interface. Actual hardware/model execution must be checked on presenter’s LM Studio.','server.mjs; integration tests; no new real model runs are claimed here.')+
 row('Independent C/F necessity review','PENDING','Review across alternative valid routes, resolve semantic ambiguities including P021 and retain actual independent decisions.','Probe key metadata: NOT_PROVIDED; report §7 limitations.')+
 row('Difficulty calibration & independent holdout','PENDING','Generate harder matched controls; freeze selection and settings before outcome observation; ensure adequate error events.','Probe metadata: NOT_MEASURED; selected post-outcome development cohort.')+
 row('Hypothesis testing & predictive modeling','PENDING','Compare C and F; test added predictive value beyond uncertainty on held-out targets with equal inference budgets. No trained/calibrated risk-probability claim.','PPT hypotheses and audited analysis warnings.')+
 row('Transfer, replication & publication','PENDING','Evaluate other datasets/models such as SVAMP; report prospective findings only after validation.','Phase-I report future work and release notes.')+
 '</section><section class="card"><h2>5-minute presentation route</h2><p><b>0:00–0:40</b> Explain C vs. F and H1/H2. <b>0:40–2:15</b> Replay T002 and discuss C-risk 1/3 before revealing 135 vs. 145. <b>2:15–3:00</b> Replay missed error T001. <b>3:00–4:15</b> Evidence: AP, Qwen zero errors, limitations. <b>4:15–5:00</b> Simulation or live connection detection and pending work.</p><button class="primary" data-action="signal">Start with T002 →</button></section>';
}
function preset(kind){
 state.page='lab';state.mode='archive';state.archModel='phi';state.target=kind==='signal'?'T002':'T001';resetView();render();window.scrollTo({top:0,behavior:'instant'});
}
async function request(path,body){
 const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const data=await r.json();if(!r.ok)throw Error(data.error??'Request failed');return data;
}
async function detect(){
 state.busy=true;state.connection='Checking /v1/models…';state.liveError='';render();
 try{
  const x=await request('/api/models',{endpoint:state.endpoint});
  state.models=x.models;state.endpoint=x.endpoint;
  if(!state.models.includes(state.liveModel))state.liveModel=state.models[0]??'';
  state.connection=state.models.length?'Detected '+state.models.length+' model ID(s). Select the loaded model.':'Local server reached, but no model ID was advertised. Load a model in LM Studio.';
  resetView();
 }catch(e){state.models=[];state.liveModel='';state.connection='';state.liveError=e.message;}
 finally{state.busy=false;render();}
}
async function execute(){
 if(state.busy)return;
 state.busy=true;state.reveal=false;state.stage=0;state.liveError='';cancelRequested=false;render();
 const serial=++runSerial;
 try{
  if(state.mode!=='live'){
   for(let i=0;i<=5;i++){if(serial!==runSerial)return;state.stage=i;render();await sleep(320);}
   state.stage=5;notify(state.mode==='simulation'?'Instructional scores ready. Reveal hypothetical outcome.':'Archived pipeline replayed. Reveal the designated target outcome.');
  }else{
   const t=p(),run={target:t.target,model:state.liveModel,mode:'LIVE_LOCAL_DEVELOPMENT',sessionId:globalThis.crypto?.randomUUID?.()??String(Date.now()),createdAt:new Date().toISOString(),endpoint:state.endpoint,settings:{temperature:Number(state.temperature),maxTokens:Number(state.maxTokens)},status:'RUNNING',probes:[],repeats:[]};
   state.liveRuns.push(run);
   const invoke=async(id)=>request('/api/infer',{id,sessionId:run.sessionId,model:run.model,endpoint:run.endpoint,...run.settings});
   state.stage=1;render();
   for(const q of t.probes){
    if(cancelRequested)break;
    try{const x=await invoke(q.id);run.probes.push(x);if(x.journalError)notify(x.journalError);if(x.event.status!=='finished'){state.liveError=x.event.error??'Provider failure';break;}}
    catch(e){state.liveError=e.message;run.probes.push({id:q.id,event:{status:'failed',error:e.message},grade:{status:'API_ERROR',value:null}});break;}
    render();
   }
   for(let i=2;i<=4;i++){state.stage=i;render();await sleep(200);}
   if(!state.liveError&&!cancelRequested){
    state.stage=5;render();
    for(let i=1;i<=3;i++){
     if(cancelRequested)break;
     const id=t.target+'_R'+i;
     try{const x=await invoke(id);run.repeats.push(x);if(x.journalError)notify(x.journalError);if(x.event.status!=='finished'){state.liveError=x.event.error??'Provider failure';break;}}
     catch(e){state.liveError=e.message;run.repeats.push({id,event:{status:'failed',error:e.message},grade:{status:'API_ERROR',value:null}});break;}
     render();
    }
   }
   run.status=cancelRequested?'STOPPED':state.liveError?'INCOMPLETE_PROVIDER_FAILURE':run.probes.length===6&&run.repeats.length===3?'REQUESTS_COMPLETED':'INCOMPLETE';
   run.completedAt=new Date().toISOString();
   notify(run.status==='REQUESTS_COMPLETED'?'Local requests completed. Invalid grades remain distinct.':'Incomplete run retained; remaining calls are missing.');
  }
 }catch(e){state.liveError=e.message;notify(e.message);}finally{state.busy=false;render();}
}
function save(name,content,type){
 const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');
 a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);notify('Export prepared: '+name);
}
function exportObject(){
 const t=p(),m=measurement(),model=state.mode==='archive'?D.models[state.archModel]:null;
 return {schema:1,exportedAt:new Date().toISOString(),mode:state.mode==='archive'?'ARCHIVED_MEASURED_PILOT':state.mode==='simulation'?'INSTRUCTIONAL_SIMULATION_NOT_EVIDENCE':'LIVE_LOCAL_DEVELOPMENT',scientificStatus:'Development only; candidate C/F labels; warning scores not probabilities',target:t,model:model?model.model:state.mode==='live'?state.liveModel:'hypothetical',source:model?{paths:model.sourcePaths,sha256:model.hashes,probeManifest:model.probeManifest,targetManifest:model.targetManifest}:null,records:m.r,missing:{probes:t.probes.filter(q=>!m.r.probes.some(x=>x.id===q.id)).map(q=>q.id),repeats:[1,2,3].map(i=>t.target+'_R'+i).filter(id=>!m.r.repeats.some(x=>x.id===id))},scores:m.risk,uncertainty:m.u,primaryOutcome:m.y,simulation:state.mode==='simulation'?{hypotheticalOutcome:state.simOutcome,syntheticAnswers:state.simValues,probeOverrides:state.sim}:null};
}
const csvCell=v=>{const s=String(v??'');return '"'+(/^[=+@-]/.test(s)?"'"+s:s).replaceAll('"','""')+'"';};
const csv=rows=>rows.map(r=>r.map(csvCell).join(',')).join('\r\n')+'\r\n';
function exportCurrent(kind){
 const x=exportObject(),name='BE_'+state.mode+'_'+state.target;
 if(kind==='json')save(name+'.json',JSON.stringify(x,null,2),'application/json');
 else if(kind==='csv'){
  const rows=[['mode','model','question_id','arm','question','gold','extracted','status','finish_reason','parser']];
  for(const q of x.target.probes){const r=x.records.probes.find(z=>z.id===q.id);rows.push([x.mode,x.model,q.id,q.arm,q.question,state.mode==='simulation'?'':q.gold_answer,r?.grade?.value,r?.grade?.status??'NOT_RUN',r?.event?.finish_reason,r?.grade?.parse_reason]);}
  for(let i=1;i<=3;i++){const id=x.target.target+'_R'+i,r=x.records.repeats.find(z=>z.id===id);rows.push([x.mode,x.model,id,'TARGET',x.target.question,state.mode==='simulation'?'':x.target.gold,r?.grade?.value,state.mode==='simulation'?'SYNTHETIC':r?.grade?.status??'NOT_RUN',r?.event?.finish_reason,r?.grade?.parse_reason]);}
  save(name+'.csv',csv(rows),'text/csv;charset=utf-8');
 }else{
  const html='<!doctype html><html><meta charset="utf-8"><title>BE Phase I Experiment Record</title><style>body{font-family:Segoe UI,Arial;margin:40px;color:#14293a} pre{white-space:pre-wrap;overflow-wrap:anywhere} h1{color:#087e78}</style><h1>BE Phase I · Experiment report</h1><p><b>'+escape(x.mode)+'</b> · '+escape(x.model)+' · '+escape(x.target.target)+'</p><p>'+escape(x.scientificStatus)+'</p><h2>Target</h2><p>'+escape(x.target.question)+'</p><h2>Computed scores and outcome</h2><pre>'+escape(JSON.stringify({scores:x.scores,uncertainty:x.uncertainty,primaryOutcome:x.primaryOutcome},null,2))+'</pre><h2>Full records & provenance</h2><pre>'+escape(JSON.stringify(x,null,2))+'</pre></html>';
  save(name+'.html',html,'text/html;charset=utf-8');
 }
}
function exportCohort(){
 const k=state.evidenceModel,s=summaries[k];
 save('BE_measured_cohort_'+k+'.csv',csv([['mode','model','target','source','R1','gold','Ccorrect','Cvalid','C_risk','Fcorrect','Fvalid','F_risk','disagreement','entropy_bits','normalized_entropy','target_error'],...s.rows.map(r=>['ARCHIVED_MEASURED_PILOT',D.models[k].model,r.id,r.source,r.answer,r.gold,r.C.correct,r.C.valid,r.C.risk,r.F.correct,r.F.valid,r.F.risk,r.uncertainty.disagreement,r.uncertainty.entropy,r.uncertainty.normalized,r.outcome])]),'text/csv;charset=utf-8');
}
function simPreset(kind){
 state.sim={};state.simOutcome=kind==='sim-pass'?'0':'1';state.simValues=kind==='sim-signal'?['135','125','135']:['135','135','135'];
 if(kind==='sim-signal')state.sim[p().probes.find(x=>x.arm==='C').id]='INCORRECT';
 state.stage=4;state.reveal=false;render();
}
document.addEventListener('click',async e=>{
 const b=e.target.closest('button,[data-target]');if(!b)return;
 if(b.disabled)return;
 if(b.id==='present'){
  const active=document.body.classList.toggle('presenting');
  b.textContent=active?'Exit presentation ⛶':'Presentation mode ⛶';
  try{if(active&&!document.fullscreenElement)await document.documentElement.requestFullscreen();else if(!active&&document.fullscreenElement)await document.exitFullscreen();}catch{}
  return;
 }
 if(b.dataset.page){setPage(b.dataset.page);return;}
 if(b.dataset.mode){if(state.busy)return;state.mode=b.dataset.mode;resetView();render();return;}
 if(b.dataset.target&&!state.busy){state.mode='archive';state.archModel=state.evidenceModel;state.target=b.dataset.target;state.page='lab';resetView();render();window.scrollTo({top:0,behavior:'instant'});return;}
 if(b.dataset.probe){const d=$('probe-'+b.dataset.probe);if(d){d.open=true;d.scrollIntoView({behavior:'smooth',block:'center'});}return;}
 const a=b.dataset.action;if(!a)return;
 if(a==='cancel'){cancelRequested=true;notify('Will stop after the current local request.');return;}
 if(state.busy)return;
 if(a==='go-lab')setPage('lab');
 else if(a==='go-evidence')setPage('evidence');
 else if(a==='go-progress')setPage('progress');
 else if(a==='signal'||a==='miss')preset(a);
 else if(a==='detect')await detect();
 else if(a==='execute')await execute();
 else if(a==='reveal'){state.reveal=!state.reveal;state.stage=state.reveal?6:5;render();}
 else if(a.startsWith('sim-'))simPreset(a);
 else if(['json','csv','report'].includes(a))exportCurrent(a);
 else if(a==='cohort-csv')exportCohort();
});
document.addEventListener('change',e=>{
 const el=e.target;
 if(state.busy)return;
 if(el.id==='archmodel'){state.archModel=el.value;resetView();render();}
 else if(el.id==='target'){state.target=el.value;resetView();render();}
 else if(el.id==='evidencemodel'){state.evidenceModel=el.value;render();}
 else if(el.id==='endpoint'){state.endpoint=el.value;state.models=[];state.liveModel='';state.connection='Detect models for the changed endpoint.';resetView();if($('livemodel')){$('livemodel').innerHTML='<option value="">Detect models first</option>';$('livemodel').disabled=true;}if($('execute'))$('execute').disabled=true;}
 else if(el.id==='livemodel'){state.liveModel=el.value;resetView();render();}
 else if(el.id==='temperature')state.temperature=Number(el.value);
 else if(el.id==='maxtokens')state.maxTokens=Number(el.value);
 else if(el.id==='simout'){state.simOutcome=el.value;render();}
 else if(el.dataset.sim){state.sim[el.dataset.sim]=el.value;render();}
 else if(el.dataset.simValue!==undefined){state.simValues[Number(el.dataset.simValue)]=el.value;render();}
});
document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement&&document.body.classList.contains('presenting')){document.body.classList.remove('presenting');$('present').textContent='Presentation mode ⛶';}});
render();
})();
