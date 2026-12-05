# Contrato interno de integração financeira (proposta)

Não corresponde à API de nenhuma instituição específica. Nenhum endpoint externo está habilitado nesta versão.

## Adaptador futuro
- provisionRecipient: cadastrar ou consultar o recebedor autorizado no PSP, com KYC e consentimento quando exigidos.
- createCharge: transmitir somente valores calculados no backend, identificador idempotente e identificadores de recebedores confirmados.
- getCharge: consultar situação diretamente no PSP.
- normalizeEvidence: normalizar dados verificados para comparação com a operação original.
- requestRefund: sujeito a regra do PSP, autorização segregada e limites.
- verifyWebhook: autenticar conforme documentação do PSP, validar janela temporal quando suportada e deduplicar identificadores persistidos.
- fetchSettlementReport: conciliar valores efetivamente liquidados.

Campos mínimos da evidência de comparação: provider, providerReference, operationReference, status (pending/settled/failed/reversed), currency BRL, grossCents, feeCents e allocations[{recipientId,netCents}]. IDs normalizados são internos; mapeamento PSP deve ser verificado. O módulo reconciliation.mjs apenas compara valores, não verifica autenticidade nem altera estados persistidos.

Não inferir liquidação a partir de uma cobrança aprovada, callback do cliente, comparação matemática, status de autorização ou recebimento de webhook não verificado.

## Homologação PSP
- Tarifas, responsabilidade pelo custo e condição de repasse direto aos recebedores.
- Cadastro de subcontas, KYC, PF/PJ, titulares, bloqueios, limites e portabilidade.
- Regras de split para Pix/cartão, pagamento de 100% ao motorista, estornos totais/parciais e chargeback.
- Idempotência, consulta após timeout, autenticação, assinatura e replay de webhooks.
- Relatórios de liquidação, divergências, indisponibilidade e recuperação.
- Sandbox com dinheiro fictício, nenhuma credencial compartilhada pelo chat ou commit.
- Análise jurídica/contábil e aprovação antes da produção.

Usar Getnet/Safe2Pay ou outro fornecedor somente após checar documentação oficial vigente e proposta comercial. Não pressupor que a conta APOIS tenha todos os recursos habilitados.

RC1: inventário conservador GET /v1/providers/readiness para admin/auditor, sem chamadas externas. Asaas leitor de status de cobrança e split individual GET somente sandbox fixo, com opt-in explícito; resposta não verificada nunca entra na máquina de estados. Getnet/Safe2Pay bloqueados; nenhuma escrita implementada. Dados e credenciais reais proibidos em HML.
