// HML only. Immutable event metadata and internal inbox; never sends external messages.
const check=(v,m)=>{if(!v)throw Error(m);};
const id=v=>typeof v==='string'&&/^hml-[A-Za-z0-9_-]{1,80}$/.test(v);
export function auditRecord(o,event,ctx,previousStatus){return {type:event.type,actorId:ctx.actorId,actorRole:ctx.role,previousStatus,decisionId:['REVIEW_WAIVE','REVIEW_SETTLED','REVIEW_UPHOLD'].includes(event.type)?event.decisionId:null,caseVersion:o.caseVersion,at:ctx.now};}
export function inboxAuth(ctx){check(ctx?.mode==='simulation_only'&&['passenger','driver'].includes(ctx.role)&&id(ctx.actorId)&&Number.isSafeInteger(ctx.now)&&ctx.now>=0,'Ator não autorizado');}
export function inboxOptions(q={}){check(q&&Object.keys(q).every(k=>['after','limit'].includes(k)),'Filtro inválido');const {after='',limit=25}=q;check((after===''||id(after))&&Number.isSafeInteger(limit)&&limit>=1&&limit<=100,'Filtro inválido');return {after,limit};}
export function inboxView(eventId,o,a,readAt){return {eventId,rideId:o.rideId,type:a.type,status:o.status,caseVersion:o.caseVersion,createdAt:a.at,readAt:readAt==null?null:Number(readAt),bankVerified:false,externalDelivered:false};}
