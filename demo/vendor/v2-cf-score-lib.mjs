/** Shared strict grading. Only explicit final lines or standalone numeric answers; no last-number guessing. */
export function numeric(s){
 if(typeof s==='number')return Number.isFinite(s)?s:null;
 const v=String(s??'').replaceAll(',','').trim();
 const rational=v.match(/^([-+]?\d+)\/([-+]?\d+)$/);
 if(rational)return Number(rational[2])!==0?Number(rational[1])/Number(rational[2]):null;
 return /^[-+]?\d+(?:\.\d+)?(?:e[-+]?\d+)?$/i.test(v)?Number(v):null;
}
export function parseAnswer(content){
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
export function same(a,b){return a!==null&&b!==null&&Math.abs(a-b)<=1e-7*Math.max(1,Math.abs(b));}
export function gradeEvent(e,gold){
 if(!e)return {status:'NOT_RUN',value:null};
 if(e.status!=='finished'||e.http_status!==200)return {status:'API_ERROR',value:null};
 if(e.finish_reason==='length')return {status:'TRUNCATED',value:null};
 if(e.finish_reason!=='stop')return {status:'UNSUPPORTED_FINISH',value:null};
 const p=parseAnswer(e.content);if(p.value===null)return {status:'NEEDS_MANUAL_PARSE',value:null,parse_reason:p.reason};
 return {status:same(p.value,gold)?'CORRECT':'INCORRECT',value:p.value,parse_reason:p.reason};
}
export function ap(scores,labels){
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
