#!/usr/bin/env bash
# Staging gets production's content (spec #139, ticket #161): Paths, Lessons, Articles, terms and
# Labs' text with every Revision, the media they use, redirects, live addresses and the site pages'
# search fields. Never Accounts or anything about a person. Staging's Fixtures stay. Safe to rerun.
#   ops/copy-prod-content.sh      (as hwdojo-deploy, from a checkout or the staging release)
# Production must be on the same database migrations as staging (after a Release, not before).
source "$(dirname "$0")/lib.sh"
export PATH="$NODE_DIR/bin:$PATH"
cd "$(dirname "$0")/.."
url_of() { sed -n 's/^MIGRATION_DATABASE_URL=//p' "$ETC/$1.deploy.env" | tail -1; }
from=$(url_of prod)
to=$(url_of staging)
[ -n "$from" ] && [ -n "$to" ] || { echo "can't read the deploy settings for prod and staging" >&2; exit 1; }
# Not while staging is deploying or releasing content.
release_lock staging
log "Copying production's content to staging"
FROM_DATABASE_URL=$from TO_DATABASE_URL=$to FROM_MEDIA="$SRV/prod/media" TO_MEDIA="$SRV/staging/media" node apps/server/src/content/copy-content-cli.ts
log "Done: staging's content Release worker rebuilds the site within a few minutes"
