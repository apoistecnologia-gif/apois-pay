// Roteiro C6 Developers v3.0, 83 páginas. Paths exactly as printed, not verified base URLs.
// Scope associations are conservative local policy inferred from module scope names; verify with bank.
const cases=[];
function add(code,module,method,path,expected,scope,fields=[],query=[],note='',prerequisites=[]){
 cases.push(Object.freeze({code,module,method,path,expected,scope,fields:Object.freeze(fields),query:Object.freeze(query),note,prerequisites:Object.freeze(prerequisites)}));
}
add('AT_01','auth','POST','/auth',200,null,['client_id','client_secret','grant_type']);
add('AP_01','schedule','POST','/schedule_payments/decode',201,'schedulepayments.write',['amount','content']);
add('AP_02','schedule','GET','/schedule_payments/query',200,'schedulepayments.read');
add('AP_03','schedule','GET','/schedule_payments/{group_id}/items',200,'schedulepayments.read',[],[],'',['AP_01']);
add('AP_04','schedule','DELETE','/v1/schedule_payments/{group_id}/items',204,'schedulepayments.write',[],[],'body array of IDs',['AP_01','AP_03']);
add('AP_05','schedule',null,null,204,'schedulepayments.write',[],[],'Roteiro indica mesmo path de AP_04, mas pede item_id no path; confirmar contrato.',['AP_01','AP_03']);
add('AP_06','schedule','POST','/v1/schedule_payments/submit',204,'schedulepayments.write',['group_id','uploader_name'],[],'Envio para aprovação não é pagamento efetuado.',['AP_01']);
add('C_01','checkout','POST','/checkouts',201,'checkout.write',['amount','payment']);
add('C_02','checkout','GET','/checkouts/{id}/',200,'checkout.read',[],[],'',['C_01']);
add('C_03','checkout','PUT','/checkouts/{id}/cancel',200,'checkout.cancel',[],[],'',['C_01']);
add('C_04','checkout','POST','/webhooks',200,null,['url','service'],[],'Escopo específico de webhook não identificado.');
add('C_0501','checkout',null,null,200,null,[],[],'Evento CREATED recebido; não é requisição de saída.',['C_04','C_01']);
add('C_0502','checkout',null,null,200,null,[],[],'Evento PAID; links internos sandbox, roteiro contraditório quanto ao acesso.',['C_04','C_01']);
add('C_06','checkout',null,null,null,'checkout.capture',[],[],'Consta somente no sumário; sem procedimento ou tabela de resultado.');
add('C_07','checkout','GET','/checkouts/tax-rate-simulator',200,'checkout.read',[],['amount','brand_name','payment_type','max_installment'],'amount obrigatório; exemplos não são tarifas comerciais.');
add('E_01','statement','GET','/balance',200,'statement.read');
add('E_02','statement','GET','/statement',200,'statement.read',[],['start_date','end_date'],'Intervalo máximo 30 dias.');
for(const [prefix,resource,scope,items] of [
 ['P_01','cob','cob',[['01','PUT','/{txid}',201,['calendario','devedor','valor','chave']],['02','POST','',201,['calendario','devedor','valor','chave']],['03','PATCH','/{txid}',201,[]],['04','GET','/{txid}',200,[]],['05','GET','',200,[],['inicio','fim']]]],
 ['P_02','cobv','cobv',[['01','PUT','/{txid}',201,['calendario','devedor','valor','chave']],['02','PATCH','/{txid}',200,[]],['03','GET','/{txid}',200,[]],['04','GET','',200,[],['inicio','fim']]]],
 ['P_03','lotecobv','lotecobv',[['01','PUT','/{id}',202,['cobsv','descricao']],['02','PATCH','/{id}',200,[]],['03','GET','/{id}',200,[]],['04','GET','',200,[],['inicio','fim']]]],
 ['P_04','loc','payloadlocation',[['01','POST','',201,['tipoCob']],['02','GET','',200,[]],['03','GET','/{id}',200,[]],['04','DELETE','/{id}/txid',200,[]]]],
 ['P_05','pix','pix',[['01','GET','/{e2eid}',200,[]],['02','GET','',200,[],['inicio','fim']],['03','PUT','/{e2eid}/devolucao/{id}',201,[]],['04','GET','/{e2eid}/devolucao/{id}',200,[]]]],
 ['P_06','webhook',null,[['01','PUT','/{chave}',200,[]],['02','GET','/{chave}',200,[]],['03','DELETE','/{chave}',204,[]]]]
]){
 for(const [n,m,suffix,http,fields,q=[]] of items)add(prefix+'_'+n,'pix',m,'/pix/'+resource+suffix,http,scope?scope+'.'+(m==='GET'?'read':'write'):null,fields,q,m==='PATCH'?'Campos alteráveis dependem do schema oficial.':prefix==='P_06'?'Escopo e schema de webhook pendentes.':prefix==='P_05'&&n==='03'?'Body de devolução não detalhado.':'');
}
add('TR_01','receivables','GET','/c6pay/statement/receivables',200,'receivable.read',[],['page','size','start_date','end_date']);
add('TR_02','receivables','GET','/c6pay/statement/transactions',200,'receivable.read',[],['page','size','start_date','end_date']);
add('PA_01_01','automatic','POST','/pix/rec',201,'rec.write',['calendario','politicaRetentativa','vinculo']);
add('PA_01_02','automatic','POST','/pix/solicrec',201,'solicrec.write',['idRec','destinatario','calendario'],[],'',['PA_01_01']);
add('PA_01_03','automatic','GET','/pix/solicrec/{idSolicRec}',200,'solicrec.read',[],[],'',['PA_01_02']);
for(const n of ['02','03','04']){
 const p='PA_'+n;
 add(p+'_01','automatic','POST','/pix/locrec',201,'payloadlocationrec.write',[],[],n==='03'?'Requer cobrança Pix prévia.':n==='04'?'Requer cobrança com vencimento prévia.':'',n==='03'?['P_01_01']:n==='04'?['P_02_01']:[]);
 add(p+'_02','automatic','POST','/pix/rec',201,'rec.write',['calendario','politicaRetentativa','vinculo',n==='02'?'loc':'ativacao'],[],n==='04'?'Jornada 4 repete criação; alteração/cancelamento não detalhados.':'',[p+'_01']);
 add(p+'_03','automatic','POST','/pix/webhookrec',201,null,['webhookUrl'],[],'Escopo e autenticação do callback pendentes.',[p+'_02']);
 add(p+'_04','automatic','GET','/pix/rec/{idRec}',200,'rec.read',[],n==='02'?[]:['txId'],'',[p+'_02']);
}
add('BP_01_01','bolepix','POST','/v2/bank_slips',201,'v2.bankslip.write',['amount','due_date','description','payer','payment_method'],[],'Escopo v2.bankslip.pix.write também listado; combinação a confirmar.');
add('BP_02','bolepix','PATCH','/v2/bank_slips/{external_reference_id}',200,'v2.bankslip.write',[],[],'Campos alteráveis dependem do schema oficial.',['BP_01_01']);
add('BP_03','bolepix','GET','/v2/bank_slips/{external_reference_id}',200,'v2.bankslip.read',[],[],'',['BP_01_01']);
add('BP_04','bolepix','GET','/v2/bank_slips/{external_reference_id}/pdf',200,'v2.bankslip.read',[],[],'PDF; formato de transporte a confirmar.',['BP_01_01']);
add('BP_05','bolepix','PUT','/v2/bank_slips/{external_reference_id}/cancel',204,'v2.bankslip.write',[],[],'',['BP_01_01']);
add('BP_06','bolepix','GET','/v2/bank_slips',200,'v2.bankslip.read',[],[],'Intervalo payment_date, due_date ou credit_date até 60 dias; nomes exatos de parâmetros não detalhados.');
export const catalog=Object.freeze(cases);
export const modules=Object.freeze([...new Set(cases.map(c=>c.module))]);
export function getCase(code){const c=catalog.find(c=>c.code===code);if(!c)throw Error('Código C6 desconhecido');return c;}
export const documentSha256='6d55d4c115021ea352cb78b703e25bd16a7a811758050c00cf1514a1bb6637a8';
