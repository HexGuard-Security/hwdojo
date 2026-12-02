#!/usr/bin/env bash
# Runs the Core Web Vitals budget against a deployed environment, through Cloudflare Access.
#   ops/web-vitals.sh staging      (as hwdojo-deploy, from a checkout)
source "$(dirname "$0")/lib.sh"
env=${1:?usage: ops/web-vitals.sh staging}
[ "$env" = staging ] || { echo "the budget runs against staging" >&2; exit 2; }
export PATH="$NODE_DIR/bin:$PATH"
set -a
# shellcheck disable=SC1090
source "$ETC/$env.deploy.env"
set +a
cd "$(dirname "$0")/.."
pnpm exec playwright install chromium >/dev/null
node ops/web-vitals.ts https://staging.hwdojo.com
