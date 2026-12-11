import {createC6MtlsTransport} from './transport.mjs';
import {approvedAt01} from './sandbox-policy.mjs';
import {preflight,sanitizeAt01Response} from './sandbox-at01.mjs';
import {fixture,fixturePath,fixtureBody,validPixKey} from './sandbox-pix-policy.mjs';
import {createHash} from 'node:crypto';
const sha=s=>createHash('sha256').update(s).digest('hex');
export function validBrCode(code){
 if(typeof code!=='string'||code.length<32||code.length>512||!/^000201/.test(code)||!/6304[0-9A-Fa-f]{4}$/.test(code))return false;
 let crc=0xffff;for(const b of Buffer.from(code.slice(0,-4),'utf8')){crc^=b<<8;for(let i=0;i<8;i++)crc=((crc&0x8000)?(crc<<1)^0x1021:crc<<1)&0xffff;}
 return crc.toString(16).padStart(4,'0').toUpperCase()===code.slice(-4).toUpperCase();
}
export function inspectCharge(status,body,key){
 if(![200,201].includes(status))return {httpStatus:status,status:'http_error',responseBody:{body:'[REDACTED]'}};
 try{
 const d=JSON.parse(body.toString('utf8'));
 const same=d.txid===fixture.txid&&d.chave===key&&d.valor?.original===fixture.amount;
 const known=['ATIVA','CONCLUIDA','REMOVIDA_PELO_USUARIO_RECEBEDOR','REMOVIDA_PELO_PSP','REMOVIDO_PELO_USUARIO_RECEBEDOR','REMOVIDO_PELO_PSP'];
 const chargeStatus=known.includes(d.status)?d.status:null;
 const brCodeValid=validBrCode(d.pixCopiaECola),rev=Number.isSafeInteger(d.revisao)&&d.revisao>=0?d.revisao:null;
 const expiration=Number.isSafeInteger(d.calendario?.expiracao)&&d.calendario.expiracao===fixture.expiration?fixture.expiration:null;
 const received=Array.isArray(d.pix)?d.pix.length:null;
 const valid=same&&rev!==null&&expiration!==null&&(status===201||chargeStatus!==null);
 return {httpStatus:status,status:valid?'response_validated':'response_schema_unconfirmed',responseBody:{txidMatches:d.txid===fixture.txid,keyMatches:d.chave===key,amountMatches:d.valor?.original===fixture.amount,amount:same?fixture.amount:null,revisao:rev,calendario:{expiracao:expiration},status:chargeStatus,pixCopiaECola:brCodeValid?'[REDACTED]':null,brCodeValid,brCodeSha256:brCodeValid?sha(d.pixCopiaECola):null,receivedCount:received}};
 }catch{return {httpStatus:status,status:'response_schema_unconfirmed',responseBody:{body:'[REDACTED]'}};}
}
export async function executeFixture(t,token,key,{verifyOnly=false}={}){
 const items=[],headers={Authorization:'Bearer '+token};
 const call=async(code,method)=>{
  try{const res=await t.request({method,path:fixturePath,headers:method==='PUT'?{...headers,'Content-Type':'application/json'}:headers,...(method==='PUT'?{body:fixtureBody(key)}:{})});
  const out={code,method,networkAttempted:true,at:new Date().toISOString(),...inspectCharge(res.status,res.body,key)};items.push(out);return out;}
  catch{const out={code,method,networkAttempted:true,status:'transport_error',httpStatus:null};items.push(out);return out;}
 };
 const first=await call('EXTRA_FIXTURE_PREFLIGHT','GET');
 if(verifyOnly){return {items:[{...first,code:'P_01_04'}],outcome:first.httpStatus===200&&first.status==='response_validated'&&first.responseBody.status==='ATIVA'&&first.responseBody.brCodeValid&&first.responseBody.revisao===0&&[0,null].includes(first.responseBody.receivedCount)?'charge_qr_validated_no_payment_initiated':'charge_or_qr_unconfirmed'};}
 if(first.httpStatus===404){const created=await call('P_01_01','PUT');if(created.status!=='response_validated'||created.httpStatus!==201)return {items,outcome:'creation_unconfirmed_no_retry'};}
 else if(first.status!=='response_validated'||first.responseBody.status!=='ATIVA'||first.responseBody.revisao!==0)return {items,outcome:'existing_or_lookup_unconfirmed_no_mutation'};
 const checked=await call('P_01_04','GET');
 return {items,outcome:checked.status==='response_validated'&&checked.responseBody.status==='ATIVA'&&checked.responseBody.brCodeValid&&checked.responseBody.revisao===0&&[0,null].includes(checked.responseBody.receivedCount)?'charge_qr_validated_no_payment_initiated':'charge_or_qr_unconfirmed'};
}
export async function runPixFixture(env,{verifyOnly=true}={}){
 if(verifyOnly!==true)return {mode:'sandbox_pix_fixture',auth:{bankAuthenticated:false,networkAttempted:false},items:[],outcome:'historical_fixture_write_retired'};
 const pre=preflight(env),key=env.C6_SANDBOX_PIX_KEY;
 if(!pre.ready||!validPixKey(key))return {mode:'sandbox_pix_fixture',auth:pre,items:[],outcome:'blocked'};
 const t=createC6MtlsTransport({enabled:true,environment:'sandbox',origin:approvedAt01.origin,certPem:env.C6_SANDBOX_CERT_PEM,keyPem:env.C6_SANDBOX_KEY_PEM,pixFixtureKey:key,pixVerifyOnly:verifyOnly});
 let auth;
 try{
 const a=await t.request({method:'POST',path:approvedAt01.path,headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:env.C6_SANDBOX_CLIENT_ID,client_secret:env.C6_SANDBOX_CLIENT_SECRET,grant_type:'client_credentials'}).toString()});
 auth=sanitizeAt01Response(a.status,a.body);
 if(!auth.bankAuthenticated||!['cob.read','cob.write'].every(s=>auth.responseBody.scope.includes(s)))return {mode:'sandbox_pix_fixture',auth,items:[],outcome:'auth_or_scope_blocked'};
 const token=JSON.parse(a.body.toString('utf8')).access_token;
 return {mode:'sandbox_pix_fixture',auth,...await executeFixture(t,token,key,{verifyOnly})};
 }catch{return {mode:'sandbox_pix_fixture',auth:auth??{bankAuthenticated:false},items:[],outcome:'transport_error'};}finally{t.close();}
}
