import { writeJSONL } from '../src/io.mjs';
import { makeProbe } from '../src/probes.mjs';
const records=[0,1].map(i=>({
  id:`smoke-fixture-${i}`,source:'SYNTHETIC SOFTWARE FIXTURE',split:'smoke',template_group:`smoke-family-${i}`,
  question:`There are ${17+i} boxes with 13 counters each. How many counters are there?`,
  gold_answer:String((17+i)*13),review:{status:'SYNTHETIC FIXTURE; NOT FOR EMPIRICAL CLAIMS'},
  probes:Object.fromEntries(['B','C','D','F'].map((set,s)=>[set,[0,1,2].map(j=>makeProbe(({B:['addition','multiplication','comparison'],C:['addition','multiplication','comparison'],D:['money','time','unit_conversion'],F:['ratio','decimal','fraction']})[set][j],Math.min(s,2),`smoke:${i}:${set}:${j}`))])),
}));
await writeJSONL('config/smoke-targets.jsonl',records);
