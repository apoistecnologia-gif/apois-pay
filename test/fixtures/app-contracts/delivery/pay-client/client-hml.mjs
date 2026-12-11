// Backend-only client for localhost HML. Never ship a service token to an app/browser.
import {createHash} from 'node:crypto';
import {secret,exact,operationInput} from './security.mjs';
import {calculateSplit,identifier,fail} from './split.mjs';
export function createHmlClient({kind,token,port=3215,timeoutMs=5000}){
  if(!['ride','delivery','subscription'].includes(kind))fail('Modalidade inválida');
  secret(token);
  if(!Number.isInteger(port)||port<1||port>65535||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>30000)fail('Configuração inválida');
  const root='http://127.0.0.1:'+port;
  async function req(path,method='GET',body,key){
    const res=await fetch(root+path,{method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{}),...(key?{'Idempotency-Key':key}:{})},...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(timeoutMs)});
    if(!res.ok){const e=new Error('APOIS PAY HML: HTTP '+res.status);e.status=res.status;throw e;}
    return res.json();
  }
  function snapshot(authorizedOrder){
      // Caller must construct this from an authenticated server-side order, never from client-supplied amounts.
      exact(authorizedOrder,['orderId','totalCents','feeCents','feePayerId','recipients']);
      const orderId=identifier(authorizedOrder.orderId,'orderId');
      if(!orderId.startsWith('hml-')||!Array.isArray(authorizedOrder.recipients)||!authorizedOrder.recipients.every(r=>typeof r?.id==='string'&&r.id.startsWith('hml-')))fail('Identificadores sintéticos HML obrigatórios');
      const ref=kind+':'+createHash('sha256').update(orderId).digest('hex');
      const input=operationInput({kind,reference:ref,totalCents:authorizedOrder.totalCents,feeCents:authorizedOrder.feeCents,feePayerId:authorizedOrder.feePayerId,recipients:authorizedOrder.recipients});
      const split=calculateSplit(input);return {ref,input,split};
  }
  return {
    async submit(authorizedOrder){
      const {ref,input,split}=snapshot(authorizedOrder);
      const result=await req('/v1/operations','POST',input,ref);
      const op=result?.operation;
      if(typeof result?.replayed!=='boolean'||!op?.id||op?.reference!==ref||op.kind!==kind||op.status!=='calculated_only'||op.totalCents!==split.totalCents||op.feeCents!==split.feeCents||JSON.stringify(op.allocations)!==JSON.stringify(split.allocations))throw new Error('Resposta HML inconsistente');
      return {...result,mode:'simulation_only'};
    },
    async inspectOrder(authorizedOrder){
      const {ref,split}=snapshot(authorizedOrder);
      const data=await req('/v1/receivables-by-reference/'+ref);
      if(data.reference!==ref||!data.operationId||data.mode!=='simulation_only'||data.custody!==false||data.kind!==kind||!Array.isArray(data.items))throw new Error('Resposta HML inconsistente');
      const actual=data.items.map(({recipientId,role,grossCents,feeCents,netCents})=>({recipientId,role,grossCents,feeCents,netCents}));
      const expected=split.allocations.map(({recipientId,role,grossCents,feeCents,netCents})=>({recipientId,role,grossCents,feeCents,netCents}));
      if(JSON.stringify(actual)!==JSON.stringify(expected))throw new Error('Snapshot diverge da operação original');
      return data;
    },
    async inspect(id){
      identifier(id);
      const data=await req('/v1/receivables/'+encodeURIComponent(id));
      if(data.operationId!==id||data.mode!=='simulation_only'||data.custody!==false||data.kind!==kind)throw new Error('Resposta HML inconsistente');
      return data;
    }
  };
}
