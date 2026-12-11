#!/usr/bin/env bash
# PAY159: inventory only. No installation, service changes, credential reads or bank calls.
set -euo pipefail
export LC_ALL=C
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
blocked=0
check(){ if "$@"; then printf '%s=OK\n' "$label"; else printf '%s=BLOCKED\n' "$label"; blocked=1; fi; }
if [[ "$(id -u)" != 0 ]]; then echo PAY159_ROOT_REQUIRED; exit 2; fi
for tool in awk df ss systemctl getent git npm; do
 if ! command -v "$tool" >/dev/null 2>&1; then echo PAY159_REQUIRED_TOOL_MISSING; exit 2; fi
done
os_ok(){ grep -qx 'ID=ubuntu' /etc/os-release && grep -Eq '^VERSION_ID="?24\.04"?$' /etc/os-release; }
node_ok(){ [[ -x /usr/local/bin/node ]] && [[ "$(env -i PATH=/usr/bin:/bin /usr/local/bin/node --version)" =~ ^v24\.[0-9]+\.[0-9]+$ ]]; }
mem_ok(){ awk '/^MemAvailable:/ {ok=($2>=1572864); found=1} END {exit !(found && ok)}' /proc/meminfo; }
disk_ok(){ df -Pk /opt /var/lib | awk 'NR>1 {n++; if ($4<3145728) bad=1} END {exit !(n>=2 && !bad)}'; }
cpu_ok(){ [[ "$(getconf _NPROCESSORS_ONLN)" -ge 2 ]]; }
paths_free(){
 local p
 for p in /opt/apois-pay-pilot /etc/apois-pay-pilot /var/lib/apois-pay-pilot /etc/systemd/system/apois-pay-pilot.service; do
  [[ ! -e "$p" && ! -L "$p" ]] || return 1
 done
}
account_free(){
 local rc
 if getent passwd apois-pay-pilot >/dev/null; then return 1; else rc=$?; fi
 [[ "$rc" = 2 ]] || return 1
 if getent group apois-pay-pilot >/dev/null; then return 1; else rc=$?; fi
 [[ "$rc" = 2 ]]
}
port_free(){
 local listeners
 listeners=$(ss -lntH) || return 1
 ! awk '$4 ~ /:3216$/ {found=1} END {exit !found}' <<<"$listeners"
}
cgroup_ok(){ [[ -r /sys/fs/cgroup/cgroup.controllers && -e /proc/self/ns/net ]]; }
unit_free(){ [[ "$(systemctl show -p LoadState --value apois-pay-pilot.service 2>/dev/null || true)" == not-found ]]; }
label=PAY159_OS; check os_ok
label=PAY159_NODE24; check node_ok
label=PAY159_MEMORY_HEADROOM; check mem_ok
label=PAY159_DISK_HEADROOM; check disk_ok
label=PAY159_CPU_HEADROOM; check cpu_ok
label=PAY159_PRIVATE_NAMESPACE_PREREQUISITES; check cgroup_ok
label=PAY159_PILOT_PATHS_FREE; check paths_free
label=PAY159_PILOT_ACCOUNT_FREE; check account_free
label=PAY159_PILOT_UNIT_FREE; check unit_free
label=PAY159_PORT_3216_FREE; check port_free
label=PAY159_EXISTING_PAY_ACTIVE; check systemctl is-active --quiet apois-pay-hml.service
echo PAY159_READ_ONLY_NO_CHANGES
if (( blocked )); then echo PAY159_PREFLIGHT_BLOCKED; exit 1; fi
echo PAY159_PREFLIGHT_OK
