import {createAsaasSandboxReader} from '../src/asaas-sandbox.mjs';
try{
  const adapter=createAsaasSandboxReader({enabled:process.env.APOIS_PAY_ASAAS_SANDBOX_ENABLED==='true',apiKey:process.env.APOIS_PAY_ASAAS_SANDBOX_KEY});
  const [arg,direction,id]=process.argv.slice(2);
  if(arg==='split'){console.log(JSON.stringify(await adapter.splitStatus(direction,id)));}
  else{console.log(JSON.stringify(await adapter.status(arg)));}
}catch(e){console.error(e.message);process.exitCode=1;}
