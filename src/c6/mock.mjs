import {catalog,getCase,modules} from './catalog.mjs';
import {createC6Adapter} from './adapter.mjs';
import {randomBytes} from 'node:crypto';
export const mockScopes=Object.freeze([...new Set(catalog.map(c=>c.scope).filter(Boolean))]);
export function createC6MockTransport({scopes=mockScopes,respond}={}){
 let calls=0;
 return Object.freeze({mode:'mock',get calls(){return calls;},async request(req){
  calls++;
  if(respond){const override=await respond(req);if(override)return override;}
  if(req.path==='/auth')return {status:200,body:Buffer.from(JSON.stringify({access_token:randomBytes(32).toString('hex'),expires_in:300,token_type:'Bearer',scope:scopes.join(' ')}))};
  // No attempt to emulate actual bank response schema.
  return {status:200,body:Buffer.from(JSON.stringify({mock:true,message:'Resposta sintética local; não é retorno do C6'}))};
 }});
}
export function mockInput(c){
 const params=Object.fromEntries([...(c.path??'').matchAll(/\{(\w+)\}/g)].map(m=>[m[1],'hml-test-id']));
 const query=Object.fromEntries(c.query.map(k=>[k,({amount:'1000',brand_name:'VISA',payment_type:'CREDIT',max_installment:1,page:0,size:10,start_date:'2026-01-01',end_date:'2026-01-02',inicio:'2026-01-01T00:00:00Z',fim:'2026-01-02T00:00:00Z',txId:'hml-tx'})[k]]));
 // Placeholder values intentionally NOT asserted as valid bank field schemas.
 let body=c.fields.length?Object.fromEntries(c.fields.map(k=>[k,k==='service'?'CHECKOUT':'hml-placeholder'])):undefined;
 if(c.code==='AP_04')body=[{id:'hml-item'}];
 return {params,query,body};
}
export async function runC6Mock(code){
 const c=getCase(code),at=new Date().toISOString();
 if(!c.method||(!c.scope&&code!=='AT_01')||code==='BP_06')return {code,module:c.module,mode:'simulated',status:'blocked',httpStatus:null,at,reason:c.note||'Contrato pendente',responseBody:null};
 const transport=createC6MockTransport({respond:req=>req.path==='/auth'?null:{status:c.expected,body:Buffer.from(JSON.stringify({mock:true,case:code,message:'Somente contrato local; não valida schema bancário'}))}});
 const adapter=createC6Adapter({transport,clientId:'mock-id',clientSecret:'mock-secret',allowedModules:modules});
 try{
  const result=await adapter.execute(code,code==='AT_01'?{}:mockInput(c));
  const responseBody=code==='AT_01'?result.body:JSON.parse(result.body.toString('utf8'));
  return {code,module:c.module,mode:'simulated',status:result.status===c.expected?'passed':'failed',httpStatus:result.status,at,responseBody};
 }catch{return {code,module:c.module,mode:'simulated',status:'failed',httpStatus:null,at,responseBody:null,reason:'Falha local de contrato'};}
}
