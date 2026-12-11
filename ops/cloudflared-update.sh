#!/usr/bin/env bash
# Daily (cloudflared-update.timer): upgrades cloudflared from Cloudflare's apt repository
# (/etc/apt/sources.list.d/cloudflared.list, set up by ops/provision.sh), and restarts the hwdojo
# tunnel only when the version changed. Touches no other package.
set -euo pipefail
before=$(dpkg-query -W -f='${Version}' cloudflared)
apt-get update -qq -o Dir::Etc::sourcelist=sources.list.d/cloudflared.list -o Dir::Etc::sourceparts=- -o APT::Get::List-Cleanup=0
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq --only-upgrade cloudflared
after=$(dpkg-query -W -f='${Version}' cloudflared)
if [ "$before" != "$after" ]; then
  echo "cloudflared $before -> $after: restarting the tunnel"
  systemctl restart cloudflared-hwdojo
else
  echo "cloudflared $after is current"
fi
