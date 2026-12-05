import {catalog,documentSha256,getCase} from '../src/c6/catalog.mjs';
import {runC6Mock} from '../src/c6/mock.mjs';
import {mkdirSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
const args=process.argv.slice(2);
if(args.length===1&&args[0]==='--list'){console.log(JSON.stringify(catalog,null,2));}
else if(args[0]==='--mock'&&(args.length===1||args.length===2)){
 const cases=args[1]?[getCase(args[1])]:catalog;
 const results=[];for(const c of cases)results.push(await runC6Mock(c.code));
 const report={documentSha256,mode:'simulated',bankAuthenticated:false,generatedAt:new Date().toISOString(),results};
 mkdirSync('artifacts/c6-mock',{recursive:true,mode:0o700});
 const file='artifacts/c6-mock/'+randomUUID()+'.json';writeFileSync(file,JSON.stringify(report,null,2),{flag:'wx',mode:0o600});
 console.log(JSON.stringify({file,mode:report.mode,summary:Object.fromEntries(['passed','failed','blocked','not_applicable'].map(s=>[s,results.filter(r=>r.status===s).length]))}));
 if(results.some(r=>r.status==='failed'))process.exitCode=1;
}else{console.error('Uso: --list | --mock [codigo]. Sandbox externo bloqueado; nenhum resultado oficial.');process.exitCode=1;}
