const el=id=>document.getElementById(id);
let key='',items=[],cursor='',generation=0,detailGeneration=0,selected='',reportCursor='',adjustmentCursor='';
const money=c=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(c/100);
const labels={queued:'Na fila',pending:'Pendente',settled:'Liquidado simulado',failed:'Falha',manual_review:'Revisão manual',not_reported:'Sem relatório',matched_simulated:'Correspondente (simulado)',matched:'Correspondente',divergent:'Divergente'};
const kinds={ride:'Corrida',delivery:'Entrega',subscription:'Mensalidade'};
async function request(path,options={},token=key){
  const response=await fetch(path,{...options,headers:{Authorization:'Bearer '+token,...options.headers},cache:'no-store',redirect:'error'});
  if(!response.ok)throw new Error('Falha na consulta');
  return response.json();
}
function exactMoney(value){const n=BigInt(value);return 'R$ '+(n/100n).toLocaleString('pt-BR')+','+(n%100n).toString().padStart(2,'0');}
function renderMonitoring(data){
  el('monitorKinds').replaceChildren();
  for(const [kind,b] of Object.entries(data.byKind)){
    const article=document.createElement('article');const h=document.createElement('h3');h.textContent=kinds[kind];const total=document.createElement('strong');total.textContent=exactMoney(b.grossCents);const small=document.createElement('p');small.textContent=b.count+' operações · tarifa prevista '+exactMoney(b.feeCents);const state=document.createElement('small');state.textContent=b.states.queued+' na fila · '+b.states.failed+' falhas · '+b.states.manual_review+' em revisão';article.append(h,total,small,state);el('monitorKinds').append(article);
  }
  el('monitorStatus').textContent='Fila: '+data.queue.pending+' · Revisões de relatório: '+data.reportReviewOperations+' · Ajustes: '+data.adjustmentCount+(data.queue.oldestCreatedAt?' · Mais antiga: '+data.queue.oldestCreatedAt:'');
}
function cell(tr,value){const td=document.createElement('td');td.textContent=value;tr.append(td);}
function render(){
  el('rows').replaceChildren();
  const filtered=items.filter(x=>(!el('filter').value||x.state===el('filter').value)&&(!el('kind').value||x.kind===el('kind').value));
  for(const x of filtered){
    const tr=document.createElement('tr');
    for(const val of [x.reference,kinds[x.kind]??x.kind,money(x.totalCents),labels[x.state]??x.state,x.updatedAt])cell(tr,val);
    const td=document.createElement('td'),button=document.createElement('button');
    button.className='secondary small';button.textContent='Ver';button.addEventListener('click',()=>details(x.id));td.append(button);tr.append(td);
    el('rows').append(tr);
  }
  const total=items.reduce((n,x)=>n+BigInt(x.totalCents),0n);
  el('count').textContent=key?String(items.length):'—';
  el('gross').textContent=key?(total<=BigInt(Number.MAX_SAFE_INTEGER)?money(Number(total)):'Acima do limite de exibição'):'—';
  el('review').textContent=key?String(items.filter(x=>x.state==='manual_review').length):'—';
  el('next').disabled=!key||items.length!==100;
}
function closeDetail(){el('ledgerRows').replaceChildren();el('ledgerSummary').textContent='';el('exportLedger').disabled=true;detailGeneration++;selected='';reportCursor='';adjustmentCursor='';el('adjustments').replaceChildren();el('adjustmentSummary').textContent='';el('moreAdjustments').disabled=true;el('detail').hidden=true;el('allocations').replaceChildren();el('reports').replaceChildren();}
function disconnect(message='Não conectado'){
  const old=key;generation++;key='';items=[];cursor='';el('token').value='';el('otp').value='';el('status').textContent=message;closeDetail();el('monitorKinds').replaceChildren();el('monitorStatus').textContent='Conecte-se para consultar.';render();
  if(old.startsWith('session_'))request('/v1/admin/session',{method:'DELETE'},old).catch(()=>{});
}
async function load(after=''){
  const run=++generation;closeDetail();
  try{
    const [data,monitor]=await Promise.all([request('/v1/overview?after='+encodeURIComponent(after)),request('/v1/monitoring')]);
    if(run!==generation)return;
    renderMonitoring(monitor);items=data.items;cursor=items.at(-1)?.id??'';el('status').textContent='Conectado · somente leitura';render();
  }catch{if(run===generation)disconnect('Não foi possível consultar. Verifique o acesso.');}
}
async function connect(){
  const entered=el('token').value,otp=el('otp').value;
  el('token').value='';el('otp').value='';
  if(!entered){if(key)load();return;}
  disconnect('Conectando…');const run=++generation;
  try{
    const next=otp?(await request('/v1/admin/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:otp})},entered)).token:entered;
    if(run!==generation){if(next.startsWith('session_'))request('/v1/admin/session',{method:'DELETE'},next).catch(()=>{});return;}
    key=next;await load();
  }catch{if(run===generation)disconnect('Não foi possível autenticar. Verifique token e código.');}
}
async function listReports(id,run,after=''){
  const data=await request('/v1/reconciliation/'+encodeURIComponent(id)+'?after='+encodeURIComponent(after));
  if(run!==detailGeneration)return;
  for(const x of data.items){
    const li=document.createElement('li');li.textContent=x.reportId+' · '+(labels[x.comparison.result]??x.comparison.result)+' · '+x.createdAt;
    for(const d of x.comparison.differences){const small=document.createElement('small');small.textContent=d.code+' · esperado: '+String(d.expected)+' · recebido: '+String(d.actual);li.append(small);}
    el('reports').append(li);
  }
  reportCursor=data.items.at(-1)?.reportId??'';el('moreReports').disabled=data.items.length!==100;
}
async function listAdjustments(id,run,after=''){
  const data=await request('/v1/adjustments/'+encodeURIComponent(id)+'?after='+encodeURIComponent(after));
  if(run!==detailGeneration)return;
  el('adjustmentSummary').textContent='Estornos: '+money(data.summary.refundCents)+' · Chargebacks: '+money(data.summary.chargebackCents)+' · '+data.summary.count+' registro(s) · sem execução real';
  for(const a of data.items){const li=document.createElement('li');li.textContent=(a.type==='refund'?'Estorno':'Chargeback')+' · '+money(a.amountCents)+' · '+a.adjustmentId+' · '+a.createdAt;el('adjustments').append(li);}
  adjustmentCursor=data.items.at(-1)?.adjustmentId??'';el('moreAdjustments').disabled=data.items.length!==100;
}
async function loadLedger(id,run){
  const data=await request('/v1/ledger/'+encodeURIComponent(id));
  if(run!==detailGeneration)return;
  el('ledgerSummary').textContent=data.allocationComplete?'Distribuição registrada · sem saldo disponível':'Ajustes sem distribuição: '+money(data.unallocatedCents)+' · revisão obrigatória';
  for(const a of data.items){const tr=document.createElement('tr');for(const v of [a.recipientId,money(a.refundCents),money(a.chargebackCents),a.unadjustedGrossCents===null?'Indeterminado':money(a.unadjustedGrossCents)])cell(tr,v);el('ledgerRows').append(tr);}
  el('exportLedger').disabled=false;
}
async function details(id){
  closeDetail();selected=id;const run=++detailGeneration;el('detail').hidden=false;el('detailStatus').textContent='Consultando…';el('moreReports').disabled=true;
  try{
    const data=await request('/v1/receivables/'+encodeURIComponent(id));
    if(run!==detailGeneration)return;
    el('detailTitle').textContent='Recebíveis previstos · '+data.reference;
    el('detailStatus').textContent=(labels[data.reconciliation]??data.reconciliation)+' · '+data.reportCount+' relatório(s) · sem custódia';
    for(const a of data.items){const tr=document.createElement('tr');for(const v of [a.recipientId,money(a.grossCents),money(a.feeCents),money(a.netCents)])cell(tr,v);el('allocations').append(tr);}
    await Promise.all([listReports(id,run),listAdjustments(id,run),loadLedger(id,run)]);
  }catch{if(run===detailGeneration)el('detailStatus').textContent='Não foi possível consultar os detalhes.';}
}
el('connect').addEventListener('click',connect);
el('disconnect').addEventListener('click',()=>disconnect());
el('filter').addEventListener('change',render);
el('kind').addEventListener('change',render);
el('next').addEventListener('click',()=>load(cursor));
el('closeDetail').addEventListener('click',closeDetail);
el('moreReports').addEventListener('click',()=>{const id=selected,run=detailGeneration;el('moreReports').disabled=true;listReports(id,run,reportCursor).catch(()=>{if(run===detailGeneration)el('detailStatus').textContent='Falha ao consultar próxima página.';});});
render();

el('moreAdjustments').addEventListener('click',()=>{const id=selected,run=detailGeneration;el('moreAdjustments').disabled=true;listAdjustments(id,run,adjustmentCursor).catch(()=>{if(run===detailGeneration)el('detailStatus').textContent='Falha ao consultar ajustes.';});});

el('exportLedger').addEventListener('click',async()=>{
  const id=selected,run=detailGeneration;
  try{
    const res=await fetch('/v1/ledger/'+encodeURIComponent(id)+'?format=csv',{headers:{Authorization:'Bearer '+key},cache:'no-store',redirect:'error'});
    if(!res.ok)throw new Error('Exportação recusada');
    const blob=await res.blob();if(run!==detailGeneration)return;
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='apois-pay-hml-ledger.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }catch{if(run===detailGeneration)el('detailStatus').textContent='Falha na exportação.';}
});
