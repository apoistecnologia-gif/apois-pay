# APOIS PAY — implantação HML isolada na VPS existente

## Escopo aprovado

Instalar somente Node.js 24 LTS oficial, dependências de runtime e o serviço apois-pay-hml na VPS Ubuntu 24.04 já existente. A API escuta exclusivamente 127.0.0.1:3215. Persistência inicial HML em SQLite sob /var/lib/apois-pay. Usuário Linux dedicado apois-pay sem login. O código é obtido de um commit Git fixado e o tarball oficial Node é validado pelo SHA-256 publicado pelo próprio projeto Node.js.

## Fora do escopo desta instalação

- Não alterar Nginx, configuração da cartografia, DNS, certificados, TLS, firewall, portas públicas ou containers existentes.
- Não criar rota ou hostname HTTPS público.
- Não ativar Webhooks Mercado Pago; as flags TEST permanecem false e os campos de segredo/IDs vazios.
- Não criar cobranças, pagamentos, transferências, split, liquidações ou chamadas bancárias.
- Não instalar nem iniciar PostgreSQL; o armazenamento SQLite é persistente e isolado para esta primeira inicialização HML.
- Não copiar credenciais do Mercado Pago, C6, Asaas, Superapp ou qualquer outro sistema.

## Execução

O script verifica Ubuntu 24.04, arquitetura suportada, ausência de serviço/usuário/diretórios/porta preexistentes, instala apenas ferramentas auxiliares (ca-certificates, curl, git, xz-utils), obtém a última versão LTS da linha Node 24, valida checksum SHA-256, clona o commit fixado, executa npm ci --omit=dev --ignore-scripts e npm run check, gera credenciais administrativas aleatórias estritas no próprio servidor e grava segredos em arquivos com modo 0600.

Baixe o script de um commit imutável do repositório público, revise-o e execute como root:

~~~bash
curl -fsSLo /tmp/apois-pay-hml-install.sh https://raw.githubusercontent.com/apoistecnologia-gif/apois-pay/49c5a2468499f918caf7383c0511e6e54319e586/scripts/install-hml-vps.sh
sudo bash /tmp/apois-pay-hml-install.sh
~~~

O instalador não exibe tokens ou segredos. Guarda o bootstrap administrativo em /root/apois-pay-admin-bootstrap.txt (root-only). Depois da instalação, leia-o localmente com sudo cat /root/apois-pay-admin-bootstrap.txt, cadastre o segredo Base32 no aplicativo autenticador e guarde o token administrativo em gerenciador de senhas. **Nunca envie o conteúdo desse arquivo, URI TOTP ou token no chat.** Depois de guardar com segurança, remova a cópia de bootstrap: sudo rm -f /root/apois-pay-admin-bootstrap.txt. As credenciais continuam em /etc/apois-pay/apois-pay.env, modo 0600.

## Verificação pós-instalação

~~~bash
sudo systemctl is-active apois-pay-hml
sudo systemctl is-enabled apois-pay-hml
sudo ss -lntp | grep ':3215'
curl --noproxy '*' -fsS http://127.0.0.1:3215/health
sudo journalctl -u apois-pay-hml -n 30 --no-pager
~~~

O único listener permitido é 127.0.0.1:3215; não pode aparecer 0.0.0.0:3215, [::]:3215 nem :::3215. A resposta de health deve indicar simulation_only. Nenhum endpoint externo fica disponível, pois o Nginx não é alterado.

## Administração e recuperação

O serviço é apois-pay-hml.service, usuário Linux apois-pay, diretório de código /opt/apois-pay, ambiente /etc/apois-pay/apois-pay.env (root-only) e estado /var/lib/apois-pay. Para ver logs, use journalctl -u apois-pay-hml. Não use systemctl show -p Environment, cat do EnvironmentFile em saída compartilhada, ps eww ou qualquer comando que exponha credenciais. O token inicial e TOTP são credenciais administrativas sensíveis; não as envie ao ChatGPT.

Se a instalação falhar, não repita às cegas: recolha apenas o status do serviço, o health check e mensagens de erro sanitizadas. O script interrompe a instalação se detectar instalações/diretórios/porta preexistentes, para não sobrescrever recursos.

## Próximas etapas (separadas e sujeitas a revisão)

1. Confirmar serviço local e persistência SQLite.
2. Configurar/validar o acesso administrativo local, sem exposição pública.
3. Fazer backup/restore controlado da base HML.
4. Só depois desenhar o vhost dedicado e hostname PAY, com DNS no HostGator e certificado separado; isso exige uma autorização e revisão específicas.
5. Só depois configurar segredo e URL de Webhook no painel Mercado Pago em TEST, habilitar a rota HML e simular notificação. Produção permanece bloqueada.
