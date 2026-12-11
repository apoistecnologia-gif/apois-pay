# PAY180 — Plano candidato de primeira validação financeira controlada

**Estado: proposta, não autorização de cobrança, consulta privada, implantação ou alteração de credenciais.** O proprietário autorizou homologação segregada sem pagamentos reais, novas contratações ou APK. Não ampliar essa autorização implicitamente. Não executar este plano com uma resposta "." como autorização financeira específica.

## Evidências já encerradas

| Fronteira | Evidência | Limite |
|---|---|---|
| Orders Pix TEST | PAY126, PAY172 | Consulta única HTTP200 e painel TEST, não dinheiro real. |
| Validação de forma do GET | PAY171 | Identidade ORD/PAY/conta/aplicação/referência, valores, moeda explícita, Pix e estados; não autoridade de baixa. |
| Infraestrutura segregada | PAY160, PAY165, PAY177–178 | API privada sem rede externa, MFA, journal de exemplos independente; não conectar provedor real nesse namespace. |
| Vigência, idempotência e avisos | PAY121, PAY129/131, PAY137/143/148, PAY173–178 | Aritmética e persistência de hipóteses, não renovação real. |
| Identidade de leitura | PAY179–180 | Auth/PostgREST descartável; não integração do app instalado. |

Não repetir emissão TEST, GET PAY126, inicialização do journal ou prova de identidade já concluída para tentar suprir a ausência de confirmação real.

## Pendências que antecedem qualquer valor real

1. **Escopo comercial:** somente mensalidade própria Motorista, Pix convencional Mercado Pago; novos contratos R$99,90, legados preservados. Nenhum pagamento passageiro→motorista, repasse, split, débito automático ou Entregas nesta prova.
2. **Escopo financeiro:** proprietário define expressamente valor máximo, eventual tarifa, conta/aplicação, um único pagamento e destino. Uma prova técnica de outro valor, se aprovada, é cobrança técnica separada, não mensalidade nem mudança do preço. Não pressupor reembolso nem saldo recuperável.
3. **Escopo de provedor:** verificar em canal autorizado a conta recebedora, aplicação e origem das credenciais específicas de produção; não reutilizar credencial TEST, não registrar segredo no GitHub/chat e não inferir ambiente de prefixo do token. Confirmar modalidade habilitada e tarifa efetiva pelo painel antes de emitir. O texto técnico apresentado pelo proprietário é orientação documental, não atestado de escopo da conta.
4. **Infraestrutura:** plano separado, não abrir rede do piloto sem rede, não tocar serviços existentes. Definir origem autenticada de consulta independente e armazenamento separado, auditável, limitado à obrigação e sem vínculo com motorista real. Sem executar antes de revisão e autorização específica.
5. **Controle transacional:** especificar/implementar candidato de evidência independente persistente, vinculação de obrigação a identificadores imutáveis e aplicação idempotente futura, com ausência de autoridade mantendo efeito zero. Até existir prova de autoridade, nenhuma escrita de vigência real.
6. **Interrupção segura:** estado divergente/inconclusivo, timeout, valor não explícito, moeda/identidade incerta, conflito ou contestação interrompe a prova sem emitir outra cobrança, repetir automaticamente, refund, transferência ou liberar serviço. Exceções da seção23 permanecem pendentes; não criar executor de devolução.

## Sequência proposta de autorização e aceitação (não executada)

- A: aprovar preparação do desenho e do mecanismo de verificação isolado, sem rede financeira. Revisar limites e armazenamento, sem mudar o preço.
- B: autorização separada para conferência privada de conta/aplicação e tarifa, somente leitura, sem credenciais no chat. Esta conferência não constitui crédito.
- C: após revisão das evidências A/B, autorização expressa para uma emissão real única, valor máximo e eventual tarifa explícitos, sem liberar motorista. Guardar identidade da obrigação e vínculo retornado no canal privado. Caso a emissão fique incerta, não emitir novamente.
- D: proprietário, se desejar, realiza pagamento voluntário do único Pix autorizado. Receber webhook como sinal, validar assinatura e escopo, consultar independentemente a mesma order pelo backend autorizado (limite de consultas aprovado separadamente). Não promover evento isolado. Exigir correspondência completa de ORD/PAY, conta/aplicação, referência, valores devidos e pagos, BRL por fonte confiável, Pix, processed/accredited na order e no pagamento, ausência de conflito. Não inferir ambiente exclusivamente do GET. Registrar proveniência e instante da confirmação segura, conforme PAY148.
- E: conciliar resultado com painel/relatório autorizado quando aplicável; distinguir aprovação de disponibilidade para saque. Não solicitar relatório extra sem autorização. Manter renovação real e acesso desativados nesta primeira prova.
- F: somente depois de evidência independente comprovada, revisar aplicação transacional de vigência, replay/concorrência, escopo de identidade, notificação e autorização de integração real. Não usar o resultado de C–E automaticamente para acesso.

## Critério de saída

Distinguir claramente: recebimento comprovado de valor real de uma operação específica; renovação operacional ainda não habilitada; nenhuma ação financeira adicional. Se qualquer evidência faltar, registrar inconclusivo e preservar obrigação/histórico. Não interpretar testes anteriores como aprovação para este plano.

## Responsabilidades pendentes

O proprietário decide autorização financeira, limites e eventual pagamento; o agente prepara/verifica código e evidências com ferramentas disponíveis, sem acesso SSH direto. Tarifa efetiva, credencial/conta de produção verificada, caminho autorizado de consulta independente, infraestrutura da prova com rede controlada e políticas de eventual reversão ainda não comprovados. Nenhum valor real é necessário para a preparação documental atual.


## PAY181 — etapa A: contrato de evidência e reserva única (candidato)
Preparado lab/monthly-evidence-specimen.mjs e lab/monthly-evidence-specimen-journal.mjs, restritos a identificadores hml-pay181 e vínculos de fixture, sem entrada de credencial ou rede. Usa obrigação mensal imutável R$99,90 e inspector já existente, compara valores pagos explícitos, identidade e moeda BRL explícita, classifica apenas complete_fixture_shape_only ou inconclusivo. Persiste resumo derivado com digest de escopo/tentativa/observação (não autentica origem), sem payload bruto, QR ou dados pessoais. Reserva e conclusão únicas em SQLite descartável, tentativa sem resultado permanece consumida, sem retry automático, duplicidade de ORD/PAY fictício recusada, nenhuma baixa ou efeito operacional. Prova candidata de reabertura, conflito e erro de transporte. Não é executor de produção ou autorização de etapa B; formato e proveniência real ainda precisam de revisão com conta/aplicação, tarifa e origem da credencial verificadas, e isolamento próprio. Não ampliar escopo do piloto nem PAY126. CI pendente.


## PAY182 — resultado parcial da CI e checklist de etapa B
PAY181 aprovado nos jobs Node22/24 de ambas execuções; log 150058527984: 293 testes, 259 pass, 34 skip, zero fail e marcador PAY181_SPECIMEN_ONE_SHOT_AND_NO_AUTHORITY_OK. CI integral ainda em andamento no momento da consulta. Contrato do espécime validado, não executor real, não autenticação da proveniência. Gate B proposto exclusivamente leitura, após autorização explícita. Conferir no painel autenticado: (1) aplicação APOIS PAY selecionada e ambiente Produção, (2) conta recebedora empresarial correta, sem registrar dados de identificação completos, (3) Checkout Transparente Orders com Pix habilitado para receber, não confundir tarifa de QR presencial ou assinatura/cartão com Orders, (4) tarifa efetiva e prazo de disponibilização aplicáveis à conta/modalidade, distinguindo promoção de tarifa regular, (5) credenciais de produção disponíveis na aplicação, sem revelar, copiar ou testar token, sem ativar/alterar configuração. Retorno mínimo: aplicação correta sim/não, conta correta sim/não, modalidade habilitada sim/não/incerto, tarifa e prazo conforme painel, credencial disponível sim/não/incerto. Se informação ausente, registrar pendente, não assumir preço público. Não usar esta leitura como autorização C/D, não executar GET de order nem nova cobrança; não repetir PAY126. Antes de C ainda requer desenho revisado de executor/armazenamento privado e plano de rede separado, limite financeiro e autorização expressa. Nenhuma ação financeira nesta rodada.


## PAY183 — etapa B autorizada, conferência parcial somente leitura (11/12/2026)
Proprietário autorizou expressamente conferência de conta, aplicação, modalidade Pix e tarifas somente leitura, sem emissão ou mudança de configuração. Leitura da aba autenticada já aberta no navegador: cabeçalho APOIS Tecnologia e Mobilidade, aplicação APOIS PAY, integração para a própria conta, Checkout Transparente, seletor TESTE ativo, pedidos Pix TEST R$99,90 e R$50,00 processados. Não revelar IDs completos, tokens, public key ou dados de teste. Esta leitura confirma contexto da sessão/painel e modalidade em TEST, não elegibilidade em produção nem identidade verificada da conta recebedora real. O identificador numérico da aplicação exibido na URL do painel difere do application_id no JSON de notificação anteriormente fornecido pelo proprietário; não presumir equivalência ou erro, pois podem ter semânticas distintas ou ser de aplicações diferentes. Antes de C verificar o vínculo pelo canal oficial/privado, sem mudar credenciais ou reconsultar PAY126.
Fonte pública https://www.mercadopago.com.br/ferramentas-para-vender/check-out informa 0,99% Pix Checkout, sem mensalidade adicional, e caminho Seu negócio > Custos > Checkouts. Estimativa R$99,90 x 0,0099 = R$0,98901, arredondada R$0,99, líquido estimado R$98,91. Não é tarifa contratada nem prova de prazo. Ainda faltam leitura da aba Produção (credencial disponível/mascarada, modalidade habilitada, escopo da aplicação) e tela privada Custos > Checkouts (taxa e prazo efetivos); navegador acessível apenas para ler abas que o proprietário abrir, nenhum clique ou navegação remota efetuados. Busca de integração Mercado Pago não retornou plugin. Solicitar abrir abas, sem revelar credenciais, ativar produção ou alterar nada. Não pedir novamente autorização B. PAY181 push48806594379/PR48806607284 concluídos success; 259 pass, 34 skip, zero fail no log anteriormente conferido. Nenhum novo GET bancário, Pix, alteração VPS, APK, produção, seção23 ou custo contratado.


## PAY185 — tarifa contratada exibida e autorização limitada de ativação
Proprietário autorizou ativação de produção da aplicação, não emissão real. Aba autenticada Taxas e parcelas > Checkout da conta APOIS exibe Pix 0,99%, Na hora; estimativa R$0,99 de tarifa e R$98,91 líquido em R$99,90. Não é garantia de crédito de uma transação específica, nem inclui tributos. Aba desenvolvedor mostra Produção marcada, sem solicitações API/dados de produção, aviso de webhooks e banner de teste contraditório. Não afirmar credencial pronta ou ativação concluída. Agente apenas leu, sem clique/aceite ou alteração. Próximo conferir página Credenciais com segredos ocultos, verificar correspondência entre identificadores e planejar webhook/isolamento. Autorizações anteriores não permitem emissão, GET de order, alteração de webhook ou uso de token. B parcial; C/D bloqueadas.
