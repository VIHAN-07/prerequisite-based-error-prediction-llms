/** Parse model suggestions into an EDITABLE draft; not a validation step. */
import {writeFile,readFile} from 'node:fs/promises';
import {args,readJSON,readJSONL} from '../src/io.mjs';
import {numericAnswer} from '../src/outcomes.mjs';
import {validateDraft} from './cf-common.mjs';
const a=args(),dir=String(a.run??'runs/exploratory-cf-proposal-01'),
 path=String(a.draft??'review/exploratory-cf-draft.json'),
 out=String(a.out??'review/exploratory-cf-reviewed.json');
if(!dir.startsWith('runs/exploratory-cf-')||dir.includes('..')||!out.startsWith('review/exploratory-')||out.includes('..'))throw new Error('Use exploratory paths only');
const draft=await readJSON(path);validateDraft(draft);
const manifest=await readJSON(`${dir}/manifest.json`), events=await readJSONL(`${dir}/events.jsonl`);
if(manifest.mode!=='live'||manifest.protocol!=='EXPLORATORY-C-F-PROPOSAL-v1')throw new Error('Not real exploratory proposal output');
const byID=new Map(manifest.jobs.map(j=>[j.target_id,j]));
const rejected=[];let parsed=0;
const getJSON=text=>{
  let s=String(text??'').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
  const i=s.indexOf('{'),k=s.lastIndexOf('}'); if(i<0||k<i)throw new Error('No JSON object');
  return JSON.parse(s.slice(i,k+1));
};
for(const t of draft.targets){
  try{
    const job=byID.get(t.id);if(!job)throw new Error('Missing generation job');
    const finish=events.filter(e=>e.event==='attempt_finished'&&e.job_id===job.id&&e.terminal).at(-1);
    if(finish?.outcome!=='response'||finish.response?.finish_reason==='length')throw new Error('No complete generated response');
    const x=getJSON(finish.response.response_text);
    for(const c of ['C','F']){
      if(!Array.isArray(x[c])||x[c].length!==3)throw new Error(`Not 3 ${c} forms`);
      for(let i=0;i<3;i++){
        const p=x[c][i];if(typeof p.question!=='string'||!p.question.trim()||numericAnswer(p.gold_answer)===null||
          typeof p.skill!=='string'||!p.skill.trim()||typeof p.justification!=='string'||!p.justification.trim())throw new Error(`${c}[${i}] incomplete`);
      }
    }
    t.C=x.C.map((p,index)=>({index,skill:p.skill,question:p.question,gold_answer:String(p.gold_answer),justification:p.justification}));
    t.F=x.F.map((p,index)=>({index,skill:p.skill,question:p.question,gold_answer:String(p.gold_answer),justification:p.justification}));
    // Basic syntax checking; semantic/independent judgment still not performed.
    t.exploratory_checked=false;t.check_notes='';
    validateDraft({status:'EXPLORATORY_ONLY',targets:[t]});
    parsed++;
  }catch(e){rejected.push({id:t.id,reason:e.message});}
}
draft.warning='AI-GENERATED PROPOSALS; HUMAN CHECK EACH QUESTION AND GOLD ANSWER. NO INDEPENDENT APPROVAL OR CALIBRATION.';
await writeFile(out,JSON.stringify(draft,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({out,parsed,total:draft.targets.length,needs_manual_attention:rejected,
  next:'Open the output in an editor; independently work each target and six probes; edit errors. Only then set exploratory_checked=true, semantic_family_checked=true and write meaningful check_notes. This is not formal two-reviewer approval.'},null,2));
