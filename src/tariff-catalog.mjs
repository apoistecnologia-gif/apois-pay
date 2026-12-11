import {identifier,cents,fail} from './split.mjs';
import {exact} from './security.mjs';
import {quoteTariff} from './tariffs.mjs';
export function tariffProfile(input){
  exact(input,['id','version','kind','fixedCents','basisPoints','payerRole']);
  const id=identifier(input.id,'id');
  if(!/^hml-[A-Za-z0-9_.:-]{1,124}$/.test(id))fail('Perfil fictício obrigatório');
  const version=cents(input.version,'version',false);
  if(version>1000000)fail('Versão inválida');
  const allowed={ride:['driver'],delivery:['merchant','courier'],subscription:['platform']};
  if(!Object.hasOwn(allowed,input.kind)||!allowed[input.kind].includes(input.payerRole))fail('Pagador incompatível');
  const fixedCents=cents(input.fixedCents,'fixedCents'),basisPoints=cents(input.basisPoints,'basisPoints');
  if(basisPoints>10000)fail('Percentual inválido');
  return {id,version,kind:input.kind,fixedCents,basisPoints,payerRole:input.payerRole};
}
export function profileKey(id,version){identifier(id);cents(version,'version',false);if(version>1000000)fail('Versão inválida');return [id,version];}
export function quoteProfile(operation,profile){
  if(operation?.kind!==profile.kind)fail('Modalidade incompatível');
  const payer=operation.recipients?.find(r=>r?.role===profile.payerRole);
  if(!payer)fail('Pagador ausente');
  return {...quoteTariff({operation,tariff:{id:profile.id,fixedCents:profile.fixedCents,basisPoints:profile.basisPoints,payerId:payer.id}}),version:profile.version};
}
