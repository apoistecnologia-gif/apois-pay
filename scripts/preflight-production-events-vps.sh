#!/usr/bin/env bash
# PAY189: strictly read-only host inventory; no install, HTTP, DNS or provider calls.
set -euo pipefail
export LC_ALL=C
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
blocked=0
check(){ if "$@"; then printf '%s=OK\n' "$label"; else printf '%s=BLOCKED\n' "$label"; blocked=1; fi; }
[[ "$(id -u)" == 0 ]] || { echo PAY189_ROOT_REQUIRED; exit 2; }
[[ "$(hostname -s)" == apois-cartografia-hml ]] || { echo PAY189_WRONG_HOST; exit 2; }
for tool in awk grep df getconf getent systemctl stat; do
 command -v "$tool" >/dev/null 2>&1 || { echo PAY189_REQUIRED_TOOL_MISSING; exit 2; }
done
os_ok(){ grep -qx 'ID=ubuntu' /etc/os-release && grep -Eq '^VERSION_ID="?24\.04"?$' /etc/os-release; }
node_ok(){ [[ -x /usr/local/bin/node ]] && [[ "$(env -i PATH=/usr/bin:/bin /usr/local/bin/node --version)" =~ ^v24\.[0-9]+\.[0-9]+$ ]]; }
mem_ok(){ awk '/^MemAvailable:/ {ok=($2>=1572864); found=1} END {exit !(found && ok)}' /proc/meminfo; }
disk_ok(){ df -Pk /opt /var/lib | awk 'NR>1 {n++; if ($4<3145728) bad=1} END {exit !(n>=2 && !bad)}'; }
cpu_ok(){ [[ "$(getconf _NPROCESSORS_ONLN)" -ge 2 ]]; }
paths_free(){
 local p
 for p in /opt/apois-pay-events /etc/apois-pay-events /var/lib/apois-pay-events /run/apois-pay-events /etc/systemd/system/apois-pay-events.service /etc/nginx/conf.d/apois-pay-events.conf; do
  [[ ! -e "$p" && ! -L "$p" ]] || return 1
 done
}
account_free(){
 local rc
 if getent passwd apois-pay-events >/dev/null; then return 1; else rc=$?; fi
 [[ "$rc" == 2 ]] || return 1
 if getent group apois-pay-events >/dev/null; then return 1; else rc=$?; fi
 [[ "$rc" == 2 ]]
}
unit_free(){ [[ "$(systemctl show -p LoadState --value apois-pay-events.service 2>/dev/null || true)" == not-found ]]; }
namespace_ok(){ [[ -r /sys/fs/cgroup/cgroup.controllers && -e /proc/self/ns/net && -d /run && ! -L /run ]]; }
existing_paths(){ [[ -d /var/lib/apois-pay && -d /var/lib/apois-pay-pilot && -d /etc/nginx/conf.d && -f /etc/nginx/conf.d/apois-pay-hml.conf ]]; }
label=PAY189_OS; check os_ok
label=PAY189_NODE24; check node_ok
label=PAY189_MEMORY_HEADROOM; check mem_ok
label=PAY189_DISK_HEADROOM; check disk_ok
label=PAY189_CPU_HEADROOM; check cpu_ok
label=PAY189_NAMESPACE_PREREQUISITES; check namespace_ok
label=PAY189_NEW_PATHS_FREE; check paths_free
label=PAY189_NEW_ACCOUNT_FREE; check account_free
label=PAY189_NEW_UNIT_FREE; check unit_free
label=PAY189_EXISTING_PATHS_PRESENT; check existing_paths
label=PAY189_HML_ACTIVE; check systemctl is-active --quiet apois-pay-hml.service
label=PAY189_PILOT_ACTIVE; check systemctl is-active --quiet apois-pay-pilot.service
label=PAY189_NGINX_ACTIVE; check systemctl is-active --quiet nginx.service
echo PAY189_READ_ONLY_NO_CHANGES
if (( blocked )); then echo PAY189_PREFLIGHT_BLOCKED; exit 1; fi
echo PAY189_PREFLIGHT_OK
