// Internal HML quarantine only: no worker, financial transitions or public route.
import {createHash} from 'node:crypto';
import {verifyMercadoPagoOrdersWebhook} from './mercadopago-orders-webhook.mjs';
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function prepareWebhookSignal(config,request,nowMs=Date.now()){
 const v=verifyMercadoPagoOrdersWebhook(config,request,nowMs);
 if(!v.notificationAccepted)return {accepted:false,assessment:v.assessment};
 return {accepted:true,deliveryKey:v.deliveryKey,resourceKey:mpLookupResourceKey({applicationId:config.applicationId,sellerId:config.sellerId,orderId:v.lookupOrderId}),orderId:v.lookupOrderId};
}
export function webhookInboxResult(assessment,more={}){
 return {mode:'hml_webhook_quarantine',assessment,notificationStored:false,lookupPending:false,workerEnabled:false,bankAuthenticated:false,environmentVerified:false,settled:false,accessGranted:false,productionEnabled:false,...more};
}

export function mpLookupResourceKey(scope){
 const {applicationId,sellerId,orderId}=scope??{};
 if(typeof applicationId!=='string'||!/^[1-9][0-9]{0,19}$/.test(applicationId)||typeof sellerId!=='string'||!/^[1-9][0-9]{0,19}$/.test(sellerId)||typeof orderId!=='string'||!/^ORD[A-Za-z0-9]{1,77}$/i.test(orderId))throw Error('Escopo HML inválido');
 return sha(['apois-pay','mp-orders-hml-resource-v1',applicationId,sellerId,orderId]);
}
