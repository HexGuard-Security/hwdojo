#!/usr/bin/env bash
# Monthly restore drill (#56): restores the newest backup and all archived WAL into a scratch
# Postgres instance (port 5434, Unix socket only), waits for recovery to finish, then checks
# production's migrations and tables against the live database. Staging is left out, as it would
# be in a real restore. Reports to Healthchecks.io (HC_DRILL_URL) and always cleans up.
here=$(dirname "$(readlink -f "$0")")
source "$here/lib.sh"
source "$here/backup-lib.sh"
need_root
hc "$HC_DRILL_URL" start
pgctl() { sudo -u postgres "$PG_BIN/pg_ctl" -D "$DRILL_DIR" "$@"; }
cleanup() {
  [ -f "$DRILL_DIR/postmaster.pid" ] && pgctl stop -m immediate >/dev/null 2>&1
  rm -rf "$DRILL_DIR"
}
fail() { hc "$HC_DRILL_URL" fail "$1"; echo "restore drill failed: $1" >&2; cleanup; exit 1; }
trap cleanup EXIT

cleanup
install -d -o postgres -g postgres -m 0700 "$DRILL_DIR"
started=$(date +%s)
log "Restoring the newest backup into $DRILL_DIR"
# archive-mode=off: the scratch instance must never push WAL into the real repository.
pgb restore --pg1-path="$DRILL_DIR" --archive-mode=off --db-exclude=hwdojo_staging >/dev/null || fail "pgbackrest restore"

# Debian keeps a cluster's configuration in /etc, so the restored data directory has none of its own.
cat >"$DRILL_DIR/postgresql.conf" <<CONF
port = $DRILL_PORT
listen_addresses = ''
unix_socket_directories = '/var/run/postgresql'
shared_buffers = 128MB
hba_file = '$DRILL_DIR/pg_hba.conf'
ident_file = '$DRILL_DIR/pg_ident.conf'
include_if_exists = 'postgresql.auto.conf'
CONF
echo 'local all postgres peer' >"$DRILL_DIR/pg_hba.conf"
: >"$DRILL_DIR/pg_ident.conf"
chown postgres:postgres "$DRILL_DIR"/postgresql.conf "$DRILL_DIR"/pg_hba.conf "$DRILL_DIR"/pg_ident.conf

pgctl -l "$DRILL_DIR/drill.log" -w -t 300 start >/dev/null || fail "the restored instance did not start ($(tail -3 "$DRILL_DIR/drill.log" 2>/dev/null | tr '\n' ' '))"
for _ in $(seq 1 300); do
  [ "$(psql_at "$DRILL_PORT" -c 'select pg_is_in_recovery()' 2>/dev/null)" = f ] && break
  sleep 1
done
[ "$(psql_at "$DRILL_PORT" -c 'select pg_is_in_recovery()')" = f ] || fail "recovery did not finish within 5 minutes"

db=$(db_of prod)
migrations="select count(*) from drizzle.__drizzle_migrations"
tables="select string_agg(table_name, ',' order by table_name) from information_schema.tables where table_schema = 'public'"
live_m=$(psql_at "$PG_PORT" -d "$db" -c "$migrations") || fail "could not read the live migrations"
drill_m=$(psql_at "$DRILL_PORT" -d "$db" -c "$migrations") || fail "the restored $db has no migration table"
[ "$drill_m" = "$live_m" ] || fail "restored $db has $drill_m migrations, live has $live_m"
live_t=$(psql_at "$PG_PORT" -d "$db" -c "$tables")
drill_t=$(psql_at "$DRILL_PORT" -d "$db" -c "$tables")
[ "$drill_t" = "$live_t" ] || fail "restored $db tables differ from live"

# Row counts: the restore may trail live by the last few minutes of WAL, never by more than a little.
counts=""
for t in ${drill_t//,/ }; do
  d=$(psql_at "$DRILL_PORT" -d "$db" -c "select count(*) from public.\"$t\"")
  counts+="$t=$d "
done
summary="restored $db in $(( $(date +%s) - started ))s: $drill_m migrations (live $live_m), $(echo "$drill_t" | tr ',' '\n' | wc -l) tables; rows: $counts"
hc "$HC_DRILL_URL" "" "$summary"
log "$summary"
