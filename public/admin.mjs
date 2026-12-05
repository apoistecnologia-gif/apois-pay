const el=id=>document.getElementById(id);
let key='',items=[],cursor='',generation=0;
const money=c=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(c/100);
const labels={queued:'Na fila',pending:'Pendente',settled:'Liquidado simulado',failed:'Falha',manual_review:'Revisão manual'};
function render(){
  el('rows').replaceChildren();
  const filtered=items.filter(x=>!el('filter').value||x.state===el('filter').value);
  for(const x of filtered){
    const tr=document.createElement('tr');
    for(const val of [x.reference,x.kind,money(x.totalCents),labels[x.state]??x.state,x.updatedAt]){const td=document.createElement('td');td.textContent=val;tr.append(td);}
    el('rows').append(tr);
  }
  const total=items.reduce((n,x)=>n+BigInt(x.totalCents),0n);
  el('count').textContent=key?String(items.length):'—';
  el('gross').textContent=key?(total<=BigInt(Number.MAX_SAFE_INTEGER)?money(Number(total)):'Acima do limite de exibição'):'—';
  el('review').textContent=key?String(items.filter(x=>x.state==='manual_review').length):'—';
  el('next').disabled=!key||items.length!==100;
}
function disconnect(message='Não conectado'){
  generation++;key='';items=[];cursor='';el('token').value='';el('status').textContent=message;render();
}
async function load(after=''){
  const run=++generation;
  try{
    const res=await fetch('/v1/overview?after='+encodeURIComponent(after),{headers:{Authorization:'Bearer '+key},cache:'no-store'});
    if(!res.ok)throw new Error('Acesso não autorizado ou falha na consulta');
    const data=await res.json();if(run!==generation)return;
    items=data.items;cursor=items.at(-1)?.id??'';el('status').textContent='Conectado · somente leitura';render();
  }catch{if(run===generation)disconnect('Não foi possível consultar. Verifique o token.');}
}
el('connect').addEventListener('click',()=>{key=el('token').value||key;el('token').value='';if(key)load();});
el('disconnect').addEventListener('click',()=>disconnect());
el('filter').addEventListener('change',render);
el('next').addEventListener('click',()=>load(cursor));
render();
