import {openMonthlyIntent} from '../../lab/c6-monthly-intent.mjs';
// Child is limited to the synthetic SQLite fixture; no network, secret or bank call.
const o=JSON.parse(process.argv[2]);const a=openMonthlyIntent(o);
process.send({ready:true});process.once('message',()=>{
 try{const result=a.claim('location');a.close();process.send({newClaim:result.newClaim},()=>process.disconnect());}
 catch{a.close();process.send({failed:true},()=>{process.exitCode=3;process.disconnect();});}
});
