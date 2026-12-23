#!/usr/bin/env bash
# Post-deploy verification: the 9 checks of P0-14. Read-only. It never deploys and never rolls back;
# on any failure it exits 1 and the caller follows docs/runbooks/rollback.md.
#
# Usage: scripts/verify-deploy.sh <40-char-sha>        verify the live portal
#        scripts/verify-deploy.sh --rehearsal          run all 9 against a local fake stack (CI)
#
# Environment (each *_CMD is run with sh -c and must print what is described):
#   BASE_URL            default https://portal.kyneticai.com
#   STATUS_CMD          output of `portal-new-deploy status` (default: over ssh)
#   DUMP_CMD            "<bytes> <path>" of the newest pre-deploy dump (default: over ssh)
#   APPLIED_CMD         integer: rows in the applied-migrations table (required)
#   RUNTIME_ENV_CMD     runtime env lines incl. PROVIDER_MODE and OUTBOUND_ENABLED (default: over ssh)
#   FAILED_JOBS_CMD     integer: failed jobs since the deploy started (required)
#   JOURNAL             default crm/drizzle/meta/_journal.json
set -u

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/.." && pwd)"
tmp=""

if [ "${1:-}" = "--rehearsal" ]; then
  tmp="$(mktemp -d)"
  trap 'kill "${srv:-0}" 2>/dev/null; rm -rf "$tmp"' EXIT
  sha="0123456789abcdef0123456789abcdef01234567"
  python3 -I "$here/deploy/fake_portal.py" "$tmp/port" "$sha" &
  srv=$!
  for _ in $(seq 1 50); do [ -s "$tmp/port" ] && break; sleep 0.1; done
  BASE_URL="http://127.0.0.1:$(cat "$tmp/port")" \
  STATUS_CMD="echo 'health=200 commit=$sha'" \
  DUMP_CMD="echo '2048 /var/backups/portal-new-pre-deploy-x.dump'" \
  APPLIED_CMD="python3 -I -c \"import json;print(len(json.load(open('$root/crm/drizzle/meta/_journal.json'))['entries']))\"" \
  RUNTIME_ENV_CMD="printf 'PROVIDER_MODE=stub\nOUTBOUND_ENABLED=false\n'" \
  FAILED_JOBS_CMD="echo 0" \
    "$0" "$sha"
  exit $?
fi

sha="${1:-}"
if ! [[ "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "usage: verify-deploy.sh <40-char-sha> | --rehearsal" >&2
  exit 2
fi

base="${BASE_URL:-https://portal.kyneticai.com}"
journal="${JOURNAL:-$root/crm/drizzle/meta/_journal.json}"
ssh_host="${SSH_HOST:-kynetic-vps}"
status_cmd="${STATUS_CMD:-ssh $ssh_host 'sudo /usr/local/sbin/portal-new-deploy status'}"
dump_cmd="${DUMP_CMD:-ssh $ssh_host 'sudo ls -t /var/backups/portal-new-pre-deploy-*.dump | head -1 | xargs sudo stat -c \"%s %n\"'}"
env_cmd="${RUNTIME_ENV_CMD:-ssh $ssh_host 'sudo grep -E \"^(PROVIDER_MODE|OUTBOUND_ENABLED)=\" /opt/portal-new/runtime.env'}"

fails=0
report() { # name, ok(0/1), detail
  if [ "$2" -eq 0 ]; then echo "PASS  $1"; else echo "FAIL  $1: $3"; fails=$((fails + 1)); fi
}
curl_s() { curl -sS -m 15 "$@" 2>/dev/null; }

health="$(curl_s -w '\n%{http_code}' "$base/api/health")"
code="${health##*$'\n'}"
body="${health%$'\n'*}"
has() { printf '%s' "$body" | tr -d ' ' | grep -q "$1"; }

if [ "$code" = "200" ] && has '"status":"ok"'; then report "1 health 200 status ok" 0
else report "1 health 200 status ok" 1 "http=$code"; fi

if has '"database":"ok"'; then report "2 database ok" 0; else report "2 database ok" 1 "not ok in health body"; fi
if has '"worker":"ok"'; then report "3 worker ok (not stale)" 0; else report "3 worker ok (not stale)" 1 "not ok in health body"; fi

st="$(sh -c "$status_cmd" 2>&1)"
if printf '%s' "$st" | grep -q "$sha"; then report "4 deploy status shows target sha" 0
else report "4 deploy status shows target sha" 1 "sha not in status output"; fi

dump="$(sh -c "$dump_cmd" 2>&1)"
size="${dump%% *}"
if [[ "$size" =~ ^[0-9]+$ ]] && [ "$size" -gt 0 ]; then report "5 pre-deploy dump exists, not empty" 0
else report "5 pre-deploy dump exists, not empty" 1 "got '$dump'"; fi

repo_n="$(python3 -I -c "import json,sys;print(len(json.load(open(sys.argv[1]))['entries']))" "$journal" 2>/dev/null)"
if [ -z "${APPLIED_CMD:-}" ]; then report "6 migrations applied equal repo journal" 1 "APPLIED_CMD not set"
else
  live_n="$(sh -c "$APPLIED_CMD" 2>&1)"
  if [ -n "$repo_n" ] && [ "$live_n" = "$repo_n" ]; then report "6 migrations applied equal repo journal" 0
  else report "6 migrations applied equal repo journal" 1 "live=$live_n repo=$repo_n"; fi
fi

envout="$(sh -c "$env_cmd" 2>&1)"
if printf '%s\n' "$envout" | grep -qx 'PROVIDER_MODE=stub' && printf '%s\n' "$envout" | grep -qx 'OUTBOUND_ENABLED=false'; then
  report "7 PROVIDER_MODE=stub, OUTBOUND_ENABLED=false" 0
else report "7 PROVIDER_MODE=stub, OUTBOUND_ENABLED=false" 1 "flags not as required"; fi

si="$(curl_s -o /dev/null -w '%{http_code}' "$base/sign-in")"
op="$(curl_s -o /dev/null -w '%{http_code}' "$base/admin/operations")"
if [[ "$si" =~ ^(200|30[0-9])$ ]] && [[ "$op" =~ ^(200|30[0-9]|401|403)$ ]]; then report "8 sign-in and /admin/operations respond" 0
else report "8 sign-in and /admin/operations respond" 1 "sign-in=$si operations=$op"; fi

if [ -z "${FAILED_JOBS_CMD:-}" ]; then report "9 no new failed-job notice" 1 "FAILED_JOBS_CMD not set"
else
  fj="$(sh -c "$FAILED_JOBS_CMD" 2>&1)"
  if [ "$fj" = "0" ]; then report "9 no new failed-job notice" 0; else report "9 no new failed-job notice" 1 "new failed jobs: $fj"; fi
fi

if [ "$fails" -gt 0 ]; then echo "verify-deploy: $fails check(s) failed. Follow docs/runbooks/rollback.md."; exit 1; fi
echo "verify-deploy: all 9 checks passed"
