import {runReadBatch} from '../src/c6/sandbox-read.mjs';
import {writeFileSync} from 'node:fs';
try{
 const result=await runReadBatch(process.env);
 const output=JSON.stringify(result,null,2);
 if(!process.env.RUNNER_TEMP)throw Error();
 writeFileSync(process.env.RUNNER_TEMP+'/c6-read-sanitized.json',output,{mode:0o600,flag:'wx'});
 // Logs: status only. Financial details remain in private short-retention artifact.
 console.log(JSON.stringify({mode:result.mode,auth:result.auth,items:result.items.map(({code,status,httpStatus,networkAttempted})=>({code,status,httpStatus,networkAttempted}))},null,2));
 if(!result.auth.bankAuthenticated||!result.items.length)process.exitCode=1;
}catch{console.error('Lote C6 interrompido; detalhes suprimidos.');process.exitCode=1;}
