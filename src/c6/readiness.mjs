import {catalog,modules} from './catalog.mjs';
// Reviewed historical matrix, not a live connection, credential check, or approval.
const observed=Object.freeze({AT_01:'validated_with_caveat',AP_02:'validated',C_07:'validated',E_01:'validated',E_02:'validated',P_01_01:'divergent_http',P_01_04:'validated',P_01_05:'validated',P_02_04:'validated',P_03_04:'http_failure',P_04_02:'validated',P_05_02:'validated',TR_01:'schema_unconfirmed',TR_02:'schema_unconfirmed'});
export function historicalHomologation(){
 const entries=catalog.filter(c=>Object.hasOwn(observed,c.code));
 return {asOfDate:'2026-12-08',source:'docs/C6-HOMOLOGATION-MATRIX.md',classification:'historical_reviewed_sandbox',tableCases:63,observed:entries.length,locallyValidated:entries.filter(c=>observed[c.code].startsWith('validated')).length,divergentOrUnconfirmed:entries.filter(c=>!observed[c.code].startsWith('validated')).length,bankApprovalVerified:false,productionAuthorizationVerified:false,receiptVerified:false,modules:modules.map(module=>({module,priority:['auth','statement','pix'].includes(module)?'phase_1':module==='automatic'?'phase_2':'deferred',observed:entries.filter(c=>c.module===module).length,validated:entries.filter(c=>c.module===module&&observed[c.code].startsWith('validated')).length}))};
}
export function c6Readiness(){
 return {provider:'c6bank',mode:'simulation_only',environment:'sandbox_pending',productionEnabled:false,connection:'blocked',authentication:'not_tested',credentialsConfigured:false,scopesGranted:[],enabledApis:[],officialCases:catalog.length,authenticatedTests:0,historicalHomologation:historicalHomologation(),modules:modules.map(module=>({module,cases:catalog.filter(c=>c.module===module).length,state:'mock_only'})),fees:'not_available',webhooks:'blocked',reconciliation:'not_verified',failureHistory:[],evidence:'local_mock_only',split:'not_confirmed',custody:false};
}
