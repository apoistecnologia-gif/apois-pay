// Read-only laboratory adapter. No payment creation, transfer or settlement.
import {assertReadOnlyProvider} from './provider-readiness.mjs';
const ORIGIN='https://api-sandbox.asaas.com';
export function createAsaasSandboxReader({enabled=false,apiKey,fetchImpl=fetch}={}){
  if(enabled!==true)throw new Error('Sandbox externo desabilitado');
  if(typeof apiKey!=='string'||apiKey.length<16||apiKey.length>512||!/^[\x21-\x7e]+$/.test(apiKey))throw new Error('Chave exclusiva sandbox obrigatória');
  if(typeof fetchImpl!=='function')throw new Error('Transporte inválido');
  assertReadOnlyProvider('asaas');
  async function read(path){
      const url=ORIGIN+path;
      let res;try{res=await fetchImpl(url,{method:'GET',headers:{access_token:apiKey,Accept:'application/json','User-Agent':'APOIS-PAY-HML/1.0-RC'},redirect:'error',signal:AbortSignal.timeout(5000)});}catch{throw new Error('Falha de transporte sandbox');}
      if(!res.ok){await res.body?.cancel().catch(()=>{});throw new Error('Consulta sandbox recusada: HTTP '+res.status);}
      const reader=res.body?.getReader();if(!reader)throw new Error('Resposta sandbox inválida');
      let size=0;const chunks=[];
      try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>4096){await reader.cancel();throw new Error('Resposta excede limite');}chunks.push(Buffer.from(value));}}
      finally{reader.releaseLock();}
      let data;try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new Error('Resposta sandbox inválida');}
      if(!data||typeof data!=='object'||Array.isArray(data))throw new Error('Resposta sandbox inválida');return data;
  }
  const result={provider:'asaas',mode:'sandbox_read_only',evidenceTrust:'unverified',custody:false};
  const validStatus=data=>{if(typeof data.status!=='string'||! /^[A-Z_]{1,50}$/.test(data.status))throw new Error('Status sandbox inválido');return data.status;};
  return Object.freeze({
    async status(paymentId){
      if(typeof paymentId!=='string'||!/^pay_[a-zA-Z0-9]{1,100}$/.test(paymentId))throw new Error('ID de cobrança inválido');
      const data=await read('/v3/payments/'+paymentId+'/status');return {...result,paymentId,status:validStatus(data)};
    },
    async splitStatus(direction,splitId){
      if(!['paid','received'].includes(direction)||typeof splitId!=='string'||! /^[A-Za-z0-9_-]{1,100}$/.test(splitId))throw new Error('Split sandbox inválido');
      const data=await read('/v3/payments/splits/'+direction+'/'+splitId);
      if(data.id!==splitId)throw new Error('Referência sandbox inconsistente');
      return {...result,direction,splitId,status:validStatus(data)};
    }
  });
}
