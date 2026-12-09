import test from 'node:test';
import assert from 'node:assert/strict';
import {preflight,sanitizeAt01Response,runAt01} from '../src/c6/sandbox-at01.mjs';
import {createC6MtlsTransport} from '../src/c6/transport.mjs';
import {approvedAt01} from '../src/c6/sandbox-policy.mjs';
import {fixturePath,fixtureBody} from '../src/c6/sandbox-pix-policy.mjs';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
test('preflight sem credenciais nunca faz rede',async()=>{
 const x=preflight({});assert.equal(x.missing.length,4);assert.equal(x.networkAttempted,false);assert.equal(x.endpointApproved,true);
 const y=await runAt01({C6_SANDBOX_CLIENT_ID:'id',C6_SANDBOX_CLIENT_SECRET:'secret'});assert.equal(y.status,'blocked');assert.equal(y.networkAttempted,false);
});
test('par PEM válido, inválido, e segredo nunca exportado',()=>{
 const d=mkdtempSync(join(tmpdir(),'c6-test-'));
 try{
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',join(d,'key.pem'),'-out',join(d,'cert.pem'),'-days','1','-subj','/CN=synthetic-ci'],{stdio:'ignore'});
 const env={C6_SANDBOX_CLIENT_ID:'dummy-id',C6_SANDBOX_CLIENT_SECRET:'dummy-secret',C6_SANDBOX_CERT_PEM:readFileSync(join(d,'cert.pem'),'utf8'),C6_SANDBOX_KEY_PEM:readFileSync(join(d,'key.pem'),'utf8')};
 const x=preflight(env);assert.equal(x.certificatePair,'valid_pair');assert.equal(x.oauthConfigured,true);assert.equal(x.ready,true);assert.ok(!JSON.stringify(x).includes('dummy-secret'));assert.ok(!JSON.stringify(x).includes('PRIVATE KEY'));
 assert.equal(preflight({...env,C6_SANDBOX_KEY_PEM:'bad'}).certificatePair,'invalid_pair');
 const t=createC6MtlsTransport({enabled:true,environment:'sandbox',origin:approvedAt01.origin,certPem:env.C6_SANDBOX_CERT_PEM,keyPem:env.C6_SANDBOX_KEY_PEM});
 try{for(const req of [{method:'GET',path:approvedAt01.path},{method:'POST',path:'/v1/pix'},{method:'POST',path:approvedAt01.path+'?x=1'},{method:'POST',path:approvedAt01.path,headers:{Host:'other.invalid'}},{method:'POST',path:approvedAt01.path,headers:{'Content-Type':'application/x-www-form-urlencoded'},body:'grant_type=other'}])assert.throws(()=>t.request(req));}finally{t.close();}
 const pixKey='synthetic@example.invalid';const retired=createC6MtlsTransport({enabled:true,environment:'sandbox',origin:approvedAt01.origin,certPem:env.C6_SANDBOX_CERT_PEM,keyPem:env.C6_SANDBOX_KEY_PEM,pixFixtureKey:pixKey,pixVerifyOnly:false});try{assert.throws(()=>retired.request({method:'PUT',path:fixturePath,headers:{Authorization:'Bearer synthetic','Content-Type':'application/json'},body:fixtureBody(pixKey)}),/Somente rotas/);}finally{retired.close();}
 assert.throws(()=>createC6MtlsTransport({enabled:true,environment:'production',origin:'https://baas-api.c6bank.info'}));
 assert.throws(()=>createC6MtlsTransport({enabled:true,environment:'sandbox',origin:'https://example.invalid'}));
 }finally{rmSync(d,{recursive:true,force:true});}
});
test('AT_01 normaliza somente campos seguros; sem token, erros arbitrários ou scopes desconhecidos',()=>{
 const data={access_token:'secret-token',expires_in:300,token_type:'Bearer',scope:'pix.read checkout.write private-credential',arbitrary:'secret-other'};
 const r=sanitizeAt01Response(200,Buffer.from(JSON.stringify(data)));assert.equal(r.bankAuthenticated,true);assert.deepEqual(r.responseBody.scope,['checkout.write','pix.read']);assert.equal(r.responseBody.unknownScopeCount,1);assert.equal(r.expectedExpiryMatches,true);
 assert.ok(!JSON.stringify(r).includes('secret-token'));assert.ok(!JSON.stringify(r).includes('private-credential'));assert.ok(!JSON.stringify(r).includes('secret-other'));
 assert.equal(sanitizeAt01Response(200,Buffer.from(JSON.stringify({...data,expires_in:600}))).expectedExpiryMatches,true);
 assert.equal(sanitizeAt01Response(401,Buffer.from(JSON.stringify(data))).bankAuthenticated,false);
 assert.equal(sanitizeAt01Response(200,Buffer.from('not json')).bankAuthenticated,false);
 assert.equal(sanitizeAt01Response(200,Buffer.from(JSON.stringify({...data,scopes:['pix.read']}))).bankAuthenticated,false);
});

test('sandbox workflow requires a private repository at event time before requesting the environment',()=>{
 const workflow=readFileSync(new URL('../.github/workflows/c6-sandbox.yml',import.meta.url),'utf8');
 assert.match(workflow,/^\s{4}if: github\.event\.repository\.private == true && github\.ref == 'refs\/heads\/dev\/pay-core-v0\.2'$/m);
 assert.ok(workflow.indexOf('github.event.repository.private')<workflow.indexOf('environment: c6-sandbox'));
 assert.match(workflow,/paths: \['\.github\/c6-sandbox\.request'\]/);
});
