# Continuidade APOIS PAY

## Entregue em 0.2
- Motor puro de split em centavos, API local com autenticação, persistência SQLite, idempotência, cadastro de recebedores e auditoria local.
- Comparação de evidência financeira normalizada sem movimentação de recursos.
- CI em Node 22 e 24; consultar execução correspondente ao HEAD antes de afirmar aprovação.
- Branch dev/pay-core-v0.2, PR em rascunho. Sem deploy, merge ou alteração dos aplicativos.

## Fase seguinte
1. Revisar segurança e testar concorrência, tamanho de requisições e falhas de armazenamento.
2. Escolher arquitetura de homologação com persistência PostgreSQL isolada; RBAC e identidades distintas para Corridas, Entregas, administração e webhooks. Não usar banco de produção sem autorização.
3. Implementar máquina de estados e outbox transacional com adaptador simulado e evidências autenticadas, deduplicação e recuperação após falha.
4. Consultar APIs oficiais e condições comerciais, selecionar PSP e homologar um adaptador real em sandbox.
5. Implementar painel administrativo com autenticação, extratos, divergências e filtros, sem apresentar saldos de custódia.
6. Integrar backend de Corridas/Entregas em branches de homologação; gerar valores no backend a partir dos pedidos reais autorizados.
7. Testes ponta a ponta, auditoria, revisão regulatória e decisão de entrada em produção.

## Restrições
Sem custódia, sem comissão por corrida ou entrega, mensalidades separadas, sem dados sensíveis de cartão, sem segredos no código, sem novas despesas ou alteração de produção sem autorização. Tarifas reais dependem de contrato.

## 0.3 — revisão de homologação
- Núcleo SQLite e opção PostgreSQL local com RBAC por modalidade, outbox atômico, adaptador simulado, eventos HMAC e estados financeiros separados do cálculo.
- Painel somente leitura local e schema PostgreSQL descartável com CI próprio; verificar execução do HEAD. API oferece opção PostgreSQL local, sem migração de dados.
- Pesquisa oficial de PSP em PSP-RESEARCH.md. Próximos bloqueios: backup e restore, ampliação de testes concorrentes, identidade administrativa/MFA, sandbox real com credenciais segregadas e integração dos backends em HML.

## 0.4
- Projeção de recebíveis, relatórios simulados independentes, MFA local opcional, sessões curtas, limite de tráfego e detalhes do painel.
- Contrato executável para backends HML, testes de restore sintético; verificar CI do HEAD. Sem integração PSP/autorização de produção.
- Próximos: sandbox oficial com segregação de segredos, integração efetiva dos backends, revisão contábil/regulatória, autenticação administrativa individual e controles distribuídos.

## 0.5
- Ajustes simulados de estorno/chargeback com limite cumulativo, trilha append-only, assinatura separada e revisão manual; histórico no painel.
- Validação rígida de evidências, persistência normalizada e testes de concorrência/restore. Sem execução externa.
- Integração efetiva dos backends, PSP sandbox, MFA distribuído e plano operacional de continuidade permanecem sujeitos às evidências e limites de HML.

- Laboratórios backend adicionados em branches isoladas de Corridas/Entregas e teste cruzado local de API PAY. Rotas ativas e banco real não integrados.

## 0.6
- Monitoramento agregado, cotação de tarifa PSP fictícia e adaptador Asaas de consulta somente leitura com transporte mockado; não é integração externa homologada.

- E2E com dois bancos de origem SQLite descartáveis, API PAY SQLite/PostgreSQL; nenhum banco dos apps ativo acessado.

- Smoke do painel em navegador Chromium real desktop/mobile, sem deploy; consultar resultado do HEAD.

## 0.7
- Projeção por operação/recebedor, ajustes explícitos limitados, perfis de tarifa fictícios versionados, CSV individual, worker simulado opcional com retentativa.
- Pendências: PSP sandbox autenticado, tarifas comerciais, regras de estorno do PSP, contabilidade e segurança definitiva, integração real dos apps em ambiente segregado.

## 0.8
- Cadastro financeiro fictício versionado e modo estrito opcional, central de casos com ações imutáveis, relatórios consolidados, painel de consulta. Ver HML-0.8.md.
- Próximos: identidade administrativa individual, trilha por operador, homologação PSP externa, plano de segurança e continuidade e integração de ambiente real HML.

## 0.9
- Operadores individuais HML, TOTP com replay persistente, auditoria por ator, gestão fictícia no painel e plano de continuidade. Ver HML-0.9.md e CONTINUITY-HML.md.

## 1.0 RC de laboratório
Configuração estrita CLI, carga sintética, recuperação após reinício e revisão de segurança. Não confundir RC com operação real; bloqueios externos mantidos.

Contratos RC1: laboratórios dos dois apps atualizados; E2E de modo estrito com bancos sintéticos. Pendentes rotas e bancos HML reais autorizados e PSP externo.

## C6 Bank HML
Adaptador independente, catálogo do roteiro v3.0, mock e inventário administrativo; bloqueado para rede externa até confirmação oficial. Ver C6-HML.md.

## Decisão do proprietário — lançamento sem cartões (08/12/2026)
Não trabalhar inicialmente com cartão de crédito ou débito. No escopo da integração bancária inicial, priorizar Pix imediato, Pix Automático para mensalidades próprias da APOIS, consulta/conciliação, devolução Pix controlada e, se necessário, checkout exclusivamente Pix. Adiar checkout de cartão, checkout transparente de cartão/SDK, tokenização, autorização, captura, parcelamento, cancelamentos/chargebacks específicos de cartão e testes comerciais de cartão. Preservar código, contratos, mocks, evidências históricas e arquitetura multibanco; não remover nem reativar métodos de pagamento dos aplicativos fora desta frente. Não oferecer cartão nas interfaces de lançamento nem ativar rotas de cartão; revisão efetiva das interfaces dos apps ainda necessária antes do lançamento. Tarifas C_07 já coletadas permanecem evidências históricas do sandbox, não tabela comercial nem autorização de uso. Não repetir consultas de tarifas de cartão como prioridade. No roteiro do C6, selecionar APIs/casos aplicáveis ao escopo real, deixar os casos não aplicáveis em branco até orientação do banco, nunca declarar aprovados. BolePix continua não prioritário. Agendamento exige aprovação humana; não assumir split, repasse direto nem custódia de recursos de terceiros. Nenhuma transação real ou produção sem autorização e homologação. Manter esta decisão cumulativamente em próximos chats e documentação.

## Decisão do proprietário — pré-pagamento Pix da corrida (08/12/2026)
Para corridas na modalidade Pix: passageiro solicita, backend calcula e fixa a tarifa/identificador da solicitação, gera cobrança Pix convencional, aguarda confirmação bancária autenticada e conciliada por valor/txid/E2E, e SOMENTE depois habilita o despacho/oferta sonora aos motoristas. Não confiar em comprovante ou callback não autenticado; tolerar eventos duplicados, atrasados e concorrentes com idempotência e transação/outbox. O motorista ainda é desconhecido no momento do pagamento; vincular beneficiário apenas após aceite confirmado pelo servidor, sem atribuir saldo disponível antes da liquidação. A proposta técnica é liberar ao motorista após conclusão confirmada, sujeita à aprovação comercial/operacional do proprietário. Comissão APOIS zero; política de quem suporta tarifas do PSP ainda a decidir, não presumir gratuidade. Mensalidades próprias por Pix Automático, separadas do valor da corrida. Exigir tratamento de expiração, ausência de motorista, cancelamento, devolução, diferença de valor, falha de repasse, reatribuição e recuperação, antes de habilitar pré-pagamento em produção. Não disponibilizar cartão. Não alterar outros meios de pagamento sem decisão explícita.
Bloqueio central: API Pix C6 documentada gera cobranças para chave vinculada ao recebedor; não documenta custódia segregada com destinação posterior a motorista desconhecido. Agendamento exige aprovação humana no Web Banking; não é repasse automático imediato nem split. Consultar C6 sobre produto marketplace/BaaS, conta de pagamento/escrow segregada sob responsabilidade do PSP, beneficiário definido após recebimento, KYC, repasse por API a conta de terceiro de qualquer banco, devoluções e tarifas. Não utilizar conta PJ comum como trânsito nem simular saldo disponível, não executar pagamentos reais. Se C6 não oferecer produto compatível, avaliar PSP alternativo sem contratação (split convencional com recebedor definido previamente não resolve por si só; Asaas escrow merece investigação, sem presumir alteração posterior de beneficiário). Alternativa de aceitar/reservar motorista antes do Pix e só liberar corrida após pagamento depende de aprovação explícita, pois altera a regra de despacho. Preservar núcleo multibanco; não modificar apps ativos ou contratos existentes até solucionar fluxo financeiro. O laboratório pós-conclusão existente não implementa este pré-pagamento. Repassar cumulativamente a decisão aos próximos chats.

## Decisão definitiva do proprietário — Pix direto ao motorista (08/12/2026)
Esta decisão SUBSTITUI expressamente a regra anterior de pagamento confirmado antes do despacho e a pesquisa de custódia/repasse de corridas. A solicitação é ofertada antes de pagar; motorista aceita, servidor vincula motorista e tarifa, gera BR Code Pix estático com chave do motorista e valor da corrida. Passageiro paga diretamente na conta do motorista, em qualquer banco compatível; não há trânsito, custódia, split ou repasse pela APOIS. Comissão zero, sem cartões. C6 destinado às receitas próprias (mensalidades motoristas/estabelecimentos por Pix/Pix Automático), conciliação e devoluções dessas mensalidades. Preservar código e evidências anteriores como histórico, não apagar arquitetura multibanco nem ativar integrações de repasse. Não presumir tarifa zero do banco do motorista, nem confirmação automática, nem expiração bancária de BR Code estático. Confirmar recebimento pelo próprio motorista em seu banco; registrar como autodeclaração, não como confirmação bancária; comprovante não é prova automática. Não gerar Pix antes do aceite, não trocar recebedor silenciosamente, não expor chave de terceiro indevido. Preferir chave EVP, verificar titularidade por mecanismo autorizado antes de uso. Valor e identificador da corrida controlados no servidor.
Política de cancelamento PROPOSTA, ainda sujeita à aprovação expressa do proprietário e revisão jurídica: disponibilizar Pix apenas no embarque antes do PIN, sem taxa de cancelamento inicial; se não pagou, cancelar sem devolução; após pagamento e antes de iniciar, devolução integral pelo motorista via função Devolver Pix da transação original; após início, analisar serviço prestado e eventual devolução parcial; pagamento duplicado ou tardio, tratar devolução. Cancelamento da viagem não implica cancelamento bancário do QR estático; remover código da interface e alertar sobre cópias já existentes. Separar estado da corrida de pagamento e devolução; permitir cancelamento mesmo com disputa, sem bloquear segurança ou corrida em andamento. Se pagamento alegado ou confirmado, abrir protocolo com valor, referência, motorista original, prazo proposto de até 24h, confirmação declarada e contestação; preservar registro, notificar partes, exigir evidência minimizada, revisão humana em divergência. Não marcar devolvido apenas por clique/comprovante; confirmação do passageiro ou evidência bancária autorizada, com estado explícito de confirmação declarada quando for o caso. Não fazer débito automático nem devolução pela API C6 em conta de terceiro. Se atraso, analisar suporte e eventual restrição de novas ofertas após revisão/contraditório, sem presumir fraude. MED não se aplica a mero desacordo comercial. Evitar nova cobrança se pagamento anterior incerto; suporte para pagamento tardio e duplicado. BCB: https://www.bcb.gov.br/meubc/faqs/s/pix e https://bcb.gov.br/meubc/faqs/p/o-que-e-e-como-funciona-o-mecanismo-especial-de-devolucao-med .
Não alterar apps ativos nesta rodada. Implementação e homologação física posteriores, respeitando ordem do projeto Motorista antes de Cliente. Decisão de Pix direto é definitiva; momento exato de pagamento, prazos, ausência de taxa e sanções são propostas, não autorização para impor. Não criar novos custos, chamadas bancárias ou contratar PSP. Repassar cumulativamente aos próximos chats.


## Pix direto da corrida — contrato HML (09/12/2026)
- Implementados laboratório SQLite e adaptador PostgreSQL descartável (migration 022) para a sequência aceite do motorista → confirmação de disponibilidade do passageiro → apresentação de um único Pix direto ao motorista → declaração do passageiro → declaração de recebimento do motorista → PIN validado pelo servidor para iniciar.
- Snapshots imutáveis de tarifa/destinatário, TXID idempotente, eventos append-only, row lock PostgreSQL, concorrência, revisão e backup/restore. CI push 48424583468 e PR 48424592229 aprovadas (4/4 jobs cada; Node 22/24, PostgreSQL HML e browser HML).
- BR Code sintético .invalid, estático, não pagável; o gerador foi alinhado ao exemplo estático do Manual BCB 2.10.0 (sem campo 01) e o CRC16 confere com o vetor oficial 1D3D. QR visual ainda não implementado. Nome real deve vir do DICT; papel da APOIS como software de automação precisa de confirmação formal. Cancelamento após emissão preserva o risco de QR copiado e exige revisão; não reatribui o mesmo pedido nem reemite. Compensação segue trilho separado e HML.
- Próximos: vetores oficiais de BR Code e renderização QR, validação autorizada de titularidade real, ambiente segregado/RLS/ACL, integração Motorista e homologação física; Cliente somente depois.


## Persistência PostgreSQL HML do Pix direto (09/12/2026)
- Migration 022 e adaptador PostgreSQL descartável implementados e aprovados: criação idempotente, aceite, disponibilidade, um Pix, declarações, PIN, cancelamento/revisão/devolução.
- Row lock por corrida, unicidade de ride/request/TXID/evento, snapshots de tarifa/destinatário imutáveis, eventos append-only e vínculo transacional evento/versão. CI PostgreSQL, concorrência, ACL e backup/restore aprovados. Nenhuma rede bancária, chave real ou integração de app.
- Gate de persistência HML concluído; permanecem vetores oficiais/QR visual, titularidade real e integração Motorista com homologação física.


## BR Code — revisão do Manual BCB 2.10.0 (09/12/2026)
- Gerador estático HML alinhado ao exemplo oficial do manual, removendo o campo 01 que não aparece no exemplo estático; o teste CRC16 reproduz o vetor oficial `...63041D3D`.
- Chave `.invalid` permanece fixture não pagável. Nome do recebedor em produção deve vir do DICT. A regra de atores habilitados e a possibilidade de a APOIS atuar como software de automação do motorista exigem confirmação formal antes da produção.
- 2.11.0-rc1 é versão de prévia; base normativa desta rodada é a 2.10.0.
