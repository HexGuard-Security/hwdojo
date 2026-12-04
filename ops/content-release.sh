#!/usr/bin/env bash
# Runs a content Release (ADR 0009; ticket #143): the code already running, with the content now
# Published in Postgres. Run by the content-release worker (hwdojo-<env>-content-release.timer),
# as hwdojo-deploy:   ops/content-release.sh staging|prod <release-id>
#   copy the running release → rebuild content from Postgres and the site → check it → flip `current`
#   → restart → /healthz → smoke → (any failure: back to the release it replaced)
# Prints RELEASE_DIR=<folder> last on success; on failure, the last line says why.
source "$(dirname "$0")/lib.sh"
env=${1:?usage: ops/content-release.sh staging|prod <release-id>}
id=${2:?usage: ops/content-release.sh staging|prod <release-id>}
case "$env" in staging) content_set=staging ;; prod) content_set=production ;; *) echo "unknown env $env" >&2; exit 2 ;; esac
[ "$(id -un)" = "$DEPLOY_USER" ] || { echo "run as $DEPLOY_USER" >&2; exit 1; }
fail() { echo "$*" >&2; exit 1; }

export PATH="$NODE_DIR/bin:$PATH"
set -a
# shellcheck disable=SC1090
source "$ETC/$env.deploy.env"
set +a

release_lock "$env"
current=$(readlink -f "$SRV/$env/current" 2>/dev/null || true)
[ -n "$current" ] && [ -d "$current" ] || fail "$env has no current release to rebuild"
release="$SRV/$env/releases/$(date -u +%Y%m%dT%H%M%SZ)-content-$id"

log "Content Release $id: copying $(basename "$current")"
# A full copy (not hard links): the build rewrites files, and the running release must not change.
cp -a "$current" "$release"
cd "$release"
rm -rf apps/site/dist apps/site/dist-server apps/site/.astro apps/site/src/generated/content.json apps/site/public/media build/server-manifest.json

log "Building content from Postgres ($content_set) and the site"
export MEDIA_DIR="$SRV/$env/media"
DATABASE_URL=$MIGRATION_DATABASE_URL node apps/server/src/content/build-cli.ts --set "$content_set" || fail "the content build failed (see the worker's log)"
(cd apps/site && ASTRO_TELEMETRY_DISABLED=1 PUBLIC_TURNSTILE_SITE_KEY="${PUBLIC_TURNSTILE_SITE_KEY:-}" PUBLIC_SENTRY_DSN="$(public_sentry_dsn "$env")" pnpm exec astro build >/dev/null) || fail "the site build failed"
node packages/content/src/leaks-cli.ts || fail "server-only content leaked into the static output"
built=$(node -p "require('./build/server-manifest.json').contentSet")
[ "$built" = "$content_set" ] || fail "the build's manifest says \"$built\", expected \"$content_set\""
if [ "$env" = prod ]; then node packages/content/src/release-scan-cli.ts || fail "the release scan found staging-only material"; fi
echo "content-$id" >"$release/CONTENT_RELEASE"
chgrp -R "hwdojo-$env" "$release"
chmod -R g+rX,g-w,o-rwx "$release"

log "Switching to content Release $id"
flip "$env" "$release"
ln -sfn "$current" "$SRV/$env/previous"
sudo /usr/bin/systemctl restart "hwdojo-$env.service"
if ! healthy "$env"; then
  flip "$env" "$current"
  sudo /usr/bin/systemctl restart "hwdojo-$env.service"
  fail "the health check failed after switching, so $env is back on $(basename "$current")"
fi

log "Smoke"
if ! "$release/ops/smoke.sh" "$env" >"$release/smoke.log" 2>&1; then
  tail -n 40 "$release/smoke.log" >&2
  "$release/ops/rollback.sh" "$env" >&2 || true
  fail "the $env smoke tests failed, so $env is back on $(basename "$current")"
fi

prune_releases "$env"
log "Content Release $id is live on $env"
echo "RELEASE_DIR=$release"
