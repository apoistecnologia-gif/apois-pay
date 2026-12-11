// Transient socket activation proof. Not the production launcher.
import assert from 'node:assert/strict';
import {readFileSync,accessSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {systemdSocketFd,createProductionSignalServer} from '../src/mercadopago-production-signal-server.mjs';
import {createProductionSignalIngress} from '../src/mercadopago-production-signal-ingress.mjs';
import {openProductionSignalStore} from '../src/mercadopago-production-signal-store.mjs';
import {fixture,stateDir} from './pay192-fixture.mjs';
assert.notEqual(process.getuid(),0);
const fd=systemdSocketFd();
const interfaces=readFileSync('/proc/self/net/dev','utf8').split('\n').slice(2).filter(x=>x.includes(':')).map(x=>x.split(':')[0].trim());
assert.deepEqual(interfaces,['lo']);
for(const p of ['/opt/apois-pay','/etc/apois-pay','/var/lib/apois-pay','/opt/apois-pay-pilot','/etc/apois-pay-pilot','/var/lib/apois-pay-pilot'])assert.throws(()=>accessSync(p,4));
await new Promise((resolve,reject)=>{
 const probe=createServer();
 probe.once('error',e=>['EACCES','EPERM','EAFNOSUPPORT','EPROTONOSUPPORT'].includes(e.code)?resolve():reject(Error('TCP denial not proven')));
 probe.listen({host:'127.0.0.1',port:0},()=>probe.close(()=>reject(Error('Unexpected TCP listener'))));
});
const store=openProductionSignalStore({databasePath:stateDir+'/signals.sqlite',maxResources:1,maxDeliveries:16});
assert.deepEqual(store.counts(),{resources:0,deliveries:0});
const ingress=createProductionSignalIngress({store,config:fixture});
const server=createProductionSignalServer({handler:async(req,res)=>{
 try{
  await ingress(req,res);
  const counts=store.counts();
  if(res.statusCode===200){
   assert.deepEqual(counts,{resources:1,deliveries:1});
   writeFileSync(stateDir+'/verified-counts','1,1\n',{mode:0o600});
  }
 }catch{process.stderr.write('PAY192_PROOF_HANDLER_BLOCKED\n');process.exit(1);}
}});
server.on('error',()=>process.exit(1));
server.listen({fd});
process.once('SIGTERM',()=>server.close(()=>{store.close();}));
