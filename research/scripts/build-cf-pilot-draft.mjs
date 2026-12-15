/** Deterministic 12-target C/F candidate generator; NEVER human approval or calibrated matching. */
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
import {rng,sha256,readJSONL} from '../src/io.mjs';
import {numericAnswer} from '../src/outcomes.mjs';
import {validateDraft,exposureIds,normalized} from '../exploratory/cf-common.mjs';

export const SEED='rtx3050-cf-construction-20261025-v1';
// Hand-screened for candidate multistep structure, NOT chosen on their model outputs.
// Proposed C/F semantic roles and alternative-route notes are unreviewed AI drafting.
export const PLAN=[
 {id:'gsm8k-0243',place:'a pen-pal correspondence office',noun:'letter pages',
  route:'5-2 active pen pals; multiply letters/person by pages/letter by minutes/page; convert minutes to hours. Other routes must be enumerated.',
  C:[['subtraction','Find the active pen-pal count after departures.'],['multiplication','Aggregate letters, pages, and writing time.'],['unit_conversion','Convert the final writing duration from minutes into hours.']],
  F:[['percentage','An optional percentage of letters sent is not asked for.'],['ratio','A ratio between different letter types is not needed.'],['comparison','Ranking correspondents by page counts is not needed.']]},
 {id:'gsm8k-0156',place:'a bakery',noun:'pastries',
  route:'Multiply counts by item lengths, combine lengths across pastry types, convert inch-length portions to feet. Verify alternative route order.',
  C:[['multiplication','Compute per-type lengths from counts and item length.'],['addition','Combine the three component lengths.'],['unit_conversion','Express the inch lengths in feet.']],
  F:[['percentage','Sale-discount percentages are not needed for total length.'],['comparison','Finding which pastry group is longest is not required.'],['ratio','Relative pastry mix by type is not required to sum lengths.']]},
 {id:'gsm8k-0283',place:'a soccer-team pizza shop',noun:'pizza slices',
  route:'Compute guests from players, add players/coaches/guests, divide people by pizzas-per-person, and multiply by unit price.',
  C:[['multiplication','Scale guests per team member and cost per pizza.'],['addition','Aggregate total people attending.'],['division','Determine number of pizzas from number served per pizza.']],
  F:[['percentage','Applying a pizza discount is not requested.'],['comparison','Comparing numbers of coaches and players is not needed.'],['unit_conversion','Converting pizza size between units is not required.']]},
 {id:'gsm8k-0255',place:'a water park',noun:'water-slide rides',
  route:'Compute 30% of Mitchel rides, subtract reduction, multiply the result by Robert\'s factor.',
  C:[['percentage','Calculate the percentage reduction.'],['subtraction','Calculate Anne\'s reduced ride count.'],['multiplication','Scale Anne\'s count by the factor for Robert.']],
  F:[['addition','Totaling rides across all children is not required.'],['comparison','Naming who rides more is unnecessary to compute Robert\'s count.'],['unit_rate','Rides per minute are not specified or needed.']]},
 {id:'gsm8k-0151',place:'a school commuting office',noun:'travel minutes',
  route:'Convert miles into feet, divide distance by speed in feet/minute for each person, and subtract finishing times. Check any ratio-based alternatives.',
  C:[['unit_conversion','Convert each trip distance to feet.'],['division','Compute time as distance divided by speed.'],['subtraction','Find the waiting-time difference.']],
  F:[['percentage','A percentage speed change is not requested.'],['addition','Combined travel time is not the requested waiting gap.'],['money','Trip fares are not part of the question.']]},
 {id:'gsm8k-0026',place:'a restaurant takeout counter',noun:'menu items',
  route:'Multiply quantity by unit cost, subtract known expenditure from total, divide remaining cost by pizza-box price. Addition also occurs; review exactly-three reduction.',
  C:[['multiplication','Calculate costs of multiple purchased items.'],['subtraction','Determine the amount available for pizza after fixed items.'],['division','Convert pizza expenditure into number of boxes.']],
  F:[['percentage','Sales tax or tip rate is not specified.'],['comparison','Sorting menu items by individual prices is not required.'],['ratio','Ingredient or food-type ratios are not needed.']]},
 {id:'gsm8k-0050',place:'an apartment building office',noun:'housing units',
  route:'Multiply floors by units/floor, apply occupied fraction, subtract occupied units from total (or use fraction complement). Route relativity needs check.',
  C:[['multiplication','Determine total units from floors and units/floor.'],['fraction','Find occupied fraction or its complement.'],['subtraction','Derive unoccupied from total less occupied under one valid route.']],
  F:[['comparison','Comparing floors by size is not requested.'],['unit_conversion','Converting building dimensions is irrelevant.'],['money','Rent per apartment is not given or needed.']]},
 {id:'gsm8k-0292',place:'a chocolate party',noun:'chocolate bars',
  route:'Multiply bars/packet by packets and bars/adult by adults; subtract adults\' allocation; divide remainder among children.',
  C:[['multiplication','Find total bar count and adult allocation.'],['subtraction','Compute remainder after adult shares.'],['division','Compute equal shares for children.']],
  F:[['percentage','Percentage of bars going to adults is not required.'],['ratio','A symbolic adult-to-child allocation ratio is unnecessary.'],['comparison','Determining which age group got more bars is not asked.']]},
 {id:'gsm8k-0278',place:'a garden excavation site',noun:'holes dug',
  route:'Multiply time per hole by count for each type, sum minutes, convert to hours.',
  C:[['multiplication','Calculate minutes used for each type of hole.'],['addition','Add the two work durations.'],['unit_conversion','Convert final total minutes into hours.']],
  F:[['percentage','Percentage of shrub holes is not needed.'],['comparison','Comparing counts of small and large holes is unnecessary.'],['subtraction','The difference between durations is not asked for.']]},
 {id:'gsm8k-0171',place:'a marching band uniform shop',noun:'uniform pieces',
  route:'Multiply hat price for jacket; add prices and divide by 2 for mean pants price; total all pieces.',
  C:[['multiplication','Calculate a cost scaled by a multiplier.'],['division','Calculate the average component price.'],['addition','Add component costs for uniform total.']],
  F:[['percentage','No discount or sales tax is requested.'],['subtraction','Price differences between garment components are not needed.'],['comparison','Which garment costs the most is not requested.']]},
 {id:'gsm8k-0244',place:'a telephone plan service desk',noun:'calling minutes',
  route:'Multiply boss-call minutes by days; aggregate extra minutes; subtract all used minutes from monthly plan.',
  C:[['multiplication','Total boss-call minutes over days.'],['addition','Combine boss minutes with extra call minutes.'],['subtraction','Subtract spent minutes from allowance.']],
  F:[['percentage','Percentage of data plan consumed is not needed.'],['unit_conversion','Converting the remaining minutes into hours is not requested.'],['comparison','Compare boss minutes against other calls is not needed.']]},
 {id:'gsm8k-0300',place:'a chauffeur service',noun:'miles driven',
  route:'Double commute miles, multiply by days/weeks and per-mile charge, annualize monthly bonus, add both costs.',
  C:[['multiplication','Scale trips, travel days, and per-mile charges.'],['addition','Combine annual mileage and annual bonus expenses.'],['unit_conversion','Annualize a monthly bonus using 12 months per year.']],
  F:[['percentage','A percentage gratuity or tax is not stated.'],['subtraction','Subtracting a rebate or fuel credit is not required.'],['division','Miles per gallon or cost per rider is not asked for.']]}
];
const p='review/target-candidates.jsonl';
const raw=await readJSONL(p);const candidates=new Map(raw.map(r=>[r.id,r]));
const exposed=await exposureIds();
// Own candidate-construction exposure is allowed for repeatable generation; prior model exposures are not.
const recorded=await readJSONL('review/exploratory-exposures.jsonl');
const onlyOwnDesign=new Set(recorded.filter(e=>e.run==='RTX3050-CF-DRAFT-12-NO-GPU').flatMap(e=>e.ids??[]));
const result=[];const allTexts=new Set();
const numstrings=s=>(String(s).match(/\b\d+(?:\.\d+)?\b/g)||[]).map(Number);
function createQuestion({skill,place,noun,seed,forbidden}){
 for(let attempt=0;attempt<400;attempt++){
  const rr=rng(`${seed}:${attempt}`);const r=(lo,hi)=>lo+Math.floor(rr()*(hi-lo+1));
  const a=r(13,75),b=r(3,18),c=r(2,8);let question,gold;
  switch(skill){
   case 'addition':question=`At ${place}, one log lists ${a} ${noun} and another log lists ${b} ${noun}. How many ${noun} are in the two logs in total?`;gold=a+b;break;
   case 'subtraction':question=`At ${place}, a record contains ${a+b} ${noun}, of which ${b} are in one category. How many ${noun} are in the other category?`;gold=a;break;
   case 'multiplication':question=`At ${place}, ${b} groups each contain ${a} ${noun}. How many ${noun} are there altogether?`;gold=a*b;break;
   case 'division':{
    if(place.includes('commuting')){const speed=b*33,mins=a;question=`For a school trip, a cyclist travels ${speed*mins} feet at a constant speed of ${speed} feet per minute. How many minutes does the trip take?`;gold=mins;}
    else if(place.includes('uniform')){const hat=a,jacket=a+2*b;question=`At a uniform shop, a hat costs $${hat} and a jacket costs $${jacket}. What is the average of these two prices in dollars?`;gold=a+b;}
    else if(place.includes('takeout')){question=`At a takeout shop, identical meals cost $${b} each, and the bill for the meals is $${a*b}. How many meals were bought?`;gold=a;}
    else if(place.includes('pizza')){question=`A pizza shop needs to serve ${a*b} people. Each pizza feeds ${b} people. How many pizzas are needed?`;gold=a;}
    else {question=`At ${place}, ${a*b} ${noun} are separated equally into ${b} groups. How many ${noun} are in each group?`;gold=a;}break;
   }
   case 'fraction':{let den=r(3,8),n=r(1,den-1),qty=a*den;question=`At ${place}, ${n}/${den} of ${qty} ${noun} are assigned to one group. How many ${noun} is that?`;gold=n*a;break;}
   case 'percentage':{let pct=[10,20,25,30,40,50][r(0,5)],qty=a*20;question=`In a separate inventory exercise for ${place}, what is ${pct}% of ${qty} ${noun}?`;gold=pct*qty/100;break;}
   case 'ratio':{const x=r(8,19),y=x+1,k=r(3,15);question=`At ${place}, two independent project categories A and B are in the ratio ${x}:${y}. If there are ${x*k} entries in category A, how many are in category B?`;gold=y*k;break;}
   case 'comparison':{question=`At ${place}, one count is ${a} ${noun} and another count is ${a+b} ${noun}. What is the larger count?`;gold=a+b;break;}
   case 'unit_conversion':{const qty=r(3,16);let unit='weeks',mult=7,to='days';if(place.includes('commuting')){unit='miles';mult=5280;to='feet';}else if(place.includes('bakery')){unit='feet';mult=12;to='inches';}else if(place.includes('telephone')){unit='hours';mult=60;to='minutes';}else if(place.includes('chauffeur')){unit='years';mult=12;to='months';}else if(place.includes('excavation')||place.includes('pen-pal')){unit='hours';mult=60;to='minutes';}question=`In a separate exercise for ${place}, convert ${qty} ${unit} into ${to}. Use ${mult} ${to.split(' ')[0]} per ${unit==='years'?'year':unit==='feet'?'foot':unit.slice(0,-1)}.`;gold=qty*mult;break;}
   case 'unit_rate':{const hours=r(2,12),perHour=r(4,35);question=`Workers at ${place} count ${hours*perHour} ${noun} across ${hours} hours at a constant rate. How many ${noun} per hour?`;gold=perHour;break;}
   case 'money':{const n=r(3,14),price=r(4,27);question=`At ${place}, ${n} services each cost ${price} dollars. What is the total price in dollars?`;gold=n*price;break;}
   case 'decimal':{const x=r(110,990)/100,y=r(70,690)/100;question=`At ${place}, two separate charges are $${x.toFixed(2)} and $${y.toFixed(2)}. What is their total in dollars?`;gold=+(x+y).toFixed(2);break;}
   case 'time':question=`A shift at ${place} lasted ${a} minutes, followed by ${b} additional minutes. What is the total time in minutes?`;gold=a+b;break;
   default:throw new Error('Unsupported skill '+skill)
  }
  const nums=numstrings(question); if(nums.some(x=>forbidden.has(x))||forbidden.has(Number(gold))) continue;
  if(allTexts.has(normalized(question)))continue;
  allTexts.add(normalized(question));return {question,gold_answer:String(gold),numeric_formula_verified_by:'deterministic construction',attempt};
 }
 throw new Error(`Failed to generate independent numeric form for ${seed}`);
}
for(const plan of PLAN){
 if(exposed.has(plan.id) && !onlyOwnDesign.has(plan.id))throw new Error(`Previously exposed target: ${plan.id}`);
 const source=candidates.get(plan.id);if(!source||source.source!=='GSM8K')throw new Error('Unknown source '+plan.id);
 const forbidden=new Set([...numstrings(source.question),Number(numericAnswer(source.gold_answer))]);
 const obj={id:source.id,source:source.source,source_row:source.source_row,question:source.question,gold_answer:source.gold_answer,
  source_reference_solution:source.reference_solution,route_draft:plan.route,semantic_family_checked:false,
  gold_ambiguity_flag:false,exploratory_checked:false,check_notes:'',
  screening_status:'AI-authored candidates; human route and semantic review required',C:[],F:[]};
 for(const arm of ['C','F'])for(const [i,[skill,justification]] of plan[arm].entries()){
  const probe=createQuestion({skill,place:plan.place,noun:plan.noun,seed:`${SEED}:${plan.id}:${arm}:${i}`,forbidden});
  obj[arm].push({index:i,skill,question:probe.question,gold_answer:probe.gold_answer,justification,
   human_review:'PENDING',difficulty_calibration:'NOT_MEASURED',numeric_formula_verified_by:probe.numeric_formula_verified_by});
 }
 result.push(obj);
}
const draft={status:'EXPLORATORY_ONLY',protocol:'development-C-F-draft-RTX3050-20261025-v1',seed:SEED,
 warning:'AI-CONSTRUCTED AND UNREVIEWED. NO HUMAN PROBE APPROVAL, NO EMPIRICAL MATCHING. NOT CONFIRMATORY. Not executable live until review.',
 selection_method:'Manual selection for clear multistep structure from preexisting GSM8K source candidates; not selected on new model responses; 120 known local and other recorded previously exposed IDs excluded. Semantic-family overlap remains PENDING.',
 target_count:result.length,conditions:['C:proposed necessary','F:proposed near-miss'],note:'C and F same number of probes, but their difficulties are NOT yet calibrated or equivalently matched.',
 targets:result};
validateDraft(draft);
const out='review/exploratory-cf-rtx3050-draft-12.json';
await mkdir('review',{recursive:true});await writeFile(out,JSON.stringify(draft,null,2)+'\n');
const records=[];const mapping=[];
let pNum=0;
for(let j=0;j<result.length;j++){
 const t=result[j];const anonym='T'+String(j+1).padStart(3,'0');
 const blind=[...t.C.map(p=>({...p,arm:'C'})),...t.F.map(p=>({...p,arm:'F'}))].sort((a,b)=>sha256(SEED+':blind:'+t.id+':'+a.arm+':'+a.index).localeCompare(sha256(SEED+':blind:'+t.id+':'+b.arm+':'+b.index)));
 for(const b of blind){const code='P'+String(++pNum).padStart(3,'0');
  records.push({target_code:anonym,probe_code:code,probe_question:b.question,reviewer_independent_answer:'',reviewer_working:'',probe_validity_clear_ambiguous_invalid:'',validity_reason:'',skill_tested:'',necessary_for_any_plausible_target_route_yes_no_uncertain:'',near_miss_same_topic_yes_no_uncertain:'',target_answer_leakage_yes_no_uncertain:'',difficulty_1_to_5:'',notes:'',reviewer_id:'',review_date:''});
  mapping.push({target_code:anonym,probe_code:code,target_id:t.id,arm:b.arm,position:b.index,skill:b.skill,expected_gold:b.gold_answer,proposed_justification:b.justification,review_status:'NOT_APPROVED'});
 }
}
const targets=result.map((t,i)=>({target_code:'T'+String(i+1).padStart(3,'0'),target_question:t.question,independent_target_answer:'',target_working:'',target_validity_clear_ambiguous_invalid:'',validity_reason:'',plausible_solution_routes:'',semantic_family_or_duplicate_risk:'',source_or_answer_key_issue:'',reviewer_id:'',review_date:''}));
function csv(items){const cols=Object.keys(items[0]);return [cols.join(','),...items.map(r=>cols.map(k=>'"'+String(r[k]??'').replace(/"/g,'""')+'"').join(','))].join('\r\n')+'\r\n'}
await writeFile('review/cf-rtx3050-pilot-TARGETS-BLIND.csv',csv(targets));
await writeFile('review/cf-rtx3050-pilot-PROBES-BLIND.csv',csv(records));
await writeFile('review/cf-rtx3050-pilot-INTERNAL-MAPPING.csv',csv(mapping));
await writeFile('review/cf-rtx3050-pilot-source-manifest.sha256',sha256(JSON.stringify(result))+'  '+out+'\n');
console.log(JSON.stringify({out,targets:result.length,probes:records.length,blind_target_rows:targets.length,blind_probe_rows:records.length,manifest_sha256:sha256(JSON.stringify(result)),unique_probe_texts:allTexts.size,live_allowed:false},null,2));
