// Real local Auth and PostgREST; fictional identities, no financial side effects.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {randomUUID,randomBytes} from 'node:crypto';
import {createDisposableMonthlyJourney} from '../monthly-journey-journal.mjs';
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('DISPOSABLE_RUNNER_REQUIRED');
const status=JSON.parse(readFileSync(process.argv[2],'utf8'));
const origin=new URL(status.API_URL);
assert.ok(['127.0.0.1','localhost'].includes(origin.hostname)&&origin.protocol==='http:'&&origin.port==='54321'&&origin.pathname==='/'&&!origin.username&&!origin.password&&!origin.search&&!origin.hash);
const anon=status.ANON_KEY,admin=status.SERVICE_ROLE_KEY;
assert.ok(typeof anon==='string'&&typeof admin==='string'&&anon!==admin&&anon.length>20&&admin.length>20);
async function call(path,{method='GET',key=anon,token=key,body}={}){
 const r=await fetch(origin.origin+path,{method,redirect:'error',signal:AbortSignal.timeout(10000),headers:{apikey:key,Authorization:'Bearer '+token,'Content-Type':'application/json',Prefer:'return=representation'},...(body===undefined?{}:{body:JSON.stringify(body)})});
 let data=null;try{data=await r.json();}catch{}
 return {status:r.status,data};
}
function ok(r,expected){assert.ok(expected.includes(r.status),'Unexpected HTTP status '+r.status);return r.data;}
async function user(){
 const email=randomUUID()+'@example.invalid',password=randomBytes(24).toString('hex');
 const created=ok(await call('/auth/v1/admin/users',{method:'POST',key:admin,body:{email,password,email_confirm:true,user_metadata:{role:'driver',driver_id:'untrusted'}}}),[200,201]);
 const auth=ok(await call('/auth/v1/token?grant_type=password',{method:'POST',body:{email,password}}),[200]);
 assert.ok(typeof created.id==='string'&&typeof auth.access_token==='string'&&auth.user.id===created.id,'Auth identity mismatch');
 const verified=ok(await call('/auth/v1/user',{token:auth.access_token}),[200]);
 assert.equal(verified.id,created.id);
 return {id:created.id,token:auth.access_token,profile:randomUUID(),driver:randomUUID()};
}
const table='pay_identity_memberships';
async function insert(t,body){ok(await call('/rest/v1/'+t,{method:'POST',key:admin,body}),[200,201]);}
async function rows(token,filter=''){const r=ok(await call('/rest/v1/'+table+'?select=driver_id,contractual_fee_cents'+filter,{token}),[200]);assert.ok(Array.isArray(r));return r;}
async function run(){
 const a=await user(),b=await user(),passenger=await user();
 await insert('pay_identity_profiles',[a,b,passenger].map(u=>({id:u.profile,auth_user_id:u.id})));
 await insert('pay_identity_drivers',[a,b].map(u=>({id:u.driver,user_id:u.profile})));
 const internalA='hml-private-evidence-a',internalB='hml-private-evidence-b';
 await insert(table,[{driver_id:a.driver,contractual_fee_cents:9990,internal_evidence_ref:internalA},{driver_id:b.driver,contractual_fee_cents:5990,internal_evidence_ref:internalB}]);
 assert.deepEqual(await rows(a.token),[{driver_id:a.driver,contractual_fee_cents:9990}]);
 assert.deepEqual(await rows(b.token),[{driver_id:b.driver,contractual_fee_cents:5990}]);
 assert.deepEqual(await rows(a.token,'&driver_id=eq.'+b.driver),[]);
 assert.deepEqual(await rows(passenger.token),[]);
 // Own-row access does not authorize access to internal columns, including filters.
 const privateQueries=['?select=*','?select=internal_evidence_ref','?select=driver_id&internal_evidence_ref=eq.'+internalA,'?select=driver_id&order=internal_evidence_ref.asc'];
 for(const query of privateQueries){
  const denied=await call('/rest/v1/'+table+query,{token:a.token});
  assert.equal(denied.status,403,'Restricted column query must fail');
  assert.equal(denied.data?.code,'42501','Expected database ACL denial');
  assert.ok(!JSON.stringify(denied.data).includes(internalA)&&!JSON.stringify(denied.data).includes(internalB));
 }
 const service=ok(await call('/rest/v1/'+table+'?select=internal_evidence_ref&driver_id=eq.'+a.driver,{key:admin}),[200]);
 assert.deepEqual(service,[{internal_evidence_ref:internalA}]);
 console.log('PAY118_OWN_ROW_INTERNAL_COLUMN_ACL_OK');
 // PAY156: fixed illustrative display records; never created from webhook or a provider response.
 const inbox='pay_identity_notice_examples';
 const exampleA={id:randomUUID(),driver_id:a.driver,kind:'renewal_confirmed_example',scenario_only:true};
 const exampleB={id:randomUUID(),driver_id:b.driver,kind:'renewal_pending_example',scenario_only:true};
 await insert(inbox,[exampleA,exampleB]);
 const inboxRows=async(token,filter='')=>ok(await call('/rest/v1/'+inbox+'?select=id,driver_id,kind,scenario_only'+filter,{token}),[200]);
 assert.deepEqual(await inboxRows(a.token),[exampleA]);
 assert.deepEqual(await inboxRows(b.token),[exampleB]);
 assert.deepEqual(await inboxRows(a.token,'&driver_id=eq.'+b.driver),[]);
 assert.deepEqual(await inboxRows(passenger.token),[]);
 assert.ok([401,403].includes((await call('/rest/v1/'+inbox)).status));
 assert.ok([401,403].includes((await call('/rest/v1/'+inbox,{token:'invalid-token'})).status));
 for(const [method,body] of [['POST',{...exampleA,id:randomUUID()}],['PATCH',{kind:'renewal_pending_example'}],['DELETE',undefined]]){
  assert.ok([401,403].includes((await call('/rest/v1/'+inbox+'?id=eq.'+exampleA.id,{method,token:a.token,body})).status),'Client inbox write was not denied');
 }
 assert.deepEqual(await inboxRows(a.token),[exampleA]);
 assert.deepEqual(await inboxRows(b.token),[exampleB]);
 assert.ok([401,403].includes((await call('/rest/v1/'+table)).status));
 assert.ok([401,403].includes((await call('/rest/v1/'+table,{token:'invalid-token'})).status));
 for(const [method,body] of [['POST',{driver_id:a.driver,contractual_fee_cents:4990}],['PATCH',{contractual_fee_cents:4990}],['DELETE',undefined]]){
  assert.ok([401,403].includes((await call('/rest/v1/'+table+'?driver_id=eq.'+a.driver,{method,token:a.token,body})).status),'Client write was not denied');
 }
 assert.deepEqual(await rows(a.token),[{driver_id:a.driver,contractual_fee_cents:9990}]);

 // PAY179: export only display fields from the actual disposable journey.
 // A fresh new-contract identity c avoids changing the historical legacy b.
 const c=await user();
 await insert('pay_identity_profiles',{id:c.profile,auth_user_id:c.id});
 await insert('pay_identity_drivers',{id:c.driver,user_id:c.profile});
 await insert(table,{driver_id:c.driver,contractual_fee_cents:9990,internal_evidence_ref:'hml-private-evidence-c'});
 const journey=createDisposableMonthlyJourney();
 const jt='pay_identity_journey_examples',nt='pay_identity_journey_notices';
 const projected=[];
 try{
  for(const [u,partnerId,asOf] of [[a,'hml-pay173-auth-a','2027-02-23T12:00:00.000Z'],[c,'hml-pay173-auth-c','2027-03-01T15:00:00.000Z']]){
   const renewal=journey.recordHypothesis({partnerId,period:'2027-01',dueDate:'2027-01-31',hypotheticalConfirmationAt:'2027-01-31T15:00:00.000Z',hypotheticalCreditAt:null,providerClockState:'unavailable_hypothetical'});
   const obs=journey.observe({partnerId,asOf,profile:'ready',stage:'waiting',pushCompatibility:'compatible_hypothetical',pushPermission:'allowed_hypothetical'});
   for(const v of [renewal,obs])for(const k of ['settled','bankAuthenticated','renewalApplied','accessGranted','enforcementEnabled','delivered','networkAllowed'])assert.equal(v[k],false);
   journey.reopen();
   const state={driver_id:u.driver,hypothetical_paid_through:renewal.proposedPaidThrough,hypothetical_as_of:asOf,hypothetical_state:obs.validity.hypotheticalEligible?'valid_example':'expired_example',scenario_only:true};
   const notices=journey.inbox(partnerId).map(n=>({id:randomUUID(),driver_id:u.driver,kind:n.kind,observed_at:n.observed_at,scenario_only:true}));
   assert.equal(notices.length,2);
   projected.push({state,notices});
   await insert(jt,state);await insert(nt,notices);
  }
 }finally{journey.close();}
 const js=async(token,filter='')=>ok(await call('/rest/v1/'+jt+'?select=*'+filter,{token}),[200]);
 const ns=async(token,filter='')=>ok(await call('/rest/v1/'+nt+'?select=*&order=observed_at.asc'+filter,{token}),[200]);
 const normState=x=>({...x,hypothetical_paid_through:new Date(x.hypothetical_paid_through).toISOString(),hypothetical_as_of:new Date(x.hypothetical_as_of).toISOString()});
 const normNotice=x=>({...x,observed_at:new Date(x.observed_at).toISOString()});
 for(const [i,u,other] of [[0,a,c],[1,c,a]]){
  assert.deepEqual((await js(u.token)).map(normState),[projected[i].state]);
  assert.deepEqual((await ns(u.token)).map(normNotice),projected[i].notices);
  assert.deepEqual(await js(u.token,'&driver_id=eq.'+other.driver),[]);
  assert.deepEqual(await ns(u.token,'&driver_id=eq.'+other.driver),[]);
 }
 assert.equal(projected[0].state.hypothetical_state,'valid_example');
 assert.equal(projected[1].state.hypothetical_state,'expired_example');
 assert.equal(projected[0].notices[1].kind,'five_days_before');
 assert.equal(projected[1].notices[1].kind,'after_expiry');
 for(const u of [b,passenger]){
  assert.deepEqual(await js(u.token),[]);assert.deepEqual(await ns(u.token),[]);
 }
 for(const t of [jt,nt]){
  for(const token of [anon,'invalid-token'])assert.ok([401,403].includes((await call('/rest/v1/'+t,{token})).status));
  for(const [method,body] of [['POST',t===jt?projected[0].state:{...projected[0].notices[0],id:randomUUID()}],['PATCH',{scenario_only:false}],['DELETE',undefined]]){
   assert.ok([401,403].includes((await call('/rest/v1/'+t+'?driver_id=eq.'+a.driver,{method,token:a.token,body})).status));
  }
 }
 assert.deepEqual((await js(a.token)).map(normState),[projected[0].state]);
 assert.deepEqual((await ns(a.token)).map(normNotice),projected[0].notices);
 ok(await call('/rest/v1/pay_identity_profiles?id=eq.'+a.profile,{method:'PATCH',key:admin,body:{active:false}}),[200,204]);
 assert.deepEqual(await rows(a.token),[]);
 assert.deepEqual(await rows(b.token),[{driver_id:b.driver,contractual_fee_cents:5990}]);
 assert.deepEqual(await inboxRows(a.token),[]);
 assert.deepEqual(await inboxRows(b.token),[exampleB]);
 assert.deepEqual(await js(a.token),[]);assert.deepEqual(await ns(a.token),[]);
 assert.deepEqual((await js(c.token)).map(normState),[projected[1].state]);
 assert.deepEqual((await ns(c.token)).map(normNotice),projected[1].notices);
 console.log('PAY179_JOURNEY_PROJECTION_OWN_AUTH_OK');
 console.log('PAY156_PRIVATE_EXAMPLE_INBOX_OK');
 console.log('PAY115_AUTH_AND_OWN_DRIVER_RLS_OK');
}
run().catch(()=>{console.error('PAY115_IDENTITY_PROOF_FAILED');process.exitCode=1;});
