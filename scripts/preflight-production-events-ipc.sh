#!/usr/bin/env bash
# PAY190: read-only validation of the Nginx-to-Unix-socket boundary.
set -euo pipefail
export LC_ALL=C
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
blocked=0
check(){ if "$@"; then printf '%s=OK\n' "$label"; else printf '%s=BLOCKED\n' "$label"; blocked=1; fi; }
[[ "$(id -u)" == 0 ]] || { echo PAY190_ROOT_REQUIRED; exit 2; }
[[ "$(hostname -s)" == apois-cartografia-hml ]] || { echo PAY190_WRONG_HOST; exit 2; }
for tool in awk grep getent nginx ps systemctl systemd-analyze; do command -v "$tool" >/dev/null 2>&1 || { echo PAY190_REQUIRED_TOOL_MISSING; exit 2; }; done
systemd_version(){ local v; v=$(systemd-analyze --version | awk 'NR==1 {print $2}'); [[ "$v" =~ ^[0-9]+$ ]] && (( v>=247 )); }
sqlite_ok(){ env -i PATH=/usr/bin:/bin /usr/local/bin/node --input-type=module -e "import {DatabaseSync} from 'node:sqlite'; const d=new DatabaseSync(':memory:'); d.close();" >/dev/null 2>&1; }
worker_group_ok(){
 getent group www-data >/dev/null || return 1
 local groups
 groups=$(ps -eo user=,group=,args= | awk '$1!="root" && $0 ~ /nginx: worker process/ {print $2}' | sort -u)
 [[ "$groups" == "www-data" ]]
}
nginx_config_ok(){
 local output
 output=$(nginx -T 2>/dev/null) || return 1
 ! grep -Fq 'server_name pay-events.apoisbrasil.com.br' <<<"$output"
}
paths_free(){
 local p
 for p in /opt/apois-pay-events /etc/apois-pay-events /var/lib/apois-pay-events /run/apois-pay-events /etc/systemd/system/apois-pay-events.service /etc/systemd/system/apois-pay-events.socket /etc/nginx/conf.d/apois-pay-events.conf; do
  [[ ! -e "$p" && ! -L "$p" ]] || return 1
 done
}
label=PAY190_SYSTEMD_SOCKET_SUPPORT; check systemd_version
label=PAY190_NODE_SQLITE_SUPPORT; check sqlite_ok
label=PAY190_NGINX_WORKER_GROUP_WWW_DATA; check worker_group_ok
label=PAY190_NGINX_CONFIG_NO_HOST_COLLISION; check nginx_config_ok
label=PAY190_NEW_PATHS_FREE; check paths_free
label=PAY190_HML_ACTIVE; check systemctl is-active --quiet apois-pay-hml.service
label=PAY190_PILOT_ACTIVE; check systemctl is-active --quiet apois-pay-pilot.service
label=PAY190_NGINX_ACTIVE; check systemctl is-active --quiet nginx.service
echo PAY190_READ_ONLY_NO_CHANGES
if (( blocked )); then echo PAY190_PREFLIGHT_BLOCKED; exit 1; fi
echo PAY190_PREFLIGHT_OK
