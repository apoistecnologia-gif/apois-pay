#!/usr/bin/env bash
# Dedicated PAY HML hostname only. No provider credentials or webhook activation.
set -Eeuo pipefail
umask 077
host=pay-hml.apoisbrasil.com.br
cart=cartografia-hml.apoisbrasil.com.br
ip=151.242.142.72
site=/etc/nginx/conf.d/apois-pay-hml.conf
cart_site=/etc/nginx/conf.d/apois-cartografia-hml.conf
webroot=/var/www/apois-pay-acme-v2
cert=/etc/letsencrypt/live/$host
die(){ printf 'PAY80_BLOCKED: %s\n' "$1" >&2; exit 1; }
[[ $EUID -eq 0 ]] || die ROOT_REQUIRED
[[ "$(hostname -s)" == apois-cartografia-hml ]] || die UNEXPECTED_HOST
for bin in nginx certbot curl python3 systemctl ss sha256sum flock; do
  command -v "$bin" >/dev/null || die "MISSING_$bin"
done
exec 9>/run/lock/apois-pay-hml-nginx.lock
flock -n 9 || die ANOTHER_OPERATION
systemctl is-active --quiet nginx || die NGINX_INACTIVE
systemctl is-active --quiet apois-pay-hml.service || die PAY_INACTIVE
[[ "$(curl --noproxy '*' -fsS --max-time 5 http://127.0.0.1:3215/health | python3 -c 'import json,sys; print(json.load(sys.stdin).get("mode"))')" == simulation_only ]] || die PAY_NOT_HML
[[ "$(ss -H -lnt 'sport = :3215' | awk '{print $4}')" == 127.0.0.1:3215 ]] || die PAY_NOT_LOOPBACK_ONLY
[[ "$(curl --noproxy '*' -sS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:3215/webhooks/mercadopago/orders/test)" == 404 ]] || die WEBHOOK_NOT_DISABLED
python3 - "$host" "$ip" <<'PY'
import socket,sys
h,expected=sys.argv[1:]
try:
    v4={x[4][0] for x in socket.getaddrinfo(h,None,socket.AF_INET)}
    all_addresses={x[4][0] for x in socket.getaddrinfo(h,None,socket.AF_UNSPEC)}
except OSError:
    sys.exit("PAY80_BLOCKED: DNS_NOT_READY")
if v4!={expected} or all_addresses!={expected}:
    sys.exit("PAY80_BLOCKED: DNS_UNEXPECTED_ADDRESS")
print("PAY80_DNS_OK")
PY
[[ -d /etc/nginx/conf.d && -f "$cart_site" ]] || die NGINX_LAYOUT_UNKNOWN
cart_hash=$(sha256sum "$cart_site")
for p in "$site" /etc/nginx/sites-available/apois-pay-hml /etc/nginx/sites-enabled/apois-pay-hml "$webroot" "$cert" "/etc/letsencrypt/renewal/$host.conf"; do
  [[ ! -e "$p" && ! -L "$p" ]] || die PAY_PATH_ALREADY_EXISTS
done
tmp=$(mktemp -d /tmp/apois-pay-proxy.XXXXXX)
changed=0
root_created=0
site_created=0
success=0
cleanup(){
  rc=$?
  trap - EXIT
  if [[ $success -ne 1 ]]; then
    if [[ $site_created -eq 1 ]]; then rm -f -- "$site"; fi
    if [[ $changed -eq 1 ]]; then
      if nginx -t >/dev/null 2>&1 && systemctl reload nginx; then
        printf 'PAY80_ROLLBACK_NGINX_OK\n'
      else
        printf 'PAY80_ROLLBACK_NEEDS_OPERATOR\n' >&2
      fi
    fi
    if [[ $root_created -eq 1 ]]; then
      rm -f -- "$webroot/.well-known/acme-challenge/apois-pay-preflight"
      if [[ ! -e "$cert" ]]; then
        rmdir -- "$webroot/.well-known/acme-challenge" "$webroot/.well-known" "$webroot" 2>/dev/null || true
      fi
    fi
    if [[ -e "$cert" ]]; then printf 'PAY80_CERT_RETAINED_REVIEW_BEFORE_RETRY\n'; fi
  fi
  rm -rf -- "$tmp"
  exit "$rc"
}
trap cleanup EXIT
nginx -t >"$tmp/nginx-test" 2>&1 || die NGINX_BASELINE_INVALID
nginx -T >"$tmp/nginx-baseline" 2>&1 || die NGINX_BASELINE_UNAVAILABLE
grep -Eq 'include[[:space:]]+/etc/nginx/conf\.d/\*\.conf;' "$tmp/nginx-baseline" || die NGINX_INCLUDE_UNKNOWN
if grep -Fq "$host" "$tmp/nginx-baseline"; then die PAY_HOST_ALREADY_CONFIGURED; fi
probe_cart(){ curl --noproxy '*' -sS --max-time 10 --resolve "$cart:443:127.0.0.1" -o /dev/null -w '%{http_code}' "https://$cart/"; }
cart_before=$(probe_cart)
[[ "$cart_before" == 404 ]] || die CARTOGRAPHY_BASELINE_UNEXPECTED
mkdir -- "$webroot"
root_created=1
chmod 0755 "$webroot"
cat >"$tmp/http.conf" <<'NGINX'
server {
    listen 80;
    server_name pay-hml.apoisbrasil.com.br;
    if ($host != pay-hml.apoisbrasil.com.br) { return 421; }
    access_log off;
    location ^~ /.well-known/acme-challenge/ {
        root /var/www/apois-pay-acme-v2;
        try_files $uri =404;
    }
    location / { return 404; }
}
NGINX
# Refuse overwriting pre-existing paths even after preflight.
( set -o noclobber; cat "$tmp/http.conf" > "$site" )
site_created=1
chmod 0644 "$site"
nginx -T >"$tmp/nginx-active-candidate" 2>&1 || die PAY_HTTP_CONFIG_INVALID
grep -Fq "# configuration file $site:" "$tmp/nginx-active-candidate" || die PAY_VHOST_NOT_INCLUDED
if grep -Eiq 'conflicting server name|duplicate default server' "$tmp/nginx-active-candidate"; then die NGINX_VHOST_CONFLICT; fi
mkdir -p "$webroot/.well-known/acme-challenge"
chmod 0755 "$webroot/.well-known" "$webroot/.well-known/acme-challenge"
printf 'apois-pay-acme-check\n' >"$webroot/.well-known/acme-challenge/apois-pay-preflight"
chmod 0644 "$webroot/.well-known/acme-challenge/apois-pay-preflight"
changed=1
systemctl reload nginx
ready=0
for attempt in $(seq 1 25); do
  if [[ "$(curl --noproxy '*' -fsS --max-time 2 --resolve "$host:80:127.0.0.1" "http://$host/.well-known/acme-challenge/apois-pay-preflight" 2>/dev/null || true)" == apois-pay-acme-check ]]; then ready=1; break; fi
  sleep 1
done
[[ $ready -eq 1 ]] || die ACME_ROUTE_NOT_READY_AFTER_RELOAD
[[ "$(probe_cart)" == "$cart_before" && "$(sha256sum "$cart_site")" == "$cart_hash" ]] || die CARTOGRAPHY_CHANGED
printf 'PAY80_ACME_ROUTE_OK\n'
rm -- "$webroot/.well-known/acme-challenge/apois-pay-preflight"
# Webroot certonly: never allow Certbot to rewrite the cartography vhost.
certbot certonly --webroot -w "$webroot" --cert-name "$host" -d "$host" --non-interactive >"$tmp/certbot.log" 2>&1 || die CERTBOT_FAILED_REVIEW_LOCAL_LOG
[[ -s "$cert/fullchain.pem" && -s "$cert/privkey.pem" ]] || die CERTIFICATE_MISSING
printf 'PAY80_CERTIFICATE_ISSUED\n'
cat "$tmp/http.conf" >"$tmp/final.conf"
cat >>"$tmp/final.conf" <<'NGINX'
server {
    listen 443 ssl;
    server_name pay-hml.apoisbrasil.com.br;
    if ($host != pay-hml.apoisbrasil.com.br) { return 421; }
    ssl_certificate /etc/letsencrypt/live/pay-hml.apoisbrasil.com.br/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/pay-hml.apoisbrasil.com.br/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    access_log off;
    error_log /dev/null crit;
    server_tokens off;
    client_max_body_size 64k;
    client_body_timeout 5s;
    location = /webhooks/mercadopago/orders/test {
        if ($request_method != POST) { return 405; }
        proxy_http_version 1.1;
        proxy_set_header Host 127.0.0.1:3215;
        proxy_set_header Connection "";
        proxy_set_header Authorization "";
        proxy_set_header Cookie "";
        proxy_set_header X-Forwarded-For "";
        proxy_set_header X-Real-IP "";
        proxy_set_header X-Forwarded-Host "";
        proxy_set_header X-Forwarded-Proto "";
        proxy_request_buffering on;
        proxy_connect_timeout 3s;
        proxy_send_timeout 10s;
        proxy_read_timeout 10s;
        proxy_next_upstream off;
        proxy_pass http://127.0.0.1:3215;
    }
    location / { return 404; }
}
NGINX
cat "$tmp/final.conf" >"$site"
nginx -t >"$tmp/nginx-test" 2>&1 || die PAY_TLS_CONFIG_INVALID
systemctl reload nginx
ready=0
for attempt in $(seq 1 25); do
  if [[ "$(curl --noproxy '*' -sS --max-time 2 --resolve "$host:443:127.0.0.1" -o /dev/null -w '%{http_code}' "https://$host/" 2>/dev/null || true)" == 404 ]]; then ready=1; break; fi
  sleep 1
done
[[ $ready -eq 1 ]] || die TLS_ROUTE_NOT_READY_AFTER_RELOAD
for path in / /admin /health /v1/monitoring; do
  [[ "$(curl --noproxy '*' -sS --max-time 10 --resolve "$host:443:127.0.0.1" -o /dev/null -w '%{http_code}' "https://$host$path")" == 404 ]] || die PRIVATE_ROUTE_EXPOSED
done
[[ "$(curl --noproxy '*' -sS --max-time 10 --resolve "$host:443:127.0.0.1" -o /dev/null -w '%{http_code}' "https://$host/webhooks/mercadopago/orders/test")" == 405 ]] || die PROXY_METHOD_GATE_FAILED
[[ "$(probe_cart)" == "$cart_before" && "$(sha256sum "$cart_site")" == "$cart_hash" ]] || die CARTOGRAPHY_CHANGED
[[ "$(ss -H -lnt 'sport = :3215' | awk '{print $4}')" == 127.0.0.1:3215 ]] || die PAY_NOT_LOOPBACK_ONLY
success=1
printf 'PAY80_TLS_OK\nPAY80_PRIVATE_ROUTES_BLOCKED\nPAY80_CARTOGRAPHY_BASELINE_OK\nPAY80_WEBHOOK_NOT_ACTIVATED\nPAY80_PROXY_READY\n'
