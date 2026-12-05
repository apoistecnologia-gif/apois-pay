import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSyntheticFeeExample,compareSyntheticFeeRows} from '../src/c6/fees.mjs';
import {sanitizeC6Evidence} from '../src/c6/evidence.mjs';
test('C_07 parser: example-only, no assumption about units or actual fees',()=>{
 const fee={installment:1,receiving_plan:'D31',total_fee_percentage:'4.11',total_fee_amount:'41.15',net_amount:'958.85',gross_amount:'1042.90'};
 const example={amount:1000,products:[{product_type:'C6PAY_LINK',brands:[{brand_name:'VISA',operations:[{payment_type:'CREDIT',fees:[fee]}]}]}],pix:{total_fee_percentage:0,total_fee_amount:0,net_amount:1000,gross_amount:1000}};
 const parsed=parseSyntheticFeeExample({mode:'simulated',example});
 assert.equal(parsed.contracted,false);assert.equal(parsed.monetaryUnit,'unconfirmed');
 assert.equal(parsed.rows[0].feeAmount,'41.15');
 assert.equal(compareSyntheticFeeRows(parsed.rows[0],{...parsed.rows[0],feeAmount:'42.00'}).feeAmountOrder,-1);
 assert.throws(()=>compareSyntheticFeeRows(parsed.rows[0],{...parsed.rows[0],receivingPlan:'D1'}));
 assert.throws(()=>parseSyntheticFeeExample({mode:'sandbox_authenticated',example}));
});
test('C6 evidence sanitizer excludes known secrets and all arbitrary strings',()=>{
 const sample={access_token:'sensitive',nested:{cpf:'sensitive',status:'sensitive',count:1},pan:123,errors:['sensitive'],authorization:'sensitive'};
 const out=JSON.stringify(sanitizeC6Evidence(sample));
 assert.ok(!out.includes('sensitive'));assert.ok(!out.includes('access_token'));assert.ok(!out.includes('cpf'));assert.ok(!out.includes('pan'));assert.ok(out.includes('"count":1'));
});
