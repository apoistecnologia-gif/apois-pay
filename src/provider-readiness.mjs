// Conservative capability inventory. No external mutation or provider credentials.
const providers=Object.freeze({
 asaas:Object.freeze({transport:'sandbox_read_only',status:'available_for_authorized_test',split:'available_for_authorized_test',pix:'not_implemented',settlement:'unverified',sharedHost:false}),
 getnet:Object.freeze({transport:'blocked',status:'not_implemented',split:'marketplace_access_required',pix:'not_implemented',settlement:'unverified',sharedHost:null}),
 c6bank:Object.freeze({transport:'blocked',status:'mock_only',split:'not_confirmed',pix:'cataloged',settlement:'unverified',sharedHost:null}),
 mercadopago:Object.freeze({transport:'blocked',status:'offline_contract_tested',split:'not_applicable',pix:'monthly_contract_tested',settlement:'unverified',sharedHost:null,purpose:'own_driver_membership',credentialValidation:'pending',issuanceEnabled:false,automaticDebitAllowed:false,historicalHmlEvidence:Object.freeze({date:'2026-12-10',source:'owner_reported_hml',issuance:'observed',authenticatedRead:'observed',webhookBinding:'observed',settlement:'not_verified',inspectionPersistence:'owner_reported_persisted',inspectionClassification:'inspection_only',explicitTestMode:'not_confirmed',lookupAuthorization:'consumed'})}),
 safe2pay:Object.freeze({transport:'blocked',status:'not_implemented',split:'sandbox_limited',pix:'sandbox_unavailable',settlement:'unverified',sharedHost:true})
});
export function providerReadiness(){return Object.entries(providers).map(([provider,p])=>({provider,...p,productionEnabled:false,externalWrites:false,custody:false,authenticatedTest:false}));}
export function assertReadOnlyProvider(provider){
 if(provider!=='asaas')throw new Error('Provedor externo bloqueado');
}
