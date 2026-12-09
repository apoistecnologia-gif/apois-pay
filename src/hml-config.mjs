// CLI configuration is fail-closed. Compatibility mode exists only for isolated legacy fixtures.
import {secret} from './security.mjs';
export function hmlConfig(env=process.env){
  const mode=env.APOIS_PAY_HML_MODE||'strict';
  if(!['strict','legacy-fixtures'].includes(mode))throw new Error('Modo HML inválido');
  const strict=mode==='strict';
  const bool=(name,defaultValue)=>{const v=env[name];if(v===undefined||v==='')return defaultValue;if(v!=='true'&&v!=='false')throw new Error('Configuração booleana inválida: '+name);return v==='true';};
  let operators;
  if(env.APOIS_PAY_HML_OPERATORS_JSON){try{operators=JSON.parse(env.APOIS_PAY_HML_OPERATORS_JSON);}catch{throw new Error('Configuração de operadores inválida');}}
  if(strict&&(!Array.isArray(operators)||!operators.length))throw new Error('Operadores individuais obrigatórios em HML estrito');
  if(strict&&(env.APOIS_PAY_API_TOKEN||env.APOIS_PAY_AUDITOR_TOKEN||env.APOIS_PAY_ADMIN_TOTP_HEX))throw new Error('Credenciais legadas proibidas em HML estrito');
  if(!strict&&operators===undefined)secret(env.APOIS_PAY_API_TOKEN);
  const requireFinancialProfile=bool('APOIS_PAY_REQUIRE_FINANCIAL_PROFILE',strict);
  if(strict&&!requireFinancialProfile)throw new Error('Perfil financeiro obrigatório em HML estrito');
  const storage=env.APOIS_PAY_STORAGE||'sqlite';if(!['sqlite','postgres'].includes(storage))throw new Error('Armazenamento inválido');
  const port=Number(env.PORT||3215),dbPort=Number(env.APOIS_PAY_HML_DB_PORT||55432);
  if(![port,dbPort].every(v=>Number.isInteger(v)&&v>=1&&v<=65535))throw new Error('Porta inválida');
  const tokens=Object.fromEntries(Object.entries({admin:env.APOIS_PAY_API_TOKEN,rides:env.APOIS_PAY_RIDES_TOKEN,deliveries:env.APOIS_PAY_DELIVERIES_TOKEN,billing:env.APOIS_PAY_BILLING_TOKEN,auditor:env.APOIS_PAY_AUDITOR_TOKEN}).filter(([,v])=>v));
  const mpEnabled=bool('APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_ENABLED',false);
  const mpConfirmed=bool('APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_CONFIRM',false);
  const mpSecret=env.APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_SECRET||'';
  const mpApplication=env.APOIS_PAY_MERCADOPAGO_TEST_APPLICATION_ID||'';
  const mpSeller=env.APOIS_PAY_MERCADOPAGO_TEST_SELLER_ID||'';
  if(mpSecret){secret(mpSecret);if(!/^[\x21-\x7e]{32,512}$/.test(mpSecret))throw new Error('Segredo de webhook Mercado Pago deve ser ASCII imprimível');}
  if(mpApplication&&!/^[1-9][0-9]{0,19}$/.test(mpApplication))throw new Error('ID de aplicação Mercado Pago inválido');
  if(mpSeller&&!/^[1-9][0-9]{0,19}$/.test(mpSeller))throw new Error('ID de vendedor Mercado Pago inválido');
  const otherSecrets=[...Object.values(tokens),...(Array.isArray(operators)?operators.map(operator=>operator?.token):[]),env.APOIS_PAY_SIMULATOR_WEBHOOK_KEY,env.APOIS_PAY_SIMULATOR_REPORT_KEY,env.APOIS_PAY_SIMULATOR_ADJUSTMENT_KEY,env.APOIS_PAY_ASAAS_SANDBOX_KEY,env.APOIS_PAY_HML_APP_PASSWORD,env.APOIS_PAY_HML_DB_PASSWORD,env.APOIS_PAY_ADMIN_TOTP_HEX].filter(Boolean);
  if(mpSecret&&otherSecrets.includes(mpSecret))throw new Error('Segredo de webhook Mercado Pago deve ser exclusivo');
  if(mpEnabled&&(!mpConfirmed||!mpSecret||!mpApplication||!mpSeller))throw new Error('Webhook Mercado Pago TEST exige confirmação, segredo e IDs independentes');
  const mercadoPagoWebhook={enabled:mpEnabled,environment:'hml',confirmTestWebhook:mpConfirmed,secret:mpSecret,applicationId:mpApplication,sellerId:mpSeller};
  return {mode,strict,operators,requireFinancialProfile,storage,port,dbPort,tokens,mercadoPagoWebhook,workerEnabled:bool('APOIS_PAY_SIMULATOR_WORKER',false)};
}
