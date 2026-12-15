/** Mechanical gates only. These cannot authenticate reviewers or a public registration. */
import {readFile} from 'node:fs/promises';
import {sha256,readJSON,readJSONL} from './io.mjs';
import {validateCalibration,assertCompleteJobs,assertRunProvenance} from './integrity.mjs';
import {makeCalibrationJobs} from './study.mjs';
import {classify} from './outcomes.mjs';
const hash = async p => sha256(await readFile(p));
export async function reviewerEvidence(approval) {
  if(approval.status!=='APPROVED'||new Set(approval.reviewer_ids??[]).size<2) throw new Error('Independent human approval pending');
  const paths=approval.evidence_paths??[];
  if(paths.length<2||new Set(paths).size!==paths.length) throw new Error('Two distinct independent reviewer evidence files required');
  const evidence={};
  for(const p of paths) {if(typeof p!=='string'||!p.startsWith('review/')||p.includes('..')||p.includes('\\'))throw new Error('Review evidence must be a relative review/ path');evidence[p]=await hash(p);}
  if(new Set(Object.values(evidence)).size<2)throw new Error('Reviewer evidence files have identical contents');
  return evidence;
}
export function requireSameEvidence(actual,expected) {
  if(!expected||JSON.stringify(Object.entries(actual).sort())!==JSON.stringify(Object.entries(expected).sort()))throw new Error('Reviewer evidence changed after freeze');
}
export function validateMatchedForms(targets,cfg,groups,calibrationForms) {
  const c=cfg.calibration, key=p=>String(p.question).normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  const texts=new Set(calibrationForms.map(key));
  for(const t of targets)for(let i=0;i<3;i++){
    const p=t.probes.C[i];
    for(const q of [p,t.probes.D[i],t.probes.F[i]]){
      if(texts.has(key(q)))throw new Error(`Study probe reuses calibration wording: ${t.id}`);
      if(q.calibration_key!==`${q.skill}:${q.level}`||!c.skills.includes(q.skill)||!c.levels.includes(q.level))throw new Error(`Invalid calibration key: ${t.id}`);
      const ratio=q.question.length/p.question.length;
      if(ratio<c.length_ratio_min||ratio>c.length_ratio_max)throw new Error(`Probe length mismatch: ${t.id}`);
      for(const m of cfg.models)for(const role of ['selection','validation']){
        const x=groups[`${role}:${p.calibration_key}:${m.id}`],y=groups[`${role}:${q.calibration_key}:${m.id}`];
        const valid=g=>g&&Number.isInteger(g.valid)&&g.valid>=c.minimum_valid_per_model&&Number.isFinite(g.pass_rate)&&g.pass_rate>=0&&g.pass_rate<=1;
        if(!valid(x)||!valid(y))throw new Error(`Missing valid measured calibration: ${t.id}`);
        if(role==='selection'&&[x,y].some(g=>g.pass_rate<c.pass_rate_min||g.pass_rate>c.pass_rate_max))throw new Error(`Calibration ceiling/floor: ${t.id}`);
        if(Math.abs(x.pass_rate-y.pass_rate)>(role==='selection'?c.max_match_gap:c.validation_max_match_gap)+1e-12)throw new Error(`Calibration difficulty mismatch: ${t.id}`);
      }
    }
  }
}
export async function checkCalibration(targets,cfg,configHash,codeHash,reportPath='derived/probe-calibration.json') {
  const report=await readJSON(reportPath);
  if(report.synthetic!==false||report.config_sha256!==configHash||report.code_sha256!==codeHash||!report.run_path||!report.calibration_manifest_path)throw new Error('Measured calibration provenance pending');
  const run=report.run_path,input=report.calibration_manifest_path;
  const forms=await readJSONL(input);validateCalibration(forms,cfg);
  const m=await readJSON(`${run}/manifest.json`),events=await readJSONL(`${run}/events.jsonl`);
  if(m.mode!=='live'||m.identity!==report.run_identity||report.events_sha256!==await hash(`${run}/events.jsonl`)||report.manifest_sha256!==await hash(input))throw new Error('Calibration raw inputs mismatch');
  assertRunProvenance(m,events,cfg,codeHash);assertCompleteJobs(m.jobs,makeCalibrationJobs(forms,cfg.models));
  const done=new Map(events.filter(e=>e.event==='attempt_finished'&&e.terminal).map(e=>[e.job_id,e]));
  const groups={};
  for(const j of m.jobs){const k=`${j.calibration_role}:${j.calibration_key}:${j.model}`,g=groups[k]??={valid:0,correct:0};const o=classify(done.get(j.id)?.response,j.gold_answer);g.valid+=Number(o.evaluable);g.correct+=Number(o.evaluable&&o.label===0);}
  for(const g of Object.values(groups))g.pass_rate=g.valid?g.correct/g.valid:null;
  validateMatchedForms(targets,cfg,groups,forms);
  return {report_sha256:await hash(reportPath),events_sha256:report.events_sha256,manifest_sha256:report.manifest_sha256};
}
export function validateRegistration(record,expected) {
  if(record.status!=='ATTESTED_BY_INVESTIGATORS'||!record.registry_url||!/^https:\/\/[^\s]+$/.test(record.registry_url)||!record.registration_id||!record.attested_by||!record.registered_at||!Number.isFinite(Date.parse(record.registered_at)))throw new Error('Public preregistration/Stage-1 evidence pending');
  if(!record.manual_verification_completed||!record.precision_approved||!record.no_final_outcomes_seen)throw new Error('Investigator precision/registration attestation pending');
  for(const [k,v] of Object.entries(expected))if(record[k]!==v)throw new Error(`Registration binding mismatch: ${k}`);
  if(Date.parse(record.registered_at)>Date.now())throw new Error('Registration timestamp is in the future');
}
export async function testAuthorization({registrationPath,freezePath,fitPath,configHash,manifestHash,codeHash}) {
  const fit=await readJSON(fitPath);
  if(fit.synthetic!==false||!fit.development_frozen||fit.config_sha256!==configHash||fit.manifest_sha256!==manifestHash||fit.code_sha256!==codeHash)throw new Error('Real development-only fitted models and thresholds must be frozen before final inference');
  const record=await readJSON(registrationPath);
  const expected={config_sha256:configHash,manifest_sha256:manifestHash,code_sha256:codeHash,freeze_sha256:await hash(freezePath),development_models_sha256:await hash(fitPath)};
  validateRegistration(record,expected);
  if(!record.registry_evidence_path||!record.registry_evidence_sha256||await hash(record.registry_evidence_path)!==record.registry_evidence_sha256)throw new Error('Saved external registry evidence mismatch');
  return {...expected,registration_sha256:await hash(registrationPath)};
}
