import { readFile,writeFile } from 'node:fs/promises';
import { args,readJSON,readJSONL,sha256,writeJSON } from '../src/io.mjs';
import { freshProbe,freshCalibratedProbe,probeTextKey } from '../src/probes.mjs';
import { validateTargets } from '../src/study.mjs';
import { collectExposures,assertUnexposed } from '../src/integrity.mjs';
import { codeDigest } from '../src/runner.mjs';
const a=args(),configPath=a.config??'config/study.json',cfg=await readJSON(configPath),cal=await readJSON(a.calibration??'derived/probe-calibration.json');
if(cal.synthetic || cal.config_sha256!==sha256(await readFile(configPath)))throw new Error('Real calibration under current config required');
if(cal.code_sha256!==await codeDigest() || cal.manifest_sha256!==sha256(await readFile(a['calibration-manifest']??'review/calibration-candidates.jsonl')))throw new Error('Calibration code/input manifest provenance mismatch');
const calibrationForms=await readJSONL(a['calibration-manifest']??'review/calibration-candidates.jsonl');
const calibrationTexts=new Set(calibrationForms.map(p=>probeTextKey(p.question)));
const targets=await readJSONL(a.reviewed??'review/reviewed-targets.jsonl');
const exposure=await collectExposures();assertUnexposed(targets,exposure);
const pilot=await readJSONL('data/reviewed_pilot.jsonl'),exposed=new Set(pilot.map(r=>r.target.question.trim()));
const c=cfg.calibration,forms=cal.groups,diagnostics=[];
const get=(role,skill,level,model)=>forms[`${role}:${skill}:${level}:${model}`];
const eligible=(skill,level)=>cfg.models.every(m=>{
  const g=get('selection',skill,level,m.id);
  return g&&g.valid>=c.minimum_valid_per_model&&g.pass_rate>=c.pass_rate_min&&g.pass_rate<=c.pass_rate_max;
});
const result=[];
for(const t of targets) {
  if(exposed.has(t.question.trim()))throw new Error(`Pilot-contaminated target: ${t.id}`);
  if(t.review?.status!=='APPROVED'||t.necessary_skills?.length!==3||!t.eligible_control_skills?.length||t.near_miss_skills?.length!==3||t.near_miss_justifications?.length!==3)throw new Error(`Review/three necessary skills pending: ${t.id}`);
  if(new Set(t.near_miss_skills).size!==3 || t.near_miss_skills.some(s=>t.necessary_skills.includes(s)||t.eligible_control_skills.includes(s)) ||
     t.near_miss_justifications.some(note=>typeof note!=='string'||note.trim().length<12))
    throw new Error(`Invalid near-miss reviewer exclusions/rationales: ${t.id}`);
  const B=[],C=[],D=[],F=[];
  const usedTexts=new Set(calibrationTexts);
  for(let i=0;i<3;i++) {
    const skill=t.necessary_skills[i];
    const levels=c.levels.filter(l=>eligible(skill,l)).sort((l,r)=>{
      const dist=k=>cfg.models.reduce((s,m)=>s+Math.abs(get('selection',skill,k,m.id).pass_rate-0.6),0);
      return dist(l)-dist(r)||l-r;});
    let selected=null;
    for(const level of levels) {
      const p=freshCalibratedProbe(skill,level,`${cfg.seed}:${t.id}:C:${i}`,t,cfg,usedTexts);
      if(!p)continue;
      for(const controlSkill of [...t.eligible_control_skills].sort()) {
        if(t.necessary_skills.includes(controlSkill)||t.near_miss_skills.includes(controlSkill))continue;
        for(const dl of c.levels.filter(l=>eligible(controlSkill,l))) {
          if(!cfg.models.every(m=>Math.abs(get('selection',skill,level,m.id).pass_rate-get('selection',controlSkill,dl,m.id).pass_rate)<=c.max_match_gap))continue;
          const q=freshCalibratedProbe(controlSkill,dl,`${cfg.seed}:${t.id}:D:${i}`,t,cfg,new Set([...usedTexts,probeTextKey(p.question)]));
          if(!q)continue;
          const ratio=q.question.length/p.question.length;
          if(ratio<c.length_ratio_min||ratio>c.length_ratio_max)continue;
          // Near-miss control is topically plausible but judged nonessential for this target.
          // It is chosen without looking at any final-test response or correctness label.
          const nearSkill=t.near_miss_skills[i];let near=null;
          for(const fl of c.levels.filter(l=>eligible(nearSkill,l))) {
            if(!cfg.models.every(m=>Math.abs(get('selection',skill,level,m.id).pass_rate-get('selection',nearSkill,fl,m.id).pass_rate)<=c.max_match_gap))continue;
            const f=freshCalibratedProbe(nearSkill,fl,`${cfg.seed}:${t.id}:F:${i}`,t,cfg,new Set([...usedTexts,probeTextKey(p.question),probeTextKey(q.question)]));
            if(!f)continue;
            const fr=f.question.length/p.question.length;
            if(fr<c.length_ratio_min||fr>c.length_ratio_max)continue;
            near={f,fr};break;
          }
          if(!near)continue;
          selected={p,q,f:near.f,ratio,near_ratio:near.fr};break;
        } if(selected)break;
      } if(selected)break;
    }
    if(!selected)throw new Error(`No measured C/D/F difficulty/length match for ${t.id}:${skill}. Stop, do not relax using test outcomes.`);
    // Validation data veto the prespecified selected pair; never search again
    // on validation outcomes if it fails.
    if(!cfg.models.every(m=>{
      const x=get('validation',selected.p.skill,selected.p.level,m.id),y=get('validation',selected.q.skill,selected.q.level,m.id);
      const z=get('validation',selected.f.skill,selected.f.level,m.id);
      return x&&y&&z&&x.valid>=c.minimum_valid_per_model&&y.valid>=c.minimum_valid_per_model&&z.valid>=c.minimum_valid_per_model&&
        Math.abs(x.pass_rate-y.pass_rate)<=c.validation_max_match_gap&&Math.abs(x.pass_rate-z.pass_rate)<=c.validation_max_match_gap;
    }))throw new Error(`Independent calibration validation failed for ${t.id}:${skill}; amendment/new development data required`);
    const original=t.elementary?.[i];
    for(const p of [selected.p,selected.q,selected.f])usedTexts.add(probeTextKey(p.question));
    const elementary=original?.skill===skill&&!usedTexts.has(probeTextKey(original.question))?original:
      freshProbe(skill,0,`${cfg.seed}:${t.id}:B:${i}`,t,{excludedQuestions:usedTexts});
    if(!elementary)throw new Error('No elementary candidate passes disclosure screen');
    usedTexts.add(probeTextKey(elementary.question));
    B.push({...elementary,id:`${t.id}-B-${i}`});
    C.push({...selected.p,id:`${t.id}-C-${i}`,calibration_key:`${skill}:${selected.p.level}`});
    D.push({...selected.q,id:`${t.id}-D-${i}`,calibration_key:`${selected.q.skill}:${selected.q.level}`,paired_id:`${t.id}-C-${i}`});
    F.push({...selected.f,id:`${t.id}-F-${i}`,calibration_key:`${selected.f.skill}:${selected.f.level}`,paired_id:`${t.id}-C-${i}`,relation:'same-topic-but-not-required; human judgment pending final probe review'});
    diagnostics.push({target_id:t.id,skill,C_level:selected.p.level,D_skill:selected.q.skill,D_level:selected.q.level,length_ratio:selected.ratio,F_skill:selected.f.skill,F_level:selected.f.level,F_length_ratio:selected.near_ratio});
  }
  result.push({...t,probes:{B,C,D,F},review:{...t.review,status:'FINAL PROBE REVIEW PENDING'}});
}
// This output requires a second actual review of the concrete chosen probes.
validateTargets(result);
await writeFile(a.out??'review/matched-targets.pending.jsonl',result.map(r=>JSON.stringify(r)).join('\n')+'\n',{flag:'wx'});
await writeJSON('derived/matching-diagnostics.json',diagnostics);
console.log('Prepared matched-targets.pending.jsonl. Actual review of chosen probes and semantic splits required before freeze.');
