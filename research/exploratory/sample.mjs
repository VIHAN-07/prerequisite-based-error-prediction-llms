import {sha256} from '../src/io.mjs';

// This is a development-only exposure set, NEVER confirmatory allocation.
export function selectExploratoryTargets(candidates, count=10, seed='20261020-exploratory-targets-v1') {
  if(!Number.isSafeInteger(count)||count<2||count>200) throw new Error('count must be an integer between 2 and 200');
  const buckets=new Map([['GSM8K',[]],['SVAMP',[]]]);
  for(const r of candidates) if(buckets.has(r.source)&&r.id&&r.question&&r.gold_answer) buckets.get(r.source).push(r);
  const gsm=Math.ceil(count/2),svamp=Math.floor(count/2);
  const chosen=[];
  for(const [source,n] of [['GSM8K',gsm],['SVAMP',svamp]]) {
    const pool=buckets.get(source).sort((a,b)=>sha256(`${seed}:${a.id}`).localeCompare(sha256(`${seed}:${b.id}`)));
    if(pool.length<n) throw new Error(`Not enough ${source} candidates`);
    chosen.push(...pool.slice(0,n));
  }
  return chosen.map(r=>({id:r.id,source:r.source,question:r.question,gold_answer:r.gold_answer,
    source_row:r.source_row,review_status:'UNREVIEWED EXPLORATORY ONLY',sample_seed:seed}));
}
