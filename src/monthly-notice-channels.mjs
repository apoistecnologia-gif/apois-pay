// PAY143: approved time/channel policy, fictional projection only.
import {createHash} from 'node:crypto';
import {previewDriverNoticeIdentity} from './monthly-notice-identity.mjs';
const policy=Object.freeze({version:'pay143',scope:'new_driver_contracts',calendarBasis:'America/Fortaleza',reminderLocalTime:'09:00',expiryTiming:'at_expiry_or_next_check',primaryChannel:'in_app',complementaryChannel:'push',policyApproved:true,deliveryEnabled:false});
export function approvedDriverNoticeChannelPolicy(){return policy;}
export function previewDriverNoticeChannels(input){
 if(!input||Object.getPrototypeOf(input)!==Object.prototype||Object.keys(input).sort().join(',')!=='asOf,hypotheticalContractId,hypotheticalExpiry,hypotheticalPartnerId,pushCompatibility,pushPermission,renewalState,stage')throw Error('Cenário de canais inválido');
 const {pushCompatibility,pushPermission,...scenario}=input;
 if(!['unknown','compatible_hypothetical','incompatible'].includes(pushCompatibility)||!['unknown','allowed_hypothetical','denied'].includes(pushPermission))throw Error('Capacidade fictícia inválida');
 const v=previewDriverNoticeIdentity(scenario);
 // PAY121/PAY137 already validate UTC-03 for the commercial calendar.
 const localHour=new Date(Date.parse(scenario.asOf)-10800000).getUTCHours();
 const eligible=v.candidate!==null&&(v.candidate==='after_expiry'||localHour>=9);
 const key=channel=>createHash('sha256').update(JSON.stringify(['apois-pay','driver-notice-channel-v1',v.noticeKey,channel])).digest('hex');
 const channels=[];
 if(eligible){
  channels.push(Object.freeze({channel:'in_app',key:key('in_app'),primary:true,requiresInternalRecord:false}));
  if(pushCompatibility==='compatible_hypothetical'&&pushPermission==='allowed_hypothetical')
   channels.push(Object.freeze({channel:'push',key:key('push'),primary:false,requiresInternalRecord:true}));
 }
 const assessment=v.candidate===null?'no_candidate':!eligible?'before_notice_time':'candidate_only';
 return Object.freeze({...v,channelPolicyVersion:policy.version,assessment,eligibleHypothetically:eligible,channels:Object.freeze(channels),noticeCenterAvailable:true,scheduled:false,delivered:false,deliveryEnabled:false,networkAllowed:false});
}
