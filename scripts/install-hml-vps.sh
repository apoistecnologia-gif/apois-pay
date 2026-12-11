#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

readonly REPO_URL="https://github.com/apoistecnologia-gif/apois-pay.git"
readonly APP_COMMIT="53c0f2a6655609aa46b8840d3ce43568a8cd3054"
readonly APP_DIR="/opt/apois-pay"
readonly ETC_DIR="/etc/apois-pay"
readonly STATE_DIR="/var/lib/apois-pay"
readonly UNIT_FILE="/etc/systemd/system/apois-pay-hml.service"
readonly BOOTSTRAP_FILE="/root/apois-pay-admin-bootstrap.txt"

die(){ printf 'ERRO: %s\n' "$*" >&2; exit 1; }
[[ "$(id -u)" -eq 0 ]] || die "Execute com sudo: sudo bash install-hml-vps.sh"
[[ -r /etc/os-release ]] || die "Não foi possível identificar o sistema operacional."
. /etc/os-release
[[ "$ID" == "ubuntu" && "$VERSION_ID" == "24.04" ]] || die "Instalação autorizada somente para Ubuntu 24.04."
[[ "$(uname -m)" == "x86_64" || "$(uname -m)" == "aarch64" ]] || die "Arquitetura não suportada."
[[ -x /usr/bin/python3 ]] || die "Python 3 do sistema é necessário para gerar o ambiente privado."

command -v node >/dev/null 2>&1 && die "Node já existe no PATH; não vou sobrescrever."
for path in /usr/local/bin/node /usr/local/bin/npm /usr/local/bin/npx "$APP_DIR" "$ETC_DIR" "$STATE_DIR" "$UNIT_FILE" "$BOOTSTRAP_FILE"; do
  [[ ! -e "$path" && ! -L "$path" ]] || die "Já existe $path; instalação interrompida sem sobrescrever."
done
getent passwd apois-pay >/dev/null 2>&1 && die "Usuário de serviço apois-pay já existe; revisar manualmente."
if ss -lntH 2>/dev/null | awk '$4 ~ /:3215$/ {found=1} END {exit !found}'; then
  die "A porta 3215 já está ocupada; nenhum serviço será alterado."
fi

printf '\n[1/8] Instalando somente ferramentas auxiliares do sistema...\n'
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y --no-install-recommends ca-certificates curl git xz-utils

printf '\n[2/8] Identificando a versão LTS mais recente do Node.js 24...\n'
NODE_VERSION="$(python3 - <<'PY'
import json
import urllib.request
with urllib.request.urlopen("https://nodejs.org/dist/index.json", timeout=25) as response:
    releases = json.load(response)
for release in releases:
    if release.get("version", "").startswith("v24.") and release.get("lts"):
        print(release["version"])
        break
else:
    raise SystemExit("Nenhuma versão LTS Node 24 encontrada.")
PY
)"
[[ "$NODE_VERSION" =~ ^v24\.[0-9]+\.[0-9]+$ ]] || die "Versão Node 24 inesperada."
case "$(dpkg --print-architecture)" in
  amd64) NODE_ARCH="x64" ;;
  arm64) NODE_ARCH="arm64" ;;
  *) die "Arquitetura Debian não suportada." ;;
esac
NODE_ARCHIVE="node-$NODE_VERSION-linux-$NODE_ARCH.tar.xz"
NODE_HOME="/opt/node-$NODE_VERSION-linux-$NODE_ARCH"
[[ ! -e "$NODE_HOME" ]] || die "Diretório de runtime já existe: $NODE_HOME"

TMP_DIR="$(mktemp -d /var/tmp/apois-pay-install.XXXXXX)"
trap 'rm -rf "$TMP_DIR"' EXIT
curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 --retry 3 \
  --output "$TMP_DIR/$NODE_ARCHIVE" "https://nodejs.org/dist/$NODE_VERSION/$NODE_ARCHIVE"
curl --fail --silent --show-error --location --proto '=https' --tlsv1.2 --retry 3 \
  --output "$TMP_DIR/SHASUMS256.txt" "https://nodejs.org/dist/$NODE_VERSION/SHASUMS256.txt"
grep -F "  $NODE_ARCHIVE" "$TMP_DIR/SHASUMS256.txt" > "$TMP_DIR/selected-sha256"
[[ "$(wc -l < "$TMP_DIR/selected-sha256" | tr -d ' ')" == "1" ]] || die "Checksum oficial ausente ou ambíguo."
(cd "$TMP_DIR" && sha256sum --check --status selected-sha256) || die "Checksum SHA-256 do Node.js não confere."
tar -xJf "$TMP_DIR/$NODE_ARCHIVE" -C "$TMP_DIR"
mv "$TMP_DIR/node-$NODE_VERSION-linux-$NODE_ARCH" "$NODE_HOME"
ln -s "$NODE_HOME/bin/node" /usr/local/bin/node
ln -s "$NODE_HOME/bin/npm" /usr/local/bin/npm
ln -s "$NODE_HOME/bin/npx" /usr/local/bin/npx
[[ "$(/usr/local/bin/node --version)" == "$NODE_VERSION" ]] || die "Versão Node instalada não confere."
printf 'Node.js %s instalado e checksum verificado.\n' "$NODE_VERSION"

printf '\n[3/8] Criando usuário e diretórios exclusivos...\n'
useradd --system --no-create-home --home-dir "$STATE_DIR" --shell /usr/sbin/nologin apois-pay
install -d -o apois-pay -g apois-pay -m 0750 "$STATE_DIR"
install -d -o root -g apois-pay -m 0750 "$APP_DIR"
install -d -o root -g root -m 0700 "$ETC_DIR"

printf '\n[4/8] Obtendo o código APOIS PAY em commit fixado...\n'
git -C "$APP_DIR" init --quiet
git -C "$APP_DIR" remote add origin "$REPO_URL"
git -C "$APP_DIR" fetch --quiet --depth=1 origin "$APP_COMMIT"
git -C "$APP_DIR" checkout --quiet --detach FETCH_HEAD
[[ "$(git -C "$APP_DIR" rev-parse HEAD)" == "$APP_COMMIT" ]] || die "Commit do código não confere."
cd "$APP_DIR"
/usr/local/bin/npm ci --omit=dev --ignore-scripts --no-audit --no-fund
/usr/local/bin/npm run check
chown -R root:apois-pay "$APP_DIR"
find "$APP_DIR" -type d -exec chmod 0750 {} +
find "$APP_DIR" -type f -exec chmod 0640 {} +

printf '\n[5/8] Criando configuração estrita e credenciais locais...\n'
python3 - "$ETC_DIR/apois-pay.env" "$BOOTSTRAP_FILE" <<'PY'
import base64, json, os, secrets, sys, urllib.parse
env_path, bootstrap_path = sys.argv[1:]
token = secrets.token_hex(32)
totp_hex = secrets.token_hex(20)
totp_base32 = base64.b32encode(bytes.fromhex(totp_hex)).decode("ascii").rstrip("=")
operator = {"id":"hml-op-owner","role":"admin","token":token,"totpHex":totp_hex}
operators_json = json.dumps([operator], separators=(",",":"))
lines = [
    "APOIS_PAY_HML_MODE=strict",
    "APOIS_PAY_REQUIRE_FINANCIAL_PROFILE=true",
    "APOIS_PAY_STORAGE=sqlite",
    "APOIS_PAY_DB=/var/lib/apois-pay/apois-pay.sqlite",
    "PORT=3215",
    "APOIS_PAY_SIMULATOR_WORKER=false",
    "APOIS_PAY_HML_OPERATORS_JSON='"+operators_json+"'",
    "APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_ENABLED=false",
    "APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_CONFIRM=false",
    "APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_SECRET=",
    "APOIS_PAY_MERCADOPAGO_TEST_APPLICATION_ID=",
    "APOIS_PAY_MERCADOPAGO_TEST_SELLER_ID=",
]
fd = os.open(env_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as f:
    f.write("\n".join(lines) + "\n")
label = urllib.parse.quote("APOIS PAY HML:Administrador", safe="")
issuer = urllib.parse.quote("APOIS PAY HML", safe="")
uri = f"otpauth://totp/{label}?secret={totp_base32}&issuer={issuer}&algorithm=SHA1&digits=6&period=30"
bootstrap = (
    "APOIS PAY HML — CREDENCIAIS INICIAIS (CONFIDENCIAIS)\n"
    "Guarde em gerenciador de senhas e não envie este arquivo a ninguém.\n\n"
    f"ADMIN_OPERATOR_ID=hml-op-owner\n"
    f"ADMIN_API_TOKEN={token}\n"
    f"ADMIN_TOTP_SECRET_BASE32={totp_base32}\n"
    f"ADMIN_TOTP_URI={uri}\n"
)
fd = os.open(bootstrap_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as f:
    f.write(bootstrap)
print("Configuração estrita gravada com permissões 0600.")
print("Credenciais iniciais salvas em arquivo root-only; não são exibidas.")
PY
chown root:root "$ETC_DIR/apois-pay.env" "$BOOTSTRAP_FILE"
chmod 0600 "$ETC_DIR/apois-pay.env" "$BOOTSTRAP_FILE"

printf '\n[6/8] Instalando unit systemd isolada...\n'
install -o root -g root -m 0644 "$APP_DIR/deploy/systemd/apois-pay-hml.service" "$UNIT_FILE"
systemd-analyze verify "$UNIT_FILE"
systemctl daemon-reload

printf '\n[7/8] Habilitando somente o serviço local APOIS PAY...\n'
systemctl enable apois-pay-hml.service
systemctl start apois-pay-hml.service

# Type=simple becomes active before Node finishes loading modules and binding its socket.
# Wait for the exact loopback listener instead of racing it immediately after systemctl start.
LISTENER=""
for attempt in $(seq 1 20); do
  if ! systemctl is-active --quiet apois-pay-hml.service; then
    break
  fi
  LISTENER="$(ss -lntH | awk '$4 ~ /:3215$/ {print $4}' | sort -u)"
  if [[ "$LISTENER" == "127.0.0.1:3215" ]]; then
    break
  fi
  if [[ -n "$LISTENER" ]]; then
    systemctl stop apois-pay-hml.service || true
    die "Listener inesperado na porta 3215 ($LISTENER); serviço parado por segurança."
  fi
  sleep 1
done

if ! systemctl is-active --quiet apois-pay-hml.service; then
  systemctl status apois-pay-hml.service --no-pager || true
  journalctl -u apois-pay-hml.service -n 35 --no-pager || true
  die "O serviço não permaneceu ativo; Nginx e cartografia não foram alterados."
fi
if [[ "$LISTENER" != "127.0.0.1:3215" ]]; then
  systemctl stop apois-pay-hml.service || true
  journalctl -u apois-pay-hml.service -n 35 --no-pager || true
  die "Listener loopback não ficou pronto em 20 segundos; serviço parado por segurança."
fi

HEALTH=""
for attempt in $(seq 1 20); do
  HEALTH="$(curl --fail --silent --show-error --noproxy '*' --max-time 3 http://127.0.0.1:3215/health 2>/dev/null || true)"
  [[ "$HEALTH" == *'"mode":"simulation_only"'* ]] && break
  sleep 1
done
[[ "$HEALTH" == *'"mode":"simulation_only"'* ]] || {
  systemctl stop apois-pay-hml.service || true
  journalctl -u apois-pay-hml.service -n 35 --no-pager || true
  die "Health check local falhou; serviço parado."
}

printf '\n[8/8] Resultado da instalação...\n'
printf 'NODE_VERSION=%s\n' "$NODE_VERSION"
printf 'APP_COMMIT=%s\n' "$APP_COMMIT"
printf 'SERVICE=active\n'
printf 'LISTENER=%s\n' "$LISTENER"
printf 'HEALTH=%s\n' "$HEALTH"
printf 'STORAGE=sqlite:/var/lib/apois-pay/apois-pay.sqlite\n'
printf 'MERCADO_PAGO_TEST_WEBHOOK=disabled\n'
printf 'PUBLIC_HTTPS_ROUTE=not_configured\n'
printf 'NGINX_DNS_TLS_FIREWALL=unchanged\n'
printf 'ADMIN_BOOTSTRAP_FILE=%s (root-only; do not share its contents)\n' "$BOOTSTRAP_FILE"
printf '\nAPOIS PAY HML está ativo apenas em loopback. Nenhuma cobrança ou notificação externa foi ativada.\n'
