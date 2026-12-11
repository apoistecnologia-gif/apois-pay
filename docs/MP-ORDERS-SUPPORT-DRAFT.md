# Consulta técnica ao Mercado Pago — Orders Pix (PAY147)
Estado: rascunho não enviado. Canal oficial https://www.mercadopago.com.br/developers/pt/support (acesso autenticado pode ser necessário). Não anexar segredos, QR, dados pessoais, IDs reais ou payloads ao repositório.

Assunto: Conciliação de Pix na Orders API — ambiente, identidade e instante de crédito

Olá, equipe de suporte técnico.

Estamos integrando o Checkout Transparente via Orders API para recebimento de mensalidades de serviços próprias, por Pix convencional, sem cartão, split ou débito automático. Em homologação, a emissão e a consulta autenticada de um pedido de teste retornaram os valores esperados, com status processed/accredited. Precisamos esclarecer os seguintes pontos antes da ativação:

1. Qual é a forma oficialmente suportada de confirmar o ambiente da order em GET /v1/orders/{id}, quando a resposta não contém live_mode? A segregação de credenciais no servidor, vinculação de conta/aplicação e consulta autenticada constituem a comprovação recomendada? Há campo ou endpoint adicional?
2. Existe um timestamp oficial de aprovação/crédito de Pix na Orders API, distinto de created_date, last_updated_date e do horário da notificação? Qual a semântica e precisão desse timestamp?
3. Para conciliar o valor recebido, como vincular os IDs alfanuméricos ORD/PAY aos campos SOURCE_ID e ORDER_ID do relatório Dinheiro em conta? Há suporte a registros de teste nesse relatório?
4. Para prestação de serviço após o Pix, qual conjunto de campos e estados da consulta autenticada é recomendado para confirmar o pagamento sem aguardar a disponibilidade para saque? Como tratar a moeda quando o recurso consultado não a informa explicitamente?

5. A referência de busca GET /v1/orders apresenta currency no exemplo de resposta e filtros por external_reference e período, mas a consulta individual não apresenta esse campo. Esse recurso de busca é recomendado para confirmar moeda, escopo e identidade de uma order Pix existente? O campo currency é garantido para Pix no Brasil? A descrição de invalid_credentials nas referências de consulta/busca orienta usar credenciais de produção de usuários de teste no sandbox. Qual procedimento se aplica especificamente ao Checkout Transparente Orders com Pix convencional, considerando também as credenciais de teste da aplicação?

Agradecemos referências oficiais e exemplos anonimizados. Não solicitamos uma nova transação, alteração de conta ou credencial.

APOIS PAY — equipe de integração

## Complemento PAY197 — correspondência de identidade

Na aplicação APOIS PAY, a tela Configurações da aplicação confirma Checkout Transparente, API de Orders e integração para a própria conta. O identificador numérico presente na URL do painel é diferente do campo application_id de uma notificação Orders TEST anteriormente recebida. Esses identificadores têm a mesma semântica e devem coincidir? Se não, qual campo ou tela oficial identifica o application_id efetivamente utilizado pelas notificações e por integration_data.application_id na consulta de Orders? Qual é o procedimento oficial, sem gerar cobrança, para identificar o seller/user_id da conta recebedora e confirmar o vínculo com as credenciais de produção da aplicação? A configuração Orders e a disponibilidade de credenciais garantem habilitação Pix convencional em produção ou existe condição adicional de elegibilidade? Solicitamos esclarecimento sem alteração de credenciais/configurações, sem emissão de pedido. Identificadores específicos somente em canal privado oficial, se necessários.

## PAY198 — retorno orientativo recebido, ainda sem identidade concreta
O proprietário trouxe resposta baseada em documentação, sem protocolo confirmado. Documentação oficial reaberta confirma identificador no cabeçalho da aplicação e exemplos de application_id/user_id nas notificações Orders, além de suporte Pix convencional. Não comprova equivalência do número da URL ou identidade desta conta. Antes de encaminhar nova consulta, conferir cabeçalho explícito e detalhes da notificação histórica no painel Teste (sem reenviar), com comparação privada. Rascunho permanece não enviado pelo agente.
