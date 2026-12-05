# Arquitetura de homologação 0.2

Fluxo: backend Corridas/Entregas (futuro) → API APOIS PAY → validação de recebedores e cálculo em centavos → persistência da simulação → adaptador PSP (futuro) → liquidação pelo PSP.

O protótipo não conhece CPF, conta bancária, cartão, credencial PSP, saldo disponível ou dinheiro real. A referência é um identificador opaco gerado pelo backend. O custo é um valor hipotético de entrada; na produção virá de regras contratuais verificadas e o total/recebedores virão do pedido autorizado, nunca do aplicativo do consumidor.

## Contrato API local
- GET /health: modo de simulação.
- POST /v1/recipients: id, role (driver, merchant, courier, platform).
- PATCH /v1/recipients/:id: active boolean.
- POST /v1/split/preview: kind, totalCents, feeCents, feePayerId, recipients[{id,role,grossCents}].
- POST /v1/operations: campos anteriores + reference, cabeçalho Idempotency-Key obrigatório.
- GET /v1/operations/:id.
- GET /v1/audit?after=0: até 100 eventos, cursor seq.
- Exceto health, todas exigem Authorization: Bearer <token>. POST/PATCH: application/json.
- 400 entrada inválida, 401 sem autenticação, 404 inexistente, 409 conflito, 500 falha interna.

## Modelo de persistência
SQLite local com transações BEGIN IMMEDIATE, referências e chaves únicas. Auditoria append-only no nível da aplicação/SQLite; não é imutabilidade contra administrador do banco. Sem saldos ou lançamentos de liquidação. Idempotência limitada a uma instância lógica do banco.

## Próxima fase
Separação de papéis e identidades de serviço, RBAC, TLS, rate limiting e proteção de segredos, PostgreSQL com migrações e backup, outbox, cadastro/KYC no PSP, validação de assinaturas de webhooks e prevenção de replay, máquina de estados e conciliação com extratos do PSP. Estados reais só mediante evidência do PSP; nenhum estorno/repasse automático sem homologação. Precisão e política de tarifas e estornos devem ser acordadas. Avaliar LGPD, PCI DSS e enquadramento regulatório com instituição e assessoria. Não expor o protótipo à internet. Não receber recursos de terceiros na conta própria.

## Critérios de produção
Contrato comercial compatível, credenciais sandbox e produção segregadas, testes de falhas/timeout e concorrência, assinatura/replay, reconciliação independente, chargebacks, estornos parciais, observabilidade, recuperação, auditoria de segurança e aprovação explícita. Não alterar sistemas ativos até homologar.

## Extensão 0.3
Ver HML-0.3.md para rotas, perfis, simulação e limites. A API continua local e oferece SQLite padrão ou PostgreSQL descartável em loopback, com transações e papel restrito. Consultar CI para evidências; não há migração de dados. O estado de cálculo original permanece imutável.

## Extensão 0.4
Consultar HML-0.4.md: projeção de recebíveis, relatórios independentes simulados, MFA local, contrato backend e backup/restore sintético.

## Extensão 0.5
Consultar HML-0.5.md para eventos independentes de ajuste, proteção de principal e revisão manual. Sem devoluções automáticas.

## Extensão 0.6
Consultar HML-0.6.md para observabilidade financeira e cotação fictícia de tarifa, além de adaptador externo read-only desabilitado por padrão.

## Extensão 0.7
Ver HML-0.7.md: livro de registros derivado, ajustes por recebedor, catálogo de tarifas imutável, worker simulado local e exportação.

## Extensão 0.8
Ver HML-0.8.md: perfis fictícios, controle de elegibilidade de novos cálculos e revisão administrativa não resolutiva, consolidado.

## Extensão 0.9
Identidade local individual e auditoria transacional por ator (HML-0.9.md); plano de continuidade e bloqueios para operação real (CONTINUITY-HML.md).

## 1.0 RC
Configuração estrita CLI e testes de carga/reinício descritos em HML-1.0-RC.md. A execução permanece local, sem dinheiro real.
