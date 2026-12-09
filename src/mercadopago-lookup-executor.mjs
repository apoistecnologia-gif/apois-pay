// Explicit one-shot HML executor for the already authorized R$50 fixture only.
// No server route, timer, POST, automatic retry, settlement, real monthly binding or access grant.
// Configuration and transport must come from a trusted private host; never from webhook body.
import {readMercadoPagoTestOrder,validReadConfig} from './mercadopago-orders-read.mjs';
import {mpLookupResourceKey} from './mercadopago-webhook-inbox.mjs';
const approvedReference='hml-mp-pix-20261209-01';
const shapeOnly=new Set(['credited_shape_only','awaiting_transfer_shape_only','processing_shape_only']);
const result=(assessment,more={})=>({mode:'hml_existing_order_lookup_once',assessment,requestAttempted:false,completionStored:false,workerEnabled:false,environmentVerified:false,bankAuthenticated:false,settled:false,accessGranted:false,orderCreated:false,productionEnabled:false,...more});
function disposition(read){
 if(read.httpStatus===200&&read.identityFieldsMatch===true&&shapeOnly.has(read.assessment))return 'inspection_recorded';
 if(read.assessment==='transport_or_response_error'&&read.httpStatus===null||read.httpStatus===429||read.httpStatus>=500&&read.httpStatus<=599)return 'retry_required';
 return 'manual_review';
}
export async function executeExistingTestOrderLookupOnce(store,config,request){
 if(!store||typeof store.claimMercadoPagoLookup!=='function'||typeof store.completeMercadoPagoLookup!=='function'||config?.confirmExistingFixtureLookup!==true||!validReadConfig(config)||config.expected.reference!==approvedReference||typeof request!=='function')return result('executor_blocked');
 // Snapshot the trusted scope and credential before awaiting any operation.
 const readConfig={credentialOrigin:config.credentialOrigin,confirmReadOnly:true,token:config.token,expected:{...config.expected}};
 const resourceKey=mpLookupResourceKey(readConfig.expected);
 let claim;
 try{claim=await store.claimMercadoPagoLookup(resourceKey);}catch{return result('claim_failed');}
 if(!claim.claimed)return result(claim.assessment);
 // A claim is not a financial authorization. Don't start a 10s request when
 // little lease time remains; allow expiry rather than recording a false result.
 if(!Number.isSafeInteger(claim.expiresMs)||claim.expiresMs-Date.now()<12000)return result('lease_time_insufficient');
 const read=await readMercadoPagoTestOrder(readConfig,request);
 const outcome=disposition(read);
 let completion;
 try{completion=await store.completeMercadoPagoLookup({resourceKey,token:claim.token,outcome});}
 catch{return result('completion_failed',{requestAttempted:read.requestAttempted,httpStatus:read.httpStatus,lookupAssessment:read.assessment});}
 return result(completion.completionStored?outcome:completion.assessment,{requestAttempted:read.requestAttempted,httpStatus:read.httpStatus,lookupAssessment:read.assessment,identityFieldsMatch:read.identityFieldsMatch,sandboxTicketHint:read.sandboxTicketHint,completionStored:completion.completionStored,newerDeliveries:completion.newerDeliveries===true});
}
