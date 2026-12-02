#!/usr/bin/env bash
# Sets up production backups (ADR 0007, #56): pgBackRest with continuous WAL archiving and a
# daily full backup, encrypted, to Cloudflare R2, kept 30 days. Idempotent.
#   sudo ops/backups.sh [--secrets <file>] [--restart-postgres] [--no-system] [--config-only]
# --secrets           fill empty settings in /etc/hwdojo/backup.env from the owner's secrets file
#                     (R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, AGE_RECIPIENT,
#                     HC_BACKUP_URL, HC_DRILL_URL)
# --restart-postgres  archive_mode only takes effect after a restart of the live cluster (a few
#                     seconds without a database for staging and production). Without this flag the
#                     script stops and says so.
# --no-system         configure pgBackRest and Postgres only: no timers, hook or sudoers (tests).
# --config-only       install pgBackRest and write its configuration, nothing else: the first step of
#                     restoring onto a rebuilt box (docs/ops/backups.md).
# The whole cluster is backed up (physical backups can't leave a database out), so staging rides
# along; restores leave it out with --db-exclude.
source "$(dirname "$(readlink -f "$0")")/lib.sh"
need_root
HERE=$(cd "$(dirname "$0")" && pwd)
SECRETS="" RESTART=0 SYSTEM=1 CONFIG_ONLY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --secrets) SECRETS=${2:?--secrets needs a file}; shift 2 ;;
    --restart-postgres) RESTART=1; shift ;;
    --no-system) SYSTEM=0; shift ;;
    --config-only) CONFIG_ONLY=1; shift ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done

BACKUP_ENV=${BACKUP_ENV:-$ETC/backup.env}
if [ ! -f "$BACKUP_ENV" ]; then
  # A restore needs the old passphrase: never invent a new one for it.
  [ "$CONFIG_ONLY" = 0 ] || { echo "$BACKUP_ENV is missing: restore it from the env-file backup first (docs/ops/backups.md)" >&2; exit 1; }
  umask 077
  printf '# Backup settings (ops/backups.sh). Root only. Never commit or print.\nR2_ACCOUNT_ID=\nR2_BUCKET=hwdojo-backups\nR2_ACCESS_KEY_ID=\nR2_SECRET_ACCESS_KEY=\nAGE_RECIPIENT=\nHC_BACKUP_URL=\nHC_DRILL_URL=\n' >"$BACKUP_ENV"
fi
chmod 0600 "$BACKUP_ENV"
setting() { grep -q "^$1=." "$BACKUP_ENV"; }
fill() {
  local key=$1 value=$2
  [ -n "$value" ] && ! setting "$key" || return 0
  if grep -q "^$key=" "$BACKUP_ENV"; then sed -i "s|^$key=.*|$key=$value|" "$BACKUP_ENV"; else echo "$key=$value" >>"$BACKUP_ENV"; fi
}
# The encryption passphrase is made once. Losing it makes every backup unreadable: the env-file
# backup carries it, encrypted to the owner's age key.
fill BACKUP_CIPHER_PASS "$(secret)$(secret)"
if [ -n "$SECRETS" ]; then
  get() { sed -n "s/^\(export \)\?$1=//p" "$SECRETS" | tr -d '"' | tail -1; }
  for key in R2_ACCOUNT_ID R2_BUCKET R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY AGE_RECIPIENT HC_BACKUP_URL HC_DRILL_URL; do fill "$key" "$(get "$key")"; done
fi
source "$HERE/backup-lib.sh"

if [ "$BACKUP_REPO" = r2 ]; then
  missing=""
  for key in R2_ACCOUNT_ID R2_BUCKET R2_ACCESS_KEY_ID R2_SECRET_ACCESS_KEY AGE_RECIPIENT; do setting "$key" || missing+=" $key"; done
  if [ -n "$missing" ]; then
    echo "Not set up yet: $BACKUP_ENV is missing$missing (docs/ops/backups.md, owner steps)." >&2
    echo "Nothing was changed on Postgres: archiving must never start without a repository to archive to." >&2
    exit 1
  fi
fi

# ---- Packages ----
for pkg in pgbackrest age; do
  dpkg -s "$pkg" >/dev/null 2>&1 || { log "Installing $pkg"; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$pkg" >/dev/null; }
done

# ---- pgBackRest configuration ----
log "Writing $PGBACKREST_CONFIG"
install -d -o postgres -g postgres -m 0750 "$(dirname "$PGBACKREST_CONFIG")" /var/log/pgbackrest
if [ "$BACKUP_REPO" = posix ]; then
  install -d -o postgres -g postgres -m 0750 "$BACKUP_REPO_PATH"
  repo="repo1-type=posix
repo1-path=$BACKUP_REPO_PATH/pgbackrest"
else
  repo="repo1-type=s3
repo1-s3-endpoint=$R2_ACCOUNT_ID.r2.cloudflarestorage.com
repo1-s3-bucket=$R2_BUCKET
repo1-s3-region=auto
repo1-s3-uri-style=path
repo1-s3-key=$R2_ACCESS_KEY_ID
repo1-s3-key-secret=$R2_SECRET_ACCESS_KEY
repo1-path=/pgbackrest"
fi
umask 077
cat >"$PGBACKREST_CONFIG.tmp" <<CONF
# Written by ops/backups.sh from $BACKUP_ENV. Holds secrets: postgres-only.
[global]
$repo
repo1-cipher-type=aes-256-cbc
repo1-cipher-pass=$BACKUP_CIPHER_PASS
# Every full backup is kept until it's older than 30 days, with the WAL to restore to any moment since.
repo1-retention-full-type=time
repo1-retention-full=30
compress-type=zst
start-fast=y
log-level-console=warn
log-level-file=info
log-path=/var/log/pgbackrest

[$STANZA]
pg1-path=$PG_DATA
pg1-port=$PG_PORT
pg1-socket-path=/var/run/postgresql
CONF
chown postgres:postgres "$PGBACKREST_CONFIG.tmp"
chmod 0600 "$PGBACKREST_CONFIG.tmp"
mv "$PGBACKREST_CONFIG.tmp" "$PGBACKREST_CONFIG"
umask 022
if [ "$CONFIG_ONLY" = 1 ]; then log "pgBackRest configured (nothing else changed)"; exit 0; fi

# ---- Continuous WAL archiving ----
archive_cmd="pgbackrest --config=$PGBACKREST_CONFIG --stanza=$STANZA archive-push %p"
pg_conftool -s "$PG_VERSION" "$PG_CLUSTER" set archive_command "$archive_cmd"
pg_conftool -s "$PG_VERSION" "$PG_CLUSTER" set archive_mode on
# A WAL segment is archived at least every 5 minutes, so a dead box loses at most that much.
pg_conftool -s "$PG_VERSION" "$PG_CLUSTER" set archive_timeout 300
systemctl reload "postgresql@$PG_VERSION-$PG_CLUSTER"
if [ "$(psql_at "$PG_PORT" -c 'show archive_mode')" != on ]; then
  if [ "$RESTART" = 1 ]; then
    log "Restarting Postgres ($PG_CLUSTER) to turn archiving on"
    systemctl restart "postgresql@$PG_VERSION-$PG_CLUSTER"
  else
    echo "archive_mode is set but needs a restart of the $PG_CLUSTER cluster (a few seconds without a database)." >&2
    echo "Run again with --restart-postgres when that is acceptable." >&2
    exit 1
  fi
fi

log "Stanza $STANZA"
pgb stanza-create >/dev/null
pgb check

if [ "$SYSTEM" = 1 ]; then
  # ---- Restore point before each production migration (called by ops/deploy.sh) ----
  # Installed copies, so timers and the hook never depend on a working checkout.
  install -d -m 0755 /usr/local/lib/hwdojo
  install -m 0644 "$HERE/lib.sh" "$HERE/backup-lib.sh" /usr/local/lib/hwdojo/
  install -m 0755 "$HERE/restore-point.sh" /usr/local/lib/hwdojo/restore-point.sh
  ln -sfn /usr/local/lib/hwdojo/restore-point.sh /usr/local/sbin/hwdojo-restore-point
  echo "$DEPLOY_USER ALL=(root) NOPASSWD: /usr/local/sbin/hwdojo-restore-point" >/etc/sudoers.d/hwdojo-restore-point
  chmod 0440 /etc/sudoers.d/hwdojo-restore-point
  visudo -cq -f /etc/sudoers.d/hwdojo-restore-point

  # ---- Daily backup and monthly restore drill ----
  install -m 0755 "$HERE/backup-daily.sh" /usr/local/lib/hwdojo/backup-daily.sh
  install -m 0755 "$HERE/restore-drill.sh" /usr/local/lib/hwdojo/restore-drill.sh
  for unit in hwdojo-backup.service hwdojo-backup.timer hwdojo-restore-drill.service hwdojo-restore-drill.timer; do
    install -m 0644 "$HERE/systemd/$unit" "/etc/systemd/system/$unit"
  done
  systemctl daemon-reload
  systemctl enable --now hwdojo-backup.timer hwdojo-restore-drill.timer >/dev/null
fi

log "Backups set up. First full backup: sudo systemctl start hwdojo-backup (or wait for the timer)."
