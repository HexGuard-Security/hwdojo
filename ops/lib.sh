# Shared helpers for ops scripts. Every script is idempotent: safe to run again.
set -euo pipefail

NODE_VERSION="${NODE_VERSION:-26.13.1}"
NODE_DIR=/opt/node-26
PG_VERSION=18
ENVS=(staging prod)
DEPLOY_USER=hwdojo-deploy
SRV=/srv/hwdojo
ETC=/etc/hwdojo

log() { printf '\033[1m==> %s\033[0m\n' "$*"; }
need_root() { [ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }; }

# Port per environment (production keeps the tunnel's existing 4173).
port_of() { case "$1" in prod) echo 4173 ;; staging) echo 4174 ;; esac; }
# Until launch day the placeholder owns :4173, so production runs on this local port (docs/ops/launch.md).
PRELAUNCH_PORT=4175
# The port an environment is configured to run on now (its env file wins over the default).
port_now() { local p; p=$(sed -n 's/^PORT=//p' "$ETC/$1.env" 2>/dev/null | tail -1); echo "${p:-$(port_of "$1")}"; }
# Where the smoke suites reach an environment: production goes through hwdojo.com once launched.
smoke_url_of() {
  case "$1" in
    staging) echo https://staging.hwdojo.com ;;
    prod) local p; p=$(port_now prod); if [ "$p" = "$(port_of prod)" ]; then echo https://hwdojo.com; else echo "http://127.0.0.1:$p"; fi ;;
  esac
}
db_of() { echo "hwdojo_$1"; }

# Random secret, URL-safe.
secret() { head -c 32 /dev/urandom | base64 | tr -d '/+=\n' | head -c 40; }

# ---- Releases (shared by deploy.sh and content-release.sh; ADR 0007, ADR 0009) ----

# One release at a time per environment: a deploy and a content Release never overlap.
release_lock() { exec 9>"$SRV/$1/.release.lock"; flock -w "${2:-1200}" 9 || { echo "another release of $1 is still running" >&2; exit 1; }; }
# Points `current` at a release folder, atomically.
flip() { ln -sfn "$2" "$SRV/$1/current.tmp" && mv -T "$SRV/$1/current.tmp" "$SRV/$1/current"; }
# Waits up to 30 s for the environment's /healthz to report the database.
healthy() {
  local port; port=$(port_now "$1")
  for _ in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:$port/healthz" 2>/dev/null | grep -q '"database":"ok"'; then return 0; fi
    sleep 1
  done
  return 1
}
# Keeps the five newest releases, plus whatever `current` and `previous` point at.
prune_releases() {
  local current keep
  current=$(readlink -f "$SRV/$1/current")
  keep=$(readlink -f "$SRV/$1/previous" 2>/dev/null || true)
  ls -1dt "$SRV/$1/releases"/*/ | sed 's#/$##' | tail -n +6 | while read -r old; do
    [ "$old" = "$current" ] || [ "$old" = "$keep" ] || rm -rf "$old"
  done
}
# The browser reports errors to the same Sentry project as the server.
public_sentry_dsn() { sed -n 's/^SENTRY_DSN=//p' "$ETC/$1.env" | tail -1; }
