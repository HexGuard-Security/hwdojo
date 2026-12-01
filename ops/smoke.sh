#!/usr/bin/env bash
# Runs the smoke suite against a deployed environment, through Cloudflare Access.
#   ops/smoke.sh staging      (as hwdojo-deploy, from a checkout)
source "$(dirname "$0")/lib.sh"
env=${1:?usage: ops/smoke.sh staging}
[ "$env" = staging ] || { echo "only staging has a smoke suite with writes" >&2; exit 2; }
export PATH="$NODE_DIR/bin:$PATH"
set -a
# shellcheck disable=SC1090
source "$ETC/$env.deploy.env"
SMOKE_SINK_TOKEN=$(sed -n 's/^TEST_SINK_TOKEN=//p' "$ETC/$env.env")
SMOKE_BASE_URL=https://staging.hwdojo.com
set +a
cd "$(dirname "$0")/.."
pnpm exec playwright install chromium >/dev/null
pnpm exec playwright test -c playwright.smoke.config.ts
