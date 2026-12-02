#!/usr/bin/env bash
# Marks a named restore point in the live cluster and archives it at once, so a bad production
# migration can be undone by restoring to just before it (ADR 0007). Installed as
# /usr/local/sbin/hwdojo-restore-point; ops/deploy.sh runs it (via sudo) before migrating production.
#   hwdojo-restore-point <name>      e.g. release-c60d0aaed7ea
# Restore to it: pgbackrest --stanza=hwdojo --type=name --target=<name> restore (docs/ops/backups.md).
here=$(dirname "$(readlink -f "$0")")
source "$here/lib.sh"
source "$here/backup-lib.sh"
need_root
name=${1:?usage: hwdojo-restore-point <name>}
[[ "$name" =~ ^[A-Za-z0-9._-]{1,60}$ ]] || { echo "restore point names are letters, digits, . _ - only" >&2; exit 2; }
lsn=$(psql_at "$PG_PORT" -c "select pg_create_restore_point('$name')")
psql_at "$PG_PORT" -c "select pg_switch_wal()" >/dev/null
log "Restore point $name at $lsn"
