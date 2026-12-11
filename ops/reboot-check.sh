#!/usr/bin/env bash
# Daily: unattended-upgrades installs security updates but never reboots this shared box. When an
# update needs a reboot, this fails the Healthchecks.io check (HC_REBOOT_URL in
# /etc/hwdojo/monitoring.env) with the packages that asked for it, so the owner can pick a time.
here=$(dirname "$(readlink -f "$0")")
source "$here/lib.sh"
# No monitoring.env yet means "not set up", not a failure (sed's error would end the script under pipefail).
HC_REBOOT_URL=$( { sed -n 's/^HC_REBOOT_URL=//p' "$ETC/monitoring.env" 2>/dev/null || true; } | tail -1)
[ -n "$HC_REBOOT_URL" ] || { echo "HC_REBOOT_URL not set: nothing to report to"; exit 0; }
if [ -f /var/run/reboot-required ]; then
  pkgs=$(tr '\n' ' ' </var/run/reboot-required.pkgs 2>/dev/null || true)
  curl -fsS -m 10 --retry 3 -o /dev/null --data-raw "reboot required since $(date -u -r /var/run/reboot-required +%F): ${pkgs:-unknown packages}" "$HC_REBOOT_URL/fail"
  echo "reboot required: ${pkgs:-unknown packages}"
else
  curl -fsS -m 10 --retry 3 -o /dev/null --data-raw "no reboot pending" "$HC_REBOOT_URL"
fi
