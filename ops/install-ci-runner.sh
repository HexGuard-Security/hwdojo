#!/usr/bin/env bash
# Installs a second GitHub Actions self-hosted runner for CI (label: hwdojo-ci), as its own
# unprivileged user hwdojo-ci: no sudo, no deploy rights, no access to /srv/hwdojo or /etc/hwdojo.
# Pull request code runs here, so it must never share the deploy runner's user (hwdojo-deploy).
#   sudo ops/install-ci-runner.sh <registration-token>
# Get a token with: gh api -X POST repos/<owner>/<repo>/actions/runners/registration-token --jq .token
# It also gives hwdojo-ci a role on the dev/test Postgres cluster (:5433) that can create databases,
# for the integration and e2e suites. Safe to run again.
source "$(dirname "$0")/lib.sh"
need_root
token=${1:?registration token required}
repo_url=${RUNNER_REPO_URL:-https://github.com/seedon198/hwdojo-v2}
CI_USER=hwdojo-ci
dir=/home/$CI_USER/actions-runner

if ! id "$CI_USER" >/dev/null 2>&1; then
  log "Creating $CI_USER"
  useradd --create-home --shell /bin/bash "$CI_USER"
fi

log "Postgres role on the dev/test cluster (:5433)"
sudo -u postgres psql -p 5433 -qAt -c "select 1 from pg_roles where rolname = '$CI_USER'" | grep -q 1 ||
  sudo -u postgres psql -p 5433 -q -c "create role \"$CI_USER\" login createdb"
# DROP DATABASE … WITH (FORCE) must also end autovacuum workers in a test database: that needs pg_signal_backend.
sudo -u postgres psql -p 5433 -q -c "grant pg_signal_backend to \"$CI_USER\""

if [ ! -x "$dir/run.sh" ]; then
  version=$(curl -fsSL https://api.github.com/repos/actions/runner/releases/latest | sed -n 's/.*"tag_name": "v\([^"]*\)".*/\1/p')
  log "Downloading actions runner $version"
  sudo -u "$CI_USER" mkdir -p "$dir"
  curl -fsSL "https://github.com/actions/runner/releases/download/v$version/actions-runner-linux-x64-$version.tar.gz" |
    sudo -u "$CI_USER" tar -xz -C "$dir"
  "$dir/bin/installdependencies.sh" >/dev/null
fi

if [ ! -f "$dir/.runner" ]; then
  log "Registering the CI runner"
  sudo -u "$CI_USER" "$dir/config.sh" --unattended --url "$repo_url" --token "$token" \
    --name "$(hostname)-hwdojo-ci" --labels hwdojo-ci --work _work --replace
fi

cd "$dir"
if ! systemctl list-unit-files | grep -q '^actions.runner.*hwdojo-ci'; then
  ./svc.sh install "$CI_USER" >/dev/null
fi
./svc.sh start >/dev/null || true
./svc.sh status | grep -E 'Active:' || true
