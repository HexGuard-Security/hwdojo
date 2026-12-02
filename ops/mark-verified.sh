#!/usr/bin/env bash
# Records that the checked-out commit passed staging: deployed (migrations included), smoke
# suite and Web Vitals budget. Only a commit marked here can be promoted to production (ADR 0007).
#   ops/mark-verified.sh      (as hwdojo-deploy, the last step of the staging deploy workflow)
source "$(dirname "$0")/lib.sh"
[ "$(id -un)" = "$DEPLOY_USER" ] || { echo "run as $DEPLOY_USER" >&2; exit 1; }
sha=$(git -C "$(dirname "$0")/.." rev-parse HEAD)
dir="$SRV/staging/verified"
mkdir -p "$dir"
deployed=$(cat "$SRV/staging/current/REVISION")
[ "$deployed" = "$sha" ] || { echo "staging runs $deployed, not $sha: not marking it verified" >&2; exit 1; }
printf 'verified=%s\nrun=%s\n' "$(date -u +%FT%TZ)" "${GITHUB_SERVER_URL:-}/${GITHUB_REPOSITORY:-}/actions/runs/${GITHUB_RUN_ID:-manual}" >"$dir/$sha"
# Keep the last 200 markers.
ls -1t "$dir" | tail -n +201 | while read -r old; do rm -f "$dir/$old"; done
log "Marked $sha as verified on staging"
