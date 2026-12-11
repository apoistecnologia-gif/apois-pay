// Reviewed sandbox-only read batch, from owner supplied OpenAPI contracts 2026-12-08.
const day='2026-12-08',range='inicio='+encodeURIComponent(day+'T00:00:00-03:00')+'&fim='+encodeURIComponent(day+'T23:59:59-03:00'),dates='start_date='+day+'&end_date='+day;
const row=(code,path,scope,kind,key=null)=>Object.freeze({code,path,scope,kind,key});
export const readCases=Object.freeze([
 row('C_07','/v1/checkouts/tax-rate-simulator?amount=1000&max_installment=1','checkout.read','fees'),
 row('C_07_10','/v1/checkouts/tax-rate-simulator?amount=10&max_installment=1','checkout.read','fees'),
 row('C_07_25','/v1/checkouts/tax-rate-simulator?amount=25&max_installment=1','checkout.read','fees'),
 row('C_07_100','/v1/checkouts/tax-rate-simulator?amount=100&max_installment=3','checkout.read','fees'),
 row('E_01','/v1/statement/balance','statement.read','balance'),
 row('E_02','/v1/statement/?'+dates,'statement.read','list','entries'),
 row('TR_01','/v1/c6pay/statement/receivables?page=1&size=10&'+dates,'receivable.read','list','receivables'),
 row('TR_02','/v1/c6pay/statement/transactions?page=1&size=10&'+dates,'receivable.read','list','transactions'),
 row('AP_02','/v1/schedule_payments/query','schedulepayments.read','list','items'),
 row('P_01_05','/v2/pix/cob?'+range,'cob.read','list','cobs'),
 row('P_02_04','/v2/pix/cobv?'+range,'cobv.read','list','cobs'),
 row('P_03_04','/v2/pix/lotecobv?'+range,'lotecobv.read','list','lotes'),
 row('P_04_02','/v2/pix/loc?'+range,'payloadlocation.read','list','loc'),
 row('P_05_02','/v2/pix/pix?'+range,'pix.read','list','pix'),
 row('EXTRA_REC_LIST','/v2/pix/rec?'+range,'rec.read','list','recs'),
 row('EXTRA_COBR_LIST','/v2/pix/cobr?'+range,'cobr.read','list','cobsr')
]);
export function allowedRead(path){return readCases.some(c=>c.path===path);}
