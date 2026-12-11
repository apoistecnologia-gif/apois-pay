import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {systemdSocketFd,readProductionSignalConfig,createProductionSignalServer} from '../src/mercadopago-production-signal-server.mjs';
test('PAY190 service refuses to start without one systemd socket FD',()=>{
 assert.equal(systemdSocketFd({LISTEN_PID:'123',LISTEN_FDS:'1',LISTEN_FDNAMES:'ingress'},123),3);
 for(const env of [{},{LISTEN_PID:'123',LISTEN_FDS:'2'},{LISTEN_PID:'124',LISTEN_FDS:'1'},{LISTEN_PID:'123',LISTEN_FDS:'1',LISTEN_FDNAMES:'other'}])
  assert.throws(()=>systemdSocketFd(env,123));
});
test('PAY190 production config requires private files and explicit production enablement',()=>{
 const d=mkdtempSync(join(tmpdir(),'apois-pay190-config-')),c=join(d,'config.json'),s=join(d,'secret');
 try{
  writeFileSync(c,JSON.stringify({applicationId:'19001',confirmProductionWebhook:true,enabled:true,environment:'production',sellerId:'19002'}),{mode:0o600});
  writeFileSync(s,'synthetic-pay190-production-webhook-secret-123',{mode:0o600});
  assert.equal(readProductionSignalConfig({configPath:c,secretPath:s,uid:process.getuid(),gid:process.getgid()}).secret,'synthetic-pay190-production-webhook-secret-123');
  writeFileSync(c,JSON.stringify({applicationId:'19001',confirmProductionWebhook:false,enabled:true,environment:'production',sellerId:'19002'}));
  assert.throws(()=>readProductionSignalConfig({configPath:c,secretPath:s,uid:process.getuid(),gid:process.getgid()}));
 }finally{rmSync(d,{recursive:true,force:true});}
});
test('PAY190 server factory creates an HTTP server but does not listen by itself',()=>{
 const server=createProductionSignalServer({handler:(_req,res)=>res.end('ok')});
 assert.equal(server.listening,false);
});
