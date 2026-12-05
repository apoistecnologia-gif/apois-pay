# APOIS PAY 1.0.0-rc.1 — candidato de laboratório
Não é versão operacional. CLI estrito por padrão exige operadores individuais e perfil financeiro aprovado, rejeita credenciais admin/auditor legadas. Compatibilidade explícita legacy-fixtures somente local. API loopback rejeita Host externo e request-target absoluto; em strict oculta existência de operação de outra modalidade com 404 e exige IDs de recebedor hml-. Não substitui TLS, autenticação corporativa ou segregação de rede. Bibliotecas de teste mantêm configuração explícita para compatibilidade.
 
Carga sintética: script local sem URL configurável, 400 requisições (200 operações únicas e 200 retransmissões), concorrência 8, checagem de conservação, idempotência e fila. Métricas p50/p95/p99 e throughput no CI, SQLite e PostgreSQL. Não são SLA nem capacidade de produção.
 
Adaptadores: Asaas somente leitura sandbox, desativado por padrão, sem chamada autenticada; Getnet e Safe2Pay bloqueados. Não habilitar pagamentos externos. Nenhum novo PSP foi implementado nesta rodada. Consulte CONTINUITY-HML.md para bloqueios.

Recuperação: cenários persistentes reabrem SQLite e pool PostgreSQL entre fila, drain e confirmação; verificam replay e conservação. Não simulam desligamento abrupto do host nem desastre de infraestrutura. Limite de corpo 16 KiB, rejeição de comprimento declarado excessivo, cabeçalhos anti-frame/no-referrer. Host restrito à interface local (não substitui firewall). Auditoria de prontidão em CONTINUITY-HML.md.

## Contratos RC1 dos aplicativos
Corridas e Entregas: código dos laboratórios copiado de commits fixados em test/fixtures/app-contracts/README.md. E2E strict com dois bancos de origem independentes: bloqueio antes da aprovação, habilitação, titularidade, consulta vinculada ao snapshot, 404 cruzado, replay histórico após suspensão e conservação. Consulta do laboratório usa GET por referência derivada e snapshot autorizado; não cria operação, retorna 404 se inexistente e rejeita valores divergentes. Ainda não há integração com banco ou rota ativa dos aplicativos, Pix real ou homologação PSP.

Asaas: consulta de split individual pago/recebido disponível somente em leitor sandbox opt-in, sem persistência de evidência. Inventário de prontidão em GET /v1/providers/readiness. Nenhuma resposta externa autenticada testada.
