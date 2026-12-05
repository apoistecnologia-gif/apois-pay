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
  return {mode,strict,operators,requireFinancialProfile,storage,port,dbPort,tokens,workerEnabled:bool('APOIS_PAY_SIMULATOR_WORKER',false)};
}
