import {numeric,gradeEvent,same,ap} from './vendor/v2-cf-score-lib.mjs';
export const isValid=g=>['CORRECT','INCORRECT'].includes(g?.status);
export function armScore(probeGrades){
 const valid=probeGrades.filter(isValid),correct=valid.filter(g=>g.status==='CORRECT').length;
 return {expected:probeGrades.length,valid:valid.length,correct,failed:valid.length-correct,risk:valid.length?1-correct/valid.length:null,complete:valid.length===probeGrades.length};
}
// Crucially: only probes, not targets/labels, are accepted as arguments.
export function risks(target, records){
 return Object.fromEntries(['C','F'].map(arm=>[arm,armScore(target.probes.filter(p=>p.arm===arm).map(p=>records.find(r=>r.id===p.id)?.grade))]));
}
export function uncertainty(grades){
 const values=grades.filter(g=>isValid(g)||g?.status==='SYNTHETIC_ELIGIBLE').map(g=>g.value).filter(Number.isFinite);
 const groups=[];
 for(const v of values){const g=groups.find(x=>same(x.value,v));if(g)g.count++;else groups.push({value:v,count:1});}
 const n=values.length;
 if(!n)return {valid:0,expected:grades.length,consistency:null,disagreement:null,entropy:null,normalized:null,groups};
 const consistency=Math.max(...groups.map(g=>g.count))/n;
 const entropy=Math.max(0,-groups.reduce((s,g)=>s+(g.count/n)*Math.log2(g.count/n),0));
 return {valid:n,expected:grades.length,consistency,disagreement:1-consistency,entropy,normalized:n>1?entropy/Math.log2(n):null,groups};
}
export function grade(question,event){
 return gradeEvent(event,numeric(question.gold_answer??question.gold));
}
export function outcome(repeats){
 // R1 is the designated primary label in the V2 pilot. Never replace a failed R1 with R2.
 const g=repeats.find(r=>r.id.endsWith('_R1'))?.grade;
 return isValid(g)?Number(g.status==='INCORRECT'):null;
}
export function analyzeModel(targets,model){
 const rows=targets.map(t=>{
  const r=model.records.find(x=>x.target===t.target);
  const scores=risks(t,r.probes),u=uncertainty(r.repeats.map(x=>x.grade));
  return {id:t.target,source:t.target_id,C:scores.C,F:scores.F,uncertainty:u,outcome:outcome(r.repeats),answer:r.repeats[0].grade.value,gold:numeric(t.gold)};
 });
 const paired=rows.filter(r=>r.C.complete&&r.F.complete&&r.outcome!==null);
 const allRepeats=paired.filter(r=>r.uncertainty.valid===r.uncertainty.expected);
 const metric=(rs,fn)=>ap(rs.map(fn),rs.map(r=>r.outcome));
 return {rows,paired:paired.length,errors:paired.filter(r=>r.outcome===1).length,
  Ccorrect:rows.reduce((s,r)=>s+r.C.correct,0),Fcorrect:rows.reduce((s,r)=>s+r.F.correct,0),
  AP:{C:metric(paired,r=>r.C.risk),F:metric(paired,r=>r.F.risk),disagreement:metric(allRepeats,r=>r.uncertainty.disagreement),entropy:metric(allRepeats,r=>r.uncertainty.normalized)},
  fullRepeatCases:allRepeats.length};
}
export function simGrade(status,value=null){
 if(!['CORRECT','INCORRECT','NOT_RUN','NEEDS_MANUAL_PARSE','TRUNCATED','API_ERROR'].includes(status))throw Error('Unknown instructional status');
 return {status,value:isValid({status})?value:null,parse_reason:'INSTRUCTIONAL_ONLY'};
}
