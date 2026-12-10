#!/usr/bin/env bash
set -euo pipefail
umask 077
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]] || { echo PAY115_DISPOSABLE_RUNNER_REQUIRED; exit 1; }
ROOT=$(cd "$(dirname "$0")" && pwd)
WORK=$(mktemp -d "${RUNNER_TEMP:?}/apois-identity-XXXXXXXX")
CLI="$WORK/supabase-cli"
PROJECT="$WORK/project"
NET="apois-pay-identity-${GITHUB_RUN_ID:?}-${GITHUB_RUN_ATTEMPT:?}"
# No remote link, access token, production data or application secrets.
unset SUPABASE_ACCESS_TOKEN SUPABASE_DB_PASSWORD SUPABASE_PROJECT_ID
cleanup() {
 if [[ -x "$CLI" && -d "$PROJECT/supabase" ]]; then
  (cd "$PROJECT" && "$CLI" stop --no-backup >"$WORK/stop.log" 2>&1) || true
 fi
 docker network rm "$NET" >/dev/null 2>&1 || true
 rm -rf "$WORK"
}
trap cleanup EXIT
trap 'echo "PAY115_RUNNER_PROOF_FAILED_LINE_$LINENO" >&2' ERR
curl -fsSL --retry 2 --max-time 120 https://github.com/supabase/cli/releases/download/v2.122.0/supabase_linux_amd64.tar.gz -o "$WORK/cli.tar.gz"
echo "59ed066847b98d7461c60e9109d40cab6b9756177ce06ebb05b51338519f5136  $WORK/cli.tar.gz" | sha256sum -c >/dev/null
tar -xzf "$WORK/cli.tar.gz" -C "$WORK" supabase
mv "$WORK/supabase" "$CLI"
"$CLI" --version
mkdir "$PROJECT"
cd "$PROJECT"
"$CLI" init --help >"$WORK/init-help"
"$CLI" start --help >"$WORK/start-help"
"$CLI" migration new --help >"$WORK/migration-help"
"$CLI" status --help >"$WORK/status-help"
"$CLI" stop --help >"$WORK/stop-help"
grep -q -- '--exclude' "$WORK/start-help"
grep -q -- '--network-id' "$WORK/start-help"
grep -q -- '--no-backup' "$WORK/stop-help"
"$CLI" init >"$WORK/init.log" 2>&1
"$CLI" migration new pay_identity_fixture >"$WORK/migration.log" 2>&1
shopt -s nullglob
files=(supabase/migrations/*_pay_identity_fixture.sql)
[[ ${#files[@]} == 1 ]]
cp "$ROOT/identity.sql" "${files[0]}"
docker network create -o com.docker.network.bridge.host_binding_ipv4=127.0.0.1 "$NET" >/dev/null
"$CLI" start --network-id "$NET" -x realtime,storage-api,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor >"$WORK/start.log" 2>&1
"$CLI" status -o json >"$WORK/status.json" 2>"$WORK/status.log"
node "$ROOT/prove.mjs" "$WORK/status.json"
