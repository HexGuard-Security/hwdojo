# Shared settings for the backup scripts (ADR 0007, #56). Sourced after lib.sh.
# Settings live in $BACKUP_ENV (default /etc/hwdojo/backup.env, root-only):
#   R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY   the repository on Cloudflare R2
#   BACKUP_CIPHER_PASS        pgBackRest's encryption passphrase (generated once, never printed)
#   AGE_RECIPIENT             the owner's age public key: env-file backups are encrypted to it
#   HC_BACKUP_URL, HC_DRILL_URL   Healthchecks.io ping URLs (optional until the checks exist)
# For tests, BACKUP_REPO=posix with BACKUP_REPO_PATH replaces R2, and PG_CLUSTER / PG_PORT /
# STANZA / PGBACKREST_CONFIG / BACKUP_ENV_DIR point everything at a throwaway cluster.

BACKUP_ENV=${BACKUP_ENV:-$ETC/backup.env}
if [ -f "$BACKUP_ENV" ]; then
  set -a
  # shellcheck disable=SC1090
  source "$BACKUP_ENV"
  set +a
fi
BACKUP_REPO=${BACKUP_REPO:-r2}
HC_BACKUP_URL=${HC_BACKUP_URL:-}
HC_DRILL_URL=${HC_DRILL_URL:-}
AGE_RECIPIENT=${AGE_RECIPIENT:-}
PG_CLUSTER=${PG_CLUSTER:-main}
PG_PORT=${PG_PORT:-5432}
STANZA=${STANZA:-hwdojo}
PGBACKREST_CONFIG=${PGBACKREST_CONFIG:-/etc/pgbackrest/pgbackrest.conf}
PG_DATA=/var/lib/postgresql/$PG_VERSION/$PG_CLUSTER
PG_BIN=/usr/lib/postgresql/$PG_VERSION/bin
DRILL_PORT=${DRILL_PORT:-5434}
DRILL_DIR=${DRILL_DIR:-/var/lib/postgresql/hwdojo-drill}

pgb() { sudo -u postgres pgbackrest --config="$PGBACKREST_CONFIG" --stanza="$STANZA" "$@"; }
psql_at() { local port=$1; shift; sudo -u postgres psql -p "$port" -v ON_ERROR_STOP=1 -qtAX "$@"; }

# Healthchecks.io: hc <url> [start|fail] [body]. Never fails the caller.
hc() {
  local url=${1:-} kind=${2:-} body=${3:-}
  [ -n "$url" ] || return 0
  curl -fsS -m 10 --retry 3 -o /dev/null --data-raw "$body" "$url${kind:+/$kind}" || true
}

# Stores a local file in the repository's side area (env-file backups), outside pgBackRest's own path.
repo_put() {
  local file=$1 key=$2
  if [ "$BACKUP_REPO" = posix ]; then
    install -D -m 0600 "$file" "$BACKUP_REPO_PATH/$key"
  else
    curl -fsS -m 120 --retry 3 --aws-sigv4 "aws:amz:auto:s3" --user "$R2_ACCESS_KEY_ID:$R2_SECRET_ACCESS_KEY" \
      -T "$file" "https://$R2_ACCOUNT_ID.r2.cloudflarestorage.com/$R2_BUCKET/$key"
  fi
}
