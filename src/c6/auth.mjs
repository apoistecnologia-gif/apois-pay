// OAuth client credentials. Token remains in closure; no logging or serialization.
const safeScope=s=>typeof s==='string'&&/^[A-Za-z0-9_.:-]{1,100}$/.test(s);
export function createC6Auth({transport,clientId,clientSecret,clock=Date.now}){
 if(!transport||typeof transport.request!=='function'||![clientId,clientSecret].every(v=>typeof v==='string'&&v.length>0&&v.length<=1024))throw Error('Configuração C6 inválida');
 let cached=null,inflight=null;
 async function refresh(){
  const body=new URLSearchParams({client_id:clientId,client_secret:clientSecret,grant_type:'client_credentials'}).toString();
  const r=await transport.request({method:'POST',path:'/auth',headers:{'Content-Type':'application/x-www-form-urlencoded'},body});
  if(r.status!==200)throw Object.assign(Error('Autenticação C6 recusada'),{status:r.status});
  let d;try{d=JSON.parse(r.body.toString('utf8'));}catch{throw Error('Resposta OAuth inválida');}
  const raw=d.scope??d.scopes;
  const list=typeof raw==='string'?raw.trim().split(/\s+/).filter(Boolean):Array.isArray(raw)?raw:null;
  if(typeof d.access_token!=='string'||!/^[\x21-\x7e]{1,8192}$/.test(d.access_token)||String(d.token_type).toLowerCase()!=='bearer'||!Number.isSafeInteger(d.expires_in)||d.expires_in<=0||d.expires_in>86400||!list||list.length>256||!list.every(safeScope))throw Error('Resposta OAuth inválida');
  if(d.scope!==undefined&&d.scopes!==undefined)throw Error('Escopos ambíguos');
  cached={token:d.access_token,scopes:[...new Set(list)],expiresAt:clock()+d.expires_in*1000};return cached;
 }
 async function get(){
  if(cached&&cached.expiresAt-clock()>30000)return cached;
  if(!inflight)inflight=refresh().finally(()=>{inflight=null;});
  return inflight;
 }
 return Object.freeze({
  async authorization(scope){const t=await get();if(scope&&!t.scopes.includes(scope))throw Object.assign(Error('Escopo C6 não concedido'),{status:403});return 'Bearer '+t.token;},
  async status(){const t=await get();return {authenticated:true,scopes:[...t.scopes],expiresAt:new Date(t.expiresAt).toISOString()};},
  invalidate(header){if(!header||cached&&header==='Bearer '+cached.token)cached=null;}
 });
}
