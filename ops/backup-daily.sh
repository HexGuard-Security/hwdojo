#!/usr/bin/env bash
# Daily: a full pgBackRest backup (expiring anything past 30 days), then the env files, encrypted
# to the owner's age key, then new media library originals. Reports to Healthchecks.io (HC_BACKUP_URL). Run by hwdojo-backup.timer.
here=$(dirname "$(readlink -f "$0")")
source "$here/lib.sh"
source "$here/backup-lib.sh"
need_root
hc "$HC_BACKUP_URL" start
fail() { hc "$HC_BACKUP_URL" fail "$1"; echo "$1" >&2; exit 1; }

pgb backup --type=full || fail "pgBackRest full backup failed (see /var/log/pgbackrest)"

# Env files hold the Flag keys and every secret; backup.env holds the backup passphrase itself.
# One object per day of the month, so the 31 slots rotate on their own.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
env_dir=${BACKUP_ENV_DIR:-$ETC}
# shellcheck disable=SC2046
tar -C "$env_dir" -cf "$tmp/env.tar" $(cd "$env_dir" && ls -1 ./*.env) || fail "could not read the env files"
age -r "$AGE_RECIPIENT" -o "$tmp/env.tar.age" "$tmp/env.tar" || fail "could not encrypt the env files (AGE_RECIPIENT)"
repo_put "$tmp/env.tar.age" "env/hwdojo-env-$(date -u +%d).tar.age" || fail "could not upload the env-file backup"

# Media library originals (#153): named by content hash and never changed, so each is uploaded
# once. A list of what has gone up is kept beside the backup settings; if it's lost, everything
# simply goes up again.
media_count=0
for env in "${ENVS[@]}"; do
  dir="$SRV/$env/media"
  [ -d "$dir" ] || continue
  sent="${MEDIA_SENT_DIR:-/var/lib/hwdojo}/media-backed-up-$env.txt"
  install -d -m 0700 "$(dirname "$sent")"
  touch "$sent"
  while IFS= read -r -d '' file; do
    sha=$(basename "$file")
    grep -qxF "$sha" "$sent" && continue
    repo_put "$file" "media/$env/${sha:0:2}/$sha" || fail "could not upload media $env/$sha"
    echo "$sha" >>"$sent"
    media_count=$((media_count + 1))
  done < <(find "$dir" -type f -regextype posix-extended -regex '.*/[0-9a-f]{64}' -print0)
done

summary=$(pgb info --output=json | python3 -c '
import json, sys
s = json.load(sys.stdin)[0]
b = s["backup"]
print(f"{len(b)} full backups, newest {b[-1]["label"]}, {b[-1]["info"]["repository"]["delta"] // 1024} KiB stored; WAL {s["archive"][0]["min"]}..{s["archive"][0]["max"]}")
') || fail "pgBackRest info failed"
summary="$summary; $media_count new media originals"
hc "$HC_BACKUP_URL" "" "$summary"
log "$summary"
