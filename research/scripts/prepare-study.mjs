import { readFile, writeFile, access } from 'node:fs/promises';
import { readJSON, readJSONL, writeJSON, writeJSONL, sha256 } from '../src/io.mjs';
import { parseAnswer } from '../src/answer-parser.mjs';
import { SKILLS, makeProbe, legacySkill } from '../src/probes.mjs';
import { makeCalibrationBank } from '../src/calibration-bank.mjs';
const cfg=await readJSON('config/study.json');
try { await access('review/target-candidates.jsonl'); throw new Error('Review materials already exist. Refusing to overwrite potentially completed human work.'); }
catch(e) { if(e.code!=='ENOENT') throw e; }
const pilot=await readJSONL('data/reviewed_pilot.jsonl'), main=await readJSONL('data/reviewed_main.jsonl');
const known=new Map(main.map(r=>[r.target.question.trim(),r]));
const seen=new Set(pilot.map(r=>r.target.question.trim()));
const rawG=await readJSONL('data/raw/gsm8k_test.jsonl'), rawS=await readJSON('data/raw/svamp.json');
const candidates=[];
for(const [source,raw] of [['GSM8K',rawG],['SVAMP',rawS]]) {
  for(let index=0;index<raw.length;index++) {
    const r=raw[index], question=(r.question ?? `${r.Body} ${r.Question}`).trim();
    if(seen.has(question)) continue;
    const old=known.get(question);
    const id=`${source.toLowerCase()}-${String(index+1).padStart(4,'0')}`;
    candidates.push({id,source,source_row:index+1,question,
      gold_answer:parseAnswer(String(r.answer ?? r.Answer)).value,
      reference_solution:r.answer ?? r.Equation ?? null,
      candidate_skills:old?.skills?.map(s=>legacySkill(s.id)).filter(Boolean) ?? [],
      elementary:old?.prerequisite_probes.map(p=>({...p,id:`${id}-B-${p.id}`,skill:legacySkill(p.skill_id),human_review:'PENDING',provenance:undefined})) ?? [],
      template_group:null,split:null,necessary_skills:[],eligible_control_skills:[],near_miss_skills:[],near_miss_justifications:[],review:{status:'PENDING',reviewer_1:null,reviewer_2:null,adjudicator:null,
        gold_validated:false,prerequisite_relevance:false,alternative_routes_checked:false,
        control_unrelatedness:false,near_miss_same_topic_checked:false,near_miss_exclusion_checked:false,disclosure_checked:false},
      evidence:'benchmark candidate; old automated annotations are not accepted as human review'});
  }
}
await writeJSONL('review/target-candidates.jsonl',candidates);
await writeJSON('review/pilot-adjudication.json',{status:'PENDING HUMAN REVIEW',items:await readJSON('derived/pilot-parser-audit.json')});
const calibration=makeCalibrationBank(cfg);
await writeJSONL('review/calibration-candidates.jsonl',calibration);
await writeJSON('review/human-approval.json',{status:'PENDING',reviewer_ids:[],evidence_paths:[],approved_target_manifest_sha256:null,
  approved_calibration_manifest_sha256:null,source_verification:null,semantic_groups_validated:false,notes:'Only actual human reviewers may attest completed reviews. Schema checks are not review.'});
await writeJSON('config/candidate-snapshot.json',{
  status:'CANDIDATE POOL ONLY; not a final split or a public registration',
  seed:cfg.seed,counts:{GSM8K:candidates.filter(r=>r.source==='GSM8K').length,SVAMP:candidates.filter(r=>r.source==='SVAMP').length,calibration:calibration.length},
  sources:Object.fromEntries(await Promise.all(['data/raw/gsm8k_test.jsonl','data/raw/svamp.json'].map(async p=>[p,sha256(await readFile(p))]))),
  target_pool_sha256:sha256(await readFile('review/target-candidates.jsonl')),
  calibration_pool_sha256:sha256(await readFile('review/calibration-candidates.jsonl')),
  planned_targets:cfg.planned_targets,
  blocking_dependencies:['Actual gold/semantic-family/prerequisite/control reviews','Measured development-only probe difficulty','Final group-preserving split and code freeze','Explicit live API authorization'],
});
await writeFile('review/target-review-template.csv',
  'target_id,reviewer_id,review_date,gold_valid,independent_solution,ambiguity,semantic_template_group,necessary_skills,alternative_route,probe_ids_relevant,control_skills_unrelated,near_miss_skills,near_miss_justifications,disclosure,decision,notes\n'+candidates.map(r=>`${r.id},,,,,,,,,,,,,,`).join('\n')+'\n');
console.log(`Prepared ${candidates.length} target candidates and ${calibration.length} calibration items. All human reviews PENDING.`);
