# Mensalidades próprias — contrato de fronteiras para conciliação (PAY133)

**Estado:** especificação candidata, não autorização de implantação, não migration, não executor. Escopo: novas mensalidades individuais Motorista, R$ 99,90, Pix convencional, sem comissão por corrida; preservar legados e Entregas. C6 e Mercado Pago continuam adaptadores independentes. Não substituir o motor existente.

## Separação obrigatória

| Camada | Conteúdo e responsabilidade | Autoridade atual |
| --- | --- | --- |
| Obrigação | Identidade interna do contrato, parceiro, competência explícita, valor em centavos, moeda, provedor, snapshot e referência estáveis. | Reserva HML existente; não prova emissão ou pagamento. |
| Vínculo de emissão | Referência original e IDs ordem/pagamento obtidos no canal privado autorizado; impedir vínculo cruzado, duplicação e troca de provedor silenciosa. | Fixtures sintéticas no store e recibo TEST privado separado. |
| Observação | Origem, modo, instante, escopo, resultado da consulta, valores explícitos, digest e vínculo de tentativa. Webhook sinaliza necessidade de verificação, não baixa. | PAY126 inspection_only, proprietário relatou persistência; não importar como liquidação. |
| Evidência de autoridade | Futuro registro verificado no servidor, proveniência e identidade do ambiente, situação financeira efetivamente comprovada, valores e identidade do vínculo. | Ausente. Requer definição/validação de fonte confiável e autorização. |
| Aplicação de vigência | Futuro efeito único e transacional por obrigação e evidência financeira autorizada; histórico imutável, cálculo de âncora PAY121, atualização do contrato coerente. | Somente aritmética fictícia PAY129/PAY131. |
| Projeção operacional | Separar estado financeiro, perfil, documentos, suspensão e corrida ativa; próprio motorista, sem dados internos. | Modelo reduzido de Auth/RLS/ACL provado, integração real pendente. |

Não promover uma camada à seguinte por mera presença de identificador, status, digest, webhook, fixture ou declaração do cliente. Não construir autoridade a partir de campos booleanos arbitrários. A prova privada de TEST não é fonte para acesso. A autorização de GET PAY126 está consumida; não repetir, não recriar Pix, não preencher claims/results antigos.

## Requisitos de armazenamento futuro

- Registro de observação independente da obrigação e da vigência, append-only, vinculado ao snapshot original e à tentativa; conservar classificação e proveniência, sem dados de credencial, QR ou corpo bancário bruto em painel.
- Identidade da evidência deve ser derivada e verificada em canal confiável, não fornecida como autoridade pelo app. Origem de confirmação efetiva e distinção TEST/produção ainda precisam ser demonstradas.
- Chave de identidade de pagamento deve impedir reuso entre contratos e competências, com escopo inequívoco de instituição/conta/ambiente. Não assumir que IDs de provedores diferentes compartilham namespace.
- A eventual aplicação deve serializar por contrato, exigir unicidade da obrigação e da evidência utilizada, gravar efeito e estado em uma transação e tornar replay idêntico sem efeito adicional. Conflito permanece sem efeito. PAY129/PAY131 demonstram apenas aritmética concorrente com fixtures.
- Relógio de confirmação de fonte autorizada é distinto de data de observação, vencimento e competência. Usar instantes UTC e calendário comercial aprovado PAY121. Não inferir paidThrough de competência, nem conceder carência implícita.
- Acesso de runtime mínimo, sem UPDATE/DELETE/TRUNCATE do histórico; segregação de credenciais e ambiente; backup/restauração e política de retenção devem ser definidos antes de implantação. Não expor IDs internos, recibos ou segredos ao app.

## Critérios de aceitação e pendências

| Caso | Resultado exigido |
| --- | --- |
| Webhook isolado, fixture ou PAY126 | Não conceder baixa ou vigência. |
| Identidade, escopo, valor ou modo divergente/inconclusivo | Sem efeito financeiro. |
| Evidência ausente ou não verificável | Sem efeito financeiro. |
| Repetição ou concorrência | Não acrescentar vigência mais de uma vez. |
| Falha de escrita | Nenhum efeito parcial. |
| Renovação antecipada comprovada | Preservar período restante e âncora conforme PAY121. |
| Renovação tardia comprovada | Regra de calendário PAY121; não retroagir acesso. |
| Competência antiga chegando após outra ou lacuna de competências | Política de ordenação operacional ainda não definida; não aplicar automaticamente. |
| Divergências, estornos e devoluções | Pendência histórica seção23 preservada; nenhuma implementação ou ação nesta rodada. |

Próximo gate: identificar fonte autorizada de confirmação independente e contrato de persistência HML segregado antes de integrar aplicação de vigência. Nenhum novo GET/POST ou alteração de ambiente é necessário para esta especificação. Não alterar contratos históricos, Entregas, cartografia, apps, produção ou regras comerciais não aprovadas. Avisos e carência permanecem indefinidos. O painel administrativo nesta rodada exibe apenas histórico relatado, não estado financeiro operacional.


## Revisão da documentação oficial Mercado Pago — PAY134 (10/12/2026)
- Referência GET Orders: https://www.mercadopago.com.br/developers/pt/reference/online-payments/checkout-api/get-order/get. A especificação e o exemplo consultados não listam live_mode; a ausência não prova TEST nem produção. created_date e last_updated_date são criação e última atualização da order, não necessariamente instante de crédito. Documenta transactions.chargebacks; nenhum estado contestado deve ser promovido a crédito conciliado. O exemplo é ilustrativo, não fixture mensal real.
- Notificações: https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/notifications. Exemplo contém live_mode na notificação e painel separa Teste/Produção; validação de assinatura e consulta independente permanecem necessárias. Não confundir modo da notificação com prova independente de saldo.
- Credenciais: https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/resources/credentials?scope=prod. Segregar credenciais por ambiente, token no header. Atestação do operador não constitui prova automática de ambiente.
- Relatórios: https://www.mercadopago.com.br/developers/pt/docs/reports/account-money/report-fields e https://www.mercadopago.com.br/developers/pt/docs/reports/introduction. Dinheiro em conta documenta EXTERNAL_REFERENCE (pode faltar), SOURCE_ID, USER_ID, ORDER_ID, TRANSACTION_TYPE, TRANSACTION_AMOUNT/CURRENCY, TRANSACTION_DATE e tarifas; SETTLEMENT significa pagamento aprovado no glossário. Relatório Liberações informa saldo disponível. Candidato a fonte complementar de conciliação contábil, não requisito de esperar saque para liberar serviço, nem mapeamento comprovado dos IDs Orders/Pix. Não solicitar, criar, baixar ou consultar relatório de conta nesta rodada. Origem, vinculação e timestamp de crédito precisam ser demonstrados em ambiente autorizado antes de uso.
Candidato funcional somente HML: inspectMonthlyPixOrder rejeita live_mode presente diferente de false e chargebacks presente não vazio/malformado; ausência mantém credited_shape_only se demais campos compatíveis, mas todas flags de autoridade permanecem false. Fixture R$50 e scripts privados pinados intocados. Histórico PAY126 permanece inspection_only, autorização consumida. Sem baixa, revisão/devolução operacional, alteração seção23 ou novo GET/Pix.


## Política de avisos aprovada — PAY137
Proprietário aprovou marcos 5 dias, 1 dia, no vencimento e após expiração. Escopo novas mensalidades Motorista, sem alteração de legados/Entregas. Prévia pura usa data comercial de Brasília (America/Fortaleza, conforme PAY121) e instante de término da vigência hipotética, nunca competência. No instante de expiração, categoria após expiração prevalece, sem carência. Supressão para renovação hipotética já concluída ou incerta; corrida ativa preservada. Candidato não representa envio ou repetição: horário, canal, persistência de deduplicação e recuperação de eventos perdidos ainda não definidos. Sem worker, emissão, bloqueio, baixa ou integração. Não utilizar o resultado como autorização operacional. Seção23 e PAY126 consumida preservadas.


## Identidade de aviso HML — PAY139
PAY137 aprovado em push48686108244/PR48686113731. Novo previewDriverNoticeIdentity gera chave determinística por contrato fictício, destinatário fictício, instante de fim de vigência e marco aprovado. Reobservações do mesmo marco não mudam a chave, inclusive após expiração; nova vigência ou outro destinatário gera chave diferente. Não é controle persistente, entrega ou prova financeira; nenhuma autorização operacional. Antes de integrar, definir origem confiável da identidade do contrato/ciclo, canal, horário, recuperação de avisos perdidos e deduplicação durável; não presumir que chave de hash sozinha garanta entrega exatamente uma vez. Nenhuma alteração de contratos antigos ou Entregas.


## Histórico descartável de candidatos — PAY140
PAY139 aprovado em push48686694925/PR48686701747. Laboratório SQLite privado com unicidade e append-only, reabertura e replay, separa quatro marcos por ciclo fictício. Registro significa candidato observado, não envio. Nenhuma fila operacional ou garantia de entrega exatamente uma vez; canal, horário, tratamento de perda e fonte de identidade real ainda pendentes. Não utilizar para bloquear ou liberar motorista.


## Inventário de canal de aviso — PAY142
PAY140 aprovado em push48687492531 e PR48687499975. Superapp hml/vps-cartography-apps-20261201 HEAD ad2a09d8ec9d80d5012db5a4c57b9561f77222a4 inspecionado somente leitura: fix-report03-motorista-notifications-v1.mjs aponta notification_logs.user_id para public.users.id, com preferências/supressões; api/admin/notifications.js usa permissão notifications.send e evento admin.broadcast via send-ride-push; não reaproveitar envio em massa para cobrança individual. validate-rides-push-firebase.mjs exige correspondência de projeto no build quando opt-in, não demonstra ativação. Migration 20261031 QA_NOT_APPLIED usa public.notifications, não confirma compatibilidade com notification_logs. GPS persistente é canal operacional distinto. Proposta pendente de decisão: caixa interna individual, push complementar se capacidade validada, sem novo serviço pago; 09h Brasília nos marcos 5/1/0, após expiração pelo instante, preservando corrida ativa. Sem dados sensíveis no push, autenticação para consulta, idempotência por evento/canal, fonte de identidade servidor e revalidação antes de entrega. Firebase aceito não equivale a entrega ao aparelho; nenhum token ou endpoint real consultado. Global BHO433 não comprova aprovação física 14042, ramo consultado não equivale ao APK final. Não alterar apps até gate de integração, não ativar worker ou enviar mensagem nesta rodada.


## Horário e canais aprovados — PAY143
Proprietário aprovou caixa interna e push complementar, 09h Brasília e após expiração. Prévia pura PAY143 deriva candidatos por canal a partir de PAY139; 5/1/0 somente na data comercial, a partir de 09h e antes do fim; após expiração não espera 09h. Interpretação técnica sem recuperação de marcos perdidos em outros dias nesta prévia; política operacional ainda não definida. Push só em capacidade/permissão hipotéticas compatíveis e exige futuro registro interno; nenhuma entrega ou persistência de canal. Chaves distintas por canal, estáveis em replay, sem garantia de entrega. Manter acesso à caixa interna mesmo após expiração, sem alterar app nesta rodada. Sem broadcast, SMS, WhatsApp, e-mail, token ou endpoint. Integração real depende de gates, não presumir Firebase ativo.


## Histórico por canal — PAY145
PAY143 homologado em push48688716503/PR48688723914. Laboratório SQLite descartável registra candidatos por canal com unicidade, vínculo complementar ao primário do mesmo aviso e transações independentes. Reabertura/replay, capacidade hipotética tardia e supressões testados sem apagar história. Registro não significa envio e não autoriza push. Não houve implementação de fila, recuperação de falha externa, credencial, token, endpoint ou integração. CI pendente; os gates de confirmação financeira, identidade real, compatibilidade e homologação física continuam obrigatórios.


## Revalidação pública e perguntas em aberto — PAY146
PAY145 aprovado em push48690284310/PR48690291634; fase experimental de avisos encerrada. Verificação direta das páginas públicas do Mercado Pago em 10/12/2026 Brasília: GET https://www.mercadopago.com.br/developers/pt/reference/online-payments/checkout-api/get-order/get descreve created_date e last_updated_date, pesquisa textual sem date_approved ou live_mode, e exemplo chargebacks; https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/notifications exemplifica live_mode e separação Teste/Produção; https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-management/status/order-status e https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/payment-management/status/transaction-status descrevem processed/accredited como crédito. Isso não torna um teste em saldo real. https://www.mercadopago.com.br/developers/pt/docs/reports/account-money/report-fields descreve SOURCE_ID alfanumérico possível, ORDER_ID Numeric(19), TRANSACTION_DATE como criação da transação, EXTERNAL_REFERENCE potencialmente ausente. Não converter ORD/PAY para número, não inferir correspondência ou data de crédito, nem exigir relatório como único caminho antes de esclarecimento.

Perguntas a esclarecer com suporte oficial (rascunho, não enviado): (1) Como comprovar de forma inequívoca o ambiente da resposta GET Orders quando live_mode não é devolvido? (2) Qual campo ou recurso oficial fornece instante de crédito/aprovação Pix Orders, distinto da criação e atualização? (3) Qual o vínculo documentado entre IDs ORD/PAY alfanuméricos e SOURCE_ID/ORDER_ID do relatório Dinheiro em conta, e o relatório admite registros de teste? (4) Qual evidência recomendada para conciliação Pix individual sem aguardar saque/liberação do saldo? Não enviar credenciais, payloads, QR, identificadores reais ou dados pessoais no rascunho. Não contatar provedor ou executar consulta nesta rodada. Seção23 e PAY126 consumida preservadas.


## Relógios distintos e suporte técnico — PAY147
Revalidação pública desta rodada: https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/resources/credentials informa credenciais TEST/produção segregadas e prefixo APP_USR também no TEST; prefixo isolado não identifica ambiente. Exemplo de verificação SDK na página notifications recebe assinatura, request ID, data.id e segredo, não body completo. Não tratar live_mode do body como prova criptográfica independente. PAY126 continua inspection_only. Rascunho de consulta em docs/MP-ORDERS-SUPPORT-DRAFT.md, não enviado. Proposta ainda não aprovada: caso o provedor não ofereça instante efetivo de crédito, adotar separadamente a primeira confirmação independente autorizada persistida pelo servidor como base comercial de início para renovação tardia, preservando a vigência restante antecipada; não usar horário de simples recebimento/consulta/inspeção, não inferir data do pagamento ou retroagir acesso. Exige aprovação do proprietário e fonte financeira válida antes de implementar. Nenhuma alteração PAY121 ou operacional.


## Relógio alternativo aprovado — PAY148
Proprietário aprovou primeira confirmação financeira independente e segura da APOIS PAY quando o provedor não disponibilizar o horário efetivo do crédito. Prévia isolada seleciona referência hipotética, rejeita estado incerto e crédito posterior à confirmação, chama PAY121. Crédito disponível prevalece; fallback somente indisponibilidade, não divergência. Período comercial calculado não equivale a autorização operacional: nunca liberar antes da confirmação independente; preservar período restante na renovação antecipada. Persistência futura deve manter o primeiro instante autorizado imutável, não recalcular por reconsulta/replay. Não tratar recebimento de webhook, GET HTTP200, inspeção PAY126, data de criação/atualização ou relógio do cliente como confirmação. Nenhum verificador de autoridade, acesso ou aplicação real nesta rodada. CI pendente, fonte financeira e ambiente segregado seguem pendentes.


## Moeda explícita e ausência de campo — PAY150
PAY148 aprovado em push48699734474/PR48699741780. Referência oficial GET Orders https://www.mercadopago.com.br/developers/pt/reference/online-payments/checkout-api/get-order/get consultada nesta rodada: currency_id e live_mode não encontrados por busca textual; country_code identifica país da aplicação, não é campo de moeda. https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/notifications exemplifica data.currency_id e live_mode; SDK verifica assinatura/request-ID/data.id/secret. https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/resources/credentials confirma segregação e prefixo APP_USR no TEST. Inspector mensal HML rejeita currency_id explícito diferente de BRL ou malformado na order ou payment (defesa conservadora, não afirma campo documentado no payment). Ausência mantém shape_only e não prova moeda, ambiente ou liquidação. R$50 e scripts pinados inalterados; testes offline e CI pendente. Fonte de autoridade permanece ausente, perguntas PAY147 não enviadas. Sem nova operação bancária ou aplicação de vigência.
