import {createServer} from 'node:http';
import {createHash,timingSafeEqual} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {InputError,calculateSplit} from './split.mjs';
import {openStore,Conflict,Missing} from './store.mjs';
const digest=s=>createHash('sha256').update(s).digest();
const MAX=16384;
function send(res,status,data){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(data));
}
async function body(req){
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw new InputError('Content-Type deve ser application/json');
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>MAX)throw new InputError('Corpo excede limite');chunks.push(chunk);}
  let data;try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new InputError('JSON inválido');}
  if(!data||typeof data!=='object'||Array.isArray(data))throw new InputError('Objeto JSON obrigatório');
  return data;
}
export function makeServer({store,token}){
  if(typeof token!=='string'||token.length<32||token.trim()!==token)throw new Error('Defina token aleatório com pelo menos 32 caracteres');
  const expected=digest('Bearer '+token);
  const server=createServer(async(req,res)=>{
    try{
      const url=new URL(req.url,'http://localhost');
      if(req.method==='GET'&&url.pathname==='/health')return send(res,200,{mode:'simulation_only'});
      if(!timingSafeEqual(expected,digest(String(req.headers.authorization||''))))return send(res,401,{error:'Não autorizado'});
      const p=url.pathname,m=req.method;
      if(m==='POST'&&p==='/v1/split/preview')return send(res,200,calculateSplit(await body(req)));
      if(m==='POST'&&p==='/v1/recipients')return send(res,200,store.register(await body(req)));
      if(m==='PATCH'&&/^\/v1\/recipients\/[^/]+$/.test(p))return send(res,200,store.setActive(p.split('/').at(-1),(await body(req)).active));
      if(m==='POST'&&p==='/v1/operations'){
        const result=store.create(await body(req),req.headers['idempotency-key']);
        return send(res,result.replayed?200:201,result);
      }
      if(m==='GET'&&/^\/v1\/operations\/[^/]+$/.test(p))return send(res,200,store.get(p.split('/').at(-1)));
      if(m==='GET'&&p==='/v1/audit')return send(res,200,{items:store.listAudit(Number(url.searchParams.get('after')??0))});
      return send(res,404,{error:'Rota não encontrada'});
    }catch(e){
      if(res.headersSent||res.destroyed)return;
      const status=e instanceof InputError?400:e instanceof Conflict?409:e instanceof Missing?404:500;
      if(status===500)console.error('Erro interno de APOIS PAY');
      return send(res,status,{error:status===500?'Erro interno':e.message});
    }
  });
  server.requestTimeout=10000;server.headersTimeout=5000;server.maxHeadersCount=50;
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const token=process.env.APOIS_PAY_API_TOKEN;
  if(!token||token.length<32)throw new Error('Token obrigatório');
  const store=openStore(process.env.APOIS_PAY_DB||'./apois-pay.sqlite');
  const port=Number(process.env.PORT||3215);
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Porta inválida');
  const server=makeServer({store,token});
  server.listen(port,'127.0.0.1',()=>console.log('APOIS PAY local, somente simulação, porta '+port));
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(()=>{store.close();process.exit(0);}));
}
