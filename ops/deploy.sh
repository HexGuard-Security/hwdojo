#!/usr/bin/env bash
# Deploys the current checkout to an environment (ADR 0007, ADR 0009). Run as hwdojo-deploy,
# by the self-hosted runner or by hand:   ops/deploy.sh staging|prod
#   migrate (owner role) → import new content and sync Fixtures → build content from Postgres
#   → build the site → check the build → copy into releases/<stamp>-<sha> → flip `current`
#   → restart → /healthz → record the code Release
# Migrations run first because the content build reads Postgres; they are expand-then-contract,
# so the running release keeps working with the new schema. A failed health check flips back to
# the previous release. The release it replaced is kept as `previous`, for ops/rollback.sh.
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

# A content Release (ops/content-release.sh) and a deploy never run at the same time.
release_lock "$env"

log "Installing $sha"
pnpm install --frozen-lockfile --prefer-offline >/dev/null

# Production: a restore point before migrating, once backups exist (#56 installs the hook).
if [ "$env" = prod ] && [ -x /usr/local/sbin/hwdojo-restore-point ]; then
  log "Restore point"
  sudo -n /usr/local/sbin/hwdojo-restore-point "release-${sha:0:12}"
fi

log "Migrating"
MIGRATION_DATABASE_URL=$MIGRATION_DATABASE_URL node apps/server/src/migrate.ts

log "Media originals to disk"
# The media library (#153): originals live in $SRV/$env/media (made by provision). Images still in
# Postgres from before move there once; later runs find nothing to move.
export MEDIA_DIR="$SRV/$env/media"
[ -d "$MEDIA_DIR" ] || { echo "$MEDIA_DIR is missing: run ops/provision.sh" >&2; exit 1; }
DATABASE_URL=$MIGRATION_DATABASE_URL node apps/server/src/content/media-cli.ts move

log "Content from Postgres ($content_set)"
# New items in the content files come in once; Fixtures follow their files; edits to other
# items in git are listed as a warning (content is edited in the admin now).
DATABASE_URL=$MIGRATION_DATABASE_URL node apps/server/src/content/import-cli.ts --set "$content_set"
DATABASE_URL=$MIGRATION_DATABASE_URL node apps/server/src/content/build-cli.ts --set "$content_set"

log "Building the site"
(cd apps/site && ASTRO_TELEMETRY_DISABLED=1 PUBLIC_TURNSTILE_SITE_KEY="${PUBLIC_TURNSTILE_SITE_KEY:-}" PUBLIC_SENTRY_DSN="$(public_sentry_dsn "$env")" pnpm exec astro build >/dev/null)
node packages/content/src/leaks-cli.ts

log "Building hw101.me"
# An explicitly installed issue persists across releases. Only promote the
# verified pair. Preserve a manual build override for separate operations.
issue_dir="$SRV/$env/magazine/2027-01"
if [ "$env" = prod ] && [ -f "$issue_dir/PUBLISHED" ] && [ -z "${HW101_JANUARY_2027_ENABLED+x}" ]; then
  if (cd "$issue_dir" && sha256sum --check --strict SHA256SUMS); then
    export HW101_JANUARY_2027_ENABLED=true
  else
    echo "::warning::January files failed verification. Skipping the HW101 promotion."
  fi
fi
# hw101.me (ADR 0009): its own static build, served by the same server for the hw101.me host.
(cd apps/hw101 && ASTRO_TELEMETRY_DISABLED=1 PUBLIC_TURNSTILE_SITE_KEY="${PUBLIC_TURNSTILE_SITE_KEY:-}" pnpm exec astro build >/dev/null)
[ -f apps/hw101/dist/index.html ] || { echo "apps/hw101/dist/index.html is missing: refusing to deploy without hw101.me" >&2; exit 1; }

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

previous=""
if [ -L "$SRV/$env/current" ]; then previous=$(readlink -f "$SRV/$env/current"); fi
[ -n "$previous" ] && [ "$previous" != "$SRV/$env/current" ] && [ -d "$previous" ] || previous=

log "Switching to the new release"
flip "$env" "$release"
if [ -n "$previous" ]; then ln -sfn "$previous" "$SRV/$env/previous"; fi
sudo /usr/bin/systemctl restart "hwdojo-$env.service"

if ! healthy "$env"; then
  echo "health check failed for $release" >&2
  if [ -n "$previous" ]; then
    log "Rolling back to $previous"
    flip "$env" "$previous"
    sudo /usr/bin/systemctl restart "hwdojo-$env.service"
  else
    echo "no previous release to roll back to" >&2
  fi
  exit 1
fi

# The Releases list in the admin shows this code Release (and Admins can roll it back).
DATABASE_URL=$MIGRATION_DATABASE_URL node "$release/apps/server/src/content/release-worker.ts" record-code --sha "$sha" --dir "$release"

log "Pruning old releases (keeping 5)"
prune_releases "$env"

log "Deployed $sha to $env"
