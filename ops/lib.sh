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
db_of() { echo "hwdojo_$1"; }

# Random secret, URL-safe.
secret() { head -c 32 /dev/urandom | base64 | tr -d '/+=\n' | head -c 40; }
