# PAY189 — desenho candidato do receptor isolado de sinais Mercado Pago

Não instalado, não exposto, não configurado no painel. A autorização vigente permite preparar a homologação segregada na infraestrutura existente, sem interferir nos serviços, contratar recursos ou movimentar dinheiro. A autorização histórica de HTTPS TEST não abrange exposição de produção; a ativação do ambiente da aplicação não autoriza um callback público.

## Topologia proposta

- Vhost candidato exclusivo pay-events.apoisbrasil.com.br; nome escolhido tecnicamente, ainda não verificado nem autorizado para alteração DNS. Não reutilizar vhost cartográfico nem pay-hml.
- Nginx é o único terminador TLS. Rota exata POST /webhooks/mercadopago/orders/production, demais rotas 404. Sem forwarding de Authorization/Cookie, sem access log de query/body; revisar redaction de erros, tamanho, timeout, limites e framing, sem retry de upstream. Nenhuma mudança de configuração nesta rodada.
- Novo serviço apois-pay-events, usuário e grupo próprios, código root-owned /opt/apois-pay-events, configuração privada /etc/apois-pay-events e estado /var/lib/apois-pay-events. Sem acesso aos diretórios PAY HML ou piloto; namespace PrivateNetwork=yes, somente AF_UNIX, sem sockets IP/credencial de API de pagamentos. IPC candidato por socket Unix em /run/apois-pay-events, permissões dedicadas que autorizem somente o worker Nginx e o receptor. Verificar UID/GID, propriedade, modo, lifecycle, conexão proxy↔socket através do namespace, sem adicionar grupo amplo nem alterar usuário Nginx sem revisão. Não criar listener TCP.
- Estado separado e imutável; confirmar sinal antes de persistir, deduplicar identidade assinada, resposta 200 somente após commit durável ou replay já gravado. Falha de armazenamento/capacidade retorna 503 sem apagar histórico; limite 64 do laboratório não é capacidade aprovada do receptor real. Não persistir corpo, QR, assinatura ou segredo. Não há worker de consulta nem baixa de mensalidade.
- Limites conservadores candidatos: 192 MiB/15% CPU/16 tarefas, sem boot/restart automático inicialmente; reavaliar capacidade atual antes de escolher. Não abrir namespace do piloto. Não instalar dependência nova.

## Janela antes do vínculo

Não há order real autorizada nem mapeamento validado. Antes de emissão, preservar obrigação e autorização única; somente um vínculo confirmado de ORD/PAY, conta/aplicação e referência pode liberar o receptor para a ordem específica. Sinais anteriores ao vínculo não são prova de crédito. O desenho de emissão deve cobrir a corrida entre POST e registro do vínculo por confirmação independente expressamente autorizada da mesma ordem, sem reenviar POST automaticamente. Se não houver resposta conclusiva da emissão, parar para revisão, sem criar cobrança substituta. Rota de produção ainda não pode ser cadastrada.

## Próxima fronteira concreta: inventário read-only

scripts/preflight-production-events-vps.sh verifica hostname esperado, Node24, Ubuntu24.04, 1,5 GiB memória disponível, 3 GiB disco, duas CPUs, requisitos de namespace, ausência de colisões de nomes/caminhos, presença dos caminhos históricos e status HML/piloto/Nginx. Não lê segredos, bancos, configuração interna, logs ou dados de clientes, não faz GET bancário, HTTP/DNS, install, start/stop/reload. A saída são marcadores categóricos; não é prova de isolamento efetivo, viabilidade do socket, DNS, TLS ou disponibilidade de produção. Pré-requisito para construir instalador separado em laboratório, com validação/rollback limitado e autorização específica de publicação. Não repetir instalação de PAY160, PAY175 ou HTTPS TEST. Preservar PAY126 e seção23.

## Evidência PAY188

CI push48814708318 e PR48814722567 10/10 success. Job Node24 150087155706 confirma PAY188_QUARANTINE_DURABLE_REPLAY_AND_BOUNDED_OK, 295 testes, 261 pass, 34 skips condicionais, zero fail. Quarentena fictícia aprovada, não deploy. Não copiar segredo fictício ou formato de laboratório para runtime real. Identidade da aplicação e capacidade do Pix real pendentes.
