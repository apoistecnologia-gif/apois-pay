# Pix direto da corrida — contrato HML

## Decisão vigente
O passageiro solicita a corrida; o motorista aceita e fica vinculado à corrida; o passageiro confirma no aplicativo que está disponível para embarcar; só então o backend apresenta o Pix da corrida. O passageiro paga diretamente à conta do motorista. O motorista verifica o crédito no próprio banco e declara o recebimento no aplicativo. No encontro físico, o PIN continua sendo validado pelo servidor para iniciar a viagem.

A confirmação de disponibilidade do passageiro é o gatilho de apresentação do Pix. Não esperar a chegada física para só então mostrar o código; não cobrar antes do aceite; não cobrar ao final da viagem.

## Implementação HML desta rodada
O módulo lab/ride-direct-pix.mjs cria uma máquina de estados SQLite isolada para o ciclo da tarifa, com:
- tarifa em centavos e versão recebidas somente do host confiável HML;
- aceite do motorista e snapshot imutável de motorista, titularidade/chave e versão;
- gatilho PASSENGER_READY para gerar um único BR Code estático e Pix Copia e Cola;
- TXID determinístico por corrida, idempotência persistente e histórico append-only;
- estados separados de corrida e pagamento;
- declaração de pagamento pelo passageiro e declaração de recebimento pelo motorista, sem chamar nenhuma delas de confirmação bancária;
- início da viagem bloqueado até declaração de recebimento integral pelo motorista e PIN validado pelo servidor;
- cancelamento seguro, contestação, revisão e declaração bilateral de devolução;
- proteção contra segunda emissão, troca de motorista/destinatário depois da emissão e alterações de valor/chave;
- comissão zero, sem custódia e sem chamadas Mercado Pago/C6 ou outro PSP.

O BR Code é exclusivamente HML e usa chave .invalid, não pagável. A estrutura estática segue o exemplo do Manual BCB 2.10.0: indicador 00, chave no template 26, categoria, moeda, valor, país, nome/cidade, TXID no 62-05 e CRC16; não acrescenta o campo 01, ausente no exemplo estático oficial. Foi incluído teste do CRC16 contra o vetor oficial do manual (1D3D). Esta implementação produz o Pix Copia e Cola; não renderiza ainda a imagem QR e não integra a tela dos aplicativos.

No uso real, o nome apresentado ao pagador deve ser o nome retornado pelo DICT para a chave, não um nome livre do perfil. O Manual 2.10.0 lista o PSP do recebedor e a STN como atores habilitados a apresentar QR Pix; a seção de QR estático também admite geração pela automação do usuário recebedor ou outro elemento de software. A aplicabilidade dessa permissão à APOIS, atuando como software do motorista, precisa ser confirmada formalmente antes da produção.

## Limites e riscos que permanecem
Pix estático não tem expiração ou revogação controlada pela APOIS. Ocultar o QR no app após cancelamento não impede que uma cópia salva seja paga depois. Por isso, cancelamento após emissão entra em REVIEW_REQUIRED, não permite reatribuir o mesmo pedido nem gerar outro Pix. Pagamento tardio é registrado para revisão. Uma nova solicitação é outra corrida e não apaga o risco/protocolo da anterior.

PAYMENT_REPORTED é declaração do passageiro. DRIVER_DECLARED_RECEIVED é declaração do motorista após conferir o próprio banco. bankVerified permanece false em todos os estados: a APOIS não tem confirmação bancária autenticada da conta do motorista. Comprovante, print, push ou TXID não são tratados como prova de crédito.

A devolução é registrada como declaração do motorista e reconhecimento do passageiro; não executa transferência e não prova liquidação. Em divergência, o caso permanece em revisão. Não existe bloqueio automático de futuras corridas, negativação ou cobrança automática nesta etapa.

## Fora do escopo desta rodada
- Nenhuma chave real, QR pagável, transferência, webhook bancário ou consulta de saldo.
- Nenhuma integração com Superapp, Cliente ou Motorista.
- Nenhuma migration ou alteração de banco de produção.
- Nenhuma ativação de política de compensação ou penalidade.
- O laboratório de duas parcelas lab/direct-pix-protection.mjs permanece suspenso e não é reutilizado.

## Próximos gates
1. [PARCIAL] CRC16 validado contra o vetor oficial de QR estático do Manual BCB 2.10.0; ainda validar o parser/campos completos com vetores adicionais e a renderização QR no aplicativo.
2. [CONCLUÍDO EM HML] Implementada persistência PostgreSQL (migration 022), row locks, idempotência concorrente, ACL, eventos append-only e backup/restore; CI 48424583468 e 48424592229 aprovadas.
3. Confirmar formalmente a conformidade do papel da APOIS como software de automação do recebedor; usar nome retornado pelo DICT; integrar ao backend/app Motorista somente após titularidade da chave validada por mecanismo autorizado e ambiente HML segregado/RLS/ACL.
4. Homologar fisicamente no Motorista; somente depois integrar Cliente.
5. Finalizar telemetria e o trilho separado de compensação por cancelamento, mantendo os parâmetros HML fora de produção até revisão jurídica e decisão comercial.
6. Definir suporte, tratamento de pagamentos tardios/duplicados, exceções, revisão e devolução operacional antes de produção.

Nenhuma etapa deste laboratório representa homologação bancária, confirmação de pagamento ou autorização de produção.


## Persistência PostgreSQL HML — concluída em laboratório
O adaptador PG e a migration 022 espelham o contrato SQLite em banco PostgreSQL descartável, com lock por corrida, idempotência, eventos append-only e guardas de snapshot. CI push 48424583468 e PR 48424592229 aprovadas: Node 22/24, PostgreSQL, concorrência, ACL, browser HML e backup/restore. Permanecem bloqueados banco produtivo, integração bancária e integração de aplicativos.


## Referência normativa BR Code
Banco Central do Brasil, Manual de Padrões para Iniciação do Pix, versão 2.10.0, especialmente seções 2.2, 2.5.1, 2.6, 2.6.2, 2.6.3 e 2.6.4: https://www.bcb.gov.br/content/estabilidadefinanceira/pix/Regulamento_Pix/II_ManualdePadroesparaIniciacaodoPix.pdf. A versão 2.11.0-rc1 é prévia, não tratada como versão final nesta rodada.

## Validação independente do perfil sintético
O decoder estrito verifica TLV, comprimentos, ordem e unicidade dos campos, CRC16 por algoritmo independente, moeda BRL, chave exclusivamente .invalid, valor em centavos e TXID. SQLite e PostgreSQL conferem o resultado contra o snapshot de tarifa, chave, TXID, nome e cidade antes de persistir e antes de apresentar o BR Code. CRC válido não basta para autorizar valor ou destinatário divergente. Este parser é apenas para o perfil HML atual, não um validador Pix geral. Fixtures antigas com campo 01 não são aceitas para nova apresentação; não reemitir nem alterar snapshot para tentar corrigi-las. Não há QR visual, validação DICT, autorização bancária ou produção.

Eventos novos com timestamp anterior ao último estado são rejeitados; replay idêntico mantém resultado histórico. O mesmo identificador não pode atuar como passageiro e motorista da própria corrida. Essas guardas são HML e não substituem autenticação real nem RLS.


## Fronteira de sessão por ator — HML
`lab/ride-direct-pix-actor.mjs` separa o emissor confiável de sessões do contrato de cliente. Tokens opacos aleatórios de 256 bits, armazenados em memória somente por hash, com TTL máximo de cinco minutos e revogação; contexto de ator e relógio derivado do host, nunca do corpo. O passageiro vinculado pode apresentar/informar o Pix, o motorista vinculado pode declarar recebimento. O valor declarado não altera a tarifa. A resposta contém BR Code/Pix Copia e Cola idênticos, indicação HML não pagável e instrução de cache no-store (não é cabeçalho HTTP nesta etapa). Testes de titularidade, replay, adulteração, revogação, expiração e cancelamento. Não é autenticação Supabase real, não é endpoint público; sessões são descartadas no reinício, não há integração de apps. QR visual e teste independente de imagem permanecem pendentes; não usar em produção.


## Prova visual QR HML isolada
`lab/ride-qr/ride_pix_qr.py` renderiza o BR Code sintético em PNG preto e branco (ECC M, quiet zone de 4 módulos), com a biblioteca qrcode, e lê a imagem por mecanismo independente OpenCV. Revalida o perfil sintético, CRC, valor, TXID, nome e igualdade com Pix Copia e Cola antes de renderizar; não gera outra intenção. Testes locais em Python com fixtures de 1, 2500 e 1000000 centavos, mutações e imagem inválida. A CI inclui também uma fixture obtida da fronteira autenticada SQLite real de laboratório; essa integração ainda aguarda resultado. Dependências Python isoladas em venv de CI, não são dependências de runtime da VPS. Não há renderização no aplicativo, endpoint HTTP, QR de produção, chave real, operação bancária ou confirmação de titularidade. A imagem não é revogável por ocultação no app; não usar o laboratório em produção.


## Exclusão mútua provisória da tarifa e compensação positiva em PostgreSQL HML
A migration 023 impede a coexistência de uma tarifa direta e uma compensação positiva para o mesmo ride_id, inclusive inserções concorrentes por lock transacional comum. Não altera valores, não executa devoluções e não define política comercial. É um bloqueio conservador enquanto a conciliação conjunta e as decisões de devolução parcial não estiverem integradas. Registros legados sem tarifa direta permanecem separados; inconsistência histórica bloqueia a migration. Somente PostgreSQL descartável; SQLite e integração real ainda não recebem esta garantia. Testes de concorrência entre trilhos e de sessão/ator PG adicionados, CI pendente.


## Prévia de conciliação da tarifa antecipada — HML somente leitura
`previewCancellation` nos adaptadores SQLite e PG calcula uma proposta para revisão, exclusivamente por host/revisor HML com versão atual. Reutiliza a elegibilidade de telemetria da compensação sem fingir que a tarifa foi confirmada como não paga. Recebimento integral declarado antes do cancelamento, sem disputa, pagamento tardio ou devolução anterior, permite simular devolução = valor declarado - compensação estimada. Emergência, falha do motorista/plataforma, evidência insuficiente e carência não geram compensação. Pagamento incerto, divergência ou viagem iniciada exigem revisão sem valores propostos. Nenhuma segunda cobrança, retenção autorizada, movimento, confirmação bancária ou decisão persistida. Evidência e fase são fornecidas pelo host HML confiável, não pelo aplicativo; não há telemetria autenticada real. A trava PG 023 continua intacta. Testes novos aguardam CI. A CI anterior 48614089220/48614104227 aprovou a trava e a fronteira PG.


### Correção de contrato assíncrono PG
Na primeira CI da prévia, a autorização de motorista foi corretamente negada antes da transação, mas a exceção síncrona escapou de assert.rejects. O método PG previewCancellation agora é explicitamente async, preservando a mesma autorização e o teste original. Acrescentados testes SQLite de recebimento tardio e devolução já declarada, ambos sem proposta de segunda devolução/cobrança. CI da correção pendente.


## Registro e reconhecimento bilateral de proposta — HML
A proposta de conciliação pode ser registrada uma única vez pelo revisor, por evento auditável no mesmo ciclo da corrida e vinculada à versão, TXID e referência de evidência. Cada parte vinculada pode reconhecer a proposta uma vez; replay idêntico preserva o resultado histórico. Qualquer evento intermediário que não seja reconhecimento esperado invalida o reconhecimento seguinte. O registro histórico continua visível, não é autorização vigente. Mesmo com reconhecimento bilateral, o estado permanece REVIEW_REQUIRED, sem retenção autorizada, sem execução financeira, sem declaração de devolução parcial; o caminho de devolução integral anterior continua separado. Não há endpoint ou identidade real. Garantias de aplicação HML, não de segurança contra um host de banco privilegiado; endurecimento SQL de proposta e fluxo de declaração parcial ainda pendentes. CI candidata.


## Guardas SQL da proposta HML — candidata
Migration 024 protege a proposta persistente contra remoção, mudança de valor, autorização falsa e reconhecimento simultâneo indevido. Vincula alterações ao evento da corrida, versão, ator e estado, mantém saldo e teto HML de R$5,00. Recusa aplicação sobre propostas preexistentes até revisão explícita; não reescreve histórico. Testes de ataque SQL com evento forjado são candidatos. Não impede administrador privilegiado de alterar o banco nem substitui RLS/identidade real. Não executa devolução e não habilita retenção. Somente PG descartável.


## Declarações bilaterais de devolução parcial HML
Novo trilho de declaração, não de execução: somente motorista vinculado declara o valor parcial exato após ambos reconhecerem a proposta vigente; passageiro reconhece referência fictícia e valor exato. A declaração permanece REVIEW_REQUIRED mesmo após reconhecimento; não é crédito bancário nem autorização de retenção. Qualquer evento intermediário impede reconhecimento desatualizado. Devolução integral concorrente é bloqueada se já existe declaração parcial. Migration 025 candidata reforça vínculo de evento, imutabilidade, valores e exclusão integral/parcial no PostgreSQL descartável. Não há consulta/transferência real, revisão final de exceções nem identidade real. CI pendente.


## Exceções posteriores ao cancelamento — candidata HML
Pagamento tardio ou contestação após devolução integral declarada/reconhecida reabre REVIEW_REQUIRED, preservando a devolução histórica. A primeira declaração de pagamento e recebimento não é sobrescrita por alegações posteriores; valores alegados adicionais ficam no evento append-only, não são somados como crédito bancário. O caminho ordinário de declaração integral recusa valor divergente da tarifa, pagamento tardio e disputa, além de declarações anteriores. Essas situações exigem revisão manual específica (não representam perda do direito à devolução). Sem nova cobrança, autorização, transferência ou confirmação bancária. Testes SQLite/PG e CI candidata. Ainda falta resolução administrativa específica, invariantes SQL dessas exceções e integração autenticada real.


## Dossiê administrativo de exceções — HML somente leitura
`exceptionReview` em SQLite/PG monta dossiê versionado da corrida em revisão, com classificação de exceções, declarações originais, devolução histórica e referências de eventos. Alegações tardias e adicionais aparecem separadamente; nunca somadas como saldo, pois podem descrever a mesma transferência. Revisor HML exclusivo; histórico lido sob transação, sequência validada e versão desatualizada recusada. Não há fechamento financeiro, autorização, segunda cobrança ou verificação bancária. Testes candidatos aguardam CI; revisão humana real e identidade/telemetria continuam pendentes.


## Guardas SQL de exceções e devolução integral — candidata HML
Migration 026 preserva primeira declaração de pagamento/recebimento, sinalização de pagamento tardio e devolução integral; vincula mutações aos eventos e atores esperados. Recusa reescrita mesmo com evento forjado nos testes candidatos, preserva o estado de revisão para exceções canceladas e exige histórico vazio para instalação descartável. Não prova autenticação real, não impede administrador privilegiado, não resolve disputas nem realiza restituição. CI pendente.


## Contrato de consulta Motorista — candidato HML
A fronteira de ator oferece driverStatus, uma projeção mínima do estado financeiro da corrida para motorista vinculado. Não entrega identidade do passageiro, chave Pix, BR Code, TXID, detalhes de devolução ou autorização de iniciar a corrida. Distingue aguardar pagamento, conferir banco próprio, aguardar PIN físico e revisão de cancelamento; declaração não equivale a confirmação bancária. O contrato é local, sem HTTP, credenciais reais ou integração com Superapp. Consulta de branch do Superapp confirmou ad2a09d8ec9d80d5012db5a4c57b9561f77222a4; nenhum arquivo foi modificado naquele repositório. Antes de integração efetiva, comprovar ambiente segregado, identidade/RLS/ACL, titularidade e gates do proprietário. CI candidata.


## Prova HTTP descartável do contrato Motorista — candidata
Fixture exclusiva de testes em test/fixtures/ride-direct-pix-driver-http.mjs: listener efêmero 127.0.0.1, somente GET de status, sessão HML opaca do host, rejeição de origem/browser, corpo, query e rotas antigas, resposta sem cache e sem detalhes sensíveis. Teste de ponta a ponta com SQLite em memória, dois motoristas e duas corridas, estados até cancelamento e revogação. Não é API instalada, não usa identidade Supabase, não publica rota e não modifica Superapp. O serviço VPS existente 3215 continua no escopo original e não contém esta fixture. Gate de integração real permanece fechado.
