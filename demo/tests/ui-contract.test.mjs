// Browser-independent UI event/HTML contract harness. This is not a real browser
// or visual layout test; it executes the exact scripts and registered handlers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {makeServer} from '../server.mjs';
const source=n=>fs.readFileSync(new URL('../app/'+n,import.meta.url),'utf8');
function harness({protocol='file:',fetchFn=()=>{throw Error('offline attempted network');}}={}){
 const handlers={},elements={},downloaded=[],blobs=new Map();
 function element(){
  const set=new Set();
  return {innerHTML:'',textContent:'',classList:{add:x=>set.add(x),remove:x=>set.delete(x),contains:x=>set.has(x),toggle:(x,force)=>{const next=force??!set.has(x);if(next)set.add(x);else set.delete(x);return next;}},dataset:{},scrollIntoView(){},click(){downloaded.push({name:this.download,blob:blobs.get(this.href)});},remove(){}};
 }
 for(const id of ['main','connection','toast','present','livemodel','execute'])elements[id]=element();
 const body=element();body.append=()=>{};
 const document={body,documentElement:{requestFullscreen:async()=>{}},fullscreenElement:null,exitFullscreen:async()=>{},getElementById:id=>elements[id]??null,querySelectorAll:()=>[],createElement:()=>element(),addEventListener:(type,fn)=>handlers[type]=fn};
 const url={createObjectURL:b=>{let u='blob:'+Math.random();blobs.set(u,b);return u;},revokeObjectURL(){}};
 const cx=vm.createContext({document,location:{protocol},window:{scrollTo(){}},Blob,URL:url,console,fetch:fetchFn,setTimeout:(f,ms)=>{if(ms<1000)queueMicrotask(f);return 1;},clearTimeout(){}});
 for(const file of ['archive.js','core.js','app.js'])vm.runInContext(source(file),cx,{filename:file});
 const click=(dataset,id='')=>handlers.click({target:{closest:()=>({dataset,id})}});
 const change=(id,value,dataset={})=>handlers.change({target:{id,value,dataset}});
 return {click,change,html:()=>elements.main.innerHTML,downloaded,body};
}
test('Offline UI contracts: navigation, archive model/target switching, reveal without leakage, graph and animation',async()=>{
 const h=harness();
 assert.match(h.html(),/ARCHIVED MEASURED PILOT/);assert.match(h.html(),/0\.333/);assert.match(h.html(),/Outcome concealed/);assert.doesNotMatch(h.html(),/benchmark gold <b>145/);
 await h.click({action:'execute'});assert.match(h.html(),/Risk ready/);
 await h.click({action:'reveal'});assert.match(h.html(),/R1 answer <b>135<\/b> · benchmark gold <b>145/);assert.match(h.html(),/0\.918/);
 h.change('archmodel','qwen');assert.match(h.html(),/Qwen3 4B/);assert.match(h.html(),/Outcome concealed/);
 await h.click({action:'reveal'});assert.match(h.html(),/TARGET CORRECT/);
 h.change('target','T005');assert.match(h.html(),/gsm8k-0816/);
 await h.click({action:'miss'});await h.click({action:'reveal'});assert.match(h.html(),/Missed error/);
 await h.click({page:'evidence'});assert.match(h.html(),/0\.500/);h.change('evidencemodel','qwen');assert.match(h.html(),/No positive target-error cases/);
 await h.click({target:'T004'});assert.match(h.html(),/gsm8k-0584/);
 await h.click({page:'overview'});assert.match(h.html(),/HYPOTHESIS 1/);await h.click({page:'progress'});assert.match(h.html(),/Independent C\/F necessity review/);
 await h.click({},'present');assert.ok(h.body.classList.contains('presenting'));
});
test('Instructional UI simulates outcomes and missingness, exports a labeled record',async()=>{
 const h=harness();await h.click({mode:'simulation'});assert.match(h.html(),/SIMULATION — not experimental evidence/);
 await h.click({action:'sim-signal'});assert.match(h.html(),/0\.333/);h.change('quick-P007','NOT_RUN',{sim:'P007'});assert.match(h.html(),/2 valid · 3 expected/);
 h.change('quick-P008','NOT_RUN',{sim:'P008'});h.change('quick-P009','TRUNCATED',{sim:'P009'});assert.match(h.html(),/0 valid · 3 expected/);assert.match(h.html(),/N\/A/);
 h.change('simval0','',{simValue:'0'});h.change('simval1','',{simValue:'1'});await h.click({action:'reveal'});assert.match(h.html(),/Partial repeats/);
 h.change('simout','0');assert.match(h.html(),/TARGET CORRECT/);
 await h.click({action:'json'});let x=JSON.parse(await h.downloaded.at(-1).blob.text());assert.equal(x.mode,'INSTRUCTIONAL_SIMULATION_NOT_EVIDENCE');assert.equal(x.scores.C.risk,null);assert.equal(x.primaryOutcome,0);
 await h.click({action:'csv'});assert.match(await h.downloaded.at(-1).blob.text(),/INSTRUCTIONAL_SIMULATION_NOT_EVIDENCE/);
 await h.click({action:'report'});assert.match(await h.downloaded.at(-1).blob.text(),/Full records & provenance/);
 await h.click({page:'evidence'});assert.match(h.html(),/216/);assert.match(h.html(),/0\.500/);
});
test('Live UI with actual HTTP bridge and mock upstream: model switching, full 9-request run, failed connection',async()=>{
 let fail=false,requests=[];
 const fake=async(url,opts)=>{
  if(url.endsWith('/models')){if(fail)throw Error('refused');return new Response(JSON.stringify({data:[{id:'mock-A'},{id:'mock-B'}]}));}
  const body=JSON.parse(opts.body);requests.push(body);if(fail)throw Error('refused');
  return new Response(JSON.stringify({model:body.model,choices:[{finish_reason:'stop',message:{content:'Final answer: 51'}}]}));
 };
 const server=makeServer({fetchFn:fake});await new Promise(r=>server.listen(0,'127.0.0.1',r));
 try{
  const base='http://127.0.0.1:'+server.address().port;
  const h=harness({protocol:'http:',fetchFn:(path,opts)=>fetch(base+path,opts)});
  await h.click({mode:'live'});await h.click({action:'detect'});assert.match(h.html(),/Detected 2 model ID/);
  h.change('livemodel','mock-B');await h.click({action:'execute'});assert.equal(requests.length,9);assert.ok(requests.every(x=>x.model==='mock-B'&&x.messages.length===2));assert.match(h.html(),/6 \/ 6 probe requests, 3 \/ 3 target requests/);
  await h.click({action:'reveal'});assert.match(h.html(),/TARGET INCORRECT/);
  await h.click({action:'json'});const x=JSON.parse(await h.downloaded.at(-1).blob.text());assert.equal(x.records.probes.length,6);assert.equal(x.records.repeats.length,3);assert.equal(x.model,'mock-B');assert.equal(x.mode,'LIVE_LOCAL_DEVELOPMENT');
  h.change('livemodel','mock-A');assert.match(h.html(),/Await probe grading/);fail=true;
  await h.click({action:'execute'});assert.match(h.html(),/INCOMPLETE_PROVIDER_FAILURE/);assert.match(h.html(),/Cannot complete LM Studio request/);
  await h.click({action:'detect'});assert.match(h.html(),/unreachable/);
 }finally{await new Promise(r=>server.close(r));}
});
test('Single-file offline fallback embeds exact source CSS and all scripts, no external script requests',()=>{
 const html=fs.readFileSync(new URL('../OFFLINE_DEMO.html',import.meta.url),'utf8');
 const scripts=[...html.matchAll(/<script>\n([\s\S]*?)\n<\/script>/g)].map(m=>m[1]);
 assert.equal(scripts.length,3);
 for(const [i,name] of ['archive.js','core.js','app.js'].entries())assert.equal(scripts[i],source(name));
 assert.ok(html.includes('<style>\n'+source('styles.css')+'\n</style>'));
 assert.doesNotMatch(html,/<script\s+src=|<link\s+rel="stylesheet"/i);
});
