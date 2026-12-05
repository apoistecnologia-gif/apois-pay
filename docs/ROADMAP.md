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
