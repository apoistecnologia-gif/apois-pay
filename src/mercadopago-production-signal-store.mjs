// Durable production webhook signal quarantine only.
// No provider transport, worker, settlement, renewal or entitlement transition.
import {DatabaseSync} from 'node:sqlite';
import {chmodSync,closeSync,lstatSync,openSync,constants as fsConstants} from 'node:fs';
import {dirname,resolve} from 'node:path';
const keyPattern=/^[a-f0-9]{64}$/;
const orderPattern=/^ORD[A-Za-z0-9_-]{1,77}$/;
const base=(assessment,more={})=>({mode:'production_signal_quarantine',assessment,notificationStored:false,duplicate:false,lookupPending:false,workerEnabled:false,bankAuthenticated:false,environmentVerified:false,settled:false,accessGranted:false,renewalApplied:false,productionEnabled:false,...more});
function safeDirectory(path){
 const st=lstatSync(path);
 if(!st.isDirectory()||st.isSymbolicLink()||st.uid!==process.getuid()||(st.mode&0o077)!==0)throw Error('Diretório privado inválido');
}
function ensurePrivateFile(path){
 let existed=true,st;
 try{st=lstatSync(path);}catch(e){if(e.code!=='ENOENT')throw e;existed=false;}
 if(existed&&(!st.isFile()||st.isSymbolicLink()||st.uid!==process.getuid()||(st.mode&0o077)!==0))throw Error('Arquivo de estado privado inválido');
 if(!existed){
  const fd=openSync(path,fsConstants.O_CREAT|fsConstants.O_EXCL|fsConstants.O_RDWR|fsConstants.O_NOFOLLOW,0o600);
  closeSync(fd);
 }
 chmodSync(path,0o600);
}
export function openProductionSignalStore({databasePath,maxResources=10000,maxDeliveries=50000}={}){
 if(typeof databasePath!=='string'||!databasePath||!databasePath.startsWith('/')||
  !Number.isSafeInteger(maxResources)||maxResources<1||maxResources>100000||
  !Number.isSafeInteger(maxDeliveries)||maxDeliveries<1||maxDeliveries>500000)throw Error('Parâmetros de armazenamento inválidos');
 const path=resolve(databasePath);safeDirectory(dirname(path));ensurePrivateFile(path);
 const db=new DatabaseSync(path);
 try{
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA temp_store=MEMORY;');
  const version=Number(db.prepare('PRAGMA user_version').get().user_version);
  if(version===0){
   db.exec([
    'BEGIN IMMEDIATE;',
    'CREATE TABLE signals(resource_key TEXT PRIMARY KEY CHECK(length(resource_key)=64 AND resource_key NOT GLOB \'*[^0-9a-f]*\'),order_id TEXT NOT NULL UNIQUE CHECK(length(order_id) BETWEEN 4 AND 80),first_seen_ms INTEGER NOT NULL CHECK(first_seen_ms>=0),last_seen_ms INTEGER NOT NULL CHECK(last_seen_ms>=first_seen_ms),delivery_count INTEGER NOT NULL CHECK(delivery_count BETWEEN 1 AND 500000));',
    'CREATE TABLE deliveries(delivery_key TEXT PRIMARY KEY CHECK(length(delivery_key)=64 AND delivery_key NOT GLOB \'*[^0-9a-f]*\'),resource_key TEXT NOT NULL REFERENCES signals(resource_key),received_ms INTEGER NOT NULL CHECK(received_ms>=0));',
    'CREATE INDEX deliveries_resource_key ON deliveries(resource_key);',
    "CREATE TRIGGER deliveries_no_update BEFORE UPDATE ON deliveries BEGIN SELECT RAISE(ABORT,'immutable delivery'); END;",
    "CREATE TRIGGER deliveries_no_delete BEFORE DELETE ON deliveries BEGIN SELECT RAISE(ABORT,'immutable delivery'); END;",
    "CREATE TRIGGER signals_no_delete BEFORE DELETE ON signals BEGIN SELECT RAISE(ABORT,'immutable signal'); END;",
    'PRAGMA user_version=1;',
    'COMMIT;'
   ].join('\n'));
  }else if(version!==1)throw Error('Versão do armazenamento incompatível');
  const insertSignal=db.prepare('INSERT INTO signals(resource_key,order_id,first_seen_ms,last_seen_ms,delivery_count) VALUES (?,?,?,?,1)');
  const updateSignal=db.prepare('UPDATE signals SET last_seen_ms=MAX(last_seen_ms,?),delivery_count=delivery_count+1 WHERE resource_key=? AND order_id=?');
  const insertDelivery=db.prepare('INSERT INTO deliveries(delivery_key,resource_key,received_ms) VALUES (?,?,?)');
  const findDelivery=db.prepare('SELECT resource_key FROM deliveries WHERE delivery_key=?');
  const findSignal=db.prepare('SELECT order_id FROM signals WHERE resource_key=?');
  const counts=()=>({resources:Number(db.prepare('SELECT count(*) AS n FROM signals').get().n),deliveries:Number(db.prepare('SELECT count(*) AS n FROM deliveries').get().n)});
  function recordSignal(signal,nowMs=Date.now()){
   if(!signal||signal.signalAccepted!==true||!keyPattern.test(signal.resourceKey)||!keyPattern.test(signal.deliveryKey)||
    !orderPattern.test(signal.orderId)||!Number.isSafeInteger(nowMs)||nowMs<0)return base('signal_invalid');
   let active=false;
   try{
    db.exec('BEGIN IMMEDIATE');active=true;
    const duplicate=findDelivery.get(signal.deliveryKey);
    if(duplicate){
     if(duplicate.resource_key!==signal.resourceKey)throw Error('Chave de entrega conflitante');
     db.exec('COMMIT');active=false;return base('duplicate_signal',{notificationStored:true,duplicate:true});
    }
    const current=findSignal.get(signal.resourceKey),size=counts();
    if(size.deliveries>=maxDeliveries||(!current&&size.resources>=maxResources)){
     db.exec('ROLLBACK');active=false;return base('quarantine_capacity_reached');
    }
    if(current){
     if(current.order_id!==signal.orderId)throw Error('Colisão de recurso');
     updateSignal.run(nowMs,signal.resourceKey,signal.orderId);
    }else insertSignal.run(signal.resourceKey,signal.orderId,nowMs,nowMs);
    insertDelivery.run(signal.deliveryKey,signal.resourceKey,nowMs);
    db.exec('COMMIT');active=false;
    return base('signed_signal_stored_only',{notificationStored:true});
   }catch(e){if(active){try{db.exec('ROLLBACK');}catch{}}throw e;}
  }
  return Object.freeze({recordSignal,counts,close(){db.close();}});
 }catch(e){try{db.close();}catch{}throw e;}
}
