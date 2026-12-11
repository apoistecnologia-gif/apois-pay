# APOIS PAY

**Referência obrigatória vigente:** [Documento mestre permanente — decisões, evidências e pendências](APOIS-PAY-MASTER-PENDING-TASKS.md). O modelo de Pix direto e compensação substitui regras históricas conflitantes de pré-pagamento e split de corridas. O núcleo descrito abaixo é HML, não produção.

Infraestrutura própria de orquestração de pagamentos da APOIS TECNOLOGIA E MOBILIDADE LTDA, destinada à integração com APOIS Corridas e APOIS Entregas.

## Objetivo

Calcular divisões de pagamentos em centavos, gerenciar recebedores, conciliar transações e integrar instituições de pagamento autorizadas, mantendo as mensalidades separadas das corridas e entregas.

## Premissas

- Sem comissão sobre corridas e entregas, conforme o modelo comercial da APOIS.
- Sem custódia própria de recursos de terceiros; liquidação executada por instituição parceira.
- Sem armazenamento de dados sensíveis de cartão ou credenciais no repositório.
- Idempotência, trilha de auditoria, isolamento de ambientes e conciliação obrigatórios.
- Repositório público durante a fase de homologação para executar GitHub Actions, conforme decisão do proprietário; nenhum segredo, token ou credencial pode ser versionado. Nenhuma implantação em produção sem homologação técnica, comercial e regulatória.

## Roteiro

1. Motor de cálculo e testes unitários.
2. API e persistência financeira com controle de acesso.
3. Adaptadores de instituições de pagamento e validação de webhooks.
4. Conciliação, estornos e tratamento de divergências.
5. Painel administrativo e integração com os aplicativos em homologação.
6. Auditoria, testes ponta a ponta e aprovação de entrada em produção.

## Estado atual

Núcleo de homologação local 0.7: SQLite/PostgreSQL, estados simulados, webhooks, recebíveis previstos, conciliação por relatórios simulados e painel administrativo. Consulte docs/HML-0.7.md e docs/HML-0.6.md e docs/HML-0.5.md e docs/HML-0.4.md e o CI do HEAD. Nenhuma transação real é processada por este repositório. As condições de liquidação, tarifas e integrações dependem de validação com as instituições parceiras.

Código de uso interno da APOIS. Todos os direitos reservados.

Versão 0.8: ver [HML-0.8](docs/HML-0.8.md) para cadastro financeiro fictício, central de revisão e relatórios consolidados.

Versão 0.9: [operadores e segurança HML](docs/HML-0.9.md), [continuidade e bloqueios](docs/CONTINUITY-HML.md).

Candidato 1.0 RC: [escopo e bloqueios](docs/HML-1.0-RC.md). Consulte [execução local](docs/LOCAL.md) antes de npm start; agora o padrão é estrito.
