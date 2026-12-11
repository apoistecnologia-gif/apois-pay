#!/usr/bin/env bash
# PAY160: install only the newly authorized simulation pilot; no provider access.
set -Eeuo pipefail
umask 077
export LC_ALL=C
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
readonly BASE='ed4a30c333e29ed6381ab131030df85ef7d47d76'
readonly APP=/opt/apois-pay-pilot ETC=/etc/apois-pay-pilot STATE=/var/lib/apois-pay-pilot
readonly UNIT=apois-pay-pilot.service UNIT_FILE=/etc/systemd/system/apois-pay-pilot.service
[[ "$(id -u)" == 0 ]] || { echo PAY160_ROOT_REQUIRED; exit 2; }
for tool in git npm python3 timeout nice flock nsenter ip ss curl systemctl systemd-analyze install useradd; do
 command -v "$tool" >/dev/null 2>&1 || { echo PAY160_REQUIRED_TOOL_MISSING; exit 2; }
done
exec 9>/run/lock/apois-pay-pilot-install.lock
flock -n 9 || { echo PAY160_INSTALL_LOCKED; exit 2; }
stage=$(mktemp -d /var/tmp/apois-pay-pilot.XXXXXXXX)
created=0
unit_created=0
started=0
success=0
step=prepare
cleanup(){
 local rc=$?
 trap - EXIT
 if (( !success )); then
  if (( started )); then systemctl stop "$UNIT" >/dev/null 2>&1 || true; fi
  if (( unit_created )); then rm -f -- "$UNIT_FILE"; systemctl daemon-reload >/dev/null 2>&1 || true; fi
  printf 'PAY160_BLOCKED_STEP=%s\n' "$step"
  if (( created )); then echo PAY160_PILOT_FILES_RETAINED_FOR_REVIEW_NO_RETRY; fi
  if (( started )) && systemctl is-active --quiet "$UNIT"; then echo PAY160_PILOT_STOP_NOT_CONFIRMED; fi
 fi
 rm -rf -- "$stage"
 exit "$rc"
}
trap cleanup EXIT
step=baseline
old_pid=$(systemctl show -p MainPID --value apois-pay-hml.service)
[[ "$old_pid" =~ ^[1-9][0-9]*$ ]] && systemctl is-active --quiet apois-pay-hml.service
step=fetch_pinned_source
mkdir "$stage/code" "$stage/home"
git_clean(){ env -i PATH="$PATH" HOME="$stage/home" LC_ALL=C GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 timeout 90s nice -n 15 git "$@"; }
git_clean -C "$stage/code" init --quiet
git_clean -C "$stage/code" fetch --quiet --depth=1 https://github.com/apoistecnologia-gif/apois-pay.git "$BASE" >"$stage/git.log" 2>&1
git_clean -C "$stage/code" checkout --quiet --detach FETCH_HEAD
[[ "$(git_clean -C "$stage/code" rev-parse HEAD)" == "$BASE" ]]
step=repeat_preflight
bash -n "$stage/code/scripts/preflight-monthly-pilot-vps.sh"
bash "$stage/code/scripts/preflight-monthly-pilot-vps.sh"
step=dependencies
# npm rejects the same path loaded as both user and global configuration.
: >"$stage/user.npmrc"
: >"$stage/global.npmrc"
npm_clean(){
 env -i PATH="$PATH" HOME="$stage/home" LC_ALL=C npm_config_userconfig="$stage/user.npmrc" npm_config_globalconfig="$stage/global.npmrc" npm_config_cache="$stage/npm-cache" npm_config_registry=https://registry.npmjs.org/ timeout 120s nice -n 15 /usr/local/bin/npm "$@"
}
# Test config loading before any registry operation; never print raw npm logs.
if (cd "$stage/code" && npm_clean --version >"$stage/npm-config.log" 2>&1); then
 echo PAY162_NPM_CONFIG_OK
else
 echo PAY162_NPM_CONFIG_FAILED
 exit 1
fi
if (cd "$stage/code" && npm_clean ci --omit=dev --ignore-scripts --no-audit --no-fund >"$stage/npm.log" 2>&1); then
 echo PAY162_DEPENDENCIES_OK
else
 rc=$?
 case "$rc" in
  124) reason=TIMEOUT;;
  *) if grep -Eiq 'double-loading config' "$stage/npm.log"; then reason=CONFIG_DUPLICATE
     elif grep -Eiq 'EAI_AGAIN|ENOTFOUND|ECONNRESET|ETIMEDOUT|ECONNREFUSED' "$stage/npm.log"; then reason=NETWORK
     elif grep -Eiq 'CERT_|SELF_SIGNED_CERT|UNABLE_TO_VERIFY' "$stage/npm.log"; then reason=TLS
     elif grep -Eiq 'EINTEGRITY' "$stage/npm.log"; then reason=INTEGRITY
     elif grep -Eiq 'EACCES|EPERM|ENOSPC' "$stage/npm.log"; then reason=FILESYSTEM
     elif grep -Eiq 'E404|ETARGET' "$stage/npm.log"; then reason=PACKAGE_UNAVAILABLE
     else reason=UNCLASSIFIED; fi;;
 esac
 printf 'PAY162_NPM_FAILURE=%s\n' "$reason"
 printf 'PAY162_NPM_EXIT=%s\n' "$rc"
 exit "$rc"
fi
# Recheck capacity and collisions immediately before creating persistent resources.
step=repeat_preflight_before_write
bash "$stage/code/scripts/preflight-monthly-pilot-vps.sh" >/dev/null
step=exclusive_paths
created=1
useradd --system --user-group --no-create-home --home-dir "$STATE" --shell /usr/sbin/nologin apois-pay-pilot
mkdir -m 0750 "$APP"
mkdir -m 0700 "$ETC" "$STATE"
chown root:apois-pay-pilot "$APP"
chown apois-pay-pilot:apois-pay-pilot "$STATE"
cp -a "$stage/code/." "$APP/"
cat >"$APP/pilot-launch.py" <<'PILOT_PY'
# Dedicated synthetic operator only; never inherit runtime or provider environment.
import json, os, re
from pathlib import Path
credential_dir = Path(os.environ["CREDENTIALS_DIRECTORY"])
operator = json.loads((credential_dir / "operator.json").read_text(encoding="utf-8"))
if (set(operator) != {"id", "role", "token", "totpHex"} or
    operator["id"] != "hml-op-pilot" or operator["role"] != "admin" or
    not re.fullmatch(r"[a-f0-9]{64}", operator["token"]) or
    not re.fullmatch(r"[a-f0-9]{40}", operator["totpHex"])):
    raise SystemExit("PAY160_OPERATOR_INVALID")
env = {
    "PATH": "/usr/local/bin:/usr/bin:/bin",
    "HOME": "/var/lib/apois-pay-pilot",
    "NODE_ENV": "production",
    "APOIS_PAY_HML_MODE": "strict",
    "APOIS_PAY_REQUIRE_FINANCIAL_PROFILE": "true",
    "APOIS_PAY_STORAGE": "sqlite",
    "APOIS_PAY_DB": "/var/lib/apois-pay-pilot/pilot.sqlite",
    "PORT": "3216",
    "APOIS_PAY_SIMULATOR_WORKER": "false",
    "APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_ENABLED": "false",
    "APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_CONFIRM": "false",
    "APOIS_PAY_HML_OPERATORS_JSON": json.dumps([operator], separators=(",", ":")),
}
os.execve("/usr/local/bin/node", ["/usr/local/bin/node", "/opt/apois-pay-pilot/src/server.mjs"], env)
PILOT_PY
chown -R root:apois-pay-pilot "$APP"
find "$APP" -type d -exec chmod 0750 {} +
find "$APP" -type f -exec chmod 0640 {} +
step=private_operator
/usr/bin/python3 -I - "$ETC/operator.json" <<'OPERATOR_PY'
import json, os, secrets, sys
fd = os.open(sys.argv[1], os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as f:
    json.dump({"id":"hml-op-pilot","role":"admin","token":secrets.token_hex(32),"totpHex":secrets.token_hex(20)}, f)
OPERATOR_PY
step=unit
[[ ! -e "$UNIT_FILE" && ! -L "$UNIT_FILE" ]]
cat >"$stage/$UNIT" <<'PILOT_UNIT'
[Unit]
Description=APOIS PAY — segregated monthly driver pilot (simulation only)

[Service]
Type=simple
User=apois-pay-pilot
Group=apois-pay-pilot
WorkingDirectory=/opt/apois-pay-pilot
LoadCredential=operator.json:/etc/apois-pay-pilot/operator.json
ExecStart=/usr/bin/python3 -I /opt/apois-pay-pilot/pilot-launch.py
Restart=no
UMask=0077
StateDirectory=apois-pay-pilot
StateDirectoryMode=0700
PrivateNetwork=yes
IPAddressDeny=any
IPAddressAllow=localhost
NoNewPrivileges=yes
PrivateTmp=yes
PrivateDevices=yes
ProtectSystem=strict
ProtectHome=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
ProtectHostname=yes
RestrictSUIDSGID=yes
CapabilityBoundingSet=
AmbientCapabilities=
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
InaccessiblePaths=/opt/apois-pay /etc/apois-pay /var/lib/apois-pay
ReadWritePaths=/var/lib/apois-pay-pilot
MemoryMax=384M
CPUQuota=25%
TasksMax=32
LimitNOFILE=1024
TimeoutStartSec=30
TimeoutStopSec=15

# No Install section: not enabled at boot.
PILOT_UNIT
systemd-analyze verify "$stage/$UNIT" >"$stage/unit.log" 2>&1
# Exclusive creation; no replacement of an existing unit.
(set -o noclobber; cat "$stage/$UNIT" >"$UNIT_FILE")
unit_created=1
chmod 0644 "$UNIT_FILE"
systemctl daemon-reload
step=start_pilot_only
started=1
systemctl start "$UNIT"
step=health
pid=0
for attempt in $(seq 1 20); do
 systemctl is-active --quiet "$UNIT" || exit 1
 pid=$(systemctl show -p MainPID --value "$UNIT")
 if [[ "$pid" =~ ^[1-9][0-9]*$ ]] && nsenter -t "$pid" -n -- curl --noproxy '*' -fsS --max-time 2 http://127.0.0.1:3216/health 2>/dev/null | grep -qx '{"mode":"simulation_only"}'; then break; fi
 pid=0
 sleep 1
done
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
step=isolation
[[ "$(readlink "/proc/$pid/ns/net")" != "$(readlink /proc/self/ns/net)" ]]
nsenter -t "$pid" -n -- ip -o link show | awk 'NR==1 && $2=="lo:" {ok=1} END {exit !(NR==1 && ok)}'
[[ "$(nsenter -t "$pid" -n -- ss -lntH | awk '$4 ~ /:3216$/ {print $4}')" == '127.0.0.1:3216' ]]
host_listeners=$(ss -lntH)
! awk '$4 ~ /:3216$/ {found=1} END {exit !found}' <<<"$host_listeners"
[[ "$(systemctl show -p PrivateNetwork --value "$UNIT")" == yes ]]
[[ "$(systemctl show -p MemoryMax --value "$UNIT")" == 402653184 ]]
[[ "$(systemctl show -p TasksMax --value "$UNIT")" == 32 ]]
[[ "$(systemctl show -p UnitFileState --value "$UNIT")" == static ]]
[[ -f "$STATE/pilot.sqlite" && ! -L "$STATE/pilot.sqlite" ]]
[[ "$(stat -c '%U:%G' "$STATE/pilot.sqlite")" == apois-pay-pilot:apois-pay-pilot ]]
[[ "$(stat -c '%a' "$ETC/operator.json")" == 600 ]]
nsenter -t "$pid" -m -- test ! -e /opt/apois-pay/src/server.mjs
nsenter -t "$pid" -m -- test ! -e /etc/apois-pay/apois-pay.env
nsenter -t "$pid" -m -- test ! -e /var/lib/apois-pay/apois-pay.sqlite
# Inspect only the pilot process environment, never print credential values.
python3 -I - "$pid" <<'CHECK_PY'
import sys
from pathlib import Path
pairs = Path("/proc",sys.argv[1],"environ").read_bytes().split(b"\0")
env = dict(p.split(b"=",1) for p in pairs if p)
expected = {
 b"PATH", b"HOME", b"NODE_ENV", b"APOIS_PAY_HML_MODE",
 b"APOIS_PAY_REQUIRE_FINANCIAL_PROFILE", b"APOIS_PAY_STORAGE", b"APOIS_PAY_DB",
 b"PORT", b"APOIS_PAY_SIMULATOR_WORKER", b"APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_ENABLED",
 b"APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_CONFIRM", b"APOIS_PAY_HML_OPERATORS_JSON"}
assert set(env) == expected
assert env[b"APOIS_PAY_HML_MODE"] == b"strict"
assert env[b"APOIS_PAY_STORAGE"] == b"sqlite"
assert env[b"APOIS_PAY_DB"] == b"/var/lib/apois-pay-pilot/pilot.sqlite"
assert env[b"PORT"] == b"3216"
for key in (b"APOIS_PAY_SIMULATOR_WORKER",b"APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_ENABLED",b"APOIS_PAY_MERCADOPAGO_TEST_WEBHOOK_CONFIRM"):
    assert env[key] == b"false"
CHECK_PY
status=$(nsenter -t "$pid" -n -- curl --noproxy '*' -sS --max-time 3 -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{}' 'http://127.0.0.1:3216/webhooks/mercadopago/orders/test?data.id=ORDPILOTDISABLED&type=order')
[[ "$status" == 404 ]]
step=existing_service
systemctl is-active --quiet apois-pay-hml.service
[[ "$(systemctl show -p MainPID --value apois-pay-hml.service)" == "$old_pid" ]]
systemctl is-active --quiet "$UNIT"
success=1
echo PAY160_SIMULATION_HEALTH_OK
echo PAY160_PRIVATE_NETWORK_AND_STORAGE_OK
echo PAY160_EXTERNAL_WEBHOOK_AND_WORKER_DISABLED
echo PAY160_EXISTING_PAY_PID_UNCHANGED
echo PAY160_PILOT_INSTALLED_NO_BOOT
