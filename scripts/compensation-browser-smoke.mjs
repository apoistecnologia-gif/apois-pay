// Chromium DevTools smoke test. Only local synthetic data; no external navigation.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,readFileSync,rmSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {setTimeout as sleep} from 'node:timers/promises';
import {openCompensationLab} from '../lab/direct-pix-compensation.mjs';
import {makeCompensationGateway} from '../lab/direct-pix-compensation-gateway.mjs';
import {generateKeyPairSync,sign} from 'node:crypto';
const dir=mkdtempSync(join(tmpdir(),'apois-comp-browser-'));
const store=openCompensationLab({mode:'simulation_only'}),now=240000;
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const token=sub=>{const enc=v=>Buffer.from(JSON.stringify(v)).toString('base64url');const h=enc({alg:'RS256',typ:'JWT'}),b=enc({iss:'urn:apois:hml:compensation',aud:'apois-hml-compensation',mode:'simulation_only',role:'authenticated',sub,iat:239,exp:300});return h+'.'+b+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+b),privateKey).toString('base64url');};
const server=makeCompensationGateway({mode:'simulation_only',store,publicKey:publicKey.export({type:'spki',format:'pem'}),clock:()=>now,actors:{'hml-reviewer':'reviewer','hml-auditor':'auditor'}});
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
 const rideId='hml-browser-comp',driverId='hml-driver',passengerId='hml-passenger',ctx=role=>({mode:'simulation_only',role,actorId:'hml-'+role,now});
 store.issue({rideId,passengerId,driverId,fareCents:2000,reason:'PASSENGER_CANCEL',phase:'APPROACHING',paymentStatus:'UNPAID_CONFIRMED',acceptedAt:0,cancelledAt:now,policyVersion:'hml-v1',policyDisclosed:true,key:'driver@example.invalid',keyVersion:'hml-key',keyOwnerId:driverId,keyVerified:true,evidence:{evidenceId:'hml-browser-evidence',rideId,driverId,verified:true,routeConsistent:true,noDriverFault:true,distanceM:2400,travelMs:240000,observedAt:now}},ctx('system'));
 store.event(rideId,{eventId:'hml-browser-dispute',type:'DISPUTE'},ctx('passenger'));
 const root=await server.start();
  chrome=spawn(process.env.CHROME_BIN||'google-chrome',['--headless=new','--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--no-first-run','--disable-default-apps','--remote-debugging-port=0','--user-data-dir='+dir,'about:blank'],{stdio:'ignore'});
  chrome.on('error',e=>{chromeError=e;});
  const port=await until(()=>{try{return Number(readFileSync(join(dir,'DevToolsActivePort'),'utf8').split('\n')[0]);}catch{return null;}});
  const target=await until(async()=>{try{return (await (await fetch('http://127.0.0.1:'+port+'/json/list')).json()).find(x=>x.type==='page');}catch{return null;}});
  ws=new WebSocket(target.webSocketDebuggerUrl);await once(ws,'open');
  ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.id){const p=pending.get(m.id);if(p){pending.delete(m.id);m.error?p.reject(new Error(m.error.message)):p.resolve(m.result);}}else if(m.method==='Runtime.exceptionThrown')errors.push('runtime exception');});
  await rpc('Runtime.enable');await rpc('Page.enable');
  await rpc('Emulation.setDeviceMetricsOverride',{width:1280,height:900,deviceScaleFactor:1,mobile:false});
 await rpc('Page.navigate',{url:root+'/hml/admin'});
 await until(()=>evaluate("document.readyState==='complete'&&document.getElementById('status').options.length>1"));
 async function login(sub){await evaluate("document.getElementById('token').value="+JSON.stringify(token(sub))+";document.getElementById('connect').click();true");await until(()=>evaluate("document.getElementById('cases').children.length===1"));}
 async function openCase(){await evaluate("document.querySelector('#cases button').click();true");await until(()=>evaluate("document.getElementById('events').children.length===1"));}
 await login('hml-auditor');await openCase();assert.ok(await evaluate("document.getElementById('review').hidden"));
 await capture('10-compensacoes-auditor');
 await evaluate("document.getElementById('logout').click();true");await login('hml-reviewer');await openCase();
 assert.ok(await evaluate("!document.getElementById('review').hidden&&document.getElementById('evidence').textContent.includes('hml-browser-evidence')"));
 await evaluate("document.getElementById('confirmed').checked=true;document.getElementById('record').click();true");
 await until(()=>evaluate("document.querySelector('#decisions button')!==null"));
 assert.equal(store.read(rideId,ctx('reviewer')).status,'DISPUTED');
 await capture('11-compensacoes-decisao');
 await evaluate("window.confirm=()=>true;document.querySelector('#decisions button').click();true");
 await until(()=>evaluate("document.getElementById('summary').textContent.includes('Isento')&&document.getElementById('events').children.length===2"));
 assert.equal(store.read(rideId,ctx('reviewer')).status,'WAIVED');
 await rpc('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});await until(()=>evaluate('innerWidth===390'));assert.ok(await evaluate('document.documentElement.scrollWidth<=innerWidth'));
 await capture('12-compensacoes-mobile');await evaluate("document.getElementById('logout').click();true");assert.ok(await evaluate("document.getElementById('workspace').hidden&&document.getElementById('cases').children.length===0"));assert.equal(errors.length,0);
 console.log('PASS compensation browser: auditor read-only, reviewer records and applies persisted decision, mobile, logout.');
}finally{ws?.close();if(chrome){chrome.kill();if(chrome.exitCode===null)await Promise.race([once(chrome,'exit').catch(()=>{}),sleep(2000)]);}await server.close();store.close();rmSync(dir,{recursive:true,force:true,maxRetries:3});}
