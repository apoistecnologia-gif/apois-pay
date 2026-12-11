// Read model over original split and immutable adjustment evidence; not a cash ledger.
import {fail} from './split.mjs';
export function ledgerProjection(op,financial,records){
  const items=op.allocations.map(a=>({...a,refundCents:0,chargebackCents:0}));
  let unallocatedCents=0,refundCents=0,chargebackCents=0;
  for(const r of records){
    const field=r.type==='refund'?'refundCents':'chargebackCents';
    if(r.type==='refund')refundCents+=r.amountCents;else chargebackCents+=r.amountCents;
    if(!r.allocations){unallocatedCents+=r.amountCents;continue;}
    for(const a of r.allocations){
      const item=items.find(x=>x.recipientId===a.recipientId);if(!item)throw new Error('Histórico de ajuste inconsistente');
      item[field]+=a.amountCents;
      if(item.refundCents+item.chargebackCents>item.grossCents)throw new Error('Histórico excede parcela');
    }
  }
  if(refundCents+chargebackCents>op.totalCents)throw new Error('Histórico excede bruto');
  return {operationId:op.id,reference:op.reference,kind:op.kind,currency:'BRL',state:financial.state,mode:'simulation_only',custody:false,grossCents:op.totalCents,feeCents:op.feeCents,refundCents,chargebackCents,unallocatedCents,allocationComplete:unallocatedCents===0,items:items.map(a=>({...a,unadjustedGrossCents:unallocatedCents===0?a.grossCents-a.refundCents-a.chargebackCents:null}))};
}
export function validateAllocation(op,financial,records,data,Conflict){
  const ledger=ledgerProjection(op,financial,records);
  if(!data.allocations)return; // legacy evidence remains accepted, but never invent distribution
  if(!ledger.allocationComplete)throw new Conflict('Ajustes anteriores sem distribuição; revisão obrigatória');
  for(const a of data.allocations){
    const item=ledger.items.find(x=>x.recipientId===a.recipientId);
    if(!item||a.amountCents>item.unadjustedGrossCents)throw new Conflict('Ajuste excede parcela do recebedor');
  }
}
const csv=v=>{let s=v==null?'':String(v);if(/^[\s]*[=+\-@]/.test(s))s="'"+s;return '"'+s.replaceAll('"','""')+'"';};
export function ledgerCsv(l){
  const header=['operation_id','reference','kind','state','recipient_id','role','gross_cents','fee_cents','net_expected_cents','refund_cents','chargeback_cents','unadjusted_gross_cents','operation_unallocated_cents','mode'];
  return [header,...l.items.map(a=>[l.operationId,l.reference,l.kind,l.state,a.recipientId,a.role,a.grossCents,a.feeCents,a.netCents,a.refundCents,a.chargebackCents,a.unadjustedGrossCents,l.unallocatedCents,l.mode])].map(r=>r.map(csv).join(',')).join('\r\n')+'\r\n';
}
