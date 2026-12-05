// Request-scoped actor comes exclusively from authenticated server context.
import {AsyncLocalStorage} from 'node:async_hooks';
const context=new AsyncLocalStorage();
export const withActor=(actor,fn)=>context.run(actor,fn);
export const currentActor=()=>context.getStore()??'system';
