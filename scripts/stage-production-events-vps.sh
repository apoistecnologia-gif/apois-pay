#!/usr/bin/env bash
# PAY194 dormant installation candidate. Never register a unit or start a listener.
# Execute only after explicit owner approval for these persistent resources.
set -Eeuo pipefail
umask 077
export LC_ALL=C PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
[[ "$(id -u)" == 0 && $# == 1 && "$1" =~ ^[0-9a-f]{40}$ ]] || exit 2
[[ "$(hostname -s)" == apois-cartografia-hml ]] || exit 2
readonly commit="$1" account=apois-pay-events
readonly code=/opt/apois-pay-events config=/etc/apois-pay-events state=/var/lib/apois-pay-events
exec 9>/run/lock/apois-pay194-stage.lock
flock -n 9 || { echo PAY194_LOCKED; exit 2; }
stage=$(mktemp -d /run/apois-pay194.XXXXXXXX)
step=preflight
ok=0
cleanup(){
 local rc=$?
 trap - EXIT
 rm -rf -- "$stage"
 if (( !ok )); then
  printf 'PAY194_BLOCKED_STEP=%s\n' "$step"
  echo PAY194_PRESERVE_NEW_RESOURCES_FOR_REVIEW_NO_RETRY
  exit "$((rc==0?1:rc))"
 fi
}
trap cleanup EXIT
for p in /opt /etc /var/lib /run; do [[ -d "$p" && "$(realpath -e "$p")" == "$p" && "$(stat -c '%u' "$p")" == 0 ]]; done
for p in "$code" "$config" "$state" /run/apois-pay-events /etc/systemd/system/apois-pay-events.service /etc/systemd/system/apois-pay-events.socket /etc/nginx/conf.d/apois-pay-events.conf; do
 [[ ! -e "$p" && ! -L "$p" ]]
done
for u in apois-pay-events.service apois-pay-events.socket apois-pay-events-proof-pay192.service apois-pay-events-proof-pay192.socket; do
 [[ "$(systemctl show -p LoadState --value "$u" 2>/dev/null || true)" == not-found ]]
done
[[ ! -e /run/apois-pay-events-proof-pay192 && ! -L /run/apois-pay-events-proof-pay192 ]]
account_free(){
 local rc
 if getent passwd "$account" >/dev/null; then return 1; else rc=$?; fi
 [[ "$rc" == 2 ]] || return 1
 if getent group "$account" >/dev/null; then return 1; else rc=$?; fi
 [[ "$rc" == 2 ]]
}
account_free
services=(apois-pay-hml.service apois-pay-pilot.service nginx.service)
pids=()
for u in "${services[@]}"; do
 systemctl is-active --quiet "$u"
 pid=$(systemctl show -p MainPID --value "$u"); [[ "$pid" =~ ^[1-9][0-9]*$ ]]
 pids+=("$pid")
done
step=source
mkdir "$stage/checkout" "$stage/home"
git_clean(){ env -i PATH="$PATH" HOME="$stage/home" LC_ALL=C GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 timeout 90s nice -n 15 git "$@"; }
git_clean -C "$stage/checkout" init --quiet
git_clean -C "$stage/checkout" fetch --quiet --depth=1 https://github.com/apoistecnologia-gif/apois-pay.git "$commit" >"$stage/fetch.log" 2>&1
git_clean -C "$stage/checkout" checkout --quiet --detach FETCH_HEAD
[[ "$(git_clean -C "$stage/checkout" rev-parse HEAD)" == "$commit" ]]
[[ "$(git hash-object "$stage/checkout/scripts/stage-production-events-vps.sh")" == "$(git hash-object "$0")" ]]
files=(src/mercadopago-production-signal-{server,store,ingress,verifier}.mjs deploy/systemd/apois-pay-events.{service,socket}.example)
for f in "${files[@]}"; do
 [[ -f "$stage/checkout/$f" && ! -L "$stage/checkout/$f" ]]
 if [[ "$f" == *.mjs ]]; then /usr/local/bin/node --check "$stage/checkout/$f"; fi
done
step=final_preflight
for f in scripts/preflight-production-events-vps.sh scripts/preflight-production-events-ipc.sh; do
 [[ -f "$stage/checkout/$f" && ! -L "$stage/checkout/$f" ]]
 bash "$stage/checkout/$f" >"$stage/preflight.log" 2>&1
done
account_free
step=account
useradd --system --user-group --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$account"
[[ "$(id -gn "$account")" == "$account" && "$(id -Gn "$account")" == "$account" ]]
[[ "$(getent passwd "$account" | cut -d: -f6,7)" == /nonexistent:/usr/sbin/nologin ]]
step=directories
# mkdir must fail on any collision; never overwrite or recursively chown old paths.
mkdir -m 0750 -- "$code" "$config"
chown root:"$account" "$code" "$config"
mkdir -m 0750 -- "$code/src" "$code/deploy" "$code/deploy/systemd"
chown root:"$account" "$code/src" "$code/deploy" "$code/deploy/systemd"
mkdir -m 0700 -- "$state"
chown "$account":"$account" "$state"
step=copy
for f in "${files[@]}"; do
 [[ ! -e "$code/$f" && ! -L "$code/$f" ]]
 install -o root -g "$account" -m 0640 -- "$stage/checkout/$f" "$code/$f"
 [[ "$(git hash-object "$code/$f")" == "$(git hash-object "$stage/checkout/$f")" ]]
done
printf '%s\n' "$commit" >"$code/SOURCE_COMMIT"
chown root:"$account" "$code/SOURCE_COMMIT"; chmod 0640 "$code/SOURCE_COMMIT"
step=verify
[[ "$(stat -c '%U:%G:%a' "$code")" == root:"$account":750 && "$(stat -c '%U:%G:%a' "$config")" == root:"$account":750 ]]
[[ "$(stat -c '%U:%G:%a' "$state")" == "$account":"$account":700 ]]
[[ -z "$(find "$config" "$state" -mindepth 1 -print -quit)" ]]
[[ ! -e /run/apois-pay-events && ! -L /run/apois-pay-events ]]
for u in apois-pay-events.service apois-pay-events.socket; do
 [[ "$(systemctl show -p LoadState --value "$u" 2>/dev/null || true)" == not-found ]]
done
for i in "${!services[@]}"; do
 systemctl is-active --quiet "${services[$i]}"
 [[ "$(systemctl show -p MainPID --value "${services[$i]}")" == "${pids[$i]}" ]]
done
ok=1
echo PAY194_DEDICATED_ACCOUNT_AND_PRIVATE_PATHS_OK
echo PAY194_PINNED_SOURCE_STAGED
echo PAY194_CONFIG_AND_STATE_EMPTY
echo PAY194_UNITS_NOT_REGISTERED_NO_LISTENER
echo PAY194_EXISTING_SERVICE_PIDS_UNCHANGED
echo PAY194_DORMANT_STAGE_OK
