import { sha256 } from './io.mjs';
import { numericAnswer } from './outcomes.mjs';
export const TARGET_INSTRUCTION='Solve this mathematics problem independently. Give brief working if needed. End with separate lines FINAL: <numeric answer> and CONFIDENCE: <integer 0 through 100>.';
export const PROBE_INSTRUCTION='Solve this mathematics problem independently. End with the exact field FINAL: <numeric answer>.';
export const STUDY_SPECS={
  A:['model_index','confidence','consistency4','entropy4','valid4','primary_agreement4'],
  B:['model_index','confidence','consistency4','entropy4','valid4','primary_agreement4','B_pass','B_valid'],
  C:['model_index','confidence','consistency4','entropy4','valid4','primary_agreement4','C_pass','C_valid'],
  D:['model_index','confidence','consistency4','entropy4','valid4','primary_agreement4','D_pass','D_valid'],
  E:['model_index','confidence','consistency7','entropy7','valid7','primary_agreement7'],
  F:['model_index','confidence','consistency4','entropy4','valid4','primary_agreement4','F_pass','F_valid'],
};
export function validateTargets(targets, {live=false}={}) {
  const ids=new Set(),groups=new Map();
  for(const t of targets) {
    if(typeof t?.id!=='string' || !t.id.trim()) throw new Error('Target ID must be a nonempty string');
    if(ids.has(t.id)) throw new Error('Duplicate target ID'); ids.add(t.id);
    const probeIds=new Set(),probeTexts=new Set();
    if(!t.id || !t.question || numericAnswer(t.gold_answer)===null || !t.template_group) throw new Error('Invalid target or missing semantic group');
    if(!['development_fit','development_threshold','test','transfer','smoke'].includes(t.split)) throw new Error('Invalid split');
    const split=groups.get(t.template_group);
    if(split && split!==t.split) throw new Error(`Template group crosses splits: ${t.template_group}`);
    groups.set(t.template_group,t.split);
    for(const set of ['B','C','D','F']) {
      if(t.probes?.[set]?.length!==3) throw new Error(`Exactly three ${set} probes required`);
      for(const p of t.probes[set]) {
        if(typeof p.id!=='string' || !p.id.trim() || typeof p.question!=='string' || !p.question.trim() || numericAnswer(p.gold_answer)===null) throw new Error('Invalid probe');
        if(probeIds.has(p.id)) throw new Error(`Duplicate probe ID within target: ${t.id}`);
        probeIds.add(p.id);
        const normalized=p.question.replace(/\s+/g,' ').trim().toLowerCase();
        if(probeTexts.has(normalized)) throw new Error(`Duplicate probe wording across conditions: ${t.id}`);
        probeTexts.add(normalized);
        if(normalized===t.question.replace(/\s+/g,' ').trim().toLowerCase()) throw new Error('Probe repeats target question');
        if(live && (!p.calibration_key && set!=='B')) throw new Error('Missing calibration evidence');
        if(live && set!=='B' && p.human_review!=='APPROVED') throw new Error('Exact matched probe requires real human sign-off');
        if(live && (set==='D'||set==='F') && p.paired_id!==`${t.id}-C-${t.probes[set].indexOf(p)}`) throw new Error('Matched control is not paired to target-specific C probe');
      }
    }
    if(live && (!Array.isArray(t.necessary_skills) || t.necessary_skills.length!==3 ||
      new Set(t.necessary_skills).size!==3 || t.probes.C.some((p,i)=>p.skill!==t.necessary_skills[i]) ||
      !Array.isArray(t.eligible_control_skills) || t.probes.D.some(p=>!t.eligible_control_skills.includes(p.skill)||t.necessary_skills.includes(p.skill)))) throw new Error('Prerequisite/control skill assignment mismatch');
    if(live && (!Array.isArray(t.near_miss_skills) || t.near_miss_skills.length!==3 || new Set(t.near_miss_skills).size!==3 ||
      !Array.isArray(t.near_miss_justifications) || t.near_miss_justifications.length!==3 ||
      t.near_miss_justifications.some(note=>typeof note!=='string'||note.trim().length<12) ||
      t.near_miss_skills.some(skill=>t.necessary_skills?.includes(skill)||t.eligible_control_skills?.includes(skill)) ||
      t.probes.F.some((p,i)=>p.skill!==t.near_miss_skills[i]))) throw new Error('Near-miss controls require three independently reviewed nonnecessary same-topic skills and rationales');
    if(live && (t.review?.status!=='APPROVED' || !t.review.reviewer_1 || !t.review.reviewer_2 ||
      t.review.reviewer_1===t.review.reviewer_2 || !['gold_validated','prerequisite_relevance','alternative_routes_checked','control_unrelatedness','near_miss_same_topic_checked','near_miss_exclusion_checked','disclosure_checked'].every(k=>t.review[k]===true))) throw new Error('Actual independent human review is pending');
  }
  return true;
}
export function makeJobs(targets,models,phase) {
  const jobs=[];
  for(const t of targets.filter(t=>phase==='all'||t.split===phase)) for(const model of models) {
    for(let ordinal=0;ordinal<7;ordinal++) jobs.push({target_id:t.id,model:model.id,split:t.split,kind:'target',ordinal,
      prompt:`${TARGET_INSTRUCTION}\n\n${t.question}`,gold_answer:t.gold_answer});
    for(const set of ['B','C','D','F']) t.probes[set].forEach((p,ordinal)=>jobs.push({
      target_id:t.id,model:model.id,split:t.split,kind:`probe:${set}`,ordinal,probe_id:p.id,
      prompt:`${PROBE_INSTRUCTION}\n\n${p.question}`,gold_answer:p.gold_answer}));
  }
  // Primary call is executed first. Subsequent calls have deterministic shuffled
  // order per item/model to avoid systematic probe-condition time confounding.
  const byItem=new Map();
  jobs.forEach(j=>{const key=`${j.target_id}:${j.model}`;if(!byItem.has(key))byItem.set(key,[]);byItem.get(key).push(j);});
  return [...byItem.values()].flatMap(js=>[js[0],...js.slice(1).sort((a,b)=>
    sha256(JSON.stringify([a.target_id,a.model,a.kind,a.ordinal])).localeCompare(sha256(JSON.stringify([b.target_id,b.model,b.kind,b.ordinal]))))])
    .map(j=>({...j,id:sha256(JSON.stringify([j.target_id,j.model,j.kind,j.ordinal,j.prompt])).slice(0,32),prompt_sha256:sha256(j.prompt)}));
}
export function makeCalibrationJobs(probes,models) {
  return probes.flatMap(p=>models.map(model=>({id:sha256(`${p.id}:${model.id}`).slice(0,32),
    target_id:p.id,model:model.id,split:'probe_calibration',kind:'probe:calibration',ordinal:0,probe_id:p.id,
    calibration_key:`${p.skill}:${p.level}`,calibration_role:p.calibration_role,
    prompt:`${PROBE_INSTRUCTION}\n\n${p.question}`,gold_answer:p.gold_answer})));
}
export function reservedCost(job,config) {
  const price=config.models.find(m=>m.id===job.model);
  if(!price) throw new Error('Unknown model price/configuration');
  if(config.provider==='lmstudio') {
    const input=Buffer.byteLength(job.prompt,'utf8')+512;
    const output=job.kind==='target'?config.decoding.target_max_tokens:config.decoding.probe_max_tokens;
    return {input,output,usd:0}; // local inference has no provider token fee, but not zero electricity/hardware cost.
  }
  if(!(price.input_per_million>0) || !(price.output_per_million>0)) throw new Error('Positive verified prices required');
  // Conservative byte-based input reservation plus envelope. Not a tokenizer.
  const input=Buffer.byteLength(job.prompt,'utf8')+512;
  const output=job.kind==='target'?config.decoding.target_max_tokens:config.decoding.probe_max_tokens;
  return {input,output,usd:(input*price.input_per_million+output*price.output_per_million)/1e6};
}
