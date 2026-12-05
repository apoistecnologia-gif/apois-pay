// Aggregate exact integer amounts as decimal strings; no balance or custody.
const kinds=['ride','delivery','subscription'];
const states=['queued','pending','settled','failed','manual_review'];
export function monitorSnapshot(groups,queue,reportReviews,adjustmentCount,adjustmentGroups=[]){
  const buckets=Object.fromEntries(kinds.map(k=>[k,{count:0,grossCents:'0',feeCents:'0',refundCents:'0',chargebackCents:'0',states:Object.fromEntries(states.map(s=>[s,0]))}]));
  for(const g of groups){
    const b=buckets[g.kind];if(!b||!states.includes(g.state))throw new Error('Grupo financeiro inválido');
    const n=Number(g.n);if(!Number.isSafeInteger(n)||n<0)throw new Error('Contagem inválida');
    b.count+=n;b.states[g.state]+=n;
    b.grossCents=(BigInt(b.grossCents)+BigInt(g.gross)).toString();
    b.feeCents=(BigInt(b.feeCents)+BigInt(g.fee)).toString();
  }
  for(const g of adjustmentGroups){
    const b=buckets[g.kind],field=g.type==='refund'?'refundCents':g.type==='chargeback'?'chargebackCents':null;
    if(!b||!field)throw new Error('Grupo de ajuste inválido');
    b[field]=(BigInt(b[field])+BigInt(g.amount)).toString();
  }
  const pending=Number(queue.n);
  return {mode:'simulation_only',custody:false,byKind:buckets,queue:{pending,oldestCreatedAt:queue.oldest?new Date(queue.oldest).toISOString():null},reportReviewOperations:Number(reportReviews),adjustmentCount:Number(adjustmentCount)};
}
