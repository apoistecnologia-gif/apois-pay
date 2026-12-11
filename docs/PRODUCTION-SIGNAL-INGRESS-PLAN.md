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


## PAY190 — receptor standalone em socket Unix, candidato não implantado
Código preparado em src/mercadopago-production-signal-verifier.mjs, ingress, store e server. Verificador usa HMAC de manifest id/request-id/ts e confere type=order, api_version=v1, data.id, live_mode=true, application_id/user_id; campos do body não são assinados e nunca provam valor/status/crédito. SQLite separado em WAL/FULL guarda order_id, digest de recurso/entrega e instantes, sem payload/QR/assinatura/secret. Limites candidatos 10.000 recursos e 50.000 deliveries; quando cheio retorna 503 sem apagar histórico. Replay retorna 200 após confirmar persistência anterior. Não há worker, GET, settlement ou acesso. Server somente aceita FD3 de systemd socket activation e RestrictAddressFamilies AF_UNIX. Units e Nginx config são exemplos, não instalados. O socket group www-data precisa ser confirmado por PAY190; hostname pay-events.apoisbrasil.com.br e certificado não existem/comprovação pendente. Config privada deve ser root:apois-pay-events 0640; segredo em arquivo separado, nunca env/chat; aplicação/seller IDs devem ser conferidos pelo painel. Próximo: CI, PAY190 read-only e revisão de arquitetura. Instalação da unit, ativação do socket, DNS/TLS/vhost e cadastro de webhook têm autorizações próprias; a autorização para preparar homologação não permite publicação de callback de produção. Sem emissão de cobrança, consulta de ordem ou baixa.


### Refinamento PAY190 — prova de socket Unix
A CI inicial PAY190 passou em push e PR, 5/5 jobs; Node22/24 310 testes, 276 pass, 34 skips, zero fail. Acrescentado FileDescriptorName=ingress e teste real de HTTP sobre socket Unix (sem TCP), além de inspeção dos arquivos unit e Nginx candidate. Revisão aguarda nova CI. Nenhuma implantação.


### Esclarecimento de segredo e ambiente
O arquivo local `application-webhook-secret` guarda a assinatura da aplicação Mercado Pago, não uma chave que presumimos ser exclusiva de Produção. A documentação vincula a assinatura à aplicação; não regenerar nem rotacionar a chave para separar ambientes. O manifesto HMAC autentica apenas `data.id`, `x-request-id` e `ts`; body `live_mode`, `application_id`, `user_id`, status, valor e `external_reference` não são assinados. Esses campos são consistência, não prova de ambiente, conta ou pagamento. Antes de qualquer baixa, será necessário vincular o ID a uma obrigação interna e uma consulta independente autorizada à API de Produção que confira identidade, order, payment, BRL e valores explícitos.


## Resultado de CI PAY190
Push 48820689565 e PR 48820700381: success, 5/5 jobs em ambos. Node24 311 testes, 277 pass, 34 skips condicionais, 0 falhas; Node22 também success. PostgreSQL, browser HML e Supabase identity passaram. A prova Unix-socket usou HTTP sobre socket Unix e verificou que o server não abre porta TCP. O código, service/socket units e vhost continuam somente no GitHub, não instalados. Preflight PAY190 seguinte é somente leitura. A assinatura do webhook é da aplicação: manifest HMAC autentica `data.id`, `x-request-id` e `ts`; body `live_mode`, app/user IDs, status e valores não são assinados. Não inferir ambiente ou crédito do body.


## PAY191 — preflight IPC aprovado e escopo estrito restaurado
O proprietário retornou oito OK e PREFLIGHT_OK. Compatibilidade declarada de Node SQLite, systemd e grupo www-data; não prova IPC real sob isolamento. Revisão detectou perda do limite de uma ordem no PAY190: restaurada exigência de orderId na configuração e igualdade no manifesto; rejeita ORDTST sem inferir ambiente por prefixo. FD nomeado obrigatório antes de abrir armazenamento, sem override de paths, limite candidato 1 recurso/1024 entregas, sem restart automático, sem acesso explícito aos diretórios HML/piloto, IPAddressDeny=any. Adicionado teste integrado HTTP Unix usando receptor/ingress/store reais e dados fictícios; reabre SQLite e verifica replay e rejeições. CI pendente. Não substituir vínculo financeiro ORD/PAY e conta/aplicação verificados por esse config. Próximo: prova privada real de unidade/IPC com fixture, sem credenciais reais e sem publicação, após CI e autorização de instalação específica. Nenhuma alteração VPS ou Mercado Pago.


## PAY192 — candidato de prova privada transitória
PAY191 CI integral success 10/10, 313 testes/279 pass/34 skips/0 fail. Preparado wrapper scripts/prove-production-events-vps.sh e fixtures PAY192 para criar somente unidades transitórias systemd-run socket/service, socket local root:www-data 0660, DynamicUser, restrições AF_UNIX e namespace isolado. Verifica acesso negado ao usuário nobody e acesso local www-data, prova ordem fictícia única e replay com SQLite mínimo em RuntimeDirectory descartável; verifica PIDs principais dos três serviços ativos. Não configura Nginx nem demonstra proxy real/HTTPS; não instala runtime permanente, não usa launcher/segredo real, não cria ordem real. Exige CI e autorização específica antes de executar. Falha bloqueia nova tentativa até revisão; cleanup limitado ao nome/stage exclusivos. Nenhuma alteração VPS nesta rodada.


## PAY193 — autorização de execução limitada
Proprietário autorizou explicitamente a prova privada PAY192 transitória, somente fictícia, sem mudanças nos serviços existentes/Nginx/DNS/webhook ou operações reais. CI integral push48843135878/PR48843150522 concluída success (10/10 jobs). Node24 314 testes, 280 pass, 34 skips, zero fail. Wrapper pinado no commit 59234ab81ec867f8bba9d5b9ea15d49627cce3b2, blob d2a2442830a42d59121ce13dab5a0074fca33489. A prova só pode ser executada após CI integral aprovada, pelo proprietário na VPS; não existe execução SSH direta pelo agente. Sintaxe e inspeção estática não provam isolamento systemd em runtime. Retornar apenas marcadores; se falhar, não repetir antes de revisão. Nenhuma alteração VPS nesta rodada.


## PAY194 — prova transitória aprovada conforme retorno do titular
Os seis marcadores PAY192 foram recebidos e registram permissão www-data, rejeição nobody, namespace privado/quarentena, preservação de PIDs, limpeza e ausência de banco/rede pública. Não repetir. Prova não é HTTPS/Nginx real nem implantação definitiva. Preparado candidato de estágio inerte scripts/stage-production-events-vps.sh: conta própria sem login, código selecionado root-owned, config e state vazios privados; templates permanecem em /opt e não no systemd. Sem listener, banco, credenciais ou fixture; não reinicia/recarrega nada. Valida preflights, pin de código e permissões, PIDs principais. Se falhar, preservar recursos novos para revisão sem repetição cega. CI e autorização expressa para criar recursos persistentes ainda necessários. Antes de ativar receptor: identidade da aplicação, vínculo único e autorização de publicação e configuração específicas continuam bloqueios.


## PAY195 — autorização de estágio inerte
Titular autorizou criação persistente da estrutura isolada na VPS, mantendo serviço inativo, sem alterações em Nginx, DNS, serviços existentes ou Mercado Pago, sem credenciais reais ou cobranças. CI integral push48844125926/PR48844139060 concluída success. Node24 315 testes, 281 pass, 34 skips, zero fail; teste estático do wrapper aprovado, não prova execução na VPS. Script pinado no commit 1d90d5319cf35a389e3da0a84ea6361f34c0b345, blob dd9fb4bb428ded4b3d520bf9f0f736bc98947b55. Execução única pelo titular após CI integral, retornar marcadores; nenhuma ativação ou publicação autorizada. Falha exige revisão, não repetir.


## PAY196 — estágio inerte concluído
Titular retornou seis marcadores PAY194 de sucesso. Conta e diretórios próprios, código pinado, config/state vazios, nenhuma unit registrada/listener, PIDs principais preservados. Evidência do terminal do titular; não acesso SSH independente. Não repetir instalação nem prova PAY192. Manter receptor inativo. Próximo: etapa B de identificação aplicação/seller/API Orders em modo somente leitura, divergência histórica não resolvida; aba aberta ainda é Webhooks Produção. Solicitar abrir Dados da aplicação/Configurações sem salvar, não mostrar tokens. Não publicar DNS/TLS/Nginx nem cadastrar URL ou ativar unidade sem autorização específica e desenho de vínculo. Nenhuma alteração realizada nesta rodada.
