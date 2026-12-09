# C6 — mensalidades próprias APOIS, Jornada 2 (revisão 08/12/2026)
Escopo exclusivo: mensalidades de motoristas/estabelecimentos para a própria APOIS. Sem comissão/custódia/repasse de corridas, cartão, transferência ou produção. Não substituir motor interno.

## Fonte reaberta
Roteiro de Testes – C6 Developers v3.0, páginas 63–66 (PA_02); Pix Automático OpenAPI 1.0.0 (3.1.1), Autenticação 1.1.3, Pix 3.0.1, textos originais recuperados da biblioteca e lidos novamente. Raw-byte materialization indisponível neste contexto; não foi possível recomputar SHA-256 dos arquivos originais nesta rodada. Hashes históricos permanecem em C6-HML.md. Nenhum original, CPF/CNPJ de exemplo ou credencial foi versionado.

## Operações e divergências
| Caso | OpenAPI | Esperado OpenAPI | Gate |
|---|---|---|---|
| PA_02_01 | POST /v2/pix/locrec | 201 | ID alocado, escrita não idempotente: âncora externa persistente antes da tentativa; não repetir em resultado incerto |
| PA_02_02 | POST /v2/pix/rec | 201 | Devedor sintético autorizado pelo banco, contrato/calendário/valor/loc conferidos |
| PA_02_03 | PUT /v2/pix/webhookrec | 200 | Roteiro pede POST/201; confirmar e implantar receptor segregado autenticado antes de configurar |
| PA_02_04 | GET /v2/pix/rec/{idRec} | 200 | ID conhecido, consulta sem txid para Jornada 2 |
| Extra | PUT /v2/pix/cobr/{txid} | 201 | Só com consentimento confirmado em consulta independente |
| Extra | GET /v2/pix/cobr/{txid} | 200 | Identidade, valor, competência e liquidação a reconciliar |
| Extra | POST /v2/pix/cobr/{txid}/retentativa/{data} | 201 | Falha comprovada e política de retentativa autorizada |
| Extra | PATCH /v2/pix/rec/{idRec} | 200 | Revogação/cancelamento de fixture própria conhecida, verificar depois |

RecBase.required inclui idRec e retentativa, mas exemplos POST omitem idRec e usam politicaRetentativa. PayloadLocationRecGerada.required inclui tipo, mas não há propriedade tipo declarada e exemplo omite. RecSolicitada.loc é allOf de PayloadLocationRecId (inteiro), exemplos numéricos; RecCompleta.loc objeto. Jornada 2 retorna dadosQR.jornada=JORNADA_2 e pixCopiaECola quando dados necessários existem; QR não é consentimento. Estados documentados CRIADA/APROVADA/REJEITADA/EXPIRADA/CANCELADA. Não usar exemplos de CPF/CNPJ como fixture nem inventar um idRec. Não registrar webhook em URL não homologada ou interpretar evento não autenticado como prova.

Auth mTLS sandbox seg–sex 07h–22h, timezone não explícito na fonte; Brasília adotada como convenção de agendamento conservadora, não SLA. Token em memória, não imprimir. GET /rec e /cobr retornaram 404 no lote anterior; não presumir falta de escopo. C6 auth histórico inclui rec.read/write, cobr.read/write, payloadlocationrec.write; outros três escopos ocultados. Confirmar payloadlocationrec.read e webhook aplicável, sem divulgar token. TR_01/02 HTTP200 schema não confirmado; diagnóstico futuro só formato/nomes allowlist/tipos, sem dados. P_03_04 502 não autoriza retry de escrita. Sem repetição da cobrança imediata anterior: P_01_01 200 vs 201; P_01_04 200 independente. PATCH de cancelamento documentado, mas não autorizado automaticamente: primeiro status atual, recebimentos e vínculo exclusivo da fixture. Não criar novo txid para contornar divergência.

## Implementação local
src/c6/monthly-contract.mjs registra operações, gates e divergências; valida forma candidata de location/recorrência, vínculo, calendário, valor e CRC com dados sintéticos; saída sem IDs/QR/dados bancários. Não é validador OpenAPI completo, não autentica resposta nem confirma consentimento. Gate sempre false para rede/escrita. Diagnóstico de resposta de consultas existentes exporta só tipos/contagens allowlist. Não alterado transporte, workflow sandbox ou marker. CI unitária sem segredos.

## Próximo passo
Resolver divergências com documentação/banco, identificar fixture sintética permitida, persistir intenção única e resultado com âncora independente antes de POST não idempotente, consulta após resultado incerto, não repetir. Preparar receptor autenticado de notificações sem ativá-lo. Somente sandbox autorizado; recibos conciliados e consentimento independente antes de habilitar cobrança de mensalidades. Renovação/carência/inadimplência sem bloquear corrida em curso ou impor política não aprovada. Roteiro não preenchido nesta rodada; só evidência bancária real sanitizada verificável deve preencher resultados. Nenhum envio ao banco, nova chamada externa ou alteração dos apps.

## Diário one-shot de laboratório — rodada seguinte
lab/c6-monthly-intent.mjs: duas bases SQLite distintas, identidade explícita, inicialização exclusiva, append-only, hash encadeado, transações BEGIN IMMEDIATE, autoridade de reserva gravada antes da projeção no diário, recuperação da projeção perdida e recusa de âncora atrasada/divergente. Fixture HML única fixa, location antes de recurrence; uma reserva por operação, observação sintética, reconciliação sintética separada. Crash depois da reserva ou resultado incerto/404 não libera nova tentativa. O resultado da simulação não autoriza cobrança, rede nem consentimento. Dois arquivos locais não constituem âncora externa independente: restauração simultânea dos dois ou administrador privilegiado pode contornar o modelo; necessária autoridade externa durável com CAS e identidade autenticada antes de habilitar transporte. Nenhum banco real ou segredo usado. Testes incluem reabertura, restauração de diário/âncora, dois handles, referência divergente e imutabilidade. Sem integração a banco PG de produção.
A fixture Pix imediata histórica passou a ter transporte exclusivamente GET, mesmo se chamado com verifyOnly:false; o executor externo recusa explicitamente modo de criação. Código histórico de criação preservado apenas para testes offline com transporte fictício; não reemitir. Não alterar workflow/marker bancário. Cancelamento continua bloqueado até revisão/status atual e autorização específica.
