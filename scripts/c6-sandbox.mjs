import {preflight,runAt01} from '../src/c6/sandbox-at01.mjs';
import {writeFileSync} from 'node:fs';
try{
 const mode=process.argv[2];
 if(!['--preflight','--at01'].includes(mode)||process.argv.length>3)throw Error();
 const evidence=mode==='--preflight'?preflight(process.env):await runAt01(process.env);
 const output=JSON.stringify(evidence,null,2);
 // Fixed output path in runner temp, never repository or raw payload.
 if(process.env.RUNNER_TEMP)writeFileSync(process.env.RUNNER_TEMP+'/c6-at01-sanitized.json',output,{mode:0o600,flag:'wx'});
 console.log(output);
 if(mode==='--at01'&&!evidence.bankAuthenticated)process.exitCode=1;
}catch{console.error('C6: execução interrompida por erro de configuração; detalhes suprimidos.');process.exitCode=1;}
