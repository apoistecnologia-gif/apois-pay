// Chromium DevTools smoke test. Only local synthetic data; no external navigation.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {openStore} from '../src/store.mjs';
import {makeServer} from '../src/server.mjs';
import {totpAt} from '../src/admin-security.mjs';
import {simulate} from '../src/financial.mjs';
const dir=mkdtempSync(join(tmpdir(),'apois-browser-'));
const store=openStore(':memory:');
const token='test-browser-auditor-'+ 'a'.repeat(32);
const admin={id:'hml-op-browser-admin',role:'admin',token:'test-browser-admin-'+ 'b'.repeat(40),totpHex:'11'.repeat(20)};
const auditor={id:'hml-op-browser-auditor',role:'auditor',token,totpHex:'22'.repeat(20)};
const server=makeServer({store,operators:[admin,auditor],strict:true,loginLimit:10});
let chrome,ws,chromeError;let seq=0;const pending=new Map(),errors=[];
async function until(fn){
  for(let i=0;i<300;i++){if(chromeError)throw chromeError;const x=await fn();if(x)return x;await sleep(100);}
  throw new Error('Tempo de espera do navegador excedido');
}
function rpc(method,params={}){
  const id=++seq;
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Timeout CDP '+method));},10000);
    pending.set(id,{resolve:x=>{clearTimeout(timer);resolve(x);},reject:x=>{clearTimeout(timer);reject(x);}});
    ws.send(JSON.stringify({id,method,params}));
  });
}
async function evaluate(expression){
  const r=await rpc('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});
  if(r.exceptionDetails)throw new Error('Exceção JavaScript no painel');
  return r.result.value;
}
async function capture(name,full=false){
  if(process.env.APOIS_PAY_CAPTURE_HML!=='true')return;
  mkdirSync('artifacts/panel-hml',{recursive:true});
  const metrics=await rpc('Page.getLayoutMetrics');
  const clip=full?{x:0,y:0,width:metrics.cssContentSize.width,height:metrics.cssContentSize.height,scale:1}:undefined;
  const image=await rpc('Page.captureScreenshot',{format:'png',captureBeyondViewport:full,...(clip?{clip}:{})});
  writeFileSync(join('artifacts/panel-hml',name+'.png'),Buffer.from(image.data,'base64'));
}
try{
  store.registerC6Subscription({reference:'hml-browser-month',partnerId:'hml-browser-partner',period:'2026-12',amountCents:9900,dueDate:'2026-12-15'});
  store.register({id:'hml-browser-driver',role:'driver'});
  store.registerRecipientFinance({recipientId:'hml-browser-driver',version:1,status:'pending',reason:'initial_review'});
  store.registerRecipientFinance({recipientId:'hml-browser-driver',version:2,status:'approved',reason:'fixture_verified'});
  const operation=store.create({reference:'hml-browser-ride',kind:'ride',totalCents:1234,feeCents:12,feePayerId:'hml-browser-driver',recipients:[{id:'hml-browser-driver',role:'driver',grossCents:1234}]},'hml-browser-key').operation;
  store.drain();store.ingest({eventId:'hml-browser-failed',evidence:{...simulate(operation),status:'failed'}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const root='http://127.0.0.1:'+server.address().port;
  chrome=spawn(process.env.CHROME_BIN||'google-chrome',['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--disable-default-apps','--remote-debugging-port=0','--user-data-dir='+dir,'about:blank'],{stdio:'ignore'});
  chrome.on('error',e=>{chromeError=e;});
  const port=await until(()=>{try{return Number(readFileSync(join(dir,'DevToolsActivePort'),'utf8').split('\n')[0]);}catch{return null;}});
  const target=await until(async()=>{try{return (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page');}catch{return null;}});
  ws=new WebSocket(target.webSocketDebuggerUrl);await once(ws,'open');
  ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(new Error(m.error.message)):p.resolve(m.result);}}else if(m.method==='Runtime.exceptionThrown')errors.push('runtime exception');});
  await rpc('Runtime.enable');await rpc('Page.enable');
  await rpc('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await rpc('Page.navigate',{url:root+'/admin'});
  await until(()=>evaluate("document.readyState==='complete'&&!!document.getElementById('monitorKinds')"));
  await capture('00-login-desktop');
  async function login(user){const otp=totpAt(user.totpHex,Math.floor(Date.now()/30000));await evaluate("document.getElementById('token').value="+JSON.stringify(user.token)+";document.getElementById('otp').value="+JSON.stringify(otp)+";document.getElementById('connect').click();true");}
  await login(auditor);
  await until(()=>evaluate("document.getElementById('monitorKinds').children.length===3&&document.getElementById('rows').children.length===1"));
  assert.ok(await evaluate("document.getElementById('monitorKinds').innerText.includes('12,34')"));
  assert.ok(await evaluate("document.getElementById('recipientRows').innerText.includes('Aprovado')&&document.getElementById('reviewRows').children.length===1&&document.getElementById('reviewActionHeading').hidden&&document.getElementById('recipientActionHeading').hidden&&!document.getElementById('exportConsolidated').disabled"));
  assert.ok(await evaluate("document.documentElement.scrollWidth<=innerWidth"));
  assert.ok(await evaluate("document.getElementById('c6Modules').children.length===8&&document.getElementById('c6Controls').hidden&&document.getElementById('c6Metrics').innerText.includes('64')&&document.getElementById('c6Metrics').innerText.includes('Casos sandbox históricos')&&document.getElementById('c6Metrics').innerText.includes('14')&&document.getElementById('c6Notes').textContent.includes('Pix Automático: etapa posterior')"));
  assert.ok(await evaluate("document.getElementById('c6History').children.length===0&&document.getElementById('c6Subscriptions').children.length===1"));
  assert.ok(await evaluate("document.getElementById('subscriptionManage').hidden&&document.querySelectorAll('#volumeChart progress').length===3"));
  assert.ok(await evaluate("document.getElementById('monthlyPlanCards').children.length===3&&document.getElementById('monthlyPlanCards').textContent.includes('99,90')&&document.getElementById('monthlyPlanNotes').textContent.includes('desativadas')"));
  assert.equal(await evaluate("document.getElementById('feeRows').children.length"),3);
  await evaluate("document.getElementById('feeCondition').value='0';document.getElementById('feePercent').value='5';document.getElementById('feeAmount').value='50';document.getElementById('feeCompare').click();true");
  await until(()=>evaluate("document.getElementById('feeResult').textContent.includes('percentual menor')"));
  await evaluate("document.getElementById('feePanel').scrollIntoView();true");await capture('09-tarifas-documentais');

  assert.ok(await evaluate("document.getElementById('c6CatalogRows').children.length===64&&!document.getElementById('auditPanel').hidden&&document.getElementById('providerCards').children.length===5"));
  assert.ok(await evaluate("[...document.querySelectorAll('#providerCards article')].some(a=>a.querySelector('h3').textContent==='Mercado Pago'&&a.textContent.includes('Validação pendente neste runtime')&&a.textContent.includes('Mensalidades próprias')&&a.textContent.includes('Emissão: Desativada')&&a.textContent.includes('Evidência histórica TEST')&&a.textContent.includes('Emissão, consulta e vínculo do webhook registrados')&&a.textContent.includes('Inspeção persistida TEST: Registrada pelo proprietário; não é baixa financeira')&&a.textContent.includes('Modo TEST explícito na resposta: Não confirmado')&&a.textContent.includes('Autorização da consulta única: Consumida')&&a.textContent.includes('Conciliação operacional: Pendente')&&a.textContent.includes('Produção desabilitada'))"));
  await evaluate("document.getElementById('navToggle').click();true");assert.ok(await evaluate("document.getElementById('shell').classList.contains('collapsed')&&document.getElementById('navToggle').getAttribute('aria-expanded')==='false'"));
  await evaluate("document.getElementById('navToggle').click();document.querySelector('[data-kind=delivery]').click();true");assert.equal(await evaluate("document.getElementById('rows').children.length"),0);
  await evaluate("document.querySelector('[data-kind=ride]').click();true");assert.equal(await evaluate("document.getElementById('rows').children.length"),1);
  await evaluate('window.scrollTo(0,0);true');await capture('01-auditor-desktop',true);
  await capture('05-visao-geral-desktop');
  await evaluate("document.querySelector('#rows button').click();true");
  await until(()=>evaluate("document.getElementById('allocations').children.length===1&&document.getElementById('adjustmentSummary').innerText.includes('Estornos')"));
  await until(()=>evaluate("document.getElementById('ledgerRows').children.length===1&&!document.getElementById('exportLedger').disabled"));
  assert.ok(await evaluate("document.getElementById('ledgerRows').innerText.includes('12,34')"));
  await capture('02-detalhes-financeiros',true);
  await rpc('Page.setDownloadBehavior',{behavior:'allow',downloadPath:dir});
  await evaluate("document.getElementById('exportLedger').click();true");
  const csv=await until(()=>{try{return readFileSync(join(dir,'apois-pay-hml-ledger.csv'),'utf8');}catch{return null;}});
  assert.match(csv,/hml-browser-driver/);assert.match(csv,/unadjusted_gross_cents/);
  await evaluate("document.getElementById('exportConsolidated').click();true");
  const consolidated=await until(()=>{try{return readFileSync(join(dir,'apois-pay-hml-consolidated.csv'),'utf8');}catch{return null;}});
  assert.match(consolidated,/ride,1,1234,12,0,0,/);
  await rpc('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await until(()=>evaluate("innerWidth===390"));
  assert.ok(await evaluate("document.documentElement.scrollWidth<=innerWidth"));
  assert.ok(await evaluate("!document.getElementById('detail').hidden"));
  await evaluate('window.scrollTo(0,0);true');await capture('03-mobile',true);
  await capture('06-mobile-inicio');
  await evaluate("document.getElementById('disconnect').click();true");
  assert.ok(await evaluate("document.getElementById('monitorKinds').children.length===0&&document.getElementById('rows').children.length===0&&document.getElementById('recipientRows').children.length===0&&document.getElementById('detail').hidden"));
  await login(admin);
  await until(()=>evaluate("document.getElementById('identity').innerText.includes('Administrador individual')&&!!document.querySelector('#recipientRows button')"));
  await rpc('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
  await until(()=>evaluate('innerWidth===1280'));
  assert.ok(await evaluate("!document.getElementById('c6Controls').hidden&&document.getElementById('c6Case').options.length===64"));
  await evaluate("document.getElementById('c6Case').value='AT_01';document.getElementById('c6Test').click();true");
  await until(()=>evaluate("document.getElementById('c6Result').innerText.includes('Aprovado no mock')"));
  await until(()=>evaluate("document.getElementById('c6History').children.length===1&&!document.getElementById('c6ExportHistory').disabled"));
  await evaluate("document.getElementById('c6Family').value='automatic';document.getElementById('c6Family').dispatchEvent(new Event('change'));true");
  assert.equal(await evaluate("document.getElementById('c6CatalogRows').children.length"),15);
  await evaluate("document.getElementById('c6Family').value='';document.getElementById('c6Family').dispatchEvent(new Event('change'));document.getElementById('c6Batch').click();true");
  await until(()=>evaluate("document.getElementById('c6BatchStatus').textContent.includes('Lote concluído')&&!document.getElementById('c6BatchExport').disabled"));
  assert.ok(await evaluate("document.getElementById('c6BatchStatus').textContent.includes('64/64')&&document.getElementById('c6BatchStatus').textContent.includes('52 aprovados')&&document.getElementById('c6BatchStatus').textContent.includes('12 bloqueados')"));
  assert.equal(store.listC6Attempts().length,65);
  await evaluate("document.getElementById('c6HistoryFilter').value='blocked';document.getElementById('c6HistoryFilter').dispatchEvent(new Event('change'));true");
  assert.equal(await evaluate("document.getElementById('c6History').children.length"),12);
  await evaluate("document.getElementById('c6HistoryFilter').value='';document.getElementById('c6HistoryFilter').dispatchEvent(new Event('change'));true");
  assert.ok(await evaluate("document.getElementById('auditRows').children.length>0"));
  await evaluate("document.getElementById('c6Batch').scrollIntoView();true");await capture('08-homologacao-lote-desktop');
  assert.ok(await evaluate("!document.getElementById('subscriptionManage').hidden"));
  await evaluate("document.getElementById('subPartner').value='hml-browser-new';document.getElementById('subPeriod').value='2026-12';document.getElementById('subDue').value='2026-12-20';document.getElementById('subAmount').value='12,34';document.getElementById('subCreate').click();true");
  assert.ok(await evaluate("!document.getElementById('adminAction').hidden&&document.getElementById('actionDescription').textContent.includes('12,34')"));
  await evaluate("document.getElementById('cancelAction').click();true");assert.equal(store.listC6Subscriptions().length,1);
  await evaluate("document.getElementById('subCreate').click();document.getElementById('confirmAction').click();true");
  await until(()=>evaluate("document.getElementById('c6Subscriptions').children.length===2"));
  const monthly=store.listC6Subscriptions().find(x=>x.partnerId==='hml-browser-new');assert.equal(monthly.amountCents,1234);assert.equal(monthly.settled,false);
  await evaluate("[...document.querySelectorAll('#c6Subscriptions tr')].find(r=>r.textContent.includes('hml-browser-new')).querySelector('button').click();document.getElementById('confirmAction').click();true");
  await until(()=>evaluate("[...document.querySelectorAll('#c6Subscriptions tr')].find(r=>r.textContent.includes('hml-browser-new')).textContent.includes('Concedido')"));
  assert.equal(store.getC6Subscription(monthly.reference).consent,'granted');
  await evaluate("[...document.querySelectorAll('#c6Subscriptions tr')].find(r=>r.textContent.includes('hml-browser-new')).querySelector('button:last-child').click();document.getElementById('subE2e').value='hml-browser-receipt';document.getElementById('subReceipt').click();document.getElementById('confirmAction').click();true");
  await until(()=>evaluate("[...document.querySelectorAll('#c6Subscriptions tr')].find(r=>r.textContent.includes('hml-browser-new')).textContent.includes('Correspondente simulado')"));
  assert.equal(store.getC6Subscription(monthly.reference).status,'matched_simulated');assert.equal(store.getC6Subscription(monthly.reference).settled,false);assert.equal(store.monitoring().byKind.subscription.count,0);
  await evaluate("document.getElementById('subFilterPartner').value='hml-browser-new';document.getElementById('subFilterApply').click();true");await until(()=>evaluate("document.getElementById('c6Subscriptions').children.length===1"));
  await evaluate("[...document.querySelectorAll('#c6Subscriptions button')].find(b=>b.textContent==='Histórico').click();true");await until(()=>evaluate("document.getElementById('subHistoryRows').children.length===2"));
  await evaluate("[...document.querySelectorAll('#c6Subscriptions button')].find(b=>b.textContent==='Renovar').click();document.getElementById('subRenewAmount').value='15,00';document.getElementById('subRenewDue').value='2027-01-20';document.getElementById('subRenew').click();true");assert.ok(await evaluate("document.getElementById('actionDescription').textContent.includes('2027-01')"));
  await evaluate("document.getElementById('confirmAction').click();true");await until(()=>evaluate("document.getElementById('c6Subscriptions').children.length===2"));assert.ok(store.listC6Subscriptions().some(x=>x.previousReference===monthly.reference&&x.amountCents===1500&&x.consent==='pending'));
  await capture('14-mensalidades-renovacao');await evaluate("document.getElementById('subFilterClear').click();true");await until(()=>evaluate("document.getElementById('c6Subscriptions').children.length===3"));
  await evaluate("[...document.querySelectorAll('#c6Subscriptions tr')].find(r=>r.textContent.includes('hml-browser-new')&&r.textContent.includes('2026-12')).querySelector('button').click();document.getElementById('confirmAction').click();true");
  await until(()=>evaluate("[...document.querySelectorAll('#c6Subscriptions tr')].find(r=>r.textContent.includes('hml-browser-new')&&r.textContent.includes('2026-12')).textContent.includes('Revogado')"));
  const revoked=store.getC6Subscription(monthly.reference);assert.equal(revoked.status,'manual_review');assert.equal(revoked.reconciliation,'matched_simulated');
  assert.ok(await evaluate("[...document.querySelectorAll('#c6Subscriptions tr')].find(r=>r.textContent.includes('hml-browser-new')&&r.textContent.includes('2026-12')).textContent.includes('Recebimento correspondente (mock)')&&[...document.querySelectorAll('#c6Subscriptions tr')].find(r=>r.textContent.includes('hml-browser-new')&&r.textContent.includes('2026-12')).textContent.includes('sem efeito no acesso')"));
  console.log('PASS monthly browser: partner filter, history, renewal and separate reconciliation after revocation.');
  await evaluate("document.getElementById('validityAsOf').value='2026-12-15T12:00';document.getElementById('validityPaidThrough').value='2026-12-15T12:00';document.getElementById('validityReceipt').value='hypothetical_valid';document.getElementById('validityStage').value='active_ride';document.getElementById('validityPreview').click();true");await until(()=>evaluate("document.getElementById('validityResult').textContent.includes('Preservar viagem em andamento')"));assert.ok(await evaluate("document.getElementById('validityResult').textContent.includes('Vigência encerrada')&&document.getElementById('validityResult').textContent.includes('Sem bloqueio ou liberação efetiva')"));
  const noticeToday=new Date().toISOString().slice(0,10);
  for(let i=0;i<26;i++)store.registerC6Subscription({reference:'hml-browser-notice-'+String(i).padStart(2,'0'),partnerId:'hml-browser-notice-partner-'+i,period:noticeToday.slice(0,7),dueDate:noticeToday,amountCents:1000});
  await evaluate("document.getElementById('noticeLead').value='7';document.getElementById('noticePreview').click();true");await until(()=>evaluate("document.getElementById('noticeStatus').textContent.includes('nenhum envio')"));assert.ok(await evaluate("document.getElementById('noticeStatus').textContent.includes('UTC')&&!document.getElementById('noticeMore').disabled&&document.getElementById('noticeRows').children.length===25"));await evaluate("document.getElementById('noticeMore').click();true");await until(()=>evaluate("document.getElementById('noticeRows').children.length>=26&&document.getElementById('noticeMore').disabled"));assert.ok(await evaluate("new Set([...document.querySelectorAll('#noticeRows li')].map(x=>x.textContent)).size===document.getElementById('noticeRows').children.length"));console.log('PASS notice preview browser: two pages, no duplicates, no delivery.');
  await evaluate('window.scrollTo(0,0);true');await capture('04-administrador-desktop',true);
  await evaluate("document.getElementById('subscriptionsPanel').scrollIntoView();true");await capture('07-mensalidades-desktop');
  await evaluate("document.querySelector('#recipientRows button').click();true");
  assert.ok(await evaluate("!document.getElementById('adminAction').hidden"));
  await evaluate("document.getElementById('cancelAction').click();true");
  assert.equal(store.getRecipientFinance('hml-browser-driver').profile.status,'approved');
  await evaluate("document.querySelector('#recipientRows button').click();document.getElementById('confirmAction').click();true");
  await until(()=>evaluate("document.getElementById('recipientRows').innerText.includes('Suspenso')"));
  assert.equal(store.getRecipientFinance('hml-browser-driver').eligible,false);
  await evaluate("[...document.querySelectorAll('#reviewRows button')].find(b=>b.textContent==='Registrar ciência').click();document.getElementById('confirmAction').click();true");
  await until(()=>evaluate("document.getElementById('reviewRows').innerText.includes('Ciência registrada')"));
  assert.equal(store.getFinancial(operation.id).state,'failed');
  const auditEntries=[];let auditAfter=0;
  for(let page=0;page<10;page++){const rows=store.listAudit(auditAfter);auditEntries.push(...rows);if(rows.length<100)break;auditAfter=rows.at(-1).seq;}
  assert.equal(auditEntries.find(x=>x.action==='review.acknowledged')?.actor,admin.id);
  assert.equal(auditEntries.find(x=>x.action==='recipient.finance_suspended')?.actor,admin.id);
  await evaluate("document.getElementById('disconnect').click();true");
  assert.equal(errors.length,0);
  console.log('PASS browser: Chromium 1280px e 390px, MFA individual, auditor somente leitura, confirmação/cancelamento, suspensão, ciência, auditoria, CSV e logout; sem exceções JS ou overflow horizontal da página.');
}finally{
  ws?.close();if(chrome){chrome.kill();if(chrome.exitCode===null)await Promise.race([once(chrome,'exit').catch(()=>{}),sleep(2000)]);}
  await new Promise(resolve=>server.close(resolve));store.close();rmSync(dir,{recursive:true,force:true,maxRetries:3});
}
