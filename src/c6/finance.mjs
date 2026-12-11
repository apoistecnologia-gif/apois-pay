// Internal synthetic projections only. No claims about C6 payload formats or settlement.
const cents=v=>Number.isSafeInteger(v)&&v>=0;
const id=v=>typeof v==='string'&&/^hml-[A-Za-z0-9_.:-]{1,100}$/.test(v);
export function compareSyntheticReceipt(expected,evidence){
 if(expected?.mode!=='simulation_only'||evidence?.mode!=='simulated'||!id(expected.reference)||!id(evidence.reference)||!id(evidence.e2eId)||!cents(expected.amountCents)||expected.amountCents===0||!cents(evidence.amountCents))throw Error('Evidência fictícia inválida');
 const differences=[];if(expected.reference!==evidence.reference)differences.push('reference');if(expected.amountCents!==evidence.amountCents)differences.push('amount');if(evidence.currency!=='BRL')differences.push('currency');
 return {result:differences.length?'divergent':'matched_simulated',differences,mode:'simulation_only',evidenceTrust:'unverified',custody:false,settled:false};
}
// Model an isolated subscription without changing the core or inventing bank statuses.
export function projectSyntheticSubscription({kind,reference,amountCents,consent,receipts=[]}){
 if(kind!=='subscription'||!id(reference)||!cents(amountCents)||!amountCents||!['pending','granted','revoked'].includes(consent)||!Array.isArray(receipts)||receipts.length>100)throw Error('Mensalidade fictícia inválida');
 const seen=new Map();let matched=0,divergence=false;
 for(const e of receipts){
  const cmp=compareSyntheticReceipt({mode:'simulation_only',reference,amountCents},e);
  const fingerprint=JSON.stringify([e.reference,e.amountCents,e.currency]);
  if(seen.has(e.e2eId)){if(seen.get(e.e2eId)!==fingerprint)divergence=true;continue;}
  seen.set(e.e2eId,fingerprint);if(cmp.differences.length)divergence=true;else matched++;
 }
 return {kind,reference,mode:'simulation_only',consent,matched,review:divergence||matched>1||matched>0&&consent!=='granted',status:divergence||matched>1||matched>0&&consent!=='granted'?'manual_review':matched===1?'matched_simulated':consent==='granted'?'awaiting_payment':'awaiting_consent',settled:false,custody:false};
}
