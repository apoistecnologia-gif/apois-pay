# Matriz de homologação C6 — APOIS PAY
Data 08/12/2026. Revisão documental interna, NÃO homologação oficial nem substituto do formulário original. Roteiro v3.0, 83 páginas, texto reaberto integralmente; hash histórico no documento mestre. Original binário não materializável nesta rodada: não houve edição do DOCX. Não marcar checkbox, não inventar corpo de resposta, não preencher campos de resultados com mocks. A introdução (p.2) pede o response body real e instrui deixar sem marcação as APIs não usadas. A página 4 agrupa APIs, não dispensa automaticamente casos de uma API selecionada. Escopo recomendado para confirmar com banco: autenticação, extrato, Pix e Pix Automático Jornada 2 para receitas próprias; outras APIs despriorizadas; checkout Pix somente se necessário. C_06 consta apenas no sumário e não possui tabela mapeada; separado dos 63 casos.

## Resumo de evidências
63 casos com tabela: 14 têm execução bancária identificada, 10 com forma validada e HTTP esperado (inclui AT_01 com ressalva de prazo), 4 com divergência/falha/schema não confirmado, 49 sem evidência de execução bancária. Os 10 não são aprovação oficial do banco, nem prova de pagamento. 16 GETs no lote incluem 5 extras que não são novas tabelas (3 simuladores adicionais 200, 2 consultas recorrentes 404). GET preflight 404 da fixture é adicional. Nenhum recebimento, devolução ou consentimento comprovado.

## Resultados observados — todos no sandbox histórico
| Caso | Página | HTTP esperado | HTTP real | Classificação local | Escopo | Fonte | Observação |
|---|---:|---:|---:|---|---|---|---|
| AT_01 | 6 | 200 | 200 | validado com ressalva | prioritário | AT | Token Bearer sanitizado, 600 s; roteiro ilustra 300 s. Não exportar token. |
| AP_02 | 10 | 200 | 200 | validado | histórico/despriorizado | READ | Consulta de agendamentos, sem aprovação ou pagamento. |
| C_07 | 23–24 | 200 | 200 | validado | histórico/despriorizado | READ | Simulação de tarifas, não contratação nem tarifa produtiva. |
| E_01 | 27 | 200 | 200 | validado | prioritário | READ | Forma do saldo validada; não reproduzir saldo na matriz. |
| E_02 | 28 | 200 | 200 | validado | prioritário | READ | Forma da lista de extrato validada; não comprova recebimento. |
| P_01_01 | 31 | 201 | 200 | divergência HTTP | prioritário | CREATE | Corpo validado, R$1, revisão 0, ATIVA no retorno, CRC válido. Não repetir PUT. |
| P_01_04 | 34 | 200 | 200 | validado | prioritário | QUERY | Mesma fixture, valor/chave/txid e hash BR Code correspondentes. Sem comprovação de pagamento. |
| P_01_05 | 35 | 200 | 200 | validado | prioritário | READ | Forma da listagem validada. |
| P_02_04 | 39 | 200 | 200 | validado | condicional | READ | Listagem de cobranças com vencimento, sem criação. |
| P_03_04 | 43 | 200 | 502 | falha HTTP | condicional | READ | Erro 502; sem confirmação de lista. |
| P_04_02 | 45 | 200 | 200 | validado | condicional | READ | Forma da listagem de locations validada. |
| P_05_02 | 49 | 200 | 200 | validado | prioritário | READ | Forma da listagem de Pix validada; não comprova recebimento da fixture. |
| TR_01 | 56 | 200 | 200 | schema não confirmado | histórico/despriorizado | READ | HTTP correto; forma da resposta não validada. |
| TR_02 | 57 | 200 | 200 | schema não confirmado | histórico/despriorizado | READ | HTTP correto; forma da resposta não validada. |

## Procedência (run / job / artifact)
- AT: 48163832569 / 147823219638 / 16219556046. https://github.com/apoistecnologia-gif/apois-pay/actions/runs/48163832569
- READ: 48167157358 / 147835000693 / 16221195096. https://github.com/apoistecnologia-gif/apois-pay/actions/runs/48167157358
- CREATE: 48168760453 / 147840691681 / 16220761855. https://github.com/apoistecnologia-gif/apois-pay/actions/runs/48168760453
- QUERY: 48169090065 / 147841852626 / 16221451395. https://github.com/apoistecnologia-gif/apois-pay/actions/runs/48169090065
Logs consultados novamente nesta rodada; todos os códigos acima conferidos. AT/CREATE/QUERY também comparados com cópias JSON versionadas em docs/evidence. READ conserva ZIP sanitizado versionado; nesta rodada os logs confirmam códigos/HTTP/classificação, não o corpo integral; não alegar revalidação de bytes ou novo hash. Para preencher o DOCX recuperar original verificável e revisar os corpos sanitizados dos artefatos privados, mantendo status real e divergências. A evidência atual não autoriza pagamento ou transferência. Nenhum artefato bruto enviado.

## Casos sem evidência bancária (49)
| Caso | Encaminhamento |
|---|---|
| AP_01 | Despriorizado; confirmar aplicabilidade |
| AP_03 | Despriorizado; confirmar aplicabilidade |
| AP_04 | Despriorizado; confirmar aplicabilidade |
| AP_05 | Despriorizado; confirmar aplicabilidade |
| AP_06 | Despriorizado; confirmar aplicabilidade |
| C_01 | Despriorizado; confirmar aplicabilidade |
| C_02 | Despriorizado; confirmar aplicabilidade |
| C_03 | Despriorizado; confirmar aplicabilidade |
| C_04 | Despriorizado; confirmar aplicabilidade |
| C_0501 | Despriorizado; confirmar aplicabilidade |
| C_0502 | Despriorizado; confirmar aplicabilidade |
| P_01_02 | Prioritário; pendente de evidência e gates |
| P_01_03 | Prioritário; pendente de evidência e gates |
| P_02_01 | Condicional; confirmar escopo com C6 |
| P_02_02 | Condicional; confirmar escopo com C6 |
| P_02_03 | Condicional; confirmar escopo com C6 |
| P_03_01 | Condicional; confirmar escopo com C6 |
| P_03_02 | Condicional; confirmar escopo com C6 |
| P_03_03 | Condicional; confirmar escopo com C6 |
| P_04_01 | Condicional; confirmar escopo com C6 |
| P_04_03 | Condicional; confirmar escopo com C6 |
| P_04_04 | Condicional; confirmar escopo com C6 |
| P_05_01 | Prioritário; pendente de evidência e gates |
| P_05_03 | Prioritário; pendente de evidência e gates |
| P_05_04 | Prioritário; pendente de evidência e gates |
| P_06_01 | Prioritário; pendente de evidência e gates |
| P_06_02 | Prioritário; pendente de evidência e gates |
| P_06_03 | Prioritário; pendente de evidência e gates |
| PA_01_01 | Despriorizado; confirmar aplicabilidade |
| PA_01_02 | Despriorizado; confirmar aplicabilidade |
| PA_01_03 | Despriorizado; confirmar aplicabilidade |
| PA_02_01 | Prioritário; bloqueado por gates de fixture/contrato |
| PA_02_02 | Prioritário; bloqueado por gates de fixture/contrato |
| PA_02_03 | Prioritário; bloqueado por gates de fixture/contrato |
| PA_02_04 | Prioritário; bloqueado por gates de fixture/contrato |
| PA_03_01 | Despriorizado; confirmar aplicabilidade |
| PA_03_02 | Despriorizado; confirmar aplicabilidade |
| PA_03_03 | Despriorizado; confirmar aplicabilidade |
| PA_03_04 | Despriorizado; confirmar aplicabilidade |
| PA_04_01 | Despriorizado; confirmar aplicabilidade |
| PA_04_02 | Despriorizado; confirmar aplicabilidade |
| PA_04_03 | Despriorizado; confirmar aplicabilidade |
| PA_04_04 | Despriorizado; confirmar aplicabilidade |
| BP_01_01 | Despriorizado; confirmar aplicabilidade |
| BP_02 | Despriorizado; confirmar aplicabilidade |
| BP_03 | Despriorizado; confirmar aplicabilidade |
| BP_04 | Despriorizado; confirmar aplicabilidade |
| BP_05 | Despriorizado; confirmar aplicabilidade |
| BP_06 | Despriorizado; confirmar aplicabilidade |

## Resultados extras, fora das tabelas
C_07_10 / C_07_25 / C_07_100 HTTP200 forma validada; EXTRA_REC_LIST e EXTRA_COBR_LIST HTTP404; EXTRA_FIXTURE_PREFLIGHT HTTP404 anterior ao PUT único. Não incluir como tabelas aprovadas. Não recriar fixture Pix para tentar 201. O status ATIVA era do retorno anterior; estado atual não consultado.

## Critérios de conclusão
- Resposta sanitizada rastreável, método/path e parâmetros de acordo com contrato, resultado observado registrado tal qual, divergências explícitas.
- Dados fictícios autorizados pelo C6, mecanismo de consentimento/teste, webhook com autenticação oficial, verificação bancária independente, autoridade de tentativa persistente. Sem cards, custódia, split/repasse de corridas.
- Confirmação do C6 quanto aos módulos/casos aplicáveis, redação aceita para segredos e evidências de consulta vazia, revisão visual do formulário e autorização do proprietário antes do envio.

## Sequência de homologação — Pix convencional primeiro
Prioridade atual: autenticação, extrato e Pix convencional para mensalidades próprias. Preservar os 63 casos e toda evidência; não converter casos diferidos em aprovados ou dispensados. Pix Automático passa para etapa 2, sujeita à idade cadastral mínima, avaliação do banco e homologação específica. Base normativa: Resolução BCB 482 de 05/06/2025, https://www.bcb.gov.br/estabilidadefinanceira/exibenormativo?numero=482&tipo=Resolu%C3%A7%C3%A3o+BCB . Capturas do proprietário mostram bloqueio de Pix Automático e configuração Pix Cobrança convencional no app, não liberação de API. Exportação OFX/CSV/XLSX/PDF observada; contingência somente, não implementar importador sem necessidade e formato validado. Acesso ao painel Developers não ativo segundo proprietário; não confundir credenciais sandbox já testadas com contratação/produção. Confirmar com C6 se pode separar homologação em duas etapas, casos obrigatórios da API Pix, sanitização, fixture de recebimento e devolução, autenticação callback, condições comerciais. Não enviar nova mensagem sem autorização, não criar cobrança real, não repetir PUT histórico. Prazo cadastral estimado 30/01/2027 condicionado à confirmação oficial da atividade contínua; não é data de liberação automática.

## Complemento do portal Pix 3.0.1 fornecido pelo proprietário
Fonte: texto colado do portal C6 Developers nesta conversa, sem alegar novo hash OpenAPI. Base sandbox /v2/pix, produção permanece desabilitada. Contrato confirma: cobrança imediata PUT /cob/{txid} 201, GET 200, PATCH 200 (roteiro P_01_03 indica 201); cobrança com vencimento PUT /cobv/{txid} 201, GET 200 com revisão opcional, PATCH 200; lotes PUT/PATCH /lotecobv/{id} 202 (roteiro P_03_02 indica 200), processamento assíncrono, composição original imutável, não associar cobranças individuais posteriormente. Listas com paginação, GET /pix permite txid, GET /pix/{e2eid} 200, devolução PUT 201 e GET 200. PUT /webhook/{chave} 200 registra URL chamada ao receber Pix com txid; GET individual 200 e DELETE 204. GET /webhook geral e os dois endpoints de payload JWS não são novos casos do roteiro. Não reproduzir tokens de exemplo ou identificadores. Link específico de documentação de callback https://developers.c6bank.com.br/apis/webhook não acessível nesta consulta; proprietário pode fornecer texto/página sem segredos. Não confundir autenticação de JWS do QR dinâmico com autenticação do callback. Preservar catálogo histórico do roteiro, registrar divergências separadamente; não mudar HTTP esperado para forçar aprovação. Estratégia proposta: cobv individual para mensalidade se política de vencimento aprovada, cob imediata como alternativa, lotes posteriores por necessidade; conciliação autenticada por txid/e2eid/valor e extrato, não usar callback sozinho como prova. Falta contrato integral de payloads, procedimento de simulação de recebimento e devolução, autenticação/reentrega do webhook e aprovação de produção; não executar escrita externa durante janela pública.
