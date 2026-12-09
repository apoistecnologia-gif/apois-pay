// HML only: fixed synthetic lifecycle, no transport or bank credentials.
// The anchor is the authority for one-shot reservation. A separate SQLite file
// simulates independent persistence, not an externally trusted production anchor.
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomUUID} from 'node:crypto';
import {openSync,closeSync,statSync,realpathSync} from 'node:fs';
import {canonicalFingerprint} from './direct-compensation-policy.mjs';
const check=(v,m)=>{if(!v)throw Error(m);};
const fixed=Object.freeze({fixtureId:'hml-c6-monthly-20261208',journey:'JORNADA_2',mode:'simulation_only',amountCents:100});
const operations=['location','recurrence'];
const id=v=>typeof v==='string'&&/^hml-[A-Za-z0-9_-]{1,64}$/.test(v);
const hash=s=>createHash('sha256').update(s).digest('hex');
const schema=`CREATE TABLE meta(id TEXT PRIMARY KEY, kind TEXT NOT NULL);
CREATE TABLE journal(seq INTEGER PRIMARY KEY, operation TEXT NOT NULL CHECK(operation IN ('location','recurrence')), phase TEXT NOT NULL CHECK(phase IN ('PREPARED','CLAIMED','OBSERVED','RECONCILED')), payload TEXT NOT NULL, prev_hash TEXT NOT NULL, digest TEXT NOT NULL UNIQUE, UNIQUE(operation,phase));
CREATE TRIGGER immutable_meta_update BEFORE UPDATE ON meta BEGIN SELECT RAISE(ABORT,'immutable identity'); END;
CREATE TRIGGER immutable_meta_delete BEFORE DELETE ON meta BEGIN SELECT RAISE(ABORT,'immutable identity'); END;
CREATE TRIGGER immutable_journal_update BEFORE UPDATE ON journal BEGIN SELECT RAISE(ABORT,'append only'); END;
CREATE TRIGGER immutable_journal_delete BEFORE DELETE ON journal BEGIN SELECT RAISE(ABORT,'append only'); END;`;
function tx(db,fn){db.exec('BEGIN IMMEDIATE');try{const v=fn();db.exec('COMMIT');return v;}catch(e){db.exec('ROLLBACK');throw e;}}
function createFile(path,kind,identity){check(typeof path==='string'&&path!=='', 'Arquivo explícito obrigatório');const fd=openSync(path,'wx',0o600);closeSync(fd);const db=new DatabaseSync(path);try{db.exec('PRAGMA synchronous=FULL; '+schema);db.prepare('INSERT INTO meta VALUES (?,?)').run(identity,kind);}finally{db.close();}}
function checkDistinct(a,b){check(realpathSync(a)!==realpathSync(b),'Âncora e diário devem ser distintos');const x=statSync(a),y=statSync(b);check(x.isFile()&&y.isFile()&&(x.dev!==y.dev||x.ino!==y.ino),'Arquivos distintos obrigatórios');}
export function initializeMonthlyIntent({mode,anchorPath,journalPath}){check(mode==='simulation_only'&&anchorPath!==journalPath,'Somente HML isolado');const anchorId='hml-'+randomUUID();createFile(anchorPath,'anchor',anchorId);createFile(journalPath,'journal',anchorId);checkDistinct(anchorPath,journalPath);return {anchorId,networkAllowed:false};}
function openFile(path,kind,identity){check(statSync(path).isFile(),'Arquivo não encontrado');const db=new DatabaseSync(path);try{db.exec('PRAGMA busy_timeout=5000; PRAGMA synchronous=FULL;');const rows=db.prepare('SELECT id,kind FROM meta').all();check(rows.length===1&&rows[0].id===identity&&rows[0].kind===kind,'Identidade da âncora/diário incompatível');return db;}catch(e){db.close();throw e;}}
const initialHash=id=>hash('apois-c6-monthly-hml-v1:'+id);
const fields=r=>[r.seq,r.operation,r.phase,r.payload,r.prev_hash];
function rows(db,identity){const list=db.prepare('SELECT seq,operation,phase,payload,prev_hash,digest FROM journal ORDER BY seq').all();let prev=initialHash(identity);const state=new Map();
 for(let i=0;i<list.length;i++){const r=list[i];check(r.seq===i+1&&r.prev_hash===prev&&r.digest===canonicalFingerprint(fields(r)),'Cadeia inválida');prev=r.digest;
  const before=state.get(r.operation);check(operations.includes(r.operation)&&['PREPARED','CLAIMED','OBSERVED','RECONCILED'].includes(r.phase),'Fase inválida');
  check((r.phase==='PREPARED'&&!before)||(r.phase==='CLAIMED'&&before==='PREPARED')||(r.phase==='OBSERVED'&&before==='CLAIMED')||(r.phase==='RECONCILED'&&['CLAIMED','OBSERVED'].includes(before)),'Sequência inválida');state.set(r.operation,r.phase);
 }
 return list;}
function add(db,identity,list,operation,phase,payload){const r={seq:list.length+1,operation,phase,payload:JSON.stringify(payload),prev_hash:list.at(-1)?.digest??initialHash(identity)};r.digest=canonicalFingerprint(fields(r));db.prepare('INSERT INTO journal VALUES(?,?,?,?,?,?)').run(...fields(r),r.digest);return r;}
const event=(list,op,phase)=>list.find(r=>r.operation===op&&r.phase===phase);
const payload=r=>r?JSON.parse(r.payload):null;
function sync(anchorRows,journal,identity){return tx(journal,()=>{const local=rows(journal,identity);check(local.length<=anchorRows.length&&local.every((r,i)=>r.digest===anchorRows[i].digest),'Diário adiantado ou divergente da âncora; bloqueado');for(const r of anchorRows.slice(local.length))journal.prepare('INSERT INTO journal VALUES(?,?,?,?,?,?)').run(...fields(r),r.digest);return local.length<anchorRows.length;});}
export function openMonthlyIntent({mode,anchorPath,journalPath,anchorId,minimumCheckpoint}){
 check(mode==='simulation_only'&&id(anchorId),'Somente HML e identidade explícita');checkDistinct(anchorPath,journalPath);
 const a=openFile(anchorPath,'anchor',anchorId);let j;try{j=openFile(journalPath,'journal',anchorId);}catch(e){a.close();throw e;}
 // Always acquire the authoritative lock first; sync before a new transition,
 // then commit the anchor BEFORE projecting it to the local journal.
 function run(fn){const result=tx(a,()=>{const list=rows(a,anchorId);if(minimumCheckpoint!==undefined){check(minimumCheckpoint.anchorId===anchorId&&Number.isSafeInteger(minimumCheckpoint.seq)&&minimumCheckpoint.seq>=0&&minimumCheckpoint.seq<=list.length&&minimumCheckpoint.digest===(minimumCheckpoint.seq===0?initialHash(anchorId):list[minimumCheckpoint.seq-1]?.digest),'Checkpoint mínimo ausente ou divergente');}sync(list,j,anchorId);return fn(list);});tx(a,()=>sync(rows(a,anchorId),j,anchorId));return result;}
 function statusOf(list,op){const prepared=event(list,op,'PREPARED'),claim=event(list,op,'CLAIMED'),obs=payload(event(list,op,'OBSERVED')),reconciled=payload(event(list,op,'RECONCILED'));return {operation:op,state:reconciled?'RECONCILED_SIMULATED':claim?'UNCERTAIN_NO_RETRY':prepared?'PREPARED':'NOT_PREPARED',claimed:!!claim,observation:obs?.result??null,referenceDigest:reconciled?.referenceDigest??null,networkAllowed:false,bankAuthenticated:false};}
 function opCheck(op){check(operations.includes(op),'Operação inválida');}
 return Object.freeze({
  prepare(op){opCheck(op);return run(list=>{const old=event(list,op,'PREPARED');if(old)return statusOf(list,op);const loc=statusOf(list,'location');check(op!=='recurrence'||loc.state==='RECONCILED_SIMULATED','Location ainda não reconciliada');
   add(a,anchorId,list,op,'PREPARED',{fingerprint:canonicalFingerprint({...fixed,operation:op,locationDigest:op==='recurrence'?loc.referenceDigest:null})});return statusOf(rows(a,anchorId),op);});},
  claim(op){opCheck(op);return run(list=>{check(event(list,op,'PREPARED'),'Intenção ausente');if(event(list,op,'CLAIMED'))return {...statusOf(list,op),newClaim:false};add(a,anchorId,list,op,'CLAIMED',{mode:'simulation_only'});return {...statusOf(rows(a,anchorId),op),newClaim:true};});},
  observe(op,{result,reference}={}){opCheck(op);check(['candidate_shape','http_error','transport_error','schema_unconfirmed'].includes(result),'Resultado inválido');check(result==='candidate_shape'?id(reference):reference===undefined,'Referência fictícia inválida');const v={result,referenceDigest:reference===undefined?null:hash(reference)};
   return run(list=>{check(event(list,op,'CLAIMED'),'Reserva ausente');const old=payload(event(list,op,'OBSERVED'));if(old){check(canonicalFingerprint(old)===canonicalFingerprint(v),'Observação conflitante');return statusOf(list,op);}check(!event(list,op,'RECONCILED'),'Já reconciliado');add(a,anchorId,list,op,'OBSERVED',v);return statusOf(rows(a,anchorId),op);});},
  reconcile(op,{result,reference}={}){opCheck(op);check(['matched_simulated','not_found','ambiguous'].includes(result),'Consulta inválida');check(result==='matched_simulated'?id(reference):reference===undefined,'Referência inválida');
   return run(list=>{check(event(list,op,'CLAIMED'),'Reserva ausente');const current=statusOf(list,op);if(result!=='matched_simulated')return current;const v={referenceDigest:hash(reference),evidenceTrust:'unverified_simulation'};const old=payload(event(list,op,'RECONCILED')),obs=payload(event(list,op,'OBSERVED'));check(!obs?.referenceDigest||obs.referenceDigest===v.referenceDigest,'Referência divergente');if(old){check(old.referenceDigest===v.referenceDigest,'Reconciliação conflitante');return current;}
   add(a,anchorId,list,op,'RECONCILED',v);return statusOf(rows(a,anchorId),op);});},
  status(){return run(list=>({mode:'simulation_only',fixtureId:fixed.fixtureId,operations:operations.map(op=>statusOf(list,op)),anchorHead:list.at(-1)?.digest??initialHash(anchorId),anchorSeq:list.length,networkAllowed:false,bankAuthenticated:false,externalAnchorVerified:false}));},
  close(){j.close();a.close();}
 });
}
