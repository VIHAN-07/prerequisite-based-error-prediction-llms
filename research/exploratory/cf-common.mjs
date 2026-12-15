import {readFile} from 'node:fs/promises';
import {args,readJSONL,sha256} from '../src/io.mjs';
import {numericAnswer} from '../src/outcomes.mjs';

export function cli(){return args()}
export async function exposureIds(){
  const ids=new Set();
  try {
    for(const e of await readJSONL('review/exploratory-exposures.jsonl')){
      for(const id of e.ids??[])ids.add(id);
    }
  }catch(e){if(e.code!=='ENOENT')throw e;}
  return ids;
}
export function normalized(s){return String(s??'').trim().replace(/\s+/g,' ').toLowerCase()}
export function validateDraft(draft,{forLive=false}={}){
  if(draft.status!=='EXPLORATORY_ONLY' || !Array.isArray(draft.targets)||!draft.targets.length)throw new Error('Not an exploratory C/F candidate manifest');
  const seenIDs=new Set();
  for(const t of draft.targets){
    if(seenIDs.has(t.id))throw new Error('Duplicate target'); seenIDs.add(t.id);
    if(!t.id||!t.question||numericAnswer(t.gold_answer)===null)throw new Error('Bad target');
    if(!Array.isArray(t.C)||t.C.length!==3||!Array.isArray(t.F)||t.F.length!==3)throw new Error(`3 C and 3 F forms required for ${t.id}`);
    const seenTexts=new Set([normalized(t.question)]);
    for(const type of ['C','F']) for(const p of t[type]){
      if(forLive && (!p.question||numericAnswer(p.gold_answer)===null||!p.skill||!p.justification))throw new Error(`${t.id} ${type}: fill all probe questions, numeric golds, skills, and rationales`);
      if(!p.question)continue;
      if(numericAnswer(p.gold_answer)===null)throw new Error(`${t.id} ${type}: invalid numeric gold`);
      if(seenTexts.has(normalized(p.question)))throw new Error(`${t.id}: duplicate or target-leaking exact question text`);
      seenTexts.add(normalized(p.question));
      if(normalized(p.question).includes(normalized(t.question).slice(0,45)))throw new Error(`${t.id}: target text repeated in probe`);
    }
    if(forLive && (t.exploratory_checked!==true || typeof t.check_notes!=='string'||t.check_notes.trim().length<15))
      throw new Error(`${t.id}: inspect all 6 forms; set exploratory_checked=true and write check_notes. This is NOT independent human approval.`);
    if(forLive && t.F.some((f,i)=> normalized(f.skill)===normalized(t.C[i].skill)))throw new Error(`${t.id}: paired F skill cannot equal C skill`);
  }
  return true;
}
export function selectionHash(draft){return sha256(JSON.stringify(draft.targets.map(t=>[t.id,t.question,t.gold_answer])))}
