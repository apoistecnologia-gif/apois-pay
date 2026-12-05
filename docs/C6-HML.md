# C6 Bank — preparação independente da APOIS PAY
Base: RC1; nenhuma modificação de motor financeiro, outros PSPs ou apps. Documento original Roteiro de Testes C6 Developers v3.0 (83 páginas), SHA-256 6d55d4c115021ea352cb78b703e25bd16a7a811758050c00cf1514a1bb6637a8. Original não versionado. Catálogo: 64 códigos (63 tabelas de resultado + C_06 apenas sumário). Paths, métodos, HTTP esperados e campos de primeiro nível transcritos do roteiro, sem inferir schema interno. Escopos por caso são política local conservadora baseada nos nomes listados por API, não mapeamento oficialmente confirmado.
 
Portal developers.c6bank.com.br e páginas auth/pix/schedule-payments/checkout/statement/c6pay-statements/pix-automatico/bolepix inacessíveis na consulta de 04/12/2026. Página oficial https://www.c6bank.com.br/apis-integracao/ confirma as famílias de API, inclusive agendamento de lotes para aprovação e Pix Automático. https://www.c6bank.com.br/blog/api-c6-bank descreve homologação. Não tomar documentação de terceiros como contrato. Origem e prefixos completos de sandbox, OpenAPI/Postman, códigos/formatos, headers, escopos exatos e dados fictícios a obter do banco. Nenhum host bancário habilitado.
 
## Segurança
Transporte mTLS preparado com CRT/KEY, validação de par e validade, HTTPS/TLS verificado, timeouts, limites e sem redirecionamentos. Allowlist vazia por decisão deliberada: não é possível ligar rede externa por variável de ambiente. OAuth /auth form client_credentials, token em memória, expiração, renovação single-flight, scopes, 401 somente GET reautentica/reenvia uma vez; nenhuma repetição automática de escrita. 403 não concede privilégios. Adaptador só aceita mock; módulo explicitamente permitido. Nenhuma credencial real, card data, integração com estado financeiro, webhook público ou produção. Não usar mocks para declarar evidência bancária.
 
## Lacunas do roteiro
- AP_05 pede item_id no path mas imprime o mesmo path de AP_04; bloqueado. AP_06 envio à aprovação não equivale a execução. C6 confirma lotes para aprovação; Pix de saída via API, aprovação manual/automática, escopos, estado final e repasse direto PF/PJ não confirmados.
- C_06 listado sem procedimento. C_0501/02 callbacks, não requests; sem autenticação de callback confirmada. Página 15 diz links internos sandbox inacessíveis; página 22 manda pagar link. Validar com banco.
- C_07 consulta amount e filtros descritos; nenhuma taxa comercial conhecida. Schema de resposta e unidades monetárias precisam ser confirmados antes de mapear tarifa no motor. Não armazenar PAN/CVV.
- Pix P_01 a P_06: catálogo; geração de QR Code/copia e cola, formatos de TXID, revisão, devolução e callbacks exigem schemas oficiais; não confundir derivação local de TXID com idempotência bancária. P_06 escopo não listado.
- Pix Automático: 4 jornadas catalogadas (15 casos). PA_03 e PA_04 requerem cobrança prévia; PA_04 repete criação/consulta e não documenta alteração/cancelamento. Sem endpoints de cobrança recorrente, retentativas ou cancelamento inferidos. Somente mensalidades próprias, nunca corrida/entrega. Consentimento e confirmação de liquidação pendentes; nenhum débito.
- BP_06 não especifica nomes exatos dos limites dos intervalos; bloqueado. PDF, resposta binária/JSON e schemas dependem do banco.
- E_01 roteiro chama saldo de extrato no resultado esperado; não inferir saldo. E_02 30 dias. TR_01/02 somente leitura. Nenhuma conciliação bancária real.
- Split, contas individualizadas, recebimento direto, repasse automatizado e ausência de custódia não comprovados. Não usar conta PJ APOIS como conta de trânsito. Comissão de corridas/entregas zero. O motor próprio permanece independente.
 
## Execução local
node scripts/c6-homologacao.mjs --list
node scripts/c6-homologacao.mjs --mock
node scripts/c6-homologacao.mjs --mock PA_01_01
Arquivos de evidência fictícia em artifacts/c6-mock (ignorado pelo Git). HTTP de mock é o status sintético efetivamente devolvido pelo mock, não pelo banco; placeholders não são payloads homologados. Casos ambíguos ficam bloqueados. Não enviar relatório mock ao C6. Antes de homologação externa, confirmar credenciais, ambiente, schemas completos, política de segurança, dados fictícios, autorização explícita de mutações, validação funcional de cada retorno e evidências. Não transmitir credenciais por chat/Git. Documento definitivo somente depois de conferência humana para homologacaoapi@c6bank.com.
