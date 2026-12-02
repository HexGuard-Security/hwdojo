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
