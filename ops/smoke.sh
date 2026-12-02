#!/usr/bin/env bash
# Runs the smoke suite against a deployed environment (as hwdojo-deploy, from a checkout).
#   ops/smoke.sh staging   the full suite, with writes, through Cloudflare Access
#   ops/smoke.sh prod      read-only: HTTP requests only, against the build this checkout made
source "$(dirname "$0")/lib.sh"
env=${1:?usage: ops/smoke.sh staging|prod}
export PATH="$NODE_DIR/bin:$PATH"
if [ "$env" = prod ]; then
  cd "$(dirname "$0")/.."
  SMOKE_BASE_URL=$(smoke_url_of prod) pnpm exec playwright test -c playwright.smoke-production.config.ts
  exit
fi
[ "$env" = staging ] || { echo "unknown env $env" >&2; exit 2; }
set -a
# shellcheck disable=SC1090
source "$ETC/$env.deploy.env"
SMOKE_SINK_TOKEN=$(sed -n 's/^TEST_SINK_TOKEN=//p' "$ETC/$env.env")
SMOKE_BASE_URL=$(smoke_url_of staging)
set +a
cd "$(dirname "$0")/.."
pnpm exec playwright install chromium >/dev/null
pnpm exec playwright test -c playwright.smoke.config.ts
