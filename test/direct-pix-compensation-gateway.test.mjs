import test from 'node:test';import assert from 'node:assert/strict';import {generateKeyPairSync,sign} from 'node:crypto';
import {openCompensationLab} from '../lab/direct-pix-compensation.mjs';import {openPgCompensationLab} from '../lab/direct-pix-compensation-pg.mjs';import {makeCompensationGateway} from '../lab/direct-pix-compensation-gateway.mjs';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});const pem=publicKey.export({type:'spki',format:'pem'});const now=240000;
const token=(sub,extra={})=>{const enc=o=>Buffer.from(JSON.stringify(o)).toString('base64url');const h=enc({alg:'RS256',typ:'JWT'}),b=enc({iss:'urn:apois:hml:compensation',aud:'apois-hml-compensation',role:'authenticated',mode:'simulation_only',sub,iat:239,exp:300,...extra});return h+'.'+b+'.'+sign('RSA-SHA256',Buffer.from(h+'.'+b),privateKey).toString('base64url');};
const ctx={mode:'simulation_only',role:'system',actorId:'hml-system',now};
async function scenario(store,tag){
 const ride='hml-gateway-'+tag,passenger='hml-p-'+tag,driver='hml-d-'+tag;
 const snapshot={rideId:ride,passengerId:passenger,driverId:driver,fareCents:2000,reason:'PASSENGER_CANCEL',phase:'APPROACHING',paymentStatus:'UNPAID_CONFIRMED',acceptedAt:0,cancelledAt:now,policyVersion:'hml-v1',policyDisclosed:true,key:'driver@example.invalid',keyVersion:'hml-key',keyOwnerId:driver,keyVerified:true,evidence:{evidenceId:'hml-evidence',rideId:ride,driverId:driver,verified:true,routeConsistent:true,noDriverFault:true,distanceM:2400,travelMs:240000,observedAt:now}};
 await store.issue(snapshot,ctx);
 const gateway=makeCompensationGateway({mode:'simulation_only',store,publicKey:pem,clock:()=>now,actors:{[passenger]:'passenger',[driver]:'driver','hml-other':'passenger','hml-reviewer':'reviewer'},loadDecision:async x=>x.decisionId==='hml-uphold'?{...x,type:'REVIEW_UPHOLD',evidenceReviewed:true,paymentUncertain:false}:x.decisionId==='hml-waive'?{...x,type:'REVIEW_WAIVE',evidenceReviewed:true}:null});
 try{
  const origin=await gateway.start(),base='/hml/compensations/'+ride;
  const req=async(path,sub,e,override={})=>{const res=await fetch(origin+path,{method:e?'POST':'GET',headers:{...(sub?{Authorization:'Bearer '+token(sub,override)}:{}),...(e?{'Content-Type':'application/json'}:{})},...(e?{body:JSON.stringify(e)}:{})});return {status:res.status,data:await res.json()};};
  assert.equal((await req(base,null)).status,401);assert.equal((await req(base,passenger,null,{aud:'other'})).status,401);assert.equal((await req(base,passenger,null,{exp:240})).status,401);assert.equal((await req(base,'hml-system')).status,401);assert.equal((await req(base,'hml-other')).status,409);
  assert.equal((await req(base+'?x=1',passenger)).status,404);assert.equal((await req(base+'/pix',driver)).status,404);assert.equal((await req('/hml/reviews',passenger)).status,404);
  assert.equal((await req(base,passenger)).data.key,undefined);assert.equal((await req(base+'/pix',passenger)).data.payable,false);
  const event=(type,extra={})=>({eventId:'hml-'+tag+'-'+type.toLowerCase().replaceAll('_','-'),type,...extra});
  assert.equal((await req(base+'/events',passenger,event('DISPUTE',{evidenceReviewed:true}))).status,409);
  assert.equal((await req(base+'/events',passenger,event('DISPUTE'))).data.status,'DISPUTED');
  assert.equal((await req('/hml/admission',passenger)).data.allowed,true);
  assert.equal((await req('/hml/reviews','hml-reviewer')).data.some(x=>x.rideId===ride&&x.key===undefined),true);
  assert.equal((await req(base+'/events','hml-reviewer',event('REVIEW_UPHOLD',{decisionId:'hml-no'}))).status,409);
  assert.equal((await req(base+'/events','hml-reviewer',event('REVIEW_UPHOLD',{decisionId:'hml-uphold'}))).data.status,'PENDING');
  assert.equal((await req('/hml/admission',passenger)).data.allowed,false);
  assert.equal((await req(base+'/events',passenger,event('REPORT_PAYMENT',{amountCents:320}))).data.status,'PAYMENT_REPORTED');
  assert.equal((await req(base+'/pix',passenger)).status,409);
  const dispute2={eventId:'hml-'+tag+'-dispute2',type:'DISPUTE'};assert.equal((await req(base+'/events',passenger,dispute2)).data.status,'DISPUTED');
  assert.equal((await req(base+'/events','hml-reviewer',{...event('REVIEW_UPHOLD',{decisionId:'hml-uphold'}),eventId:'hml-'+tag+'-uphold2'})).status,409);
  assert.equal((await req(base+'/events','hml-reviewer',event('REVIEW_WAIVE',{decisionId:'hml-waive'}))).data.status,'WAIVED');
 }finally{await gateway.close();}
}
test('loopback gateway SQLite: auth, actor isolation, strict payload, review, no duplicate payment',async()=>{const store=openCompensationLab({mode:'simulation_only'});try{await scenario(store,'sqlite');}finally{store.close();}});
test('loopback gateway PostgreSQL: same contract',{skip:process.env.APOIS_PAY_PG_TEST!=='1'},async()=>{const store=openPgCompensationLab({mode:'simulation_only',password:process.env.APOIS_PAY_HML_APP_PASSWORD});try{await scenario(store,'pg');}finally{await store.close();}});
