import { rng, sha256 } from './io.mjs';
import { numericAnswer } from './outcomes.mjs';

// All outputs are machine-constructed candidates. A correct arithmetic formula
// does not establish that the skill is necessary for a target.
export const SKILLS = ['addition','subtraction','multiplication','division','fraction','decimal','percentage','unit_rate','ratio','unit_conversion','equation','comparison','money','time','multi_step'];
export function makeProbe(skill, level, seed, {rangeOverride} = {}) {
  if (!SKILLS.includes(skill) || ![0,1,2].includes(level)) throw new Error('Unknown skill or difficulty level');
  const random = rng(`${seed}:${skill}:${level}`);
  const range = rangeOverride ?? [30, 500, 10000][level], a = 11 + Math.floor(random()*range), b = 7 + Math.floor(random()*range);
  const c = 3 + Math.floor(random()*17);
  let question, gold, formula;
  switch(skill) {
    case 'addition': question=`Calculate ${a} + ${b}.`; gold=a+b; formula=`${a}+${b}`; break;
    case 'subtraction': question=`Calculate ${a+b} - ${b}.`; gold=a; formula=`${a+b}-${b}`; break;
    case 'multiplication': question=`Calculate ${a} times ${b}.`; gold=a*b; formula=`${a}*${b}`; break;
    case 'division': question=`Calculate ${a*b} divided by ${b}.`; gold=a; formula=`${a*b}/${b}`; break;
    case 'fraction': question=`What is ${c}/${c+2} of ${a*(c+2)}?`; gold=a*c; formula=`(${c}/${c+2})*${a*(c+2)}`; break;
    case 'decimal': question=`Calculate ${(a/100).toFixed(2)} + ${(b/100).toFixed(2)}.`; gold=((a+b)/100).toFixed(2); formula=`(${a}+${b})/100`; break;
    case 'percentage': question=`What is ${c}% of ${a*100}?`; gold=a*c; formula=`(${c}/100)*${a*100}`; break;
    case 'unit_rate': question=`A machine makes ${a*b} parts in ${b} hours at a constant rate. How many parts per hour?`; gold=a; formula=`${a*b}/${b}`; break;
    case 'ratio': question=`Two quantities have ratio ${c}:${c+1}. The first is ${a*c}. What is the second?`; gold=a*(c+1); formula=`${a*c}*${c+1}/${c}`; break;
    case 'unit_conversion': question=`Convert ${a} weeks to days using 7 days per week.`; gold=a*7; formula=`${a}*7`; break;
    case 'equation': question=`Solve for x: ${c}x + ${b} = ${c*a+b}.`; gold=a; formula=`(${c*a+b}-${b})/${c}`; break;
    case 'comparison': question=`What is the larger of ${a} and ${b}?`; gold=Math.max(a,b); formula=`max(${a},${b})`; break;
    case 'money': question=`What is the total price in cents of ${c} objects priced at ${a} cents each?`; gold=c*a; formula=`${c}*${a}`; break;
    case 'time': question=`A timer starts at ${a} minutes and then runs for ${b} more minutes. What is its final reading in minutes?`; gold=a+b; formula=`${a}+${b}`; break;
    case 'multi_step': question=`Calculate (${a} + ${b}) times ${c}.`; gold=(a+b)*c; formula=`(${a}+${b})*${c}`; break;
  }
  return {id:sha256(`${skill}:${level}:${seed}`).slice(0,20),skill,level,question,gold_answer:String(gold),formula,
    human_review:'PENDING',construction:'deterministic arithmetic candidate; not an empirical model response'};
}
export const legacySkill = s => ({
  'whole-number-addition':'addition','whole-number-subtraction':'subtraction','whole-number-multiplication':'multiplication',
  'whole-number-division':'division','fraction-arithmetic':'fraction','decimal-arithmetic':'decimal','percentage-computation':'percentage',
  'unit-rate':'unit_rate','ratio-proportion':'ratio','unit-conversion':'unit_conversion','one-step-equation':'equation',
  comparison:'comparison','money-arithmetic':'money','time-arithmetic':'time','multi-step-arithmetic':'multi_step',
})[s];
export const probeTextKey = text => String(text).normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
export const calibrationProbeOptions = (config,level) => ({
  rangeOverride:level===0?config.calibration.level0_candidate_range:undefined,
});
export function freshProbe(skill,level,seed,target,{rangeOverride,excludedQuestions=new Set()}={}) {
  const targetNumbers = new Set((target.question.match(/\d+(?:\.\d+)?/g) ?? []).map(numericAnswer));
  for(let attempt=0;attempt<200;attempt++) {
    const probe=makeProbe(skill,level,`${seed}:${attempt}`,{rangeOverride});
    if(excludedQuestions.has(probeTextKey(probe.question)))continue;
    const numbers=probe.question.match(/\d+(?:\.\d+)?/g) ?? [];
    // Conservative automated screen; inherent constants (e.g. 7 days/week)
    // can make some candidates unavailable. Never silently replace a skill.
    if (numbers.some(n=>targetNumbers.has(numericAnswer(n))) || numericAnswer(probe.gold_answer)===numericAnswer(target.gold_answer)) continue;
    return probe;
  }
  return null;
}
export function freshCalibratedProbe(skill,level,seed,target,config,excludedQuestions) {
  return freshProbe(skill,level,seed,target,{...calibrationProbeOptions(config,level),excludedQuestions});
}
