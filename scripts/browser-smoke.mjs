// Chromium DevTools smoke test. Only local synthetic data; no external navigation.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {openStore} from '../src/store.mjs';
import {makeServer} from '../src/server.mjs';
const dir=mkdtempSync(join(tmpdir(),'apois-browser-'));
const store=openStore(':memory:');
const token='test-browser-auditor-'+ 'a'.repeat(32);
const server=makeServer({store,tokens:{admin:'test-browser-admin-'+ 'b'.repeat(32),auditor:token}});
let chrome,ws,chromeError;let seq=0;const pending=new Map(),errors=[];
async function until(fn){
  for(let i=0;i<100;i++){if(chromeError)throw chromeError;const x=await fn();if(x)return x;await sleep(100);}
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
try{
  store.register({id:'hml-browser-driver',role:'driver'});
  store.registerRecipientFinance({recipientId:'hml-browser-driver',version:1,status:'pending',reason:'initial_review'});
  store.registerRecipientFinance({recipientId:'hml-browser-driver',version:2,status:'approved',reason:'fixture_verified'});
  store.create({reference:'hml-browser-ride',kind:'ride',totalCents:1234,feeCents:12,feePayerId:'hml-browser-driver',recipients:[{id:'hml-browser-driver',role:'driver',grossCents:1234}]},'hml-browser-key');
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
  await evaluate("document.getElementById('token').value="+JSON.stringify(token)+";document.getElementById('connect').click();true");
  await until(()=>evaluate("document.getElementById('monitorKinds').children.length===3&&document.getElementById('rows').children.length===1"));
  assert.ok(await evaluate("document.getElementById('monitorKinds').innerText.includes('12,34')"));
  assert.ok(await evaluate("document.getElementById('recipientRows').innerText.includes('Aprovado')&&document.getElementById('reviewRows').children.length===0&&!document.getElementById('exportConsolidated').disabled"));
  assert.ok(await evaluate("document.documentElement.scrollWidth<=innerWidth"));
  await evaluate("document.querySelector('#rows button').click();true");
  await until(()=>evaluate("document.getElementById('allocations').children.length===1&&document.getElementById('adjustmentSummary').innerText.includes('Estornos')"));
  await until(()=>evaluate("document.getElementById('ledgerRows').children.length===1&&!document.getElementById('exportLedger').disabled"));
  assert.ok(await evaluate("document.getElementById('ledgerRows').innerText.includes('12,34')"));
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
  await evaluate("document.getElementById('disconnect').click();true");
  assert.ok(await evaluate("document.getElementById('monitorKinds').children.length===0&&document.getElementById('rows').children.length===0&&document.getElementById('recipientRows').children.length===0&&document.getElementById('detail').hidden"));
  assert.equal(errors.length,0);
  console.log('PASS browser: Chromium 1280px e 390px, login, monitoramento, livro financeiro, download CSV, detalhes e logout; sem exceções JS ou overflow horizontal da página.');
}finally{
  ws?.close();if(chrome){chrome.kill();if(chrome.exitCode===null)await Promise.race([once(chrome,'exit').catch(()=>{}),sleep(2000)]);}
  await new Promise(resolve=>server.close(resolve));store.close();rmSync(dir,{recursive:true,force:true,maxRetries:3});
}
