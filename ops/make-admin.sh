#!/usr/bin/env bash
# Makes an existing Account an Admin (audited as "server command"), using the
# environment's own settings and current release.
#   ops/make-admin.sh staging someone@example.com   (as root, or the deploy user)
source "$(dirname "$0")/lib.sh"
env=${1:?usage: ops/make-admin.sh <staging|prod> <email>}
email=${2:?usage: ops/make-admin.sh <staging|prod> <email>}
set -a
# shellcheck disable=SC1090
source "$ETC/$env.env"
set +a
cd "$SRV/$env/current"
exec "$NODE_DIR/bin/node" apps/server/src/admin/make-admin.ts "$email"
