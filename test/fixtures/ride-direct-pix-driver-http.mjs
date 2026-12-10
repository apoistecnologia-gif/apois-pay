// Test fixture only. Not a production server, app endpoint or bank integration.
import {createServer} from 'node:http';
import {once} from 'node:events';

export async function startDriverStatusFixture({mode,client}={}){
 if(mode!=='simulation_only'||typeof client?.driverStatus!=='function')throw Error('HML only');
 let inFlight=0;
 const send=(res,status,data)=>{
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(data));
 };
 const server=createServer({maxHeaderSize:4096},async(req,res)=>{
  const port=server.address().port;
  if(req.headers.host!=='127.0.0.1:'+port||req.headers.origin||req.headers['transfer-encoding']||
    (req.headers['content-length']!==undefined&&req.headers['content-length']!=='0')){
   req.resume();return send(res,400,{error:'INVALID_HML_REQUEST'});
  }
  const match=/^\/hml\/driver\/rides\/(hml-[A-Za-z0-9_-]{1,80})\/payment-status$/.exec(req.url??'');
  if(req.method!=='GET'||!match)return send(res,404,{error:'HML_ROUTE_NOT_FOUND'});
  const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization??'')?.[1];
  if(!token)return send(res,401,{error:'HML_AUTH_REQUIRED'});
  if(inFlight>=8)return send(res,429,{error:'HML_BUSY'});
  inFlight++;
  try{
   const status=await client.driverStatus(token,{rideId:match[1]});
   return send(res,200,status);
  }catch{
   // Same response for unauthorized, expired and unknown ride; never echo exceptions.
   return send(res,404,{error:'HML_RESOURCE_UNAVAILABLE'});
  }finally{inFlight--;}
 });
 server.requestTimeout=5000;server.headersTimeout=3000;
 server.listen(0,'127.0.0.1');await once(server,'listening');
 return {port:server.address().port,address:server.address().address,
  close:()=>new Promise((resolve,reject)=>server.close(e=>e?reject(e):resolve()))};
}
