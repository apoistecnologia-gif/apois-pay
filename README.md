# APOIS PAY

Infraestrutura própria de orquestração de pagamentos da APOIS TECNOLOGIA E MOBILIDADE LTDA, destinada à integração com APOIS Corridas e APOIS Entregas.

## Objetivo

Calcular divisões de pagamentos em centavos, gerenciar recebedores, conciliar transações e integrar instituições de pagamento autorizadas, mantendo as mensalidades separadas das corridas e entregas.

## Premissas

- Sem comissão sobre corridas e entregas, conforme o modelo comercial da APOIS.
- Sem custódia própria de recursos de terceiros; liquidação executada por instituição parceira.
- Sem armazenamento de dados sensíveis de cartão ou credenciais no repositório.
- Idempotência, trilha de auditoria, isolamento de ambientes e conciliação obrigatórios.
- Repositório privado; nenhuma implantação em produção sem homologação técnica, comercial e regulatória.

## Roteiro

1. Motor de cálculo e testes unitários.
2. API e persistência financeira com controle de acesso.
3. Adaptadores de instituições de pagamento e validação de webhooks.
4. Conciliação, estornos e tratamento de divergências.
5. Painel administrativo e integração com os aplicativos em homologação.
6. Auditoria, testes ponta a ponta e aprovação de entrada em produção.

## Estado atual

Projeto inicializado. Nenhuma transação real é processada por este repositório neste momento. As condições de liquidação, tarifas e integrações dependem de validação com as instituições parceiras.

Código de uso interno da APOIS. Todos os direitos reservados.
