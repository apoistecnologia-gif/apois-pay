// systemd socket-activated production signal receiver. Never opens TCP.
// Mercado Pago webhook signatures are application-scoped; do not assume a separate TEST/PROD key.
import {createServer} from 'node:http';
import {readFileSync,lstatSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {openProductionSignalStore} from './mercadopago-production-signal-store.mjs';
import {createProductionSignalIngress} from './mercadopago-production-signal-ingress.mjs';
function privateCredential(path,{uid,gid}){
 const st=lstatSync(path);
 if(!st.isFile()||st.isSymbolicLink()||st.uid!==uid||st.gid!==gid||(st.mode&0o037)!==0)throw Error('Credencial privada inválida');
 return readFileSync(path);
}
export function readProductionSignalConfig({configPath='/etc/apois-pay-events/production-config.json',secretPath='/etc/apois-pay-events/application-webhook-secret',uid=0,gid=process.getgid()}={}){
 const raw=privateCredential(configPath,{uid,gid}),secretRaw=privateCredential(secretPath,{uid,gid});
 let config;try{config=JSON.parse(raw.toString('utf8'));}catch{throw Error('Configuração privada inválida');}
 if(!config||typeof config!=='object'||Array.isArray(config)||Object.keys(config).sort().join(',')!=='applicationId,confirmProductionWebhook,enabled,environment,sellerId'||
  config.environment!=='production'||config.enabled!==true||config.confirmProductionWebhook!==true||
  typeof config.applicationId!=='string'||!/^[1-9][0-9]{0,19}$/.test(config.applicationId)||
  typeof config.sellerId!=='string'||!/^[1-9][0-9]{0,19}$/.test(config.sellerId))throw Error('Escopo de produção inválido');
 let secret=secretRaw.toString('utf8');if(secret.endsWith('\n'))secret=secret.slice(0,-1);
 if(!/^[\x21-\x7e]{32,512}$/.test(secret))throw Error('Segredo de webhook inválido');
 return Object.freeze({...config,secret});
}
export function systemdSocketFd(env=process.env,pid=process.pid){
 if(env.LISTEN_PID!==String(pid)||env.LISTEN_FDS!=='1'||(env.LISTEN_FDNAMES!==undefined&&env.LISTEN_FDNAMES!=='ingress'))throw Error('Ativação por socket systemd obrigatória');
 return 3;
}
export function createProductionSignalServer({handler}={}){
 if(typeof handler!=='function')throw Error('Handler obrigatório');
 return createServer(handler);
}
export function startProductionSignalServer({env=process.env,pid=process.pid}={}){
 const config=readProductionSignalConfig({configPath:env.APOIS_PAY_EVENTS_CONFIG||'/etc/apois-pay-events/production-config.json',secretPath:env.APOIS_PAY_EVENTS_SECRET||'/etc/apois-pay-events/application-webhook-secret'});
 const store=openProductionSignalStore({databasePath:'/var/lib/apois-pay-events/signals.sqlite'});
 const handler=createProductionSignalIngress({store,config});
 const server=createProductionSignalServer({handler});
 try{server.listen({fd:systemdSocketFd(env,pid)});}catch(e){store.close();throw e;}
 const stop=()=>server.close(()=>{store.close();});
 process.once('SIGTERM',stop);process.once('SIGINT',stop);
 server.on('error',()=>{process.exitCode=1;});
 return server;
}
const main=process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href;
if(main){try{startProductionSignalServer();}catch{process.stderr.write('PAY_EVENTS_START_BLOCKED\n');process.exitCode=1;}}
