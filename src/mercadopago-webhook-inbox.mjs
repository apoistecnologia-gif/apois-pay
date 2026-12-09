// Internal HML quarantine only: no worker, financial transitions or public route.
import {createHash} from 'node:crypto';
import {verifyMercadoPagoOrdersWebhook} from './mercadopago-orders-webhook.mjs';
const sha=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function prepareWebhookSignal(config,request,nowMs=Date.now()){
 const v=verifyMercadoPagoOrdersWebhook(config,request,nowMs);
 if(!v.notificationAccepted)return {accepted:false,assessment:v.assessment};
 return {accepted:true,deliveryKey:v.deliveryKey,resourceKey:sha(['apois-pay','mp-orders-hml-resource-v1',config.applicationId,config.sellerId,v.lookupOrderId]),orderId:v.lookupOrderId};
}
export function webhookInboxResult(assessment,more={}){
 return {mode:'hml_webhook_quarantine',assessment,notificationStored:false,lookupPending:false,workerEnabled:false,bankAuthenticated:false,environmentVerified:false,settled:false,accessGranted:false,productionEnabled:false,...more};
}
