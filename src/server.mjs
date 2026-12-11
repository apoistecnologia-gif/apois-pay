import {createServer} from 'node:http';
import {quoteTariff} from './tariffs.mjs';
import {quoteProfile} from './tariff-catalog.mjs';
import {ledgerCsv} from './ledger.mjs';
import {consolidatedCsv} from './review-center.mjs';
import {createSimulatorWorker} from './simulator-worker.mjs';
import {authenticate,mayKind,mayWrite,verifySignature,secret,exact,operationInput} from './security.mjs';
import {adminSessions,fixedWindowLimiter} from './admin-security.mjs';
import {operatorSessions} from './operator-security.mjs';
import {withActor} from './audit-context.mjs';
import {hmlConfig} from './hml-config.mjs';
import {providerReadiness} from './provider-readiness.mjs';
import {c6Readiness} from './c6/readiness.mjs';
import {monthlyPlanCatalog,monthlyNoticeWindow,monthlyNoticeItem,monthlyNoticeCursor,readMonthlyNoticeCursor,previewDriverValidity} from './monthly-plan-catalog.mjs';
import {catalog as c6Catalog} from './c6/catalog.mjs';
import {runC6Mock} from './c6/mock.mjs';
import {c6DocumentFeeExample,compareSyntheticFeeRows} from './c6/fees.mjs';
import {attemptInput} from './c6/journal.mjs';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {InputError,calculateSplit} from './split.mjs';
import {openStore,Conflict,Missing} from './store.mjs';
import {openPostgresStore} from './postgres-store.mjs';
import {createMercadoPagoOrdersTestIngress} from './mercadopago-webhook-ingress.mjs';
const MAX=16384;
function send(res,status,data){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(data));
}
async function rawBody(req){
  if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw new InputError('Content-Type deve ser application/json');
  if(Number(req.headers['content-length']||0)>MAX)throw new InputError('Corpo excede limite');
  const chunks=[];let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>MAX)throw new InputError('Corpo excede limite');chunks.push(chunk);}
  return Buffer.concat(chunks);
}
function parse(raw){
  let data;try{data=JSON.parse(raw.toString('utf8'));}catch{throw new InputError('JSON inválido');}
  if(!data||typeof data!=='object'||Array.isArray(data))throw new InputError('Objeto JSON obrigatório');
  return data;
}
async function body(req){return parse(await rawBody(req));}
export function makeServer({store,token,tokens,webhookKey,reportKey,adjustmentKey,mercadoPagoWebhookConfig,adminTotpSecret,operators,worker,strict=false,rateLimit=600,loginLimit=5}){
  const suppliedTokens=tokens??(token?{admin:token}:{});
  if(Object.values(suppliedTokens).some(v=>typeof v==='string'&&v.startsWith('session_')))throw new Error('Prefixo de sessão reservado');
  if(strict&&(operators===undefined||suppliedTokens.admin||suppliedTokens.auditor||adminTotpSecret))throw new Error('Configuração de acesso estrito inválida');
  const auth=operators!==undefined&&Object.keys(suppliedTokens).length===0?()=>null:authenticate(suppliedTokens);
  if(webhookKey){secret(webhookKey);if(Object.values(tokens??{admin:token}).includes(webhookKey))throw new Error('Segredo webhook deve ser distinto');}
  if(reportKey){secret(reportKey);if([webhookKey,...Object.values(tokens??{admin:token})].includes(reportKey))throw new Error('Segredo de relatório deve ser distinto');}
  if(adjustmentKey){secret(adjustmentKey);if([webhookKey,reportKey,...Object.values(tokens??{admin:token})].includes(adjustmentKey))throw new Error('Segredo de ajuste deve ser distinto');}
  if(mercadoPagoWebhookConfig?.enabled===true){
    const mpSecret=secret(mercadoPagoWebhookConfig.secret);
    if(!/^[\x21-\x7e]{32,512}$/.test(mpSecret))throw new Error('Segredo de webhook Mercado Pago deve ser ASCII imprimível');
    if(mercadoPagoWebhookConfig.environment!=='hml'||mercadoPagoWebhookConfig.confirmTestWebhook!==true||! /^[1-9][0-9]{0,19}$/.test(mercadoPagoWebhookConfig.applicationId)||! /^[1-9][0-9]{0,19}$/.test(mercadoPagoWebhookConfig.sellerId))throw new Error('Configuração exclusiva de webhook Mercado Pago TEST inválida');
    const reserved=[...Object.values(suppliedTokens),...(Array.isArray(operators)?operators.map(operator=>operator?.token):[]),webhookKey,reportKey,adjustmentKey,adminTotpSecret].filter(Boolean);
    if(reserved.includes(mpSecret))throw new Error('Segredo de webhook Mercado Pago deve ser distinto');
  }
  const individual=operators!==undefined;
  if(individual&&adminTotpSecret)throw new Error('Não misture MFA legado e individual');
  const operatorsAuth=individual?operatorSessions(operators,{reservedSecrets:[...Object.values(tokens??{admin:token}),webhookKey,reportKey,adjustmentKey],consumeStep:(id,step)=>withActor(id,()=>store.consumeOperatorStep(id,step)),loginLimit}):null;
  const sessions=adminTotpSecret?adminSessions(adminTotpSecret):null;
  const allow=fixedWindowLimiter({limit:rateLimit,windowMs:60000});
  const loginAllow=fixedWindowLimiter({limit:loginLimit,windowMs:60000});
  const mercadoPagoTestIngress=createMercadoPagoOrdersTestIngress({store,config:mercadoPagoWebhookConfig});
  const limited=(res,seconds)=>{res.setHeader('Retry-After',String(seconds));return send(res,429,{error:'Limite de requisições; tente mais tarde'});};
  const denied=res=>send(res,403,{error:'Permissão insuficiente'});
  const server=createServer(async(req,res)=>{
    try{
      // Prevent DNS rebinding and absolute-form requests against the loopback service.
      const host=req.headers.host??'';
      if(!/^(?:127\.0\.0\.1|localhost)(?::[0-9]{1,5})?$/.test(host)||!req.url?.startsWith('/')||req.url.startsWith('//'))return send(res,400,{error:'Host ou caminho inválido'});
      res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Frame-Options','DENY');
      const url=new URL(req.url,'http://localhost');
      if(req.method==='GET'&&url.pathname==='/health')return send(res,200,{mode:'simulation_only'});
      const p=url.pathname,m=req.method;
      if(p==='/webhooks/mercadopago/orders/test')return mercadoPagoTestIngress(req,res);
      const retry=allow();if(retry)return limited(res,retry);
      if(m==='GET'&&p==='/admin'){
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"});return res.end(readFileSync(new URL('../public/admin.html',import.meta.url)));
      }
      if(m==='GET'&&['/admin.mjs','/admin.css'].includes(p)){
        res.writeHead(200,{'Content-Type':p.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});return res.end(readFileSync(new URL('../public'+p,import.meta.url)));
      }
      if(m==='POST'&&p==='/v1/webhooks/simulator'){
        if(!webhookKey)return send(res,404,{error:'Webhook desabilitado'});
        const raw=await rawBody(req);
        if(!verifySignature({key:webhookKey,timestamp:req.headers['x-apois-timestamp'],sig:req.headers['x-apois-signature'],raw}))return send(res,401,{error:'Assinatura inválida'});
        return send(res,200,await withActor('service-simulator-webhook',()=>store.ingest(parse(raw))));
      }
      if(m==='POST'&&p==='/v1/reports/simulator'){
        if(!reportKey)return send(res,404,{error:'Relatório desabilitado'});
        const raw=await rawBody(req);
        if(!verifySignature({key:reportKey,timestamp:req.headers['x-apois-timestamp'],sig:req.headers['x-apois-signature'],raw}))return send(res,401,{error:'Assinatura inválida'});
        return send(res,200,await withActor('service-simulator-report',()=>store.importReport(parse(raw))));
      }
      if(m==='POST'&&p==='/v1/adjustments/simulator'){
        if(!adjustmentKey)return send(res,404,{error:'Ajustes desabilitados'});
        const raw=await rawBody(req);
        if(!verifySignature({key:adjustmentKey,timestamp:req.headers['x-apois-timestamp'],sig:req.headers['x-apois-signature'],raw}))return send(res,401,{error:'Assinatura inválida'});
        return send(res,200,await withActor('service-simulator-adjustment',()=>store.recordAdjustment(parse(raw))));
      }
      const header=req.headers.authorization;
      const baseRole=auth(header);
      if(p==='/v1/admin/session'&&m==='POST'){
        if(operatorsAuth){
          const wait=loginAllow();if(wait)return limited(res,wait);
          const input=await body(req);exact(input,['code']);
          const result=await operatorsAuth.issue(header,input.code);
          if(result.retry)return limited(res,result.retry);
          return result.denied?send(res,401,{error:'Não autorizado'}):send(res,200,result);
        }
        if(!sessions)return send(res,404,{error:'MFA não configurado'});
        const wait=loginAllow();if(wait)return limited(res,wait);
        if(baseRole!=='admin')return send(res,401,{error:'Não autorizado'});
        const input=await body(req);exact(input,['code']);
        const issued=sessions.issue(input.code);
        return issued?send(res,200,issued):send(res,401,{error:'Não autorizado'});
      }
      const operator=operatorsAuth?.valid(header);
      const role=operator?.role??(individual?(['admin','auditor'].includes(baseRole)?null:baseRole):(sessions?.valid(header)?'admin':baseRole==='admin'&&sessions?null:baseRole));
      if(!role)return send(res,401,{error:'Não autorizado'});
      const actor=operator?.id??(role==='admin'||role==='auditor'?'legacy-'+role:'service-'+role);
      const inaccessible=()=>strict?send(res,404,{error:'Operação não encontrada'}):denied(res);
      return await withActor(actor,async()=>{
      if(individual&&baseRole&&['admin','auditor'].includes(baseRole)&&!operator)return send(res,401,{error:'Não autorizado'});
      if(m==='GET'&&p==='/v1/admin/whoami'){
        if(!['admin','auditor'].includes(role))return denied(res);
        return send(res,200,{role,operatorId:operator?.id??null,individual:!!operator,mode:'simulation_only'});
      }
      if(p==='/v1/admin/session'&&m==='DELETE'){
        if(operator){operatorsAuth.revoke(header);await store.recordOperatorLogout(operator.id);return send(res,200,{revoked:true});}
        if(role!=='admin'||!sessions?.valid(header))return denied(res);
        sessions.revoke(header);return send(res,200,{revoked:true});
      }
      if(m==='GET'&&p.startsWith('/v1/adjustments/')&&p.split('/').length===4&&p.split('/').at(-1)){
        if(!['admin','auditor'].includes(role))return denied(res);
        return send(res,200,await store.listAdjustments(p.split('/').at(-1),url.searchParams.get('after')??''));
      }
      if(m==='GET'&&/^\/v1\/receivables-by-reference\/(ride|delivery|subscription):[a-f0-9]{64}$/.test(p)){
        const reference=p.split('/').at(-1),kind=reference.split(':')[0];
        if(!mayKind(role,kind))return inaccessible();
        const op=await store.getByReference(reference);
        if(op.kind!==kind||!mayKind(role,op.kind))return inaccessible();
        return send(res,200,await store.getReceivables(op.id));
      }
      if(m==='GET'&&p.startsWith('/v1/receivables/')&&p.split('/').length===4&&p.split('/').at(-1)){
        const id=p.split('/').at(-1),op=await store.get(id);
        return mayKind(role,op.kind)?send(res,200,await store.getReceivables(id)):inaccessible();
      }
      if(m==='GET'&&p.startsWith('/v1/reconciliation/')&&p.split('/').length===4&&p.split('/').at(-1)){
        if(!['admin','auditor'].includes(role))return denied(res);
        return send(res,200,{items:await store.listReports(p.split('/').at(-1),url.searchParams.get('after')??'')});
      }
      if(m==='GET'&&p==='/v1/reports/consolidated'){
        if(!['admin','auditor'].includes(role))return denied(res);
        const snapshot=await store.monitoring();
        if(url.searchParams.get('format')==='csv'){
          res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="apois-pay-hml-consolidated.csv"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
          return res.end(consolidatedCsv(snapshot));
        }
        return send(res,200,snapshot);
      }
      if(m==='GET'&&p==='/v1/recipient-finance'){
        if(!['admin','auditor'].includes(role))return denied(res);
        return send(res,200,{items:await store.listRecipientFinance(url.searchParams.get('after')??'')});
      }
      if(m==='POST'&&p==='/v1/recipient-finance'){
        if(role!=='admin')return denied(res);
        const profile=await store.registerRecipientFinance(await body(req));return send(res,profile.replayed?200:201,profile);
      }
      if(m==='GET'&&/^\/v1\/recipient-finance\/[^/]+$/.test(p)){
        if(!['admin','auditor'].includes(role))return denied(res);
        return send(res,200,await store.getRecipientFinance(p.split('/').at(-1)));
      }
      if(m==='GET'&&p==='/v1/review-cases'){
        if(!['admin','auditor'].includes(role))return denied(res);
        return send(res,200,{items:await store.listReviewCases(url.searchParams.get('after')??'')});
      }
      if(/^\/v1\/review-cases\/[^/]+\/actions$/.test(p)){
        const id=p.split('/')[3];
        if(m==='GET'){
          if(!['admin','auditor'].includes(role))return denied(res);
          return send(res,200,{items:await store.listReviewActions(id,Number(url.searchParams.get('after')??0))});
        }
        if(m==='POST'){
          if(role!=='admin')return denied(res);
          const result=await store.recordReview(id,await body(req));return send(res,result.replayed?200:201,result);
        }
      }
      if(m==='GET'&&p==='/v1/monthly-notice-preview'){
        if(!['admin','auditor'].includes(role))return denied(res);
        const q=Object.fromEntries(url.searchParams);if(Object.keys(q).length!==[...url.searchParams].length||Object.keys(q).some(k=>!['leadDays','after','limit','partnerId'].includes(k)))throw new InputError('Filtro inválido');
        let window,after='';const partnerId=q.partnerId??'';
        try{window=monthlyNoticeWindow(q.leadDays);if(q.after)after=readMonthlyNoticeCursor(q.after,window,partnerId);}catch{throw new InputError('Janela ou cursor inválido; reinicie a consulta');}
        const page=await store.queryC6Subscriptions({after,partnerId,limit:q.limit??'25',dueFrom:window.dueFrom,dueTo:window.dueTo},window.dueFrom);
        return send(res,200,{...window,items:page.items.map(monthlyNoticeItem),next:page.next?monthlyNoticeCursor(page.next,window,partnerId):null,bankAuthenticated:false});
      }
      if(m==='GET'&&p==='/v1/monthly-validity-preview'){
        if(!['admin','auditor'].includes(role))return denied(res);
        const q=Object.fromEntries(url.searchParams);if(Object.keys(q).length!==[...url.searchParams].length)throw new InputError('Filtro duplicado');
        let preview;try{preview=previewDriverValidity(q);}catch{throw new InputError('Cenário hipotético inválido');}
        return send(res,200,preview);
      }
      if(m==='GET'&&p==='/v1/monthly-plans')return ['admin','auditor'].includes(role)?send(res,200,monthlyPlanCatalog()):denied(res);
      if(m==='GET'&&p==='/v1/providers/c6bank/readiness')return ['admin','auditor'].includes(role)?send(res,200,{...c6Readiness(),mockHistory:await store.c6AttemptSummary()}):denied(res);
      if(m==='GET'&&p==='/v1/providers/c6bank/fees-example')return ['admin','auditor'].includes(role)?send(res,200,c6DocumentFeeExample()):denied(res);
      if(m==='POST'&&p==='/v1/providers/c6bank/fees-compare'){
        if(!['admin','auditor'].includes(role))return denied(res);
        const input=await body(req);exact(input,['row','feePercentage','feeAmount']);
        const example=c6DocumentFeeExample();
        if(!Number.isInteger(input.row)||input.row<0||input.row>=example.rows.length||typeof input.feePercentage!=='string'||typeof input.feeAmount!=='string'||!/^\d{1,3}(?:\.\d{1,8})?$/.test(input.feePercentage)||Number(input.feePercentage)>100||!/^\d{1,12}(?:\.\d{1,8})?$/.test(input.feeAmount))throw new InputError('Cenário fictício inválido');
        const base=example.rows[input.row],scenario={...base,feePercentage:input.feePercentage,feeAmount:input.feeAmount};
        return send(res,200,{...compareSyntheticFeeRows(base,scenario),monetaryUnit:'unconfirmed',bankAuthenticated:false,amount:example.amount,base,scenario:{feePercentage:scenario.feePercentage,feeAmount:scenario.feeAmount}});
      }
      if(m==='GET'&&p==='/v1/providers/c6bank/catalog')return ['admin','auditor'].includes(role)?send(res,200,{items:c6Catalog,mode:'simulation_only'}):denied(res);
      if(m==='POST'&&p==='/v1/providers/c6bank/test-local'){
        if(role!=='admin'||!operator)return denied(res);
        const input=attemptInput(await body(req));
        return send(res,200,await store.recordC6Attempt(input,await runC6Mock(input.code)));
      }
      if(m==='GET'&&p==='/v1/providers/c6bank/history')return ['admin','auditor'].includes(role)?send(res,200,{items:await store.listC6Attempts(Number(url.searchParams.get('after')??0)),mode:'simulation_only'}):denied(res);
      if(m==='GET'&&(p==='/v1/providers/c6bank/subscriptions'||/^\/v1\/providers\/c6bank\/subscriptions\/hml-[A-Za-z0-9_-]{1,100}\/history$/.test(p))){
        if(!['admin','auditor'].includes(role))return denied(res);
        const query=Object.fromEntries(url.searchParams);if(Object.keys(query).length!==[...url.searchParams].length)throw new InputError('Filtro duplicado');
        return send(res,200,p.endsWith('/history')?await store.getC6SubscriptionHistory(p.split('/').at(-2),query):await store.queryC6Subscriptions(query));
      }
      if(m==='POST'&&['/v1/providers/c6bank/subscriptions','/v1/providers/c6bank/subscriptions/consent','/v1/providers/c6bank/subscriptions/receipt','/v1/providers/c6bank/subscriptions/renew'].includes(p)){
        if(role!=='admin'||!operator)return denied(res);
        const input=await body(req);
        const result=await (p.endsWith('/consent')?store.recordC6Consent(input):p.endsWith('/receipt')?store.recordC6Receipt(input):p.endsWith('/renew')?store.renewC6Subscription(input):store.registerC6Subscription(input));
        return send(res,result.replayed?200:201,result);
      }
      if(m==='GET'&&p==='/v1/providers/readiness')return ['admin','auditor'].includes(role)?send(res,200,{items:providerReadiness(),mode:'simulation_only'}):denied(res);
      if(m==='GET'&&p==='/v1/monitoring')return ['admin','auditor'].includes(role)?send(res,200,{...await store.monitoring(),worker:worker?.status()??{enabled:false,mode:'simulation_only'}}):denied(res);
      if(m==='GET'&&/^\/v1\/ledger\/[^/]+$/.test(p)){
        if(!['admin','auditor'].includes(role))return denied(res);
        const ledger=await store.ledger(p.split('/').at(-1));
        if(url.searchParams.get('format')==='csv'){
          res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="apois-pay-hml-ledger.csv"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
          return res.end(ledgerCsv(ledger));
        }
        return send(res,200,ledger);
      }
      if(m==='POST'&&p==='/v1/tariff-profiles'){
        if(role!=='admin')return denied(res);
        const profile=await store.registerTariff(await body(req));return send(res,profile.replayed?200:201,profile);
      }
      if(m==='GET'&&/^\/v1\/tariff-profiles\/[^/]+$/.test(p)){
        if(!['admin','auditor'].includes(role))return denied(res);
        return send(res,200,{items:await store.listTariffs(p.split('/').at(-1),Number(url.searchParams.get('after')??0))});
      }
      if(m==='POST'&&p==='/v1/tariffs/quote-profile'){
        const input=await body(req);exact(input,['operation','id','version']);
        if(!mayWrite(role)||!mayKind(role,input.operation?.kind))return denied(res);
        return send(res,200,quoteProfile(input.operation,await store.getTariff(input.id,input.version)));
      }
      if(m==='POST'&&p==='/v1/tariffs/preview'){
        const input=await body(req);if(!mayWrite(role)||!mayKind(role,input.operation?.kind))return denied(res);
        return send(res,200,quoteTariff(input));
      }
      if(m==='POST'&&p==='/v1/simulation/drain')return role==='admin'?send(res,200,{job:await store.drain()}):denied(res);
      if(m==='GET'&&p==='/v1/overview')return ['admin','auditor'].includes(role)?send(res,200,{items:await store.overview(url.searchParams.get('after')??'')}):denied(res);
      if(m==='GET'&&p.startsWith('/v1/financial/')&&p.split('/').length===4&&p.split('/').at(-1)){
        const id=p.split('/').at(-1),op=await store.get(id);return mayKind(role,op.kind)?send(res,200,await store.getFinancial(id)):inaccessible();
      }
      if(m==='POST'&&p==='/v1/split/preview'){const input=operationInput(await body(req),false);return mayWrite(role)&&mayKind(role,input.kind)?send(res,200,calculateSplit(input)):denied(res);}
      if(m==='POST'&&p==='/v1/recipients'){if(role!=='admin')return denied(res);const input=await body(req);exact(input,['id','role']);if(strict&&(typeof input.id!=='string'||!input.id.startsWith('hml-')))throw new InputError('Recebedor fictício obrigatório');return send(res,200,await store.register(input));}
      if(m==='PATCH'&&/^\/v1\/recipients\/[^/]+$/.test(p)){if(role!=='admin')return denied(res);const input=await body(req);exact(input,['active']);return send(res,200,await store.setActive(p.split('/').at(-1),input.active));}
      if(m==='POST'&&p==='/v1/operations'){
        const input=operationInput(await body(req));if(!mayWrite(role)||!mayKind(role,input.kind))return denied(res);
        if(strict&&(!Array.isArray(input.recipients)||!input.recipients.every(r=>typeof r?.id==='string'&&r.id.startsWith('hml-'))))throw new InputError('Recebedores fictícios obrigatórios');
        const result=await store.create(input,req.headers['idempotency-key']);
        return send(res,result.replayed?200:201,result);
      }
      if(m==='GET'&&/^\/v1\/operations\/[^/]+$/.test(p)){const op=await store.get(p.split('/').at(-1));return mayKind(role,op.kind)?send(res,200,op):inaccessible();}
      if(m==='GET'&&p==='/v1/audit')return ['admin','auditor'].includes(role)?send(res,200,{items:await store.listAudit(Number(url.searchParams.get('after')??0))}):denied(res);
      return send(res,404,{error:'Rota não encontrada'});
      });
    }catch(e){
      if(res.headersSent||res.destroyed)return;
      const status=e instanceof InputError?400:e instanceof Conflict?409:e instanceof Missing?404:500;
      if(status===500)console.error('Erro interno de APOIS PAY');
      return send(res,status,{error:status===500?'Erro interno':e.message});
    }
  });
  server.requestTimeout=10000;server.headersTimeout=5000;server.maxHeadersCount=50;server.maxConnections=64;server.keepAliveTimeout=5000;
  return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const config=hmlConfig();
  const {storage,port,dbPort,requireFinancialProfile,tokens,operators,strict}=config;
  const store=storage==='postgres'?await openPostgresStore({password:process.env.APOIS_PAY_HML_APP_PASSWORD,port:dbPort,requireFinancialProfile}):openStore(process.env.APOIS_PAY_DB||'./apois-pay.sqlite',{requireFinancialProfile});
  let server,worker;
  try{
    worker=config.workerEnabled?createSimulatorWorker({store,onFailure:()=>console.error('Falha no simulador; nova tentativa programada')}):undefined;
    server=makeServer({store,tokens,operators,worker,strict,mercadoPagoWebhookConfig:config.mercadoPagoWebhook,webhookKey:process.env.APOIS_PAY_SIMULATOR_WEBHOOK_KEY,reportKey:process.env.APOIS_PAY_SIMULATOR_REPORT_KEY,adjustmentKey:process.env.APOIS_PAY_SIMULATOR_ADJUSTMENT_KEY,adminTotpSecret:process.env.APOIS_PAY_ADMIN_TOTP_HEX});
  }catch(e){await store.close();throw e;}
  server.listen(port,'127.0.0.1',()=>{worker?.start();console.log('APOIS PAY local, somente simulação, '+config.mode+', porta '+port);});
  let shuttingDown=false;
  for(const signal of ['SIGINT','SIGTERM'])process.once(signal,async()=>{
    if(shuttingDown)return;shuttingDown=true;
    const closed=new Promise(resolve=>server.close(resolve));
    await worker?.stop();await closed;await store.close();
  });
}
