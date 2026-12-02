#!/usr/bin/env bash
# Rolls an environment back to the release before the current one (ADR 0007): code only,
# never the schema (migrations are expand-then-contract, so the older code still works).
#   ops/rollback.sh staging|prod      (as hwdojo-deploy; ops/release.sh runs it when production smoke fails)
source "$(dirname "$0")/lib.sh"
env=${1:?usage: ops/rollback.sh staging|prod}
case "$env" in staging | prod) ;; *) echo "unknown env $env" >&2; exit 2 ;; esac
[ "$(id -un)" = "$DEPLOY_USER" ] || { echo "run as $DEPLOY_USER" >&2; exit 1; }

current=$(readlink -f "$SRV/$env/current" 2>/dev/null || true)
target=$(readlink -f "$SRV/$env/previous" 2>/dev/null || true)
if [ -z "$target" ] || [ ! -d "$target" ] || [ "$target" = "$current" ]; then
  echo "no previous release to roll back to: $env stays on $current" >&2
  exit 1
fi

log "Rolling $env back to $(basename "$target") (from $(basename "$current"))"
ln -sfn "$target" "$SRV/$env/current.tmp" && mv -T "$SRV/$env/current.tmp" "$SRV/$env/current"
# One step back only: a second rollback must be a deliberate deploy of an older tag.
rm -f "$SRV/$env/previous"
sudo /usr/bin/systemctl restart "hwdojo-$env.service"

port=$(port_now "$env")
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$port/healthz" 2>/dev/null | grep -q '"database":"ok"'; then
    log "Rolled back: $env runs $(cat "$target/REVISION")"
    exit 0
  fi
  sleep 1
done
echo "rolled back, but $env is not healthy" >&2
exit 1
