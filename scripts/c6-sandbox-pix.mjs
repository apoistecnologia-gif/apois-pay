import {runPixFixture} from '../src/c6/sandbox-pix.mjs';
import {writeFileSync} from 'node:fs';
try{
 const result=await runPixFixture(process.env,{verifyOnly:true});
 if(!process.env.RUNNER_TEMP)throw Error();
 writeFileSync(process.env.RUNNER_TEMP+'/c6-pix-sanitized.json',JSON.stringify(result,null,2),{mode:0o600,flag:'wx'});
 console.log(JSON.stringify({mode:result.mode,auth:result.auth,outcome:result.outcome,items:result.items.map(({code,status,httpStatus,responseBody})=>({code,status,httpStatus,responseBody}))},null,2));
 if(result.outcome!=='charge_qr_validated_no_payment_initiated')process.exitCode=1;
}catch{console.error('C6 Pix: execução interrompida; detalhes suprimidos');process.exitCode=1;}
