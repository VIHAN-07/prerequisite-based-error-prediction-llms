/** LM Studio adapter. Only loopback servers are accepted: no accidental network disclosure. */
export const providerKind=config=>config?.provider??'groq';
export function validateLocalConfig(config) {
  if(providerKind(config)!=='lmstudio')return;
  let u;
  try {u=new URL(config.base_url);}catch{throw new Error('Invalid local base_url');}
  if(u.protocol!=='http:' || !['127.0.0.1','localhost','[::1]'].includes(u.hostname) ||
     u.username || u.password || u.search || u.hash || u.pathname.replace(/\/$/,'')!=='/v1')
    throw new Error('LM Studio URL must be a loopback http://127.0.0.1:PORT/v1 endpoint');
  if(!Array.isArray(config.models)||!config.models.length||config.models.some(m=>typeof m.id!=='string'||!m.id.trim()))
    throw new Error('Explicit LM Studio model IDs required');
  if(config.local?.wire_reasoning_effort && !['none','medium','high','low'].includes(config.local.wire_reasoning_effort))
    throw new Error('Unsupported optional local wire reasoning effort');
  if(config.local?.wire_reasoning_effort && config.models.some(m=>m.reasoning_effort!==config.local.wire_reasoning_effort))
    throw new Error('Wire reasoning setting disagrees with recorded model configuration');
}
export function toWireBody(request,config) {
  if(providerKind(config)!=='lmstudio')return request;
  validateLocalConfig(config);
  const {reasoning_effort:_recorded,...wire}=request;
  // LM Studio OpenAI-compatible chat endpoint does not guarantee OpenAI's reasoning_effort contract.
  // Never pretend a recorded 'none' value disables thinking. Set it only if independently verified.
  if(config.local?.wire_reasoning_effort)wire.reasoning_effort=config.local.wire_reasoning_effort;
  return wire;
}
export const localAuthHeaders=()=>({
  'Content-Type':'application/json',
  ...(process.env.LM_STUDIO_API_KEY?{Authorization:`Bearer ${process.env.LM_STUDIO_API_KEY}`}:{})
});
export async function checkLocalModel(config,{fetchFn=globalThis.fetch}={}) {
  validateLocalConfig(config);
  let response;
  try {response=await fetchFn(`${config.base_url}/models`,{headers:localAuthHeaders(),signal:AbortSignal.timeout(10000)});}
  catch {throw new Error('Cannot reach the configured LM Studio local endpoint. Start the local server and load a model.');}
  if(!response.ok)throw new Error(`LM Studio model preflight failed (HTTP ${response.status})`);
  const body=await response.json();
  const available=new Set((body.data??[]).map(x=>x.id));
  for(const model of config.models)if(!available.has(model.id))throw new Error(`Configured model not advertised by LM Studio: ${model.id}. Available: ${[...available].join(', ')}`);
  return [...available]; // Some LM Studio setups advertise downloaded but not yet loaded models.
}
