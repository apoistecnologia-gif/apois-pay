// Evidence export fails closed for unknown data. Never export raw bank payloads automatically.
const secrets=/^(?:access.?token|refresh.?token|client.?secret|client.?id|authorization|cookie|set.?cookie|password|senha|private.?key|certificate|crt|key|card.?number|card.?data|pan|cvv|cvc|cpf|cnpj|document|email|phone|telefone|pix.?key|chave|account|agencia|agency|bank.?account|payer|devedor|destinatario|vinculo|url|webhook.?url|payload|qr.?code|pix.?copia.?e.?cola)$/i;
export function sanitizeC6Evidence(value,depth=0){
 if(depth>10)return '[REDACTED: depth]';
 if(value===null||typeof value==='boolean'||typeof value==='number'&&Number.isFinite(value))return value;
 if(typeof value==='string')return '[REDACTED: string]'; // arbitrary strings can carry secrets even under benign keys
 if(Array.isArray(value))return value.slice(0,100).map(x=>sanitizeC6Evidence(x,depth+1));
 if(typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype){
  const out=Object.create(null);
  for(const [k,v] of Object.entries(value).slice(0,100)){
   if(secrets.test(k)||! /^[A-Za-z_][A-Za-z0-9_.-]{0,80}$/.test(k))continue;
   out[k]=sanitizeC6Evidence(v,depth+1);
  }
  return out;
 }
 return '[REDACTED]';
}
