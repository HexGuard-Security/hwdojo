#!/usr/bin/env bash
# Promotes the checked-out commit (a Release tag) to production (ADR 0007).
#   ops/release.sh      (as hwdojo-deploy; the Release workflow runs it for every v* tag)
# Refuses unless the commit is on main, passed staging (ops/mark-verified.sh), passes the
# migration check, and its Published URLs are recorded. Then deploys production, runs the
# read-only production smoke, and rolls back automatically if it fails.
source "$(dirname "$0")/lib.sh"
[ "$(id -un)" = "$DEPLOY_USER" ] || { echo "run as $DEPLOY_USER" >&2; exit 1; }
export PATH="$NODE_DIR/bin:$PATH"
repo=$(cd "$(dirname "$0")/.." && pwd)
cd "$repo"
sha=$(git rev-parse HEAD)
refuse() { echo "Release refused: $*" >&2; exit 1; }

log "Checking $sha can be released"
git fetch -q origin main
git merge-base --is-ancestor "$sha" origin/main || refuse "$sha is not on main"
[ -f "$SRV/staging/verified/$sha" ] || refuse "$sha has not passed staging (deploy, smoke and Web Vitals). Wait for its staging deploy, or tag a commit that passed"
pnpm install --frozen-lockfile --prefer-offline >/dev/null
pnpm squawk >/dev/null || refuse "the migration check (Squawk) fails"
# The Published URLs this Release makes permanent must already be recorded in git (ADR 0005).
node packages/content/src/cli.ts --set production --record-urls >/dev/null
if ! git diff --quiet -- content/published-urls.txt; then
  git diff -- content/published-urls.txt >&2 || true
  git checkout -q -- content/published-urls.txt
  refuse "content/published-urls.txt is out of date. Run: node packages/content/src/cli.ts --set production --record-urls, merge that, and tag the new commit"
fi

"$repo/ops/deploy.sh" prod

log "Production smoke"
if ! "$repo/ops/smoke.sh" prod; then
  echo "production smoke failed: rolling back" >&2
  "$repo/ops/rollback.sh" prod || true
  exit 1
fi
log "Released $sha to production"
