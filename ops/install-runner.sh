#!/usr/bin/env bash
# Installs the GitHub Actions self-hosted runner as hwdojo-deploy (label: hwdojo).
#   sudo ops/install-runner.sh <registration-token>
# Get a token with: gh api -X POST repos/<owner>/<repo>/actions/runners/registration-token --jq .token
source "$(dirname "$0")/lib.sh"
need_root
token=${1:?registration token required}
repo_url=${RUNNER_REPO_URL:-https://github.com/HexGuard-Security/hwdojo}
dir=/home/$DEPLOY_USER/actions-runner

if [ ! -x "$dir/run.sh" ]; then
  version=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest | sed -n 's/.*"tag_name": "v\([^"]*\)".*/\1/p')
  log "Downloading actions runner $version"
  sudo -u "$DEPLOY_USER" mkdir -p "$dir"
  curl -fsSL "https://github.com/actions/runner/releases/download/v$version/actions-runner-linux-x64-$version.tar.gz" |
    sudo -u "$DEPLOY_USER" tar -xz -C "$dir"
  "$dir/bin/installdependencies.sh" >/dev/null
fi

if [ ! -f "$dir/.runner" ]; then
  log "Registering the runner"
  sudo -u "$DEPLOY_USER" "$dir/config.sh" --unattended --url "$repo_url" --token "$token" \
    --name "$(hostname)-hwdojo" --labels hwdojo --work _work --replace
fi

cd "$dir"
if ! systemctl list-unit-files | grep -q '^actions.runner.*hwdojo'; then
  ./svc.sh install "$DEPLOY_USER" >/dev/null
fi
./svc.sh start >/dev/null || true
./svc.sh status | grep -E 'Active:' || true
