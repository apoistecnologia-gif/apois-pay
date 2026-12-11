import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {request} from 'node:http';
import {systemdSocketFd,readProductionSignalConfig,createProductionSignalServer} from '../src/mercadopago-production-signal-server.mjs';
test('PAY190 service refuses to start without one named systemd socket FD',()=>{
 assert.equal(systemdSocketFd({LISTEN_PID:'123',LISTEN_FDS:'1',LISTEN_FDNAMES:'ingress'},123),3);
 assert.throws(()=>systemdSocketFd({LISTEN_PID:'123',LISTEN_FDS:'1'},123));
 for(const env of [{},{LISTEN_PID:'123',LISTEN_FDS:'2'},{LISTEN_PID:'124',LISTEN_FDS:'1'},{LISTEN_PID:'123',LISTEN_FDS:'1',LISTEN_FDNAMES:'other'}])
  assert.throws(()=>systemdSocketFd(env,123));
});
test('PAY190 production config requires private files and explicit production enablement',()=>{
 const d=mkdtempSync(join(tmpdir(),'apois-pay190-config-')),c=join(d,'config.json'),s=join(d,'secret');
 try{
  writeFileSync(c,JSON.stringify({applicationId:'19001',confirmProductionWebhook:true,enabled:true,environment:'production',sellerId:'19002',orderId:'ORDFIXTUREPAY190'}),{mode:0o600});
  writeFileSync(s,'synthetic-pay190-production-webhook-secret-123',{mode:0o600});
  assert.equal(readProductionSignalConfig({configPath:c,secretPath:s,uid:process.getuid(),gid:process.getgid()}).secret,'synthetic-pay190-production-webhook-secret-123');
  writeFileSync(c,JSON.stringify({applicationId:'19001',confirmProductionWebhook:false,enabled:true,environment:'production',sellerId:'19002',orderId:'ORDFIXTUREPAY190'}));
  assert.throws(()=>readProductionSignalConfig({configPath:c,secretPath:s,uid:process.getuid(),gid:process.getgid()}));
 }finally{rmSync(d,{recursive:true,force:true});}
});
test('PAY190 HTTP server can listen on a Unix socket and never opens a TCP port',async()=>{
 const d=mkdtempSync(join(tmpdir(),'apois-pay190-socket-')),socketPath=join(d,'ingress.sock');
 const server=createProductionSignalServer({handler:(req,res)=>{res.writeHead(200,{'content-type':'application/json'});res.end('{"ok":true}');}});
 try{
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(socketPath,resolve);});
  assert.equal(typeof server.address(),'string');
  const result=await new Promise((resolve,reject)=>{
   const req=request({socketPath,path:'/probe',method:'POST'},res=>{
    const chunks=[];res.on('data',x=>chunks.push(x));res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(chunks).toString()}));
   });
   req.on('error',reject);req.end('{}');
  });
  assert.deepEqual(result,{status:200,body:'{"ok":true}'});
 }finally{await new Promise(resolve=>server.close(resolve));rmSync(d,{recursive:true,force:true});}
});
test('PAY190 systemd and Nginx examples preserve the AF_UNIX-only boundary',()=>{
 const service=readFileSync(new URL('../deploy/systemd/apois-pay-events.service.example',import.meta.url),'utf8');
 const socket=readFileSync(new URL('../deploy/systemd/apois-pay-events.socket.example',import.meta.url),'utf8');
 const nginx=readFileSync(new URL('../deploy/nginx/apois-pay-events-production.conf.example',import.meta.url),'utf8');
 for(const value of ['PrivateNetwork=yes','RestrictAddressFamilies=AF_UNIX','MemoryMax=192M','CPUQuota=15%','TasksMax=16','ReadWritePaths=/var/lib/apois-pay-events','Restart=no','IPAddressDeny=any','InaccessiblePaths=/opt/apois-pay /etc/apois-pay /var/lib/apois-pay /opt/apois-pay-pilot /etc/apois-pay-pilot /var/lib/apois-pay-pilot'])assert.ok(service.includes(value));
 assert.ok(!service.includes('ListenStream='));
 for(const value of ['ListenStream=/run/apois-pay-events/ingress.sock','SocketGroup=www-data','SocketMode=0660','FileDescriptorName=ingress'])assert.ok(socket.includes(value));
 assert.ok(!socket.includes('0.0.0.0:'));
 assert.ok(nginx.includes('location = /webhooks/mercadopago/orders/production'));
 assert.ok(nginx.includes('proxy_pass http://apois_pay_events_backend;'));
 assert.ok(nginx.includes('access_log off;'));
});
