# Mensalidades próprias — contrato de fronteiras para conciliação (PAY133)

**Estado:** especificação candidata, não autorização de implantação, não migration, não executor. Escopo: novas mensalidades individuais Motorista, R$ 99,90, Pix convencional, sem comissão por corrida; preservar legados e Entregas. C6 e Mercado Pago continuam adaptadores independentes. Não substituir o motor existente.

## Separação obrigatória

| Camada | Conteúdo e responsabilidade | Autoridade atual |
| --- | --- | --- |
| Obrigação | Identidade interna do contrato, parceiro, competência explícita, valor em centavos, moeda, provedor, snapshot e referência estáveis. | Reserva HML existente; não prova emissão ou pagamento. |
| Vínculo de emissão | Referência original e IDs ordem/pagamento obtidos no canal privado autorizado; impedir vínculo cruzado, duplicação e troca de provedor silenciosa. | Fixtures sintéticas no store e recibo TEST privado separado. |
| Observação | Origem, modo, instante, escopo, resultado da consulta, valores explícitos, digest e vínculo de tentativa. Webhook sinaliza necessidade de verificação, não baixa. | PAY126 inspection_only, proprietário relatou persistência; não importar como liquidação. |
| Evidência de autoridade | Futuro registro verificado no servidor, proveniência e identidade do ambiente, situação financeira efetivamente comprovada, valores e identidade do vínculo. | Ausente. Requer definição/validação de fonte confiável e autorização. |
| Aplicação de vigência | Futuro efeito único e transacional por obrigação e evidência financeira autorizada; histórico imutável, cálculo de âncora PAY121, atualização do contrato coerente. | Somente aritmética fictícia PAY129/PAY131. |
| Projeção operacional | Separar estado financeiro, perfil, documentos, suspensão e corrida ativa; próprio motorista, sem dados internos. | Modelo reduzido de Auth/RLS/ACL provado, integração real pendente. |

Não promover uma camada à seguinte por mera presença de identificador, status, digest, webhook, fixture ou declaração do cliente. Não construir autoridade a partir de campos booleanos arbitrários. A prova privada de TEST não é fonte para acesso. A autorização de GET PAY126 está consumida; não repetir, não recriar Pix, não preencher claims/results antigos.

## Requisitos de armazenamento futuro

- Registro de observação independente da obrigação e da vigência, append-only, vinculado ao snapshot original e à tentativa; conservar classificação e proveniência, sem dados de credencial, QR ou corpo bancário bruto em painel.
- Identidade da evidência deve ser derivada e verificada em canal confiável, não fornecida como autoridade pelo app. Origem de confirmação efetiva e distinção TEST/produção ainda precisam ser demonstradas.
- Chave de identidade de pagamento deve impedir reuso entre contratos e competências, com escopo inequívoco de instituição/conta/ambiente. Não assumir que IDs de provedores diferentes compartilham namespace.
- A eventual aplicação deve serializar por contrato, exigir unicidade da obrigação e da evidência utilizada, gravar efeito e estado em uma transação e tornar replay idêntico sem efeito adicional. Conflito permanece sem efeito. PAY129/PAY131 demonstram apenas aritmética concorrente com fixtures.
- Relógio de confirmação de fonte autorizada é distinto de data de observação, vencimento e competência. Usar instantes UTC e calendário comercial aprovado PAY121. Não inferir paidThrough de competência, nem conceder carência implícita.
- Acesso de runtime mínimo, sem UPDATE/DELETE/TRUNCATE do histórico; segregação de credenciais e ambiente; backup/restauração e política de retenção devem ser definidos antes de implantação. Não expor IDs internos, recibos ou segredos ao app.

## Critérios de aceitação e pendências

| Caso | Resultado exigido |
| --- | --- |
| Webhook isolado, fixture ou PAY126 | Não conceder baixa ou vigência. |
| Identidade, escopo, valor ou modo divergente/inconclusivo | Sem efeito financeiro. |
| Evidência ausente ou não verificável | Sem efeito financeiro. |
| Repetição ou concorrência | Não acrescentar vigência mais de uma vez. |
| Falha de escrita | Nenhum efeito parcial. |
| Renovação antecipada comprovada | Preservar período restante e âncora conforme PAY121. |
| Renovação tardia comprovada | Regra de calendário PAY121; não retroagir acesso. |
| Competência antiga chegando após outra ou lacuna de competências | Política de ordenação operacional ainda não definida; não aplicar automaticamente. |
| Divergências, estornos e devoluções | Pendência histórica seção23 preservada; nenhuma implementação ou ação nesta rodada. |

Próximo gate: identificar fonte autorizada de confirmação independente e contrato de persistência HML segregado antes de integrar aplicação de vigência. Nenhum novo GET/POST ou alteração de ambiente é necessário para esta especificação. Não alterar contratos históricos, Entregas, cartografia, apps, produção ou regras comerciais não aprovadas. Avisos e carência permanecem indefinidos. O painel administrativo nesta rodada exibe apenas histórico relatado, não estado financeiro operacional.
