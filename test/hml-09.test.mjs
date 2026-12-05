import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../src/store.mjs';
import {makeServer} from '../src/server.mjs';
import {totpAt} from '../src/admin-security.mjs';
import {operatorSessions} from '../src/operator-security.mjs';
import {withActor} from '../src/audit-context.mjs';
const admin={id:'hml-op-admin',role:'admin',token:'test-admin-'+ 'a'.repeat(40),totpHex:'11'.repeat(20)};
const auditor={id:'hml-op-auditor',role:'auditor',token:'test-auditor-'+ 'b'.repeat(40),totpHex:'22'.repeat(20)};
const legacy='test-legacy-'+ 'c'.repeat(40);
const code=u=>totpAt(u.totpHex,Math.floor(Date.now()/30000));
test('operadores: credenciais distintas, papéis, TOTP obrigatório e replay persistente após reinício',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'apois-operator-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const file=join(dir,'hml.sqlite');let s=openStore(file);
 const clock=()=>1700000000000;
 const make=()=>operatorSessions([admin,auditor],{clock,consumeStep:(id,step)=>withActor(id,()=>s.consumeOperatorStep(id,step))});
 const otp=totpAt(admin.totpHex,Math.floor(clock()/30000));
 const a=make();assert.equal((await a.issue('Bearer '+admin.token,'bad')).denied,true);
 const result=await a.issue('Bearer '+admin.token,otp);assert.equal(result.operator.id,admin.id);
 assert.equal(a.valid('Bearer '+result.token).role,'admin');assert.equal((await a.issue('Bearer '+admin.token,otp)).denied,true);
 s.close();s=openStore(file);try{const b=make();assert.equal(b.valid('Bearer '+result.token),null);assert.equal((await b.issue('Bearer '+admin.token,otp)).denied,true);assert.equal(s.listAudit().find(x=>x.action==='operator.login').actor,admin.id);}finally{s.close();}
});
test('configuração rejeita token compartilhado e TOTP duplicado',()=>{
 const consumeStep=()=>true;
 assert.throws(()=>operatorSessions([admin,{...auditor,token:admin.token}],{consumeStep}));
 assert.throws(()=>operatorSessions([admin,{...auditor,totpHex:admin.totpHex}],{consumeStep}));
 assert.throws(()=>operatorSessions([admin],{consumeStep,reservedSecrets:[admin.token]}));
 assert.throws(()=>operatorSessions([auditor],{consumeStep}));
});
test('API individual bloqueia legado, auditor não escreve e auditoria atribui operador',async t=>{
 const s=openStore(':memory:');const server=makeServer({store:s,tokens:{admin:legacy},operators:[admin,auditor],loginLimit:10});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(resolve=>server.close(resolve));s.close();});
 const root='http://127.0.0.1:'+server.address().port;
 const req=(path,token,method='GET',data)=>fetch(root+path,{method,headers:{Authorization:'Bearer '+token,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
 assert.equal((await req('/v1/admin/whoami',legacy)).status,401);
 assert.equal((await req('/v1/admin/whoami',admin.token)).status,401);
 const login=await req('/v1/admin/session',admin.token,'POST',{code:code(admin)});assert.equal(login.status,200);const a=(await login.json()).token;
 const login2=await req('/v1/admin/session',auditor.token,'POST',{code:code(auditor)});assert.equal(login2.status,200);const b=(await login2.json()).token;
 assert.equal((await req('/v1/admin/whoami',a)).status,200);
 assert.equal((await (await req('/v1/admin/whoami',b)).json()).operatorId,auditor.id);
 const recipient={id:'hml-individual-driver',role:'driver'};
 assert.equal((await req('/v1/recipients',b,'POST',recipient)).status,403);
 assert.equal((await req('/v1/recipients',a,'POST',recipient)).status,200);
 assert.equal((await req('/v1/recipient-finance',a,'POST',{recipientId:recipient.id,version:1,status:'pending',reason:'initial_review'})).status,201);
 const records=(await (await req('/v1/audit',b)).json()).items;
 assert.equal(records.find(x=>x.action==='recipient.registered').actor,admin.id);assert.equal(records.find(x=>x.action==='recipient.finance_pending').actor,admin.id);
 assert.equal(records.filter(x=>x.action==='operator.login').length,2);
 assert.equal((await req('/v1/admin/session',a,'DELETE')).status,200);
 assert.equal((await req('/v1/admin/whoami',a)).status,401);
 assert.equal(s.listAudit().find(x=>x.action==='operator.logout').actor,admin.id);
});
test('MFA individual: concorrência consome passo uma única vez e limita tentativas',async()=>{
 const s=openStore(':memory:');try{
  const clock=()=>1700000000000,otp=totpAt(admin.totpHex,Math.floor(clock()/30000));
  const a=operatorSessions([admin],{clock,loginLimit:3,consumeStep:(id,step)=>s.consumeOperatorStep(id,step)});
  const outcomes=await Promise.all([a.issue('Bearer '+admin.token,otp),a.issue('Bearer '+admin.token,otp)]);
  assert.equal(outcomes.filter(x=>x.token).length,1);
  await a.issue('Bearer '+admin.token,'000000');
  assert.ok((await a.issue('Bearer '+admin.token,otp)).retry>0);
 }finally{s.close();}
});

test('C6 tarifas documentais: RBAC, ausência de efeitos financeiros e validação estrita',async t=>{
 const s=openStore(':memory:'),rides='test-rides-'+'r'.repeat(40);const server=makeServer({store:s,tokens:{rides},operators:[admin,auditor],strict:true,loginLimit:10});
 server.listen(0,'127.0.0.1');await once(server,'listening');t.after(async()=>{await new Promise(resolve=>server.close(resolve));s.close();});
 const root='http://127.0.0.1:'+server.address().port,base='/v1/providers/c6bank/';
 const req=(path,token,method='GET',data)=>fetch(root+path,{method,headers:{Authorization:'Bearer '+token,...(data?{'Content-Type':'application/json'}:{})},...(data?{body:JSON.stringify(data)}:{})});
 const login=await req('/v1/admin/session',auditor.token,'POST',{code:code(auditor)});assert.equal(login.status,200);const session=(await login.json()).token;
 assert.equal((await req(base+'fees-example',rides)).status,403);
 assert.equal((await req(base+'fees-example',auditor.token)).status,401);
 const example=await (await req(base+'fees-example',session)).json();
 assert.equal(example.monetaryUnit,'unconfirmed');assert.equal(example.bankAuthenticated,false);assert.equal(example.commercialQuote,false);assert.equal(example.rows.length,2);assert.equal(example.pix.feePercentage,'0');
 const scenario={row:0,feePercentage:'5',feeAmount:'50'};
 const result=await req(base+'fees-compare',session,'POST',scenario);assert.equal(result.status,200);const data=await result.json();assert.equal(data.feePercentageOrder,-1);assert.equal(data.feeAmountOrder,-1);assert.equal(data.contracted,false);
 for(const invalid of [{...scenario,row:'0'},{...scenario,row:2},{...scenario,feeAmount:'-1'},{...scenario,feePercentage:'101'},{...scenario,provider:'live'},{...scenario,feeAmount:'1e3'}])assert.equal((await req(base+'fees-compare',session,'POST',invalid)).status,400);
 assert.equal((await req(base+'fees-compare',rides,'POST',scenario)).status,403);
 assert.equal((await req(base+'test-local',session,'POST',{code:'AT_01',attemptId:'hml-audit-denied'})).status,403);
 assert.equal((await req(base+'subscriptions',session,'POST',{reference:'hml-denied'})).status,403);
 assert.equal(s.listC6Attempts().length,0);assert.equal(s.listC6Subscriptions().length,0);assert.equal(s.overview().length,0);
 assert.equal((await req('/v1/admin/session',session,'DELETE')).status,200);assert.equal((await req(base+'fees-example',session)).status,401);
});
