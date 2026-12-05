import {createAsaasSandboxReader} from '../src/asaas-sandbox.mjs';
try{
  const adapter=createAsaasSandboxReader({enabled:process.env.APOIS_PAY_ASAAS_SANDBOX_ENABLED==='true',apiKey:process.env.APOIS_PAY_ASAAS_SANDBOX_KEY});
  console.log(JSON.stringify(await adapter.status(process.argv[2])));
}catch(e){console.error(e.message);process.exitCode=1;}
