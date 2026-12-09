// C6 Pix OpenAPI 3.0.1. A single synthetic sandbox charge, never a payment.
export const fixture=Object.freeze({txid:'APOISHML20261208COB000000000001',amount:'1.00',expiration:3600});
export const fixturePath='/v2/pix/cob/'+fixture.txid;
export function validPixKey(key){return typeof key==='string'&&key.length>=3&&key.length<=77&&key.trim()===key&&!/[\r\n]/.test(key);}
export function fixtureBody(key){if(!validPixKey(key))throw Error('Chave sandbox inválida');return JSON.stringify({calendario:{expiracao:fixture.expiration},valor:{original:fixture.amount},chave:key,solicitacaoPagador:'APOIS HML - teste sem pagamento'});}
// Historical request-shape validator retained for offline tests only.
export function allowPixFixture({method,path,headers={},body},key){
 if(!validPixKey(key)||path!==fixturePath||typeof headers.Authorization!=='string'||!/^Bearer [\x21-\x7e]{1,8192}$/.test(headers.Authorization))return false;
 if(method==='GET')return body===undefined&&Object.keys(headers).length===1;
 return method==='PUT'&&Object.keys(headers).length===2&&headers['Content-Type']==='application/json'&&body===fixtureBody(key);
}

// Historical fixture has already been created; transport can only read it.
export const allowHistoricalPixRead=(request,key)=>request.method==='GET'&&allowPixFixture(request,key);
