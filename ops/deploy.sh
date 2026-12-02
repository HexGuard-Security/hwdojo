#!/usr/bin/env bash
# Deploys the current checkout to an environment (ADR 0007). Run as hwdojo-deploy,
# by the self-hosted runner or by hand:   ops/deploy.sh staging|prod
#   build → check the build → copy into releases/<sha> → migrate (owner role) → flip `current` → restart → /healthz
# A failed health check flips back to the previous release (code only; migrations are
# expand-then-contract, so the previous release still works with the new schema).
# The release it replaced is kept as `previous`, for ops/rollback.sh.
# Production deploys come from ops/release.sh, which checks the commit passed staging first.
source "$(dirname "$0")/lib.sh"
env=${1:?usage: ops/deploy.sh staging|prod}
case "$env" in staging) content_set=staging ;; prod) content_set=production ;; *) echo "unknown env $env" >&2; exit 2 ;; esac
[ "$(id -un)" = "$DEPLOY_USER" ] || { echo "run as $DEPLOY_USER" >&2; exit 1; }

export PATH="$NODE_DIR/bin:$PATH"
set -a
# shellcheck disable=SC1090
source "$ETC/$env.deploy.env"
set +a

repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo"
sha=$(git rev-parse HEAD)
release="$SRV/$env/releases/$(date -u +%Y%m%dT%H%M%SZ)-${sha:0:12}"
port=$(port_now "$env")

# Never take over a port something else holds (before launch, the placeholder owns :4173).
if ! systemctl is-active --quiet "hwdojo-$env.service" && curl -s -o /dev/null "http://127.0.0.1:$port/"; then
  echo "port $port is in use by something other than hwdojo-$env: refusing to deploy (see docs/ops/launch.md)" >&2
  exit 1
fi

log "Building $sha ($content_set content)"
pnpm install --frozen-lockfile --prefer-offline >/dev/null
# The browser reports errors to the same Sentry project as the server (SENTRY_DSN in the runtime env file).
public_sentry_dsn=$(sed -n 's/^SENTRY_DSN=//p' "$ETC/$env.env" | tail -1)
CONTENT_SET=$content_set PUBLIC_TURNSTILE_SITE_KEY="${PUBLIC_TURNSTILE_SITE_KEY:-}" PUBLIC_SENTRY_DSN="$public_sentry_dsn" pnpm build

log "Checking the build"
built=$(node -p "require('./build/server-manifest.json').contentSet")
[ "$built" = "$content_set" ] || { echo "the build's manifest says \"$built\", expected \"$content_set\": refusing to deploy" >&2; exit 1; }
# Production: no Draft or Fixture page and no mail sink anywhere in the static output.
if [ "$env" = prod ]; then node packages/content/src/release-scan-cli.ts; fi

log "Copying into $release"
rsync -rlpt --delete --exclude .git --exclude test-results --exclude playwright-report --exclude .tsbuild "$repo/" "$release/"
echo "$sha" >"$release/REVISION"
chgrp -R "hwdojo-$env" "$release"
chmod -R g+rX,g-w,o-rwx "$release"

# Production: a restore point before migrating, once backups exist (#56 installs the hook).
if [ "$env" = prod ] && [ -x /usr/local/sbin/hwdojo-restore-point ]; then
  log "Restore point"
  sudo -n /usr/local/sbin/hwdojo-restore-point "release-${sha:0:12}"
fi

log "Migrating"
MIGRATION_DATABASE_URL=$MIGRATION_DATABASE_URL node "$release/apps/server/src/migrate.ts"

previous=""
if [ -L "$SRV/$env/current" ]; then previous=$(readlink -f "$SRV/$env/current"); fi
[ -n "$previous" ] && [ "$previous" != "$SRV/$env/current" ] && [ -d "$previous" ] || previous=
flip() { ln -sfn "$1" "$SRV/$env/current.tmp" && mv -T "$SRV/$env/current.tmp" "$SRV/$env/current"; }

log "Switching to the new release"
flip "$release"
if [ -n "$previous" ]; then ln -sfn "$previous" "$SRV/$env/previous"; fi
sudo /usr/bin/systemctl restart "hwdojo-$env.service"

healthy() {
  for _ in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:$port/healthz" 2>/dev/null | grep -q '"database":"ok"'; then return 0; fi
    sleep 1
  done
  return 1
}

if ! healthy; then
  echo "health check failed for $release" >&2
  if [ -n "$previous" ]; then
    log "Rolling back to $previous"
    flip "$previous"
    sudo /usr/bin/systemctl restart "hwdojo-$env.service"
  else
    echo "no previous release to roll back to" >&2
  fi
  exit 1
fi

log "Pruning old releases (keeping 5)"
current=$(readlink -f "$SRV/$env/current")
keep=$(readlink -f "$SRV/$env/previous" 2>/dev/null || true)
ls -1dt "$SRV/$env/releases"/*/ | sed 's#/$##' | tail -n +6 | while read -r old; do
  [ "$old" = "$current" ] || [ "$old" = "$keep" ] || rm -rf "$old"
done

log "Deployed $sha to $env"
