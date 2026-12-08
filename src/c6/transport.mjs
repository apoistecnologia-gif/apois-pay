import {request,Agent} from 'node:https';
import {readFileSync,statSync} from 'node:fs';
import {createPrivateKey,X509Certificate} from 'node:crypto';
import {approvedAt01} from './sandbox-policy.mjs';
import {allowedRead} from './sandbox-read-policy.mjs';
import {allowPixFixture} from './sandbox-pix-policy.mjs';
// Only the sandbox authentication contract is approved. No production or other routes.
const approvedSandboxOrigins=Object.freeze(approvedAt01?[approvedAt01.origin]:[]);
export function validateC6Pem(cert,key,now=Date.now()){
 try{if(![cert,key].every(v=>(typeof v==='string'||Buffer.isBuffer(v))&&Buffer.byteLength(v)>0&&Buffer.byteLength(v)<=65536))throw Error();const x=new X509Certificate(cert);if(!x.checkPrivateKey(createPrivateKey(key))||Date.parse(x.validFrom)>now||Date.parse(x.validTo)<=now)throw Error();return true;}catch{throw Error('Certificado ou chave C6 inválidos');}
}
export function createC6MtlsTransport({enabled=false,environment,origin,crtPath,keyPath,certPem,keyPem,readBatch=false,pixFixtureKey,pixVerifyOnly=false}={}){
 if(enabled!==true||environment!=='sandbox'||!approvedSandboxOrigins.includes(origin))throw Error('C6 externo bloqueado: origem sandbox oficial não confirmada');
 const read=p=>{if(typeof p!=='string'||!statSync(p).isFile()||statSync(p).size>65536)throw Error('Arquivo de credencial inválido');return readFileSync(p);};
 let cert,key;
 try{if((certPem!==undefined||keyPem!==undefined)&&(crtPath!==undefined||keyPath!==undefined))throw Error();cert=certPem??read(crtPath);key=keyPem??read(keyPath);validateC6Pem(cert,key);}catch{throw Error('Certificado ou chave C6 inválidos');}
 const agent=new Agent({cert,key,rejectUnauthorized:true,minVersion:'TLSv1.2',keepAlive:true,maxSockets:4});
 return Object.freeze({mode:'sandbox',close(){agent.destroy();},request({method,path,headers={},body}){
  if(pixFixtureKey!==undefined&&(!pixVerifyOnly||method==='GET')&&allowPixFixture({method,path,headers,body},pixFixtureKey)){
   // Dedicated immutable synthetic fixture; no payment, refund, or other mutation.
  }else if(method==='GET'&&readBatch===true&&allowedRead(path)){
   if(body!==undefined||Object.keys(headers).some(k=>!['Authorization','Content-Type'].includes(k))||typeof headers.Authorization!=='string'||!/^Bearer [\x21-\x7e]{1,8192}$/.test(headers.Authorization)||headers['Content-Type']!==undefined&&headers['Content-Type']!=='application/x-www-form-urlencoded')throw Error('Formato leitura C6 inválido');
  }else{
   if(method!=='POST'||path!==approvedAt01?.path)throw Error('Somente rotas explicitamente autorizadas');
   if(Object.keys(headers).length!==1||headers['Content-Type']!=='application/x-www-form-urlencoded'||typeof body!=='string'||Buffer.byteLength(body)>8192)throw Error('Formato AT_01 inválido');
   const form=new URLSearchParams(body);if([...form.keys()].length!==3||!form.get('client_id')||!form.get('client_secret')||form.get('grant_type')!=='client_credentials')throw Error('Formulário AT_01 inválido');
  }
  if(!['GET','POST','PUT','PATCH','DELETE'].includes(method)||typeof path!=='string'||!path.startsWith('/')||path.startsWith('//')||/[\\\r\n]/.test(path))throw Error('Requisição inválida');
  const url=new URL(path,origin);
  if(url.origin!==origin||url.hash)throw Error('Destino bloqueado');
  return new Promise((resolve,reject)=>{
   const req=request(url,{method,headers,agent,timeout:10000},res=>{
    let size=0;const chunks=[];
    res.on('data',chunk=>{size+=chunk.length;if(size>1048576){res.destroy();reject(Error('Resposta acima do limite'));}else chunks.push(chunk);});
    res.on('error',()=>reject(Error('Falha na leitura C6')));
    res.on('end',()=>{if(res.statusCode>=300&&res.statusCode<400)return reject(Error('Redirecionamento bloqueado'));resolve({status:res.statusCode,contentType:String(res.headers['content-type']??''),body:Buffer.concat(chunks)});});
   });
   const timer=setTimeout(()=>req.destroy(),10000);req.on('close',()=>clearTimeout(timer));
   req.on('timeout',()=>req.destroy());req.on('error',()=>reject(Error('Falha de transporte C6; resultado incerto para escrita')));
   req.end(body);
  });
 }});
}
export function externalC6Ready(){return false;}
