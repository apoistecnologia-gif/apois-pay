const el=id=>document.getElementById(id);
const SUB='/v1/providers/c6bank/subscriptions';
let key='',items=[],cursor='',generation=0,detailGeneration=0,selected='',reportCursor='',adjustmentCursor='',reviewCursor='',recipientCursor='',operator=null,pendingAction=null;
const money=c=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(c/100);
const labels={queued:'Na fila',pending:'Pendente',settled:'Liquidado simulado',failed:'Falha',manual_review:'Revisão manual',not_reported:'Sem relatório',matched_simulated:'Correspondente (simulado)',matched:'Correspondente',divergent:'Divergente'};
const kinds={ride:'Corrida',delivery:'Entrega',subscription:'Mensalidade'};
const reasons={payment_failed:'Falha de pagamento',financial_manual_review:'Revisão financeira',statement_review:'Divergência de extrato'};
const profileLabels={pending:'Em análise',approved:'Aprovado',suspended:'Suspenso'};
const roleLabels={driver:'Motorista',courier:'Entregador',merchant:'Estabelecimento',platform:'Plataforma'};
async function request(path,options={},token=key){
  const response=await fetch(path,{...options,headers:{Authorization:'Bearer '+token,...options.headers},cache:'no-store',redirect:'error'});
  if(!response.ok)throw new Error('Falha na consulta');
  return response.json();
}
function exactMoney(value){const n=BigInt(value);return 'R$ '+(n/100n).toLocaleString('pt-BR')+','+(n%100n).toString().padStart(2,'0');}
const bankLabels={c6bank:'C6 Bank',asaas:'Asaas',getnet:'Getnet',safe2pay:'Safe2Pay',mercadopago:'Mercado Pago'};
const moduleLabels={auth:'Autenticação',schedule:'Agendamento de pagamentos',checkout:'Checkout',statement:'Saldo e extrato',pix:'Pix',receivables:'Transações e recebíveis',automatic:'Pix Automático · mensalidades',bolepix:'BolePix'};
let c6Evidence=null,c6HistoryRows=[],c6SubscriptionRows=[],c6Pending=null,receiptReference='',renewSource=null,subNext=null,subQueryRun=0,subHistoryRun=0,subHistoryRef='',subHistoryNext=null;
let catalogRows=[],batch=null,batchRunning=false,batchStop=false,historyBusy=false,historyComplete=false,auditCursor=0;
const mockLabel={passed:'Aprovado no mock',failed:'Falha local',blocked:'Bloqueado'};
function renderC6History(data,append=false){
 c6HistoryRows=append?[...c6HistoryRows,...data.items]:data.items;historyComplete=data.items.length<100;renderHistoryFilter();
 el('c6MoreHistory').disabled=historyComplete;el('c6AllHistory').disabled=historyComplete||c6HistoryRows.length>=2000;el('c6ExportHistory').disabled=!c6HistoryRows.length;
}
function renderHistoryFilter(){el('c6History').replaceChildren();const status=el('c6HistoryFilter').value,code=el('c6HistoryCode').value.trim().toUpperCase();const filtered=c6HistoryRows.filter(x=>(!status||x.status===status)&&(!code||x.code.includes(code)));el('c6HistoryScope').textContent=filtered.length+' exibidos de '+c6HistoryRows.length+' carregados · '+(historyComplete?'fim da consulta':'mais registros podem existir');
 for(const x of filtered){const tr=document.createElement('tr');for(const v of [x.code,mockLabel[x.status]??x.status,x.httpStatus??'—',x.actor,x.at])cell(tr,v);el('c6History').append(tr);}
}
function renderC6Subscriptions(data,append=false){
 c6SubscriptionRows=append?[...c6SubscriptionRows,...data.items]:data.items;el('c6Subscriptions').replaceChildren();
 const statuses={manual_review:'Revisão manual',matched_simulated:'Correspondente simulado',awaiting_consent:'Aguardando consentimento',awaiting_payment:'Aguardando pagamento'};
 const consents={pending:'Pendente',granted:'Concedido (mock)',revoked:'Revogado (mock)'};
 for(const x of c6SubscriptionRows){const tr=document.createElement('tr');for(const v of [x.partnerId,x.period,money(x.amountCents),x.dueDate,consents[x.consent],(statuses[x.status]??x.status)+' · '+dueLabel(x.duePreview),reconciliationLabel(x.reconciliation),accessPreviewLabel(x.accessPreview),x.events])cell(tr,v);{const td=document.createElement('td');if(canManage()&&x.consent!=='revoked'){const b=document.createElement('button');b.className='secondary small';const consent=x.consent==='granted'?'revoked':'granted';b.textContent=consent==='granted'?'Simular consentimento':'Simular revogação';b.addEventListener('click',()=>stageAction('Confirmar consentimento fictício',x.reference+' · '+consents[consent]+' · sem efeito bancário',SUB+'/consent',{eventId:'hml-event-'+crypto.randomUUID(),reference:x.reference,consent}));td.append(b,document.createTextNode(' '));}const hist=document.createElement('button');hist.className='secondary small';hist.textContent='Histórico';hist.addEventListener('click',()=>openSubHistory(x.reference));td.append(hist,document.createTextNode(' '));if(canManage()){const renew=document.createElement('button');renew.className='secondary small';renew.textContent='Renovar';renew.addEventListener('click',()=>openRenew(x));td.append(renew,document.createTextNode(' '));const b=document.createElement('button');b.className='secondary small';b.textContent='Simular recebimento';b.addEventListener('click',()=>openReceipt(x));td.append(b);}tr.append(td);}el('c6Subscriptions').append(tr);}renderSubscriptionMetrics();el('subscriptionManage').hidden=!canManage();el('subActionHeading').hidden=false;
 subNext=data.next??null;el('c6MoreSubscriptions').disabled=!subNext;
}
function renderHistorySummary(c6){el('c6HistorySummary').textContent='Total persistente: '+(c6.mockHistory?.passed??0)+' aprovados no mock · '+(c6.mockHistory?.failed??0)+' falhas locais · '+(c6.mockHistory?.blocked??0)+' bloqueados. Histórico local: nenhum teste bancário.';}
function renderProviders(providers,c6,catalog,history,subscriptions){
 el('providerCards').replaceChildren();el('c6Metrics').replaceChildren();el('c6Modules').replaceChildren();el('c6Case').replaceChildren();
 for(const p of providers.items){const a=document.createElement('article'),h=document.createElement('h3'),v=document.createElement('strong'),s=document.createElement('p');h.textContent=bankLabels[p.provider]??p.provider;v.textContent=p.transport==='sandbox_read_only'?'Leitura sandbox (opt-in)':'Bloqueado';s.textContent=p.transport==='sandbox_read_only'?'Produção desabilitada · leitura condicionada':'Produção desabilitada · transporte atual bloqueado';a.append(h,v,s);for(const [label,val] of [['Status',p.status],['Split',p.split],['Pix',p.pix],['Liquidação',p.settlement],['Host compartilhado',p.sharedHost===null?'Não confirmado':p.sharedHost?'Sim':'Não'],['Tarifas','Não confirmadas'],...(p.provider==='mercadopago'?[['Finalidade','Mensalidades próprias'],['Credenciais','Validação pendente neste runtime'],['Emissão','Desativada'],...(p.historicalHmlEvidence?.source==='owner_reported_hml'&&p.historicalHmlEvidence?.issuance==='observed'&&p.historicalHmlEvidence?.authenticatedRead==='observed'&&p.historicalHmlEvidence?.webhookBinding==='observed'?[['Evidência histórica TEST','Emissão, consulta e vínculo do webhook registrados em 10/12/2026'],['Origem da evidência','Relato e verificações do proprietário em HML'],...(p.historicalHmlEvidence.inspectionPersistence==='owner_reported_persisted'&&p.historicalHmlEvidence.inspectionClassification==='inspection_only'?[['Inspeção persistida TEST','Registrada pelo proprietário; não é baixa financeira'],['Modo TEST explícito na resposta','Não confirmado'],['Autorização da consulta única','Consumida']]:[]),['Conciliação operacional','Pendente']]:[])]:[])]){const line=document.createElement('p');line.textContent=label+': '+(providerLabels[val]??val);a.append(line);}el('providerCards').append(a);}
 el('c6Panel').hidden=false;el('navSubscriptions').hidden=false;el('navHomologation').hidden=false;el('providerStatus').textContent='Integrações externas não homologadas.';
 const historical=c6.historicalHomologation;
 for(const [label,value] of [['Ambiente atual','Sem conexão ativa'],['Autenticação atual','Não verificada'],['Casos catalogados',String(c6.officialCases)],['Casos sandbox históricos',String(historical.observed)],['Validados localmente',String(historical.locallyValidated)],['Divergentes / inconclusivos',String(historical.divergentOrUnconfirmed)]]){const a=document.createElement('article'),h=document.createElement('small'),v=document.createElement('strong');h.textContent=label;v.textContent=value;a.append(h,v);el('c6Metrics').append(a);}
 el('c6Scopes').textContent='Permissões concedidas: nenhuma confirmada · APIs habilitadas no banco: nenhuma confirmada.';
 el('c6Notes').textContent='Prioridade: Pix convencional, autenticação e extrato. Pix Automático: etapa posterior. Evidências históricas de '+historical.asOfDate+'; não comprovam recebimento, homologação oficial ou produção. Tarifas não confirmadas; webhooks bloqueados.';
 for(const m of c6.modules){const tr=document.createElement('tr');cell(tr,moduleLabels[m.module]??m.module);cell(tr,m.cases);const historic=historical.modules.find(x=>x.module===m.module);cell(tr,({phase_1:'Etapa 1 · prioridade',phase_2:'Etapa 2 · posterior',deferred:'Despriorizado'})[historic.priority]+' · '+historic.observed+' casos sandbox históricos · '+historic.validated+' validados localmente');el('c6Modules').append(tr);}
 catalogRows=catalog.items;const family=el('c6Family'),previous=family.value;family.replaceChildren(new Option('Todas',''));for(const m of c6.modules)family.append(new Option(moduleLabels[m.module]??m.module,m.module));family.value=previous;renderCatalog();
 for(const c of catalog.items){const o=document.createElement('option');o.value=c.code;o.textContent=c.code+' · '+(moduleLabels[c.module]??c.module);el('c6Case').append(o);}
 el('c6Controls').hidden=!canManage();renderC6History(history);renderC6Subscriptions(subscriptions);renderHistorySummary(c6);
}
function clearProviders(){resetValidity();resetNotice();el('monthlyPlanCards').replaceChildren();el('monthlyPlanNotes').textContent='';el('navFees').hidden=true;el('feeRows').replaceChildren();el('feeCondition').replaceChildren();el('feeSource').textContent='';el('feePercent').value='';el('feeAmount').value='';el('feeResult').textContent='';el('feeCompare').disabled=true;catalogRows=[];batch=null;batchRunning=false;batchStop=false;historyBusy=false;historyComplete=false;el('c6BatchStatus').textContent='';el('c6BatchExport').disabled=true;el('c6BatchStop').disabled=true;el('c6Batch').disabled=false;el('c6Batch').textContent='Executar lote local';el('c6CatalogRows').replaceChildren();el('c6HistoryScope').textContent='';el('c6AllHistory').disabled=true;el('c6HistoryFilter').value='';el('c6HistoryCode').value='';el('auditPanel').hidden=true;el('navAudit').hidden=true;el('auditRows').replaceChildren();el('auditStatus').textContent='';el('auditMore').disabled=true;auditCursor=0;el('navSubscriptions').hidden=true;el('navHomologation').hidden=true;el('subscriptionManage').hidden=true;el('subActionHeading').hidden=true;el('subscriptionMetrics').replaceChildren();clearSubscriptionInputs();clearSubFilters();closeSubHistory();c6Evidence=null;c6Pending=null;c6HistoryRows=[];c6SubscriptionRows=[];el('c6History').replaceChildren();el('c6Subscriptions').replaceChildren();el('c6HistorySummary').textContent='';el('c6MoreHistory').disabled=true;el('c6ExportHistory').disabled=true;el('c6MoreSubscriptions').disabled=true;el('providerCards').replaceChildren();el('c6Panel').hidden=true;el('c6Controls').hidden=true;el('c6Result').textContent='';el('c6Evidence').disabled=true;el('c6Test').disabled=false;el('providerStatus').textContent='Conecte-se para consultar.';}
function renderMonitoring(data){
  el('monitorKinds').replaceChildren();renderVolumeChart(data);
  for(const [kind,b] of Object.entries(data.byKind)){
    const article=document.createElement('article');const h=document.createElement('h3');h.textContent=kinds[kind];const total=document.createElement('strong');total.textContent=exactMoney(b.grossCents);const small=document.createElement('p');small.textContent=b.count+' operações · tarifa prevista '+exactMoney(b.feeCents)+' · estornos '+exactMoney(b.refundCents)+' · chargebacks '+exactMoney(b.chargebackCents);const state=document.createElement('small');state.textContent=b.states.queued+' na fila · '+b.states.failed+' falhas · '+b.states.manual_review+' em revisão';article.append(h,total,small,state);el('monitorKinds').append(article);
  }
  el('monitorStatus').textContent='Fila: '+data.queue.pending+' · Revisões de relatório: '+data.reportReviewOperations+' · Ajustes: '+data.adjustmentCount+(data.queue.oldestCreatedAt?' · Mais antiga: '+data.queue.oldestCreatedAt:'');
}
function canManage(){return operator?.individual===true&&operator.role==='admin';}
function actionButton(tr,label,fn){const td=document.createElement('td'),b=document.createElement('button');b.className='secondary small';b.textContent=label;b.addEventListener('click',fn);td.append(b);tr.append(td);return td;}
function stageAction(title,description,path,data){if(batchRunning||!canManage()||el('confirmAction').disabled&&!el('adminAction').hidden)return;pendingAction={path,data};el('actionTitle').textContent=title;el('actionDescription').textContent=description;el('actionStatus').textContent='';el('confirmAction').disabled=false;el('cancelAction').disabled=false;el('adminAction').hidden=false;el('adminAction').scrollIntoView({block:'nearest'});}
function cancelAction(){pendingAction=null;el('adminAction').hidden=true;el('actionStatus').textContent='';}
function renderReview(data,append=false){
  if(!append)el('reviewRows').replaceChildren();
  for(const r of data.items){const tr=document.createElement('tr');for(const v of [r.reference,r.reasons.map(x=>reasons[x]??x).join(' · '),r.lastReview?(r.lastReview.action==='acknowledged'?'Ciência registrada':'Encaminhado'):'Sem ação'])cell(tr,v);const td=document.createElement('td'),b=document.createElement('button');b.className='secondary small';b.textContent='Ver';b.addEventListener('click',()=>details(r.id));td.append(b);tr.append(td);if(canManage()){
    const action=actionButton(tr,'Registrar ciência',()=>stageAction('Registrar ciência','Ocorrência '+r.reference+' · não encerra a divergência','/v1/review-cases/'+encodeURIComponent(r.id)+'/actions',{reviewId:'hml-review-'+crypto.randomUUID(),action:'acknowledged',reason:r.reasons.includes('payment_failed')?'failure_seen':r.reasons.includes('financial_manual_review')?'adjustment_seen':'evidence_seen'}));
    const b=document.createElement('button');b.className='secondary small';b.textContent='Encaminhar';b.addEventListener('click',()=>stageAction('Encaminhar revisão','Ocorrência '+r.reference+' · sem alterar o estado financeiro','/v1/review-cases/'+encodeURIComponent(r.id)+'/actions',{reviewId:'hml-review-'+crypto.randomUUID(),action:'escalated',reason:'provider_confirmation_required'}));action.append(b);
  }el('reviewRows').append(tr);}
  reviewCursor=data.items.at(-1)?.id??'';el('nextReview').disabled=data.items.length!==100;el('reviewStatus').textContent=el('reviewRows').children.length+' ocorrência(s) exibida(s) · ciência não resolve divergência';
}
function renderRecipients(data,append=false){
  if(!append)el('recipientRows').replaceChildren();
  for(const r of data.items){const tr=document.createElement('tr');for(const v of [r.recipientId,roleLabels[r.role]??r.role,r.active?'Ativo':'Inativo',r.profile?(profileLabels[r.profile.status]+' · v'+r.profile.version):'Sem perfil',r.eligible?'Elegível':'Bloqueado'])cell(tr,v);if(canManage()){
    if(!r.recipientId.startsWith('hml-'))cell(tr,'Somente HML');else{
      const next=!r.profile||r.profile.status==='suspended'?{status:'pending',reason:r.profile?'reassessment':'initial_review'}:r.profile.status==='pending'?{status:'approved',reason:'fixture_verified'}:{status:'suspended',reason:'administrative_hold'};
      if(next.status==='approved'&&!r.active)cell(tr,'Inativo');else actionButton(tr,({pending:'Iniciar análise',approved:'Aprovar HML',suspended:'Suspender'})[next.status],()=>stageAction('Alterar habilitação fictícia',r.recipientId+' · '+profileLabels[next.status],'/v1/recipient-finance',{recipientId:r.recipientId,version:(r.profile?.version??0)+1,...next}));
    }
  }el('recipientRows').append(tr);}
  recipientCursor=data.items.at(-1)?.recipientId??'';el('nextRecipient').disabled=data.items.length!==100;el('recipientStatus').textContent=el('recipientRows').children.length+' recebedor(es) exibido(s)';
}
function cell(tr,value){const td=document.createElement('td');td.textContent=value;tr.append(td);}
function render(){
  el('rows').replaceChildren();
  const filtered=items.filter(x=>(!el('filter').value||x.state===el('filter').value)&&(!el('kind').value||x.kind===el('kind').value)&&(!el('dateFrom').value||String(x.updatedAt).slice(0,10)>=el('dateFrom').value)&&(!el('dateTo').value||String(x.updatedAt).slice(0,10)<=el('dateTo').value));
  for(const x of filtered){
    const tr=document.createElement('tr');
    for(const val of [x.reference,kinds[x.kind]??x.kind,money(x.totalCents),labels[x.state]??x.state,x.updatedAt])cell(tr,val);
    const td=document.createElement('td'),button=document.createElement('button');
    button.className='secondary small';button.textContent='Ver';button.addEventListener('click',()=>details(x.id));td.append(button);tr.append(td);
    el('rows').append(tr);
  }
  const total=filtered.reduce((n,x)=>n+BigInt(x.totalCents),0n);
  el('count').textContent=key?String(filtered.length):'—';
  el('gross').textContent=key?(total<=BigInt(Number.MAX_SAFE_INTEGER)?money(Number(total)):'Acima do limite de exibição'):'—';
  el('review').textContent=key?String(filtered.filter(x=>x.state==='manual_review').length):'—';
  el('next').disabled=!key||items.length!==100;
}
function closeDetail(){el('ledgerRows').replaceChildren();el('ledgerSummary').textContent='';el('exportLedger').disabled=true;detailGeneration++;selected='';reportCursor='';adjustmentCursor='';el('adjustments').replaceChildren();el('adjustmentSummary').textContent='';el('moreAdjustments').disabled=true;el('detail').hidden=true;el('allocations').replaceChildren();el('reports').replaceChildren();}
function disconnect(message='Não conectado'){
  const old=key;generation++;key='';operator=null;clearProviders();cancelAction();el('identity').textContent='';el('reviewActionHeading').hidden=true;el('recipientActionHeading').hidden=true;items=[];cursor='';el('token').value='';el('otp').value='';el('status').textContent=message;closeDetail();el('monitorKinds').replaceChildren();el('volumeChart').replaceChildren();const empty=document.createElement('p');empty.textContent='Conecte-se para consultar.';el('volumeChart').append(empty);el('monitorStatus').textContent='Conecte-se para consultar.';el('reviewRows').replaceChildren();el('recipientRows').replaceChildren();reviewCursor='';recipientCursor='';el('reviewStatus').textContent='Conecte-se para consultar.';el('recipientStatus').textContent='Conecte-se para consultar.';el('nextReview').disabled=true;el('nextRecipient').disabled=true;el('exportConsolidated').disabled=true;render();
  if(old.startsWith('session_'))request('/v1/admin/session',{method:'DELETE'},old).catch(()=>{});
}
async function load(after=''){
  if(batchRunning)return;
  const run=++generation;closeDetail();batchRunning=false;batchStop=false;historyBusy=false;el('c6BatchStop').disabled=true;el('c6Test').disabled=false;el('c6Batch').disabled=false;el('c6Batch').textContent=batch&&batch.next<batch.inputs.length?'Retomar lote local':'Executar lote local';
  try{
    const [data,monitor,reviews,recipients,identity,providers,c6,c6Catalog,c6History,c6Subs,audit,fees,monthlyPlans]=await Promise.all([request('/v1/overview?after='+encodeURIComponent(after)),request('/v1/monitoring'),request('/v1/review-cases'),request('/v1/recipient-finance'),request('/v1/admin/whoami'),request('/v1/providers/readiness'),request('/v1/providers/c6bank/readiness'),request('/v1/providers/c6bank/catalog'),request('/v1/providers/c6bank/history'),request(subscriptionUrl()),request('/v1/audit'),request('/v1/providers/c6bank/fees-example'),request('/v1/monthly-plans')]);
    if(run!==generation)return;
    operator=identity;el('identity').textContent=identity.individual?identity.operatorId+' · '+(identity.role==='admin'?'Administrador individual':'Auditor individual'):'Acesso legado · consulta';el('reviewActionHeading').hidden=!canManage();el('recipientActionHeading').hidden=!canManage();renderProviders(providers,c6,c6Catalog,c6History,c6Subs);renderAudit(audit);renderFeeExample(fees);renderMonthlyPlans(monthlyPlans);renderMonitoring(monitor);renderReview(reviews);renderRecipients(recipients);el('exportConsolidated').disabled=false;items=data.items;cursor=items.at(-1)?.id??'';el('status').textContent=canManage()?'Conectado · gestão fictícia':'Conectado · somente leitura';render();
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

el('nextReview').addEventListener('click',async()=>{const run=generation;el('nextReview').disabled=true;try{const data=await request('/v1/review-cases?after='+encodeURIComponent(reviewCursor));if(run===generation)renderReview(data,true);}catch{if(run===generation)el('reviewStatus').textContent='Falha ao consultar.';}});
el('nextRecipient').addEventListener('click',async()=>{const run=generation;el('nextRecipient').disabled=true;try{const data=await request('/v1/recipient-finance?after='+encodeURIComponent(recipientCursor));if(run===generation)renderRecipients(data,true);}catch{if(run===generation)el('recipientStatus').textContent='Falha ao consultar.';}});
el('exportConsolidated').addEventListener('click',async()=>{
 const run=generation;
 try{const res=await fetch('/v1/reports/consolidated?format=csv',{headers:{Authorization:'Bearer '+key},cache:'no-store',redirect:'error'});
 if(!res.ok)throw new Error('Exportação recusada');const blob=await res.blob();if(run!==generation)return;
 const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='apois-pay-hml-consolidated.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }catch{if(run===generation)el('monitorStatus').textContent='Falha na exportação consolidada.';}
});

el('cancelAction').addEventListener('click',()=>{if(!el('confirmAction').disabled)cancelAction();});
el('confirmAction').addEventListener('click',async()=>{
 if(!canManage()||!pendingAction)return;
 const action=pendingAction,run=generation;el('confirmAction').disabled=true;el('cancelAction').disabled=true;
 try{
   await request(action.path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(action.data)});
   if(run!==generation)return;if(action.path.startsWith(SUB))clearSubscriptionInputs();cancelAction();await load();
 }catch{if(run===generation){el('actionStatus').textContent='Não foi possível concluir. Atualize antes de tentar novamente.';el('confirmAction').disabled=false;el('cancelAction').disabled=false;}}
});

el('c6Test').addEventListener('click',async()=>{
 if(!canManage()||batchRunning||historyBusy)return;const run=generation,code=el('c6Case').value;if(!c6Pending||c6Pending.code!==code)c6Pending={code,attemptId:'hml-attempt-'+crypto.randomUUID()};const input=c6Pending;el('c6Test').disabled=true;el('c6Batch').disabled=true;el('c6Evidence').disabled=true;c6Evidence=null;
 try{const result=await request('/v1/providers/c6bank/test-local',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
 if(run!==generation)return;c6Pending=null;c6Evidence=result;el('c6Result').textContent=result.code+' · '+({passed:'Aprovado no mock',failed:'Falha local',blocked:'Bloqueado'})[result.status]+' · HTTP simulado: '+(result.httpStatus??'—')+' · NÃO é evidência bancária';el('c6Evidence').disabled=false;
 const [history,readiness]=await Promise.all([request('/v1/providers/c6bank/history'),request('/v1/providers/c6bank/readiness')]);if(run===generation){renderC6History(history);renderHistorySummary(readiness);}
 }catch{if(run===generation)el('c6Result').textContent='Falha no teste local.';}finally{if(run===generation){el('c6Test').disabled=false;el('c6Batch').disabled=false;}}
});
el('c6Evidence').addEventListener('click',()=>{if(!c6Evidence||!canManage())return;const url=URL.createObjectURL(new Blob([JSON.stringify(c6Evidence,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='c6-evidencia-SIMULADA.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});

el('c6MoreHistory').addEventListener('click',async()=>{if(!key||historyBusy||batchRunning||el('c6MoreHistory').disabled)return;const run=generation;historyBusy=true;el('c6MoreHistory').disabled=true;el('c6AllHistory').disabled=true;try{const data=await request('/v1/providers/c6bank/history?after='+encodeURIComponent(c6HistoryRows.at(-1)?.seq??0));if(run===generation)renderC6History(data,true);}catch{if(run===generation)el('c6HistoryScope').textContent='Falha ao carregar mais registros.';}finally{if(run===generation){historyBusy=false;el('c6MoreHistory').disabled=historyComplete;el('c6AllHistory').disabled=historyComplete||c6HistoryRows.length>=2000;}}});
el('c6MoreSubscriptions').addEventListener('click',()=>refreshSubs(true));
el('c6ExportHistory').addEventListener('click',()=>{if(!key||!c6HistoryRows.length)return;const url=URL.createObjectURL(new Blob([JSON.stringify({mode:'simulated',bankAuthenticated:false,scope:historyComplete?'end_of_query':'loaded_rows_only',items:c6HistoryRows},null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='c6-historico-SIMULADO.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});

function renderVolumeChart(data){
 const root=el('volumeChart');root.replaceChildren();
 const entries=Object.entries(data.byKind),total=entries.reduce((n,[,v])=>n+BigInt(v.grossCents),0n);
 for(const [kind,v] of entries){const row=document.createElement('div'),label=document.createElement('span'),bar=document.createElement('progress'),value=document.createElement('strong');row.className='chart-row';label.textContent=kinds[kind]??kind;bar.max=100;bar.value=total>0n?Number(BigInt(v.grossCents)*10000n/total)/100:0;bar.setAttribute('aria-label',label.textContent+' · '+bar.value+'% do volume bruto simulado');value.textContent=exactMoney(v.grossCents);row.append(label,bar,value);root.append(row);}
 if(total===0n){const p=document.createElement('p');p.textContent='Sem volume simulado registrado.';root.append(p);}
}
function renderSubscriptionMetrics(){
 const root=el('subscriptionMetrics');root.replaceChildren();
 const rows=c6SubscriptionRows;
 for(const [name,value] of [['Mensalidades carregadas',rows.length],['Valor previsto (página)',exactMoney(rows.reduce((n,x)=>n+BigInt(x.amountCents),0n))],['Vencidas (carregadas)',rows.filter(x=>x.overdue).length],['Revisão de estado (carregadas)',rows.filter(x=>x.review).length],['Divergências de conciliação (carregadas)',rows.filter(x=>x.reconciliation==='review_required').length],['Correspondentes (mock)',rows.filter(x=>x.reconciliation==='matched_simulated').length]]){
 const card=document.createElement('article'),label=document.createElement('small'),v=document.createElement('strong');label.textContent=name;v.textContent=value;card.append(label,v);root.append(card);}
}
function parseCents(v){
 const s=v.trim();if(!/^\d{1,7}(?:[.,]\d{1,2})?$/.test(s))return null;
 const [integer,fraction='']=s.replace(',','.').split('.');const cents=Number(integer)*100+Number(fraction.padEnd(2,'0'));return Number.isSafeInteger(cents)&&cents>0&&cents<=100000000?cents:null;
}
function localInput(v){return /^hml-[A-Za-z0-9_-]{1,100}$/.test(v);}
function closeReceipt(){receiptReference='';el('subReceiptBox').hidden=true;el('subReceiptRef').textContent='';el('subReceiptAmount').value='';el('subE2e').value='';}
function clearSubscriptionInputs(){closeRenew();for(const id of ['subPartner','subPeriod','subAmount','subDue'])el(id).value='';el('subStatus').textContent='';closeReceipt();}
function openReceipt(x){if(!canManage())return;closeRenew();receiptReference=x.reference;el('subReceiptBox').hidden=false;el('subReceiptRef').textContent='Referência: '+x.reference+' · previsto '+money(x.amountCents);el('subReceiptAmount').value=(x.amountCents/100).toFixed(2).replace('.',',');el('subE2e').value='';el('subReceiptBox').scrollIntoView({block:'nearest'});el('subReceiptAmount').focus();}
el('subCreate').addEventListener('click',()=>{
 if(!canManage())return;const partnerId=el('subPartner').value.trim(),period=el('subPeriod').value,dueDate=el('subDue').value,amountCents=parseCents(el('subAmount').value);
 if(!localInput(partnerId)||!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)||!dueDate||dueDate.slice(0,7)!==period||!amountCents){el('subStatus').textContent='Informe parceiro hml-, valor positivo e vencimento dentro da competência.';return;}
 el('subStatus').textContent='';stageAction('Cadastrar mensalidade fictícia',partnerId+' · '+period+' · '+money(amountCents)+' · '+dueDate+' · sem cobrança bancária',SUB,{reference:'hml-month-'+crypto.randomUUID(),partnerId,period,amountCents,dueDate});
});
el('subReceipt').addEventListener('click',()=>{
 if(!canManage()||!receiptReference)return;const e2eId=el('subE2e').value.trim(),amountCents=parseCents(el('subReceiptAmount').value);
 if(!localInput(e2eId)||!amountCents){el('subStatus').textContent='Informe um identificador hml- único e um valor positivo.';return;}
 el('subStatus').textContent='';stageAction('Registrar recebimento fictício',receiptReference+' · '+money(amountCents)+' · '+e2eId+' · não comprova liquidação',SUB+'/receipt',{eventId:'hml-event-'+crypto.randomUUID(),reference:receiptReference,e2eId,amountCents});
});
el('subReceiptCancel').addEventListener('click',closeReceipt);
el('navToggle').addEventListener('click',()=>{const closed=el('shell').classList.toggle('collapsed');el('navToggle').setAttribute('aria-expanded',String(!closed));});
for(const link of document.querySelectorAll('#sideNav a[data-kind]'))link.addEventListener('click',()=>{el('kind').value=link.dataset.kind;render();});
for(const id of ['dateFrom','dateTo'])el(id).addEventListener('change',render);
for(const id of ['token','otp'])el(id).addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();connect();}});
for(const wrap of document.querySelectorAll('.table')){wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label','Tabela com rolagem horizontal');}

const providerLabels={offline_contract_tested:'Contrato local testado',monthly_contract_tested:'Contrato de mensalidade testado',not_applicable:'Não aplicável',available_for_authorized_test:'Disponível para teste autorizado',not_implemented:'Não implementado',marketplace_access_required:'Acesso marketplace necessário',mock_only:'Somente mock',not_confirmed:'Não confirmado',cataloged:'Catalogado',unverified:'Não verificada',sandbox_limited:'Sandbox limitado',sandbox_unavailable:'Sem sandbox'};
function catalogBlocked(c){return !c.method||(!c.scope&&c.code!=='AT_01')||c.code==='BP_06';}
function renderCatalog(){
 const root=el('c6CatalogRows');root.replaceChildren();const family=el('c6Family').value,filter=el('c6CatalogFilter').value;
 for(const c of catalogRows.filter(c=>(!family||c.module===family)&&(!filter||(catalogBlocked(c)?'blocked':'available')===filter))){
 const tr=document.createElement('tr');for(const v of [c.code,moduleLabels[c.module]??c.module,[c.method,c.path].filter(Boolean).join(' ')||'Sem requisição direta',c.expected??'—',[c.code==='AT_01'?'Certificado e credenciais fictícias':'AT_01 · certificado e escopos',...(c.prerequisites??[]),c.note].filter(Boolean).join(' · '),catalogBlocked(c)?'Bloqueado':'Mock disponível'])cell(tr,v);root.append(tr);}
}
function renderAudit(data,append=false){
 const root=el('auditRows');if(!append)root.replaceChildren();
 for(const x of data.items){const tr=document.createElement('tr');for(const v of [x.seq,x.action,x.target,x.actor,x.created_at])cell(tr,v??'—');root.append(tr);}
 auditCursor=data.items.at(-1)?.seq??(append?auditCursor:0);el('auditMore').disabled=data.items.length!==100;el('auditStatus').textContent=root.children.length+' registros carregados · auditoria local, sem prova de imutabilidade externa';el('auditPanel').hidden=false;el('navAudit').hidden=false;
}
el('auditMore').addEventListener('click',async()=>{if(!key||el('auditMore').disabled)return;const run=generation;el('auditMore').disabled=true;try{const data=await request('/v1/audit?after='+encodeURIComponent(auditCursor));if(run===generation)renderAudit(data,true);}catch{if(run===generation){el('auditMore').disabled=false;el('auditStatus').textContent='Falha na consulta.';}}});
for(const id of ['c6Family','c6CatalogFilter'])el(id).addEventListener('change',renderCatalog);
el('c6HistoryFilter').addEventListener('change',renderHistoryFilter);el('c6HistoryCode').addEventListener('input',renderHistoryFilter);
el('c6AllHistory').addEventListener('click',async()=>{
 if(!key||historyBusy||batchRunning||historyComplete||el('c6MoreHistory').disabled)return;const run=generation;historyBusy=true;el('c6MoreHistory').disabled=true;el('c6AllHistory').disabled=true;
 try{while(run===generation&&!historyComplete&&c6HistoryRows.length<2000){const data=await request('/v1/providers/c6bank/history?after='+encodeURIComponent(c6HistoryRows.at(-1)?.seq??0));if(run!==generation)return;renderC6History(data,true);el('c6MoreHistory').disabled=true;el('c6AllHistory').disabled=true;}if(run===generation&&!historyComplete)el('c6HistoryScope').textContent+=' · limite de 2.000 nesta ação; use Mais registros para continuar.';}
 catch{if(run===generation)el('c6HistoryScope').textContent='Consulta interrompida; registros carregados preservados.';}
 finally{if(run===generation){historyBusy=false;el('c6MoreHistory').disabled=historyComplete;el('c6AllHistory').disabled=historyComplete||c6HistoryRows.length>=2000;}}
});
function batchMessage(){const counts={passed:0,failed:0,blocked:0};for(const x of batch.results)counts[x.status]++;return batch.next+'/'+batch.inputs.length+' · '+counts.passed+' aprovados no mock · '+counts.failed+' falhas locais · '+counts.blocked+' bloqueados · zero testes bancários';}
el('c6Batch').addEventListener('click',async()=>{
 if(!canManage()||batchRunning||pendingAction||historyBusy||el('c6Test').disabled)return;
 if(!batch||batch.next===batch.inputs.length){
 const family=el('c6Family').value,chosen=catalogRows.filter(c=>!family||c.module===family);if(!chosen.length)return;
 batch={family,inputs:chosen.map(c=>({code:c.code,attemptId:'hml-attempt-'+crypto.randomUUID()})),next:0,results:[]};
 }
 const active=batch,run=generation,token=key;batchRunning=true;batchStop=false;el('c6Batch').disabled=true;el('c6Test').disabled=true;el('c6BatchStop').disabled=false;el('c6BatchExport').disabled=true;
 try{while(run===generation&&!batchStop&&active.next<active.inputs.length){
 el('c6BatchStatus').textContent='Executando '+active.inputs[active.next].code+' · '+batchMessage();
 const result=await request('/v1/providers/c6bank/test-local',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(active.inputs[active.next])},token);
 if(run!==generation||batch!==active)return;
 active.results.push(result);active.next++;
 }
 if(run!==generation)return;el('c6BatchStatus').textContent=(active.next===active.inputs.length?'Lote concluído: ':'Lote interrompido: ')+batchMessage();
 const [history,readiness,audit]=await Promise.all([request('/v1/providers/c6bank/history'),request('/v1/providers/c6bank/readiness'),request('/v1/audit')]);if(run===generation){renderC6History(history);renderHistorySummary(readiness);renderAudit(audit);}
 }catch{if(run===generation)el('c6BatchStatus').textContent='Consulta interrompida. Retome o mesmo lote para reutilizar os IDs de tentativa. '+batchMessage();}
 finally{if(run===generation&&batch===active){batchRunning=false;el('c6Batch').disabled=false;el('c6Test').disabled=false;el('c6BatchStop').disabled=true;el('c6BatchExport').disabled=!active.results.length;el('c6Batch').textContent=active.next<active.inputs.length?'Retomar lote local':'Executar lote local';}}
});
el('c6BatchStop').addEventListener('click',()=>{batchStop=true;el('c6BatchStop').disabled=true;});
el('c6BatchExport').addEventListener('click',()=>{if(!key||!batch||batchRunning||!batch.results.length)return;const url=URL.createObjectURL(new Blob([JSON.stringify({mode:'simulated',bankAuthenticated:false,family:batch.family||'all',complete:batch.next===batch.inputs.length,items:batch.results},null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='c6-lote-SIMULADO.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});

function renderFeeExample(data){
 const root=el('feeRows'),select=el('feeCondition');root.replaceChildren();select.replaceChildren();
 data.rows.forEach((x,i)=>{const tr=document.createElement('tr');for(const v of [x.product+' / '+x.brand,x.payment,x.installments,x.receivingPlan,x.feePercentage,x.feeAmount,x.netAmount,x.grossAmount])cell(tr,v);root.append(tr);select.append(new Option(x.brand+' · '+x.payment+' · '+x.receivingPlan+' · '+x.installments+' parcela(s)',String(i)));});
 if(data.pix){const tr=document.createElement('tr');for(const v of ['Pix','PIX','—','Não informado',data.pix.feePercentage,data.pix.feeAmount,data.pix.netAmount,data.pix.grossAmount])cell(tr,v);root.append(tr);}
 el('feeSource').textContent=data.source+' · amount informado: '+data.amount+' · sem unidade confirmada';
 el('navFees').hidden=false;el('feeCompare').disabled=false;
}
el('feeCompare').addEventListener('click',async()=>{
 if(!key||el('feeCompare').disabled||!el('feeCondition').options.length)return;
 const run=generation,feePercentage=el('feePercent').value.trim().replace(',','.'),feeAmount=el('feeAmount').value.trim().replace(',','.');
 if(!/^\d{1,3}(?:\.\d{1,8})?$/.test(feePercentage)||Number(feePercentage)>100||!/^\d{1,12}(?:\.\d{1,8})?$/.test(feeAmount)){el('feeResult').textContent='Informe percentual de 0 a 100 e valor não negativo, sem separador de milhar.';return;}
 el('feeCompare').disabled=true;el('feeResult').textContent='Comparando cenário fictício…';
 try{const x=await request('/v1/providers/c6bank/fees-compare',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({row:Number(el('feeCondition').value),feePercentage,feeAmount})});if(run!==generation)return;const desc=n=>n===0?'igual':n<0?'menor':'maior';el('feeResult').textContent='No exemplo documental, percentual '+desc(x.feePercentageOrder)+' e valor da taxa '+desc(x.feeAmountOrder)+' que o cenário hipotético. Condições idênticas; sem cálculo de cotação ou efeito financeiro.';}
 catch{if(run===generation)el('feeResult').textContent='Não foi possível comparar o cenário.';}
 finally{if(run===generation)el('feeCompare').disabled=false;}
});

function subscriptionUrl(after=''){const q=new URLSearchParams({after,partnerId:el('subFilterPartner').value.trim(),period:el('subFilterPeriod').value});return SUB+'?'+q;}
function clearSubFilters(){subQueryRun++;subNext=null;el('subFilterPartner').value='';el('subFilterPeriod').value='';el('subFilterStatus').textContent='';}
async function refreshSubs(append=false){if(!key||append&&!subNext)return;const session=generation,run=++subQueryRun;el('c6MoreSubscriptions').disabled=true;try{const data=await request(subscriptionUrl(append?subNext:''));if(session!==generation||run!==subQueryRun)return;renderC6Subscriptions(data,append);el('subFilterStatus').textContent='Registros carregados: '+c6SubscriptionRows.length+' · simulação';}catch{if(session===generation&&run===subQueryRun){el('subFilterStatus').textContent='Filtro inválido ou consulta indisponível.';el('c6MoreSubscriptions').disabled=true;}}}
el('subFilterApply').addEventListener('click',()=>{closeSubHistory();closeRenew();refreshSubs();});
el('subFilterClear').addEventListener('click',()=>{clearSubFilters();closeSubHistory();closeRenew();refreshSubs();});
for(const id of ['subFilterPartner','subFilterPeriod'])el(id).addEventListener('input',()=>{subQueryRun++;subNext=null;el('c6MoreSubscriptions').disabled=true;});
function closeSubHistory(){subHistoryRun++;subHistoryRef='';subHistoryNext=null;el('subHistoryBox').hidden=true;el('subHistoryRows').replaceChildren();el('subHistoryMore').disabled=true;el('subHistoryStatus').textContent='';el('subHistoryTitle').textContent='Histórico individual';}
async function openSubHistory(ref,append=false){if(!key)return;if(!append){closeSubHistory();subHistoryRef=ref;el('subHistoryBox').hidden=false;}const session=generation,run=++subHistoryRun;el('subHistoryMore').disabled=true;try{const d=await request(SUB+'/'+encodeURIComponent(ref)+'/history?after='+encodeURIComponent(append?subHistoryNext:0));if(session!==generation||run!==subHistoryRun)return;el('subHistoryTitle').textContent='Histórico · '+d.subscription.partnerId+' · '+d.subscription.period;el('subHistoryStatus').textContent='Conciliação: '+reconciliationLabel(d.subscription.reconciliation)+' · '+accessPreviewLabel(d.subscription.accessPreview)+' · anterior: '+(d.subscription.previousReference??'—')+' · sem confirmação bancária';for(const e of d.items){const li=document.createElement('li');li.textContent=e.at+' · '+(e.type==='consent'?'Consentimento: '+e.consent:'Recebimento fictício: '+money(e.amountCents))+' · '+e.eventId;el('subHistoryRows').append(li);}subHistoryNext=d.next;el('subHistoryMore').disabled=!subHistoryNext;}catch{if(session===generation&&run===subHistoryRun)el('subHistoryStatus').textContent='Histórico indisponível.';}}
el('subHistoryMore').addEventListener('click',()=>{if(subHistoryNext)openSubHistory(subHistoryRef,true);});el('subHistoryClose').addEventListener('click',closeSubHistory);
function closeRenew(){renewSource=null;el('subRenewBox').hidden=true;el('subRenewRef').textContent='';for(const id of ['subRenewPeriod','subRenewAmount','subRenewDue'])el(id).value='';}
function openRenew(x){if(!canManage())return;closeReceipt();renewSource=x;const [y,m]=x.period.split('-').map(Number);el('subRenewPeriod').value=m===12?String(y+1)+'-01':String(y)+'-'+String(m+1).padStart(2,'0');el('subRenewAmount').value='';el('subRenewDue').value='';el('subRenewRef').textContent=x.partnerId+' · anterior '+x.period+' · consentimento novo fictício';el('subRenewBox').hidden=false;el('subRenewBox').scrollIntoView({block:'nearest'});}
el('subRenewCancel').addEventListener('click',closeRenew);
el('subRenew').addEventListener('click',()=>{if(!canManage()||!renewSource)return;const period=el('subRenewPeriod').value,dueDate=el('subRenewDue').value,amountCents=parseCents(el('subRenewAmount').value);if(!amountCents||!dueDate||dueDate.slice(0,7)!==period){el('subStatus').textContent='Informe valor e vencimento dentro da nova competência.';return;}stageAction('Renovar mensalidade fictícia',renewSource.partnerId+' · '+period+' · '+money(amountCents)+' · sem débito bancário',SUB+'/renew',{previousReference:renewSource.reference,reference:'hml-month-'+crypto.randomUUID(),partnerId:renewSource.partnerId,period,amountCents,dueDate});});

function dueLabel(p){if(!p)return 'Data indisponível';return p.calendarStatus==='due_today'?'vence hoje':p.daysUntilDue>0?'vence em '+p.daysUntilDue+' d':'vencimento há '+(-p.daysUntilDue)+' d';}
function renderMonthlyPlans(data){const root=el('monthlyPlanCards');root.replaceChildren();for(const p of data.plans){const card=document.createElement('article'),label=document.createElement('small'),price=document.createElement('strong'),note=document.createElement('small');label.textContent=p.label;price.textContent=money(p.monthlyCents)+' / mês';note.textContent=p.launchScope==='corridas_only'?'Corridas · novos contratos':'Entregas · lançamento posterior';card.append(label,price,note);root.append(card);}el('monthlyPlanNotes').textContent='Comissão 0% · carência, teste gratuito, avisos e vigência ainda não configurados · cobrança e restrições desativadas.';}

let noticeRun=0,noticeNext=null,noticeWindow='',noticeDate='';
function resetNotice(){noticeRun++;noticeNext=null;noticeWindow='';noticeDate='';el('noticeLead').value='';el('noticeRows').replaceChildren();el('noticeStatus').textContent='';el('noticeMore').disabled=true;}
async function previewNotices(append=false){if(!key||append&&!noticeNext)return;const lead=el('noticeLead').value;if(!lead){el('noticeStatus').textContent='Escolha uma janela de simulação.';return;}if(!append){el('noticeRows').replaceChildren();noticeNext=null;noticeWindow=lead;noticeDate='';}if(lead!==noticeWindow)return;const session=generation,run=++noticeRun;el('noticeMore').disabled=true;
 try{const data=await request('/v1/monthly-notice-preview?'+new URLSearchParams({leadDays:lead,after:append?noticeNext:''}));if(session!==generation||run!==noticeRun)return;if(append&&data.dueFrom!==noticeDate){noticeNext=null;el('noticeRows').replaceChildren();el('noticeStatus').textContent='Data da consulta alterada. Consulte novamente.';return;}noticeDate=data.dueFrom;const labels={review_only:'Revisão interna',receipt_observed_no_notice:'Recebimento simulado · sem aviso',candidate_preview:'Candidato hipotético · sem envio'};for(const x of data.items){const li=document.createElement('li');li.textContent=x.partnerId+' · '+x.period+' · '+x.dueDate+' · '+labels[x.classification];el('noticeRows').append(li);}noticeNext=data.next;el('noticeMore').disabled=!noticeNext;el('noticeStatus').textContent='Janela '+data.dueFrom+' a '+data.dueTo+' (UTC) · '+el('noticeRows').children.length+' registros carregados · nenhum envio.';}catch{if(session===generation&&run===noticeRun){noticeNext=null;el('noticeRows').replaceChildren();el('noticeStatus').textContent='Previsão indisponível ou janela vencida. Consulte novamente.';}}}
el('noticeLead').addEventListener('change',()=>{noticeRun++;noticeNext=null;noticeWindow='';el('noticeRows').replaceChildren();el('noticeMore').disabled=true;el('noticeStatus').textContent='Consulte a nova janela.';});
el('noticePreview').addEventListener('click',()=>previewNotices());el('noticeMore').addEventListener('click',()=>previewNotices(true));

let validityRun=0;
function resetValidity(){validityRun++;for(const id of ['validityAsOf','validityPaidThrough'])el(id).value='';el('validityProfile').value='ready';el('validityReceipt').value='missing';el('validityStage').value='offline';el('validityResult').textContent='';}
function validityInstant(id){const s=el(id).value;if(!s)return '';return new Date(s+'Z').toISOString();}
el('validityPreview').addEventListener('click',async()=>{if(!key)return;const session=generation,run=++validityRun;try{const q=new URLSearchParams({asOf:validityInstant('validityAsOf'),paidThrough:validityInstant('validityPaidThrough'),profile:el('validityProfile').value,receipt:el('validityReceipt').value,stage:el('validityStage').value});const v=await request('/v1/monthly-validity-preview?'+q);if(session!==generation||run!==validityRun)return;const labels={profile_not_ready:'Cadastro/KYC não apto',manual_review:'Divergência: revisão',no_verified_receipt:'Sem evidência',paid_period_expired:'Vigência encerrada'};el('validityResult').textContent=(v.hypotheticalEligible?'Cenário hipoteticamente apto a novas ofertas':'Cenário hipoteticamente não apto: '+v.reasons.map(r=>labels[r]).join('; '))+(v.continueExistingRide?' · Preservar viagem em andamento':'')+' · Sem bloqueio ou liberação efetiva.';}catch{if(session===generation&&run===validityRun)el('validityResult').textContent='Cenário inválido ou indisponível.';}});

function reconciliationLabel(value){return ({matched_simulated:'Recebimento correspondente (mock)',no_receipt:'Sem recebimento correspondente',review_required:'Divergência: revisão'})[value]??'Conciliação indisponível';}
function accessPreviewLabel(p){const label=({review_required:'Revisão necessária',outside_current_period:'Fora da competência atual',payment_observed_simulated:'Recebimento observado (mock)',awaiting_evidence:'Aguardando evidência'})[p?.assessment]??'Prévia indisponível';return label+' · sem efeito no acesso';}
