#!/usr/bin/env bash
# A manual production deployment can install the two approved files once. The
# short-lived per-file URLs are supplied only to this step, never to builds.
source "$(dirname "$0")/lib.sh"
[ "$(id -un)" = "$DEPLOY_USER" ] || { echo "run as $DEPLOY_USER" >&2; exit 1; }
umask 027
base="$SRV/prod/magazine"
dest="$base/2027-01"
install -d -m 0750 -g hwdojo-prod "$base"
[ ! -e "$dest" ] || { echo "January is already installed. Check the current pair first." >&2; exit 1; }
tmp=$(mktemp -d "$base/.january.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
# Do not pass a URL in the process arguments or print it on errors.
fetch_file() {
  local name=$1 checksum=$2 url=$3
  [[ $checksum =~ ^[0-9a-f]{64}$ && $url =~ ^https://raw\.githubusercontent\.com/[A-Za-z0-9_./-]+\?token=[A-Za-z0-9_.-]+$ ]] || return 1
  printf 'url = "%s"\n' "$url" | curl -q --config - --proto '=https' --fail --silent --max-time 90 --max-filesize 25000000 --output "$tmp/$name"
  printf '%s  %s\n' "$checksum" "$name" >>"$tmp/SHA256SUMS"
}
mapfile -t lines <<<"${HW101_ISSUE_FILES:?missing the two signed download links and checksums}"
unset HW101_ISSUE_FILES
[ "${#lines[@]}" -eq 4 ] || { echo "Expected two checksum and URL pairs" >&2; exit 1; }
fetch_file Silicon-Breach-2027-01.pdf "${lines[0]}" "${lines[1]}"
fetch_file Silicon-Breach-2027-01-Reader-Kit.zip "${lines[2]}" "${lines[3]}"
(cd "$tmp" && sha256sum --check --strict SHA256SUMS)
touch "$tmp/PUBLISHED"
chgrp hwdojo-prod "$tmp" "$tmp"/*
chmod 0640 "$tmp"/*
chmod 0750 "$tmp"
mv -T "$tmp" "$dest"
trap - EXIT
log "Installed January under the private magazine directory"
