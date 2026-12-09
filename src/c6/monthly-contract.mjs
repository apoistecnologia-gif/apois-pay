// Local contract review only. Never sends a request or creates a bank identifier.
import {validBrCode} from './sandbox-pix.mjs';
const freeze=x=>Object.freeze(x);
export const monthlyContract=freeze({
 version:'1.0.0',origin:'https://baas-api-sandbox.c6bank.info',prefix:'/v2/pix',
 journey:'JORNADA_2',mode:'contract_review_only',
 operations:freeze([
  freeze({code:'PA_02_01',method:'POST',path:'/locrec',expected:201,write:true,gate:'durable_one_shot_and_fixture'}),
  freeze({code:'PA_02_02',method:'POST',path:'/rec',expected:201,write:true,gate:'contract_fields_and_synthetic_debtor'}),
  freeze({code:'PA_02_03',method:'PUT',path:'/webhookrec',expected:200,write:true,gate:'bank_contract_and_authenticated_receiver'}),
  freeze({code:'PA_02_04',method:'GET',path:'/rec/{idRec}',expected:200,write:false,gate:'known_fixture_id'}),
  freeze({code:'EXTRA_COBR_CREATE',method:'PUT',path:'/cobr/{txid}',expected:201,write:true,gate:'independently_confirmed_consent'}),
  freeze({code:'EXTRA_COBR_QUERY',method:'GET',path:'/cobr/{txid}',expected:200,write:false,gate:'known_fixture_id'}),
  freeze({code:'EXTRA_COBR_RETRY',method:'POST',path:'/cobr/{txid}/retentativa/{data}',expected:201,write:true,gate:'confirmed_retry_policy_and_failure'}),
  freeze({code:'EXTRA_REC_CANCEL',method:'PATCH',path:'/rec/{idRec}',expected:200,write:true,gate:'known_owned_fixture_and_explicit_review'})
 ]),
 differences:freeze([
  'PA_02_03: roteiro POST/201; OpenAPI PUT/200',
  'RecBase exige idRec e retentativa; exemplos de POST omitem idRec e usam politicaRetentativa',
  'PayloadLocationRecGerada exige tipo, mas não declara propriedade tipo e exemplo não contém tipo',
  'RecSolicitada.loc é descrito com allOf de inteiro; exemplos usam número; RecCompleta.loc é objeto',
  'GET /rec e GET /cobr retornaram 404 em execução anterior'
 ])
});
const obj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
const recId=v=>typeof v==='string'&&/^R[RN][A-Z0-9]{8}\d{8}[A-Za-z0-9]{11}$/.test(v);
const amount=v=>typeof v==='string'&&/^\d{1,10}\.\d{2}$/.test(v);
const statusValues=['CRIADA','APROVADA','REJEITADA','EXPIRADA','CANCELADA'];
// The contract does not specify a timezone. Use Brasilia civil time as a conservative
// scheduling convention, not a bank SLA. No requests outside the planned window.
export function sandboxWindow(now){
 if(!(now instanceof Date)||!Number.isFinite(now.getTime()))return false;
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/Sao_Paulo',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now).map(x=>[x.type,x.value]));
 return ['Mon','Tue','Wed','Thu','Fri'].includes(p.weekday)&&Number(p.hour)>=7&&Number(p.hour)<22;
}
// This intentionally does not claim full schema validation, and never exports
// response identifiers, recipient/debtor details, location or QR.
export function inspectMonthlyResponse(kind,httpStatus,body,expected={}){
 const base={kind,httpStatus,bankAuthenticated:false,networkAttempted:false,settled:false,consentVerified:false};
 if(!['location','recurrence'].includes(kind))throw Error('Tipo não suportado');
 if(httpStatus!==(kind==='location'?201:200)&&!(kind==='recurrence'&&httpStatus===201))return {...base,result:'http_unconfirmed'};
 try{
  if(!Buffer.isBuffer(body)||body.length>1048576)throw Error();
  const d=JSON.parse(body.toString('utf8'));if(!obj(d))throw Error();
  if(kind==='location'){
   const checks={idValid:Number.isSafeInteger(d.id)&&d.id>0,locationPresent:typeof d.location==='string'&&d.location.length>0&&d.location.length<=77,createdAtValid:typeof d.criacao==='string'&&Number.isFinite(Date.parse(d.criacao)),tipoPresent:Object.hasOwn(d,'tipo')};
   return {...base,checks,result:Object.values(checks).every(Boolean)?'candidate_shape':'contract_or_shape_unconfirmed'};
  }
  const checks={idValid:recId(d.idRec),idMatches:expected.idRec===undefined?null:recId(expected.idRec)&&expected.idRec===d.idRec,statusKnown:statusValues.includes(d.status),monthly:d.calendario?.periodicidade==='MENSAL',dateValid:date(d.calendario?.dataInicial),dateMatches:expected.startDate===undefined?null:date(expected.startDate)&&expected.startDate===d.calendario?.dataInicial,amountValid:amount(d.valor?.valorRec),amountMatches:expected.amount===undefined?null:amount(expected.amount)&&expected.amount===d.valor?.valorRec,contractMatches:typeof expected.contract==='string'?d.vinculo?.contrato===expected.contract:null,locationMatches:expected.locationId===undefined?null:Number.isSafeInteger(expected.locationId)&&expected.locationId>0&&d.loc?.id===expected.locationId,receiverPresent:obj(d.recebedor),qrJourney:d.dadosQR?.jornada==='JORNADA_2',qrCrcValid:validBrCode(d.dadosQR?.pixCopiaECola)};
  const status=checks.statusKnown?d.status:null;
  // Even APROVADA is a sample observation here, never authorizes a charge.
  return {...base,status,checks,result:Object.values(checks).every(Boolean)?'candidate_shape':'contract_or_shape_unconfirmed'};
 }catch{return {...base,result:'contract_or_shape_unconfirmed'};}
}
export function monthlyExecutionGate(now){
 return {mode:'contract_review_only',withinWindow:sandboxWindow(now),networkAllowed:false,writeAllowed:false,reason:'contract_and_fixture_review_required',productionAllowed:false};
}
