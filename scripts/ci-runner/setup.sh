#!/usr/bin/env bash
# Sets up a GitHub Actions self-hosted runner on the Oracle VPS (Ubuntu 24.04, arm64 or x64).
# Run once as: sudo bash setup.sh
# It asks for a one-time registration token at the terminal. The token is never saved.
# Safe to re-run. It touches nothing under /home/ubuntu (the Obsidian vault lives there).
set -euo pipefail

REPO_URL="https://github.com/abdullah-kynetic/kynetic-ai"
RUNNER_USER="ci-runner"
RUNNER_DIR="/home/${RUNNER_USER}/actions-runner"
RUNNER_NAME="oracle-1"
RUNNER_LABEL="oracle"

[ "$(id -u)" -eq 0 ] || { echo "Run with sudo: sudo bash setup.sh"; exit 1; }

case "$(uname -m)" in
  aarch64) ARCH="arm64" ;;
  x86_64)  ARCH="x64" ;;
  *) echo "Unsupported CPU: $(uname -m)"; exit 1 ;;
esac

echo "== 1/6 Checking port 5432 (CI starts its own Postgres there)"
if ss -ltn | grep -q ':5432 ' && ! docker ps >/dev/null 2>&1; then
  echo "Port 5432 is already in use on this machine. CI would clash. Stop here and tell Claude."
  exit 1
fi

# Ubuntu's background updater may hold the apt lock right after an install; wait for it.
wait_apt() { while fuser /var/lib/dpkg/lock-frontend /var/lib/apt/lists/lock /var/lib/dpkg/lock >/dev/null 2>&1; do echo "Waiting for another apt process to finish..."; sleep 5; done; }
echo "== 2/6 Installing Docker and Postgres 16 client tools"
export DEBIAN_FRONTEND=noninteractive
wait_apt; apt-get update -y
wait_apt; apt-get install -y --no-install-recommends docker.io docker-buildx docker-compose-v2 curl ca-certificates jq tar lsb-release
systemctl enable --now docker
install -d /usr/share/postgresql-common/pgdg
curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt $(lsb_release -cs)-pgdg main" > /etc/apt/sources.list.d/pgdg.list
wait_apt; apt-get update -y
wait_apt; apt-get install -y --no-install-recommends postgresql-client-16

echo "== 3/6 Creating the ${RUNNER_USER} user (no sudo rights, no access to /home/ubuntu)"
id "$RUNNER_USER" >/dev/null 2>&1 || useradd -m -s /bin/bash "$RUNNER_USER"
usermod -aG docker "$RUNNER_USER"
echo "Permissions on /home/ubuntu: $(stat -c %a /home/ubuntu) (the runner user must not be able to read it; 750 or tighter is fine)"

echo "== 4/6 Downloading the runner (${ARCH})"
install -d -o "$RUNNER_USER" -g "$RUNNER_USER" "$RUNNER_DIR"
if [ ! -x "$RUNNER_DIR/config.sh" ]; then
  REL_JSON="$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest)"
  VER="$(echo "$REL_JSON" | jq -r .tag_name | sed 's/^v//')"
  FILE="actions-runner-linux-${ARCH}-${VER}.tar.gz"
  curl -fsSL -o "/tmp/${FILE}" "https://github.com/actions/runner/releases/download/v${VER}/${FILE}"
  WANT="$(echo "$REL_JSON" | jq -r .body | grep -o "<!-- BEGIN SHA linux-${ARCH} -->[0-9a-f]*" | sed 's/.*-->//' | head -1 || true)"
  GOT="$(sha256sum "/tmp/${FILE}" | cut -d' ' -f1)"
  if [ -n "$WANT" ] && [ "$WANT" != "$GOT" ]; then echo "Checksum mismatch. Aborting."; exit 1; fi
  [ -n "$WANT" ] && echo "Checksum verified." || echo "WARNING: no published checksum found; downloaded over HTTPS from github.com only."
  sudo -u "$RUNNER_USER" tar xzf "/tmp/${FILE}" -C "$RUNNER_DIR"
  rm -f "/tmp/${FILE}"
fi

echo "== 5/6 Registering the runner with GitHub"
if [ ! -f "$RUNNER_DIR/.runner" ]; then
  echo "Open ${REPO_URL}/settings/actions/runners/new, copy the token shown after '--token', and paste it here."
  read -rsp "Registration token (hidden): " TOKEN </dev/tty; echo
  [ -n "$TOKEN" ] || { echo "No token entered."; exit 1; }
  sudo -u "$RUNNER_USER" bash -c "cd '$RUNNER_DIR' && ./config.sh --url '$REPO_URL' --token '$TOKEN' --name '$RUNNER_NAME' --labels '$RUNNER_LABEL' --unattended --replace"
  unset TOKEN
fi

echo "== 6/6 Installing as a service and a weekly Docker cleanup"
cd "$RUNNER_DIR"
./svc.sh install "$RUNNER_USER" || true
./svc.sh start || true
cat > /etc/cron.d/ci-runner-prune <<'CRON'
0 4 * * 0 root docker system prune -af --filter "until=72h" >/var/log/ci-runner-prune.log 2>&1
CRON
./svc.sh status | head -5 || true
echo
echo "Done. In GitHub: ${REPO_URL}/settings/actions/runners should show '${RUNNER_NAME}' as Idle."
echo "No workflow uses it yet. Tell Claude when it shows Idle."
