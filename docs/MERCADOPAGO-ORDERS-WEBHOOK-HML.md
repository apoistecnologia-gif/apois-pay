# Mercado Pago Orders Webhook — HML

## Official test flow

Official reference reviewed 2026-12-09:
https://www.mercadopago.com.br/developers/pt/docs/checkout-api-orders/notifications

1. In Integrations, select the APOIS PAY application.
2. Open Webhooks configuration and explicitly select TEST, not PRODUCTION.
3. Configure the dedicated HTTPS test URL and select the Order (Mercado Pago) event.
4. Save the configuration and store its generated secret only in the private runtime environment.
5. Use Simular notificação: select the test URL, event and Data ID; send the simulation.
6. Inspect delivery status under Home → Webhooks with the Test/Production switch set to Test.
7. Keep production notifications unconfigured until a separate approval.

The official Orders sample uses query parameters data.id and type=order, headers x-request-id and x-signature, and a JSON body containing type, api_version, application_id, user_id, live_mode, action and data. The documented HMAC manifest is id:<data.id>;request-id:<x-request-id>;ts:<ts>;.

## APOIS implementation boundary

src/mercadopago-webhook-ingress.mjs is a bounded Node HTTP request handler for the dedicated test path. It requires an explicit config.enabled=true, HML environment, and test confirmation. It enforces JSON content type, unambiguous framing, content-length/body limits, socket-peer rate limiting, exact route/method, HMAC verification through the quarantine store, and returns HTTP 200 only after durable storage. It does not trust X-Forwarded-For, does not log request bodies or secrets, and returns generic errors.

The handler is wired to the existing src/server.mjs route but remains disabled by default. HML config requires an explicit ENABLED=true and CONFIRM=true, a distinct private Test secret of 32–512 printable ASCII characters, and independently sourced application/seller IDs; incomplete or conflicting configuration fails startup. The secret must also differ from every API bearer token, operator token, simulator secret, database password and TOTP secret. The server still binds only to 127.0.0.1 and rejects non-loopback Host headers. No public listener, DNS, HTTPS certificate, reverse-proxy rule, secret, or Mercado Pago URL was configured by this change. External delivery therefore remains impossible until a separately reviewed HTTPS reverse-proxy path is installed. The existing R$50 test fixture is now confirmed in the Mercado Pago Test payments panel as Processed (owner-provided screenshot, 2026-12-09); the existing order was already inspected through a read-only GET in step 67 and its private scope was saved on the VPS. Do not repeat that GET or create another payment. Remaining gates: confirm the Webhooks screen is explicitly set to Test, obtain/store its dedicated secret privately, and identify an existing public HTTPS host/reverse-proxy path for review. No VPS, firewall, DNS, TLS, proxy, or service changes are authorized by this documentation update. The only verified public domain found in the Vercel inventory belongs to the separate institutional website project; it has no identified Mercado Pago webhook route and is not approved for PAY. The owner-provided control-panel screenshot now identifies the existing `apois-cartografia-hml` VPS at `151.242.142.72` (Ubuntu 24.04, Online); it does not establish DNS pointing or TLS. A read-only host inventory is still required before deciding whether this VPS can host the PAY webhook. Never configure the Production switch.

A successful 200 from this handler means only that an authenticated notification signal was stored in the HML quarantine. It does not prove payment settlement, satisfy the R$99.90 monthly obligation, or grant/revoke driver access.


VPS inspection supplied by owner on 2026-12-09: Nginx active and listening on 80/443; existing HTTPS virtual host `cartografia-hml.apoisbrasil.com.br`; Certbot certificate for that hostname valid through 2027-03-01 23:06:16 UTC; Caddy/Apache/Traefik/cloudflared inactive. This confirms existing TLS infrastructure for cartography only. DNS resolution, exact Nginx upstream/locations and a separate PAY hostname remain unverified. Do not reuse the cartography hostname for payment traffic without explicit isolation/review. No configuration changes made.

## VPS DNS/Nginx findings (owner-provided, 2026-12-09)
The cartography hostname resolves to `151.242.142.72`; `pay-hml.apoisbrasil.com.br` has no DNS resolution. The served certificate SAN contains only `cartografia-hml.apoisbrasil.com.br`. Nginx has only the cartography vhost, allowlisted cartography paths, and `return 404` fallback; its only observed upstream is the cartography service at `https://127.0.0.1:18443`. Vercel's domain inventory reports external HostGator nameservers (`dns3.hostgator.com.br`, `dns4.hostgator.com.br`), no managed zone, and no DNS records; DNS changes must be made at HostGator by the domain owner, not Vercel. APOIS PAY code defaults to port 3215 and binds only to loopback; the Orders TEST path is wired but disabled by default. The previous VPS preflight reported Node unavailable and Python 3.12.3 available, so current Node/runtime/service status must be checked before deployment. No DNS, Nginx, TLS, firewall, runtime, service, container or deployment changes have been made.


## PAY runtime inspection (owner-provided, 2026-12-09)
On `apois-cartografia-hml`, `node` is not installed, TCP port 3215 has no listener, and no Node process or APOIS PAY/Mercado Pago systemd unit was found. Python 3.12.3 is present but does not satisfy this project's `package.json` requirement `node >=22.13.0`. No PAY deployment exists on this VPS yet. Installing a compatible Node LTS runtime and creating a dedicated loopback-only systemd service require explicit owner authorization; no runtime, unit, Nginx, DNS, TLS, firewall or webhook changes were made. GitHub Actions for commit `23f84419f7d1d97f9dcfb8e6c645eef9c8170a5e` passed on both push and PR: Node 22 tests, Node 24 tests, PostgreSQL HML, and browser HML.


## Continuidade atualizada — 10/12/2026
As evidências 72-D/E/F do mestre superam o diagnóstico antigo de runtime ausente: proprietário confirmou Node 24, serviço ativo, health simulation_only, listener 127.0.0.1:3215 e acesso administrativo individual. Não repetir instalação nem GET da fixture R$50. A versão instalada e o DNS atual ainda precisam ser conferidos sem mostrar segredos.

Configuração candidata, **não instalada**: `deploy/nginx/pay-hml-webhook-test.conf.example`. Escopo: hostname exclusivo, HTTPS próprio, somente POST exato do callback Teste para loopback 3215; preserva query original e assinatura, substitui Host pelo loopback exigido pelo servidor, não encaminha Authorization/Cookie, desabilita logs de acesso para evitar referências sensíveis e não publica painel/API. Requer validação de Nginx real e estratégia de observabilidade sanitizada (erro crítico suprimido no candidato), limites sob proxy, certificate issuance e rollback. Não copiar cegamente nem recarregar Nginx.

Ordem de aceite, não executada: (1) autorização específica de infraestrutura; (2) conferir estado DNS e criar somente A record pay-hml no HostGator se ainda ausente, IP conforme inventário atualizado; (3) emitir certificado exclusivo com procedimento ACME revisado, preservar vhost cartográfico e testar nginx -t antes de reload; (4) confirmar host e TLS, rota única e 404 para /admin, /health e /v1, porta 3215 inacessível externamente; (5) verificar versão e health do runtime privado, manter webhook desligado até confirmação TEST/segredo dedicado e IDs independentes armazenados privadamente; (6) ativar apenas TEST por autorização específica, simular callback da ordem já existente via painel, conferir quarentena/assinatura e replay sem baixa financeira; (7) desligar/rollback em falha. Nova ordem de mensalidade, POST real, rotina automática e acesso do motorista permanecem bloqueados. Não publicar credenciais, IDs, comprovantes, corpo de webhook ou dados bancários.
