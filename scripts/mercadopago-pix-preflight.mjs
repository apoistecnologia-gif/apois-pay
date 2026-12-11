import {pathToFileURL} from 'node:url';
const URL='https://api.mercadopago.com/v1/payment_methods';
export function classify(status,body){
 const base={mode:'read_only_preflight',httpStatus:status,environmentVerified:false,accountVerified:false,paymentCreated:false,productionEnabled:false};
 if(status!==200)return {...base,assessment:'http_error',pixActive:false};
 if(!Array.isArray(body))return {...base,assessment:'schema_unconfirmed',pixActive:false};
 const pix=body.filter(x=>x&&x.id==='pix');
 const active=pix.length===1&&pix[0].payment_type_id==='bank_transfer'&&pix[0].status==='active';
 return {...base,assessment:active?'pix_listed_active':'pix_not_confirmed',pixActive:active};
}
export async function checkPaymentMethods(token,request=fetch){
 const blocked=assessment=>({...classify(null,null),assessment});
 if(typeof token!=='string'||token.length<16||token.length>512||/\s/.test(token))return blocked('credential_missing_or_invalid_shape');
 try{
  const res=await request(URL,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10000)});
  if(res.status!==200){await res.body?.cancel();return classify(res.status,null);}
  const reader=res.body.getReader();const chunks=[];let length=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>1048576){await reader.cancel();return blocked('response_too_large');}chunks.push(Buffer.from(value));}}finally{reader.releaseLock();}
  try{return classify(res.status,JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{return classify(res.status,null);}
 }catch{return blocked('transport_error');}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const result=await checkPaymentMethods(process.env.MERCADOPAGO_TEST_ACCESS_TOKEN);
 console.log(JSON.stringify(result));if(!result.pixActive)process.exitCode=1;
}
