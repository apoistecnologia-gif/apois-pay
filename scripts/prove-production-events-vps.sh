#!/usr/bin/env bash
# PAY192 candidate: transient synthetic Unix-socket proof only. No permanent install.
set -Eeuo pipefail
umask 077
export LC_ALL=C PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
[[ "$(id -u)" == 0 && $# == 1 && "$1" =~ ^[0-9a-f]{40}$ ]] || exit 2
[[ "$(hostname -s)" == apois-cartografia-hml ]] || exit 2
readonly commit="$1" name=apois-pay-events-proof-pay192
readonly state="/run/$name"
exec 9>/run/lock/apois-pay192-proof.lock
flock -n 9 || { echo PAY192_LOCKED; exit 2; }
stage=$(mktemp -d /run/apois-pay192.XXXXXXXX)
step=preflight
attempted=0
ok=0
cleanup(){
 local rc=$? failed=0
 trap - EXIT
 if (( attempted )); then
  systemctl stop "$name.socket" >/dev/null 2>&1 || true
  systemctl stop "$name.service" >/dev/null 2>&1 || true
  for u in "$name.socket" "$name.service"; do
   case "$(systemctl show -p ActiveState --value "$u" 2>/dev/null || true)" in inactive|failed) ;; *) failed=1;; esac
  done
  if [[ -e "$stage/ingress.sock" || -e "$state" || -L "$state" ]]; then failed=1; fi
 fi
 if (( failed )); then echo PAY192_CLEANUP_REVIEW_REQUIRED; exit 1; fi
 rm -rf -- "$stage"
 if (( !ok )); then echo "PAY192_BLOCKED_STEP=$step"; echo PAY192_DO_NOT_RETRY_BLINDLY; exit "$((rc==0?1:rc))"; fi
 echo PAY192_TRANSIENT_PROOF_CLEANED
 echo PAY192_NO_BANK_NO_PUBLIC_ROUTE
}
trap cleanup EXIT
for u in "$name.socket" "$name.service"; do
 [[ "$(systemctl show -p LoadState --value "$u" 2>/dev/null || true)" == not-found ]]
done
[[ ! -e "$state" && ! -L "$state" ]]
getent group www-data >/dev/null
[[ "$(id -gn www-data)" == www-data && "$(id -gn nobody)" != www-data ]]
! id -Gn nobody | tr ' ' '\n' | grep -qx www-data
for p in /opt/apois-pay-events /etc/apois-pay-events /var/lib/apois-pay-events /run/apois-pay-events; do [[ ! -e "$p" && ! -L "$p" ]]; done
services=(apois-pay-hml.service apois-pay-pilot.service nginx.service)
pids=()
for u in "${services[@]}"; do
 systemctl is-active --quiet "$u"
 pid=$(systemctl show -p MainPID --value "$u"); [[ "$pid" =~ ^[1-9][0-9]*$ ]]
 pids+=("$pid")
done
awk '/^MemAvailable:/ {ok=($2>=1572864)} END {exit !ok}' /proc/meminfo
step=source
mkdir "$stage/checkout" "$stage/home"
git_clean(){ env -i PATH="$PATH" HOME="$stage/home" LC_ALL=C GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 timeout 90s nice -n 15 git "$@"; }
git_clean -C "$stage/checkout" init --quiet
git_clean -C "$stage/checkout" fetch --quiet --depth=1 https://github.com/apoistecnologia-gif/apois-pay.git "$commit" >"$stage/fetch.log" 2>&1
git_clean -C "$stage/checkout" checkout --quiet --detach FETCH_HEAD
[[ "$(git_clean -C "$stage/checkout" rev-parse HEAD)" == "$commit" ]]
[[ "$(git hash-object "$stage/checkout/scripts/prove-production-events-vps.sh")" == "$(git hash-object "$0")" ]]
mkdir -m 0755 "$stage/src" "$stage/lab"
for f in src/mercadopago-production-signal-{server,store,ingress,verifier}.mjs lab/pay192-{fixture,receiver,client}.mjs; do
 [[ -f "$stage/checkout/$f" && ! -L "$stage/checkout/$f" ]]
 install -m 0644 "$stage/checkout/$f" "$stage/$f"
 /usr/local/bin/node --check "$stage/$f"
done
chmod 0755 "$stage"
step=transient_socket
attempted=1
systemd-run --quiet --unit="$name" --collect \
 --socket-property="ListenStream=$stage/ingress.sock" \
 --socket-property=SocketUser=root --socket-property=SocketGroup=www-data \
 --socket-property=SocketMode=0660 --socket-property=FileDescriptorName=ingress \
 --socket-property=RemoveOnStop=yes --socket-property=Accept=no \
 -p Type=exec -p DynamicUser=yes -p RuntimeDirectory="$name" -p RuntimeDirectoryMode=0700 \
 -p UMask=0077 -p Restart=no -p RuntimeMaxSec=45s -p TimeoutStopSec=10s \
 -p PrivateNetwork=yes -p IPAddressDeny=any -p RestrictAddressFamilies=AF_UNIX \
 -p NoNewPrivileges=yes -p PrivateTmp=yes -p PrivateDevices=yes -p ProtectSystem=strict \
 -p ProtectHome=yes -p ProtectKernelTunables=yes -p ProtectControlGroups=yes -p ProtectKernelModules=yes \
 -p RestrictSUIDSGID=yes -p CapabilityBoundingSet= -p AmbientCapabilities= \
 -p "InaccessiblePaths=/opt/apois-pay /etc/apois-pay /var/lib/apois-pay /opt/apois-pay-pilot /etc/apois-pay-pilot /var/lib/apois-pay-pilot" \
 -p MemoryMax=192M -p CPUQuota=15% -p TasksMax=16 -p LimitNOFILE=512 \
 /usr/local/bin/node "$stage/lab/pay192-receiver.mjs"
[[ -S "$stage/ingress.sock" && "$(stat -c '%U:%G:%a' "$stage/ingress.sock")" == root:www-data:660 ]]
step=denied_client
timeout 10s runuser -u nobody -- env -i PATH=/usr/bin:/bin /usr/local/bin/node "$stage/lab/pay192-client.mjs" "$stage/ingress.sock" deny
step=allowed_client
timeout 20s runuser -u www-data -- env -i PATH=/usr/bin:/bin /usr/local/bin/node "$stage/lab/pay192-client.mjs" "$stage/ingress.sock" allow
step=proof
pid=$(systemctl show -p MainPID --value "$name.service")
[[ "$pid" =~ ^[1-9][0-9]*$ ]]
[[ "$(readlink "/proc/$pid/ns/net")" != "$(readlink /proc/self/ns/net)" ]]
[[ "$(systemctl show -p PrivateNetwork --value "$name.service")" == yes ]]
[[ "$(stat -c '%a' "$state/signals.sqlite")" == 600 ]]
[[ "$(cat "$state/verified-counts")" == 1,1 ]]
echo PAY192_NAMESPACE_AND_MINIMAL_QUARANTINE_OK
step=preservation
for i in "${!services[@]}"; do
 systemctl is-active --quiet "${services[$i]}"
 [[ "$(systemctl show -p MainPID --value "${services[$i]}")" == "${pids[$i]}" ]]
done
echo PAY192_EXISTING_SERVICE_PIDS_UNCHANGED
ok=1
