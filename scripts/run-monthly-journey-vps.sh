#!/usr/bin/env bash
# PAY175 candidate. Source pin is passed by the verified wrapper, never by an app.
set -Eeuo pipefail
umask 077
export LC_ALL=C
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/bin
[[ "$(id -u)" == 0 && $# == 1 && "$1" =~ ^[0-9a-f]{40}$ ]] || exit 2
readonly commit="$1"
readonly base=/var/lib/apois-pay-pilot
readonly dir="$base/journey-examples-v1"
readonly pilot=apois-pay-pilot.service active=apois-pay-hml.service
exec 9>/run/lock/apois-pay-journey-example.lock
flock -n 9 || { echo PAY175_LOCKED; exit 2; }
stage=$(mktemp -d /run/apois-pay-journey.XXXXXXXX)
step=preflight
ok=0
cleanup(){
 local rc=$?
 trap - EXIT
 if (( !ok )); then printf 'PAY175_BLOCKED_STEP=%s\n' "$step"; echo PAY175_DO_NOT_RETRY_OR_DELETE_EXAMPLES; fi
 rm -rf -- "$stage"
 exit "$rc"
}
trap cleanup EXIT
for u in "$active" "$pilot"; do systemctl is-active --quiet "$u"; done
old_pid=$(systemctl show -p MainPID --value "$active")
pilot_pid=$(systemctl show -p MainPID --value "$pilot")
[[ "$old_pid" =~ ^[1-9][0-9]*$ && "$pilot_pid" =~ ^[1-9][0-9]*$ && "$old_pid" != "$pilot_pid" ]]
[[ "$(systemctl show -p User --value "$pilot")" == apois-pay-pilot ]]
[[ "$(systemctl show -p PrivateNetwork --value "$pilot")" == yes ]]
[[ "$(systemctl show -p UnitFileState --value "$pilot")" == static ]]
[[ "$(readlink "/proc/$pilot_pid/ns/net")" != "$(readlink /proc/self/ns/net)" ]]
[[ "$(realpath -e "$base")" == "$base" && "$(stat -c '%U:%G:%a' "$base")" == apois-pay-pilot:apois-pay-pilot:700 ]]
[[ ! -e "$dir" && ! -L "$dir" ]]
[[ "$(git -C /opt/apois-pay-pilot rev-parse HEAD)" == ed4a30c333e29ed6381ab131030df85ef7d47d76 ]]
awk '/^MemAvailable:/ {ok=($2>=786432)} END{exit !ok}' /proc/meminfo
step=source
mkdir "$stage/code" "$stage/home"
git_clean(){ env -i PATH="$PATH" HOME="$stage/home" LC_ALL=C GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0 timeout 90s nice -n 15 git "$@"; }
git_clean -C "$stage/code" init --quiet
git_clean -C "$stage/code" fetch --quiet --depth=1 https://github.com/apoistecnologia-gif/apois-pay.git "$commit" >"$stage/fetch.log" 2>&1
git_clean -C "$stage/code" checkout --quiet --detach FETCH_HEAD
[[ "$(git_clean -C "$stage/code" rev-parse HEAD)" == "$commit" ]]
# Do not run different source than the reviewed wrapper itself.
[[ "$(git hash-object "$stage/code/scripts/run-monthly-journey-vps.sh")" == "$(git hash-object "$0")" ]]
# No npm, no dependencies installed. Only Node builtins and local pure modules.
for f in scripts/monthly-journey-vps-example.mjs lab/monthly-journey-journal.mjs; do /usr/local/bin/node --check "$stage/code/$f"; done
chown root:apois-pay-pilot "$stage" "$stage/code"
chmod 0750 "$stage" "$stage/code"
# checkout permissions follow umask; expose source read-only to this group.
chown -R root:apois-pay-pilot "$stage/code"
find "$stage/code" -type d -exec chmod 0750 {} +
find "$stage/code" -type f -exec chmod 0640 {} +
step=provision
# mkdir as pilot user, never follow or chown an existing destination as root.
runuser -u apois-pay-pilot -- mkdir -m 0700 -- "$dir"
[[ "$(realpath -e "$dir")" == "$dir" && "$(stat -c '%U:%G:%a' "$dir")" == apois-pay-pilot:apois-pay-pilot:700 ]]
# Transient service only, distinct from both running APIs. No restart or daemon-reload.
run_phase(){
 local phase="$1"
 systemd-run --quiet --wait --pipe --collect --unit="apois-pay-journey-example-$phase" \
  -p User=apois-pay-pilot -p Group=apois-pay-pilot -p UMask=0077 \
  -p PrivateNetwork=yes -p IPAddressDeny=any -p RestrictAddressFamilies=AF_UNIX \
  -p NoNewPrivileges=yes -p PrivateTmp=yes -p PrivateDevices=yes \
  -p ProtectSystem=strict -p ProtectHome=yes -p ProtectKernelTunables=yes -p ProtectControlGroups=yes \
  -p ProtectKernelModules=yes -p RestrictSUIDSGID=yes -p CapabilityBoundingSet= \
  -p "ReadWritePaths=$dir" \
  -p "InaccessiblePaths=/opt/apois-pay /etc/apois-pay /var/lib/apois-pay /opt/apois-pay-pilot /etc/apois-pay-pilot /var/lib/apois-pay-pilot/pilot.sqlite -/var/lib/apois-pay-pilot/pilot.sqlite-wal -/var/lib/apois-pay-pilot/pilot.sqlite-shm -/var/lib/apois-pay-pilot/pilot.sqlite-journal" \
  -p MemoryMax=192M -p CPUQuota=15% -p TasksMax=16 -p RuntimeMaxSec=30s \
  /usr/bin/env -i PATH=/usr/local/bin:/usr/bin:/bin HOME="$dir" /usr/local/bin/node "$stage/code/scripts/monthly-journey-vps-example.mjs" "$phase"
}
step=initialize
run_phase initialize
step=verify
run_phase verify
step=preservation
[[ "$(stat -c '%U:%G:%a' "$dir/journey.sqlite")" == apois-pay-pilot:apois-pay-pilot:600 ]]
systemctl is-active --quiet "$active"
systemctl is-active --quiet "$pilot"
[[ "$(systemctl show -p MainPID --value "$active")" == "$old_pid" && "$(systemctl show -p MainPID --value "$pilot")" == "$pilot_pid" ]]
ok=1
echo PAY175_BOTH_SERVICES_PID_UNCHANGED
echo PAY175_FICTIONAL_JOURNAL_PERSISTED_NO_BANK_NO_DELIVERY
