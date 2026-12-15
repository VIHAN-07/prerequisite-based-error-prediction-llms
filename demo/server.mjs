import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {exec} from 'node:child_process';
import {validateLocalConfig,localAuthHeaders} from './vendor/local-provider.mjs';
import {grade} from './logic.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));
const archive=JSON.parse(await fs.readFile(path.join(root,'app/archive.json'),'utf8'));
const targets=archive.targets;
const sources=archive.models.phi;
const known=new Map(targets.flatMap(t=>[
 ...t.probes.map(p=>[p.id,{question:p,system:sources.probeManifest.system_prompt}]),
 ...[1,2,3].map(i=>[t.target+'_R'+i,{question:t,system:sources.targetManifest.system}])
]));
function config(url,model='__detect__'){
 const base_url=String(url??'http://127.0.0.1:1234/v1').replace(/\/$/,'');
 const cfg={provider:'lmstudio',base_url,models:[{id:model}]};
 validateLocalConfig(cfg);
 return cfg;
}
async function models(url,fetchFn){
 const cfg=config(url);
 let r;
 try{r=await fetchFn(cfg.base_url+'/models',{headers:localAuthHeaders(),signal:AbortSignal.timeout(8000),redirect:'error'});}
 catch{throw Error('LM Studio is unreachable. Start its local server (Developer tab), then detect models. Archive and simulation are still available.');}
 if(!r.ok)throw Error('Model listing failed (HTTP '+r.status+'). Check server or LM_STUDIO_API_KEY.');
 const body=await r.json();
 return {models:(Array.isArray(body.data)?body.data:[]).map(x=>x.id).filter(x=>typeof x==='string'&&x.trim()),endpoint:cfg.base_url};
}
async function infer(body,fetchFn){
 if(!known.has(body.id))throw Error('Unknown frozen question ID');
 const {question,system}=known.get(body.id);
 if(typeof body.model!=='string'||!body.model.trim()||body.model.length>400)throw Error('Choose a detected model ID.');
 const cfg=config(body.endpoint,body.model);
 const temperature=Number(body.temperature??0),maxTokens=Number(body.maxTokens??2048);
 if(!Number.isFinite(temperature)||temperature<0||temperature>1||!Number.isInteger(maxTokens)||maxTokens<64||maxTokens>2048)throw Error('Temperature must be 0–1, max tokens 64–2048.');
 const settings={temperature,max_tokens:maxTokens,stream:false};
 const messages=[{role:'system',content:system},{role:'user',content:question.question}];
 const wire={model:body.model,messages,...settings};
 const event={id:body.id,status:'failed',http_status:null,finish_reason:null,content:'',reasoning_content:'',error:null};
 const begin=Date.now(),started_at=new Date().toISOString();
 try{
  const response=await fetchFn(cfg.base_url+'/chat/completions',{method:'POST',headers:localAuthHeaders(),body:JSON.stringify(wire),signal:AbortSignal.timeout(240000),redirect:'error'});
  event.http_status=response.status;
  if(!response.ok){event.error='LM Studio returned HTTP '+response.status+' — '+(await response.text()).slice(0,500);}
  else {
   const data=await response.json(),choice=data.choices?.[0];
   event.model_returned=data.model??null;
   event.finish_reason=choice?.finish_reason??null;
   event.content=typeof choice?.message?.content==='string'?choice.message.content:'';
   event.reasoning_content=typeof choice?.message?.reasoning_content==='string'?choice.message.reasoning_content:'';
   event.usage=data.usage??null;
   if(!choice)event.error='No completion choice in response.';
   else if(event.model_returned&&event.model_returned!==body.model){
    event.error='Returned model ID differs from requested ID; verify alias/loaded model before grading.';
   }else event.status='finished';
  }
 }catch(e){event.error=e.name==='TimeoutError'?'LM Studio timed out after 240 seconds.':'Cannot complete LM Studio request: '+e.message;}
 event.elapsed_ms=Date.now()-begin;event.timestamp=new Date().toISOString();
 return {mode:'LIVE_LOCAL_DEVELOPMENT',requestId:randomUUID(),sessionId:typeof body.sessionId==='string'&&/^[\w-]{1,80}$/.test(body.sessionId)?body.sessionId:null,id:body.id,model:body.model,started_at,endpoint:cfg.base_url,settings,promptHash:createHash('sha256').update(question.question).digest('hex'),messages,event,grade:grade(question,event)};
}
const files=new Map([['/','index.html'],['/index.html','index.html'],['/styles.css','styles.css'],['/archive.js','archive.js'],['/core.js','core.js'],['/app.js','app.js']]);
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8'};
export function makeServer({fetchFn=globalThis.fetch,journalDir=null}={}){
 let inFlight=false;
 return http.createServer(async(req,res)=>{
  const reply=(code,obj)=>{res.writeHead(code,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(obj));};
  try{
   const host=req.headers.host??'';
   if(!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host))return reply(403,{error:'Only localhost is allowed.'});
   const url=new URL(req.url,'http://'+host);
   if(req.method==='GET'&&files.has(url.pathname)){
    const filename=files.get(url.pathname),data=await fs.readFile(path.join(root,'app',filename));
    res.writeHead(200,{'Content-Type':mime[path.extname(filename)],'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(data);
   }
   if(req.method==='GET'&&url.pathname==='/api/health')return reply(200,{ok:true,offline:true});
   if(req.method!=='POST'||!['/api/models','/api/infer'].includes(url.pathname))return reply(404,{error:'Not found'});
   if(req.headers.origin&&req.headers.origin!=='http://'+host)return reply(403,{error:'Cross-origin requests are not permitted.'});
   if(!(req.headers['content-type']??'').startsWith('application/json'))return reply(415,{error:'Expected JSON'});
   let s='';for await(const chunk of req){s+=chunk;if(s.length>8192)return reply(413,{error:'Request too large'});}
   const body=JSON.parse(s);
   if(url.pathname==='/api/models')return reply(200,await models(body.endpoint,fetchFn));
   if(inFlight)return reply(409,{error:'A local inference is already running. Wait for it to finish.'});
   inFlight=true;
   try{
    const result=await infer(body,fetchFn);
    // Save each terminal request as a new immutable file, outside the frozen archive.
    if(journalDir)try{await fs.mkdir(journalDir,{recursive:true});const name=result.requestId+'.json';await fs.writeFile(path.join(journalDir,name),JSON.stringify(result,null,2)+'\n',{flag:'wx'});result.journalFile='live-records/'+name;}
    catch(e){result.journalError='Could not write local journal: '+e.message;}
    return reply(200,result);
   }finally{inFlight=false;}
  }catch(e){if(!res.headersSent)reply(400,{error:e.message});else res.end();}
 });
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
 const port=Number(process.env.BE_DEMO_PORT??8765);
 const server=makeServer({journalDir:path.join(root,'live-records')});
 server.on('error',e=>{console.error('Cannot start demo:',e.message);process.exitCode=1;});
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('BE_DEMO_PORT must be a valid TCP port');
 server.listen(port,'127.0.0.1',()=>{
  const url='http://127.0.0.1:'+port+'/';
  console.log('BE Phase-I demo: '+url+' (Ctrl+C to stop). Offline replay and simulation require no model.');
  if(process.platform==='win32'&&process.argv.includes('--open'))exec('start "" "'+url+'"',e=>{if(e)console.error('Could not open browser automatically; open '+url+' manually.');});
 });
}
