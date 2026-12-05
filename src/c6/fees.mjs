// C_07 example field names only; no contracted prices or guessed unit conversions.
// Strict parser for the example shape, not an assertion of the current bank schema.
const decimal=v=>{
 const s=typeof v==='string'?v:typeof v==='number'&&Number.isFinite(v)?String(v):'';
 if(!/^\d{1,12}(?:\.\d{1,8})?$/.test(s))throw Error('Valor de tarifa inválido');
 return s;
};
const cmp=(a,b)=>{const scale=s=>{const [i,d='']=s.split('.');return BigInt(i)*100000000n+BigInt(d.padEnd(8,'0'));};return scale(a)<scale(b)?-1:scale(a)>scale(b)?1:0;};
export function parseSyntheticFeeExample(body){
 if(body?.mode!=='simulated'||!body.example||!Array.isArray(body.example.products)||body.example.products.length>30)throw Error('Somente exemplo sintético C_07');
 const e=body.example, rows=[];
 const add=(product,brand,payment,fee)=>{
  if(!fee||!Number.isSafeInteger(fee.installment)||fee.installment<1||fee.installment>100||typeof fee.receiving_plan!=='string'||fee.receiving_plan.length>40)throw Error('Condição de recebimento inválida');
  rows.push({product,brand,payment,installments:fee.installment,receivingPlan:fee.receiving_plan,feePercentage:decimal(fee.total_fee_percentage),feeAmount:decimal(fee.total_fee_amount),netAmount:decimal(fee.net_amount),grossAmount:decimal(fee.gross_amount)});
  if(rows.length>500)throw Error('Exemplo excede limite');
 };
 for(const p of e.products){
  if(typeof p.product_type!=='string'||!Array.isArray(p.brands))throw Error('Produto inválido');
  for(const b of p.brands){
   if(typeof b.brand_name!=='string'||!Array.isArray(b.operations))throw Error('Bandeira inválida');
   for(const o of b.operations){
    if(typeof o.payment_type!=='string'||!Array.isArray(o.fees))throw Error('Operação inválida');
    for(const fee of o.fees)add(p.product_type,b.brand_name,o.payment_type,fee);
   }
  }
 }
 return {mode:'simulated',contracted:false,monetaryUnit:'unconfirmed',amount:decimal(e.amount),rows,pix:e.pix?{feePercentage:decimal(e.pix.total_fee_percentage),feeAmount:decimal(e.pix.total_fee_amount),netAmount:decimal(e.pix.net_amount),grossAmount:decimal(e.pix.gross_amount)}:null};
}
// Compare like-for-like receiving conditions only; no automatic routing or bank fee application.
export function compareSyntheticFeeRows(a,b){
 if(!a||!b||['product','brand','payment','installments','receivingPlan'].some(k=>a[k]!==b[k]))throw Error('Condições não comparáveis');
 return {mode:'simulated',contracted:false,feePercentageOrder:cmp(decimal(a.feePercentage),decimal(b.feePercentage)),feeAmountOrder:cmp(decimal(a.feeAmount),decimal(b.feeAmount))};
}

// Fixed illustrative C_07 values from pp. 23–24, not a live quote.
export function c6DocumentFeeExample(){
 const fee=(receiving_plan,total_fee_percentage,total_fee_amount,net_amount,gross_amount)=>({installment:1,receiving_plan,total_fee_percentage,total_fee_amount,net_amount,gross_amount});
 const example={amount:1000,products:[{product_type:'C6PAY_LINK',brands:[{brand_name:'VISA',operations:[
 {payment_type:'CREDIT',fees:[fee('D31','4.11','41.15','958.85','1042.9')]},
 {payment_type:'DEBIT',fees:[fee('D1','1.92','19.25','980.75','1019.62')]}
 ]}]}],pix:{total_fee_percentage:0,total_fee_amount:0,net_amount:1000,gross_amount:1000}};
 return {...parseSyntheticFeeExample({mode:'simulated',example}),source:'C6 Developers v3.0 C_07, pp. 23–24',bankAuthenticated:false,commercialQuote:false};
}
