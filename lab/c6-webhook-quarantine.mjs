// Internal synthetic notification ingress only. NOT a C6 callback contract.
import {createServer} from 'node:http';
import {createHmac,timingSafeEqual,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const check=(ok,msg)=>{if(!ok)throw Error(msg);};
const id=v=>typeof v==='string'&&/^hml-[A-Za-z0-9_-]{1,64}$/.test(v);
const hex=v=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v);
const maxBody=4096,windowMs=300000;
const hash=b=>createHash('sha256').update(b).digest('hex');
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
export function syntheticSignature(secret,ts,body){
 check(Buffer.isBuffer(secret)&&secret.length===32&&Number.isSafeInteger(ts)&&Buffer.isBuffer(body),'Synthetic signature input');
 return createHmac('sha256',secret).update(String(ts)).update('.').update(body).digest('hex');
}
export function openC6Quarantine({mode,path,secret,clock=Date.now}){
 check(mode==='simulation_only'&&typeof path==='string'&&path!==''&&Buffer.isBuffer(secret)&&secret.length===32,'Only isolated HML');
 const key=Buffer.from(secret);const db=new DatabaseSync(path);
 db.exec(`PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS quarantine(event_id TEXT PRIMARY KEY,body_digest TEXT NOT NULL,kind TEXT NOT NULL CHECK(kind IN ('recurrence_hint','charge_hint')),reference_digest TEXT NOT NULL,received_at INTEGER NOT NULL);
 CREATE TRIGGER IF NOT EXISTS quarantine_no_update BEFORE UPDATE ON quarantine BEGIN SELECT RAISE(ABORT,'append only'); END;
 CREATE TRIGGER IF NOT EXISTS quarantine_no_delete BEFORE DELETE ON quarantine BEGIN SELECT RAISE(ABORT,'append only'); END;`);
 function accept({body,timestamp,signature}){
  const now=clock();
  if(!Buffer.isBuffer(body)||body.length===0||body.length>maxBody)return {http:400};
  if(typeof timestamp!=='string'||!/^\d{13}$/.test(timestamp)||!Number.isSafeInteger(now)||Math.abs(now-Number(timestamp))>windowMs||!hex(signature))return {http:401};
  const expected=syntheticSignature(key,Number(timestamp),body);
  if(!timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(expected,'hex')))return {http:401};
  let v;try{v=JSON.parse(body.toString('utf8'));}catch{return {http:400};}
  if(!exact(v,['mode','eventId','kind','reference'])||v.mode!=='simulation_only'||!id(v.eventId)||!id(v.reference)||!['recurrence_hint','charge_hint'].includes(v.kind))return {http:400};
  const fp=hash(body);db.exec('BEGIN IMMEDIATE');try{
   const old=db.prepare('SELECT body_digest FROM quarantine WHERE event_id=?').get(v.eventId);
   if(old){db.exec('COMMIT');return {http:old.body_digest===fp?200:409,duplicate:old.body_digest===fp};}
   db.prepare('INSERT INTO quarantine VALUES (?,?,?,?,?)').run(v.eventId,fp,v.kind,hash(v.reference),now);db.exec('COMMIT');return {http:202,duplicate:false};
  }catch(e){db.exec('ROLLBACK');throw e;}
 }
 return Object.freeze({accept,count(){return db.prepare('SELECT count(*) n FROM quarantine').get().n;},close(){key.fill(0);db.close();}});
}
// Loopback, ephemeral port, no bank configuration and no route for real callbacks.
export async function startC6Quarantine(options){
 const store=openC6Quarantine(options);
 const server=createServer(async(req,res)=>{
  const reply=(status,duplicate)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','Connection':'close'});res.end(JSON.stringify({mode:'simulation_only',bankAuthenticated:false,settled:false,consentVerified:false,dispatchAllowed:false,...(duplicate===undefined?{}:{duplicate})}));};
  if(req.method!=='POST'||req.url!=='/hml/c6/synthetic-notification')return reply(404);
  if(req.headers['content-type']!=='application/json'||req.headers['content-encoding'])return reply(415);
  if(req.headers['content-length']!==undefined&&(!/^\d+$/.test(req.headers['content-length'])||Number(req.headers['content-length'])>maxBody))return reply(413);
  // Reject duplicate security headers rather than trusting Node's merged values.
  const names=req.rawHeaders.filter((_,i)=>i%2===0).map(x=>x.toLowerCase());
  if(['x-apois-hml-timestamp','x-apois-hml-signature'].some(n=>names.filter(x=>x===n).length!==1))return reply(401);
  const chunks=[];let n=0;
  try{for await(const chunk of req){n+=chunk.length;if(n>maxBody){req.destroy();return;}chunks.push(chunk);}
   const result=store.accept({body:Buffer.concat(chunks),timestamp:req.headers['x-apois-hml-timestamp'],signature:req.headers['x-apois-hml-signature']});reply(result.http,result.duplicate);
  }catch{if(!res.headersSent&&!res.destroyed)reply(503);}
 });
 server.requestTimeout=5000;server.headersTimeout=5000;server.maxHeadersCount=32;
 try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});}catch(e){store.close();throw e;}
 return {url:'http://127.0.0.1:'+server.address().port,count:()=>store.count(),async close(){await new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()));store.close();}};
}
