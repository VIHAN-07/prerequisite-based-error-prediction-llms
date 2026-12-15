// Generated; original scoring functions are in vendor/v2-cf-score-lib.mjs.
(()=>{
/** Shared strict grading. Only explicit final lines or standalone numeric answers; no last-number guessing. */
function numeric(s){
 if(typeof s==='number')return Number.isFinite(s)?s:null;
 const v=String(s??'').replaceAll(',','').trim();
 const rational=v.match(/^([-+]?\d+)\/([-+]?\d+)$/);
 if(rational)return Number(rational[2])!==0?Number(rational[1])/Number(rational[2]):null;
 return /^[-+]?\d+(?:\.\d+)?(?:e[-+]?\d+)?$/i.test(v)?Number(v):null;
}
function parseAnswer(content){
 if(typeof content!=='string'||!content.trim())return {value:null,reason:'EMPTY'};
 const lines=content.split(/\r?\n/).filter(x=>/final\s+answer\s*[:=]/i.test(x));
 if(lines.length){
   let s=lines.at(-1).replace(/^.*?final\s+answer\s*[:=]\s*/i,'').replace(/\*\*/g,'').replace(/\$/g,'').replace(/\\boxed\s*\{|\}/g,'').trim();
   const rhs=s.match(/=\s*([-+]?\d[\d,]*(?:\.\d+)?(?:e[-+]?\d+)?)(?:\s*(?:[.!]|units?|hours?|dollars?|minutes?))*\s*$/i);
   if(rhs)return {value:numeric(rhs[1]),reason:'FINAL_EQUATION_RHS'};
   const frac=s.match(/^([-+]?\d+\s*\/\s*[-+]?\d+)/);
   if(frac)return {value:numeric(frac[1].replaceAll(' ','')),reason:'FINAL_FRACTION'};
   const lead=s.match(/^([-+]?\d[\d,]*(?:\.\d+)?(?:e[-+]?\d+)?)/i);
   if(lead)return {value:numeric(lead[1]),reason:'FINAL_NUMERIC'};
   return {value:null,reason:'NONNUMERIC_FINAL'};
 }
 const cleaned=content.trim().replaceAll('$','').replace(/[.!]$/,'');
 const n=numeric(cleaned);
 return {value:n,reason:n===null?'UNLABELED_NOT_PARSED':'NUMERIC_ONLY'};
}
function same(a,b){return a!==null&&b!==null&&Math.abs(a-b)<=1e-7*Math.max(1,Math.abs(b));}
function gradeEvent(e,gold){
 if(!e)return {status:'NOT_RUN',value:null};
 if(e.status!=='finished'||e.http_status!==200)return {status:'API_ERROR',value:null};
 if(e.finish_reason==='length')return {status:'TRUNCATED',value:null};
 if(e.finish_reason!=='stop')return {status:'UNSUPPORTED_FINISH',value:null};
 const p=parseAnswer(e.content);if(p.value===null)return {status:'NEEDS_MANUAL_PARSE',value:null,parse_reason:p.reason};
 return {status:same(p.value,gold)?'CORRECT':'INCORRECT',value:p.value,parse_reason:p.reason};
}
function ap(scores,labels){
 if(scores.length!==labels.length||!scores.length||scores.some(x=>!Number.isFinite(x))||labels.some(x=>![0,1].includes(x)))return null;
 const nPos=labels.reduce((s,v)=>s+v,0);if(!nPos||nPos===labels.length)return null;
 // Single constant risk score has no discriminatory information; do not claim AP superiority.
 if(new Set(scores.map(x=>x.toFixed(9))).size===1)return null;
 const order=scores.map((s,i)=>({s,y:labels[i]})).sort((a,b)=>b.s-a.s);
 let tp=0,seen=0,sum=0;
 for(let i=0;i<order.length;){let j=i;while(j<order.length&&Math.abs(order[j].s-order[i].s)<1e-10)j++;
  let hits=0;for(let k=i;k<j;k++)hits+=order[k].y;
  tp+=hits;seen=j;sum+=hits*tp/seen;i=j;
 }
 return sum/nPos;
}

const isValid=g=>['CORRECT','INCORRECT'].includes(g?.status);
function armScore(probeGrades){
 const valid=probeGrades.filter(isValid),correct=valid.filter(g=>g.status==='CORRECT').length;
 return {expected:probeGrades.length,valid:valid.length,correct,failed:valid.length-correct,risk:valid.length?1-correct/valid.length:null,complete:valid.length===probeGrades.length};
}
// Crucially: only probes, not targets/labels, are accepted as arguments.
function risks(target, records){
 return Object.fromEntries(['C','F'].map(arm=>[arm,armScore(target.probes.filter(p=>p.arm===arm).map(p=>records.find(r=>r.id===p.id)?.grade))]));
}
function uncertainty(grades){
 const values=grades.filter(g=>isValid(g)||g?.status==='SYNTHETIC_ELIGIBLE').map(g=>g.value).filter(Number.isFinite);
 const groups=[];
 for(const v of values){const g=groups.find(x=>same(x.value,v));if(g)g.count++;else groups.push({value:v,count:1});}
 const n=values.length;
 if(!n)return {valid:0,expected:grades.length,consistency:null,disagreement:null,entropy:null,normalized:null,groups};
 const consistency=Math.max(...groups.map(g=>g.count))/n;
 const entropy=Math.max(0,-groups.reduce((s,g)=>s+(g.count/n)*Math.log2(g.count/n),0));
 return {valid:n,expected:grades.length,consistency,disagreement:1-consistency,entropy,normalized:n>1?entropy/Math.log2(n):null,groups};
}
function grade(question,event){
 return gradeEvent(event,numeric(question.gold_answer??question.gold));
}
function outcome(repeats){
 // R1 is the designated primary label in the V2 pilot. Never replace a failed R1 with R2.
 const g=repeats.find(r=>r.id.endsWith('_R1'))?.grade;
 return isValid(g)?Number(g.status==='INCORRECT'):null;
}
function analyzeModel(targets,model){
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
function simGrade(status,value=null){
 if(!['CORRECT','INCORRECT','NOT_RUN','NEEDS_MANUAL_PARSE','TRUNCATED','API_ERROR'].includes(status))throw Error('Unknown instructional status');
 return {status,value:isValid({status})?value:null,parse_reason:'INSTRUCTIONAL_ONLY'};
}

globalThis.BECore={numeric,gradeEvent,same,ap,isValid,armScore,risks,uncertainty,grade,outcome,analyzeModel,simGrade};
})();
