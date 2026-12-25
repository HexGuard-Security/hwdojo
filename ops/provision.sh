#!/usr/bin/env bash
# Provisions this box for hwdojo (staging and production). Idempotent.
#   sudo ops/provision.sh [--secrets <file>]
# --secrets: an env file with TURNSTILE_SECRET_KEY, TURNSTILE_SITE_KEY and RESEND_API_KEY,
# used to fill those settings where they are still empty. Nothing is ever overwritten.
# Leaves everything else on the box alone: system Node (/usr/bin/node) is not touched;
# hwdojo uses its own Node in /opt/node-26.
source "$(dirname "$0")/lib.sh"
need_root
umask 022
# Never prompt, and never let needrestart restart other services on this shared box.
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l NEEDRESTART_SUSPEND=1
HERE=$(cd "$(dirname "$0")" && pwd)
SECRETS=""
[ "${1:-}" = "--secrets" ] && SECRETS="${2:?--secrets needs a file}"

# Sets KEY=value in an env file only if KEY is missing or empty.
fill() {
  local file=$1 key=$2 value=$3
  [ -n "$value" ] || return 0
  if grep -q "^$key=." "$file"; then return 0; fi
  if grep -q "^$key=" "$file"; then sed -i "s|^$key=.*|$key=$value|" "$file"; else echo "$key=$value" >>"$file"; fi
}

# ---- Node 26, private to hwdojo ----
if [ "$("$NODE_DIR/bin/node" -v 2>/dev/null)" != "v$NODE_VERSION" ]; then
  log "Installing Node $NODE_VERSION in $NODE_DIR"
  tmp=$(mktemp -d)
  base="https://nodejs.org/dist/v$NODE_VERSION"
  file="node-v$NODE_VERSION-linux-x64.tar.xz"
  curl -fsSL "$base/$file" -o "$tmp/$file"
  curl -fsSL "$base/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  (cd "$tmp" && grep " $file\$" SHASUMS256.txt | sha256sum -c -)
  rm -rf "$NODE_DIR.new" && mkdir -p "$NODE_DIR.new"
  tar -xJf "$tmp/$file" -C "$NODE_DIR.new" --strip-components=1
  rm -rf "$NODE_DIR" && mv "$NODE_DIR.new" "$NODE_DIR"
  rm -rf "$tmp"
fi
chmod -R go+rX "$NODE_DIR"
PNPM_VERSION=$(sed -n 's/.*"packageManager": "pnpm@\([^"]*\)".*/\1/p' "$HERE/../package.json")
if [ "$("$NODE_DIR/bin/pnpm" -v 2>/dev/null)" != "$PNPM_VERSION" ]; then
  log "Installing pnpm $PNPM_VERSION"
  "$NODE_DIR/bin/npm" install -g --prefix "$NODE_DIR" "pnpm@$PNPM_VERSION" >/dev/null
fi

# ---- PostgreSQL 18 (PGDG) ----
if ! dpkg -s "postgresql-$PG_VERSION" >/dev/null 2>&1; then
  log "Installing PostgreSQL $PG_VERSION from PGDG"
  apt-get install -y -qq postgresql-common >/dev/null
  /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y >/dev/null
  apt-get install -y -qq "postgresql-$PG_VERSION" >/dev/null
fi

# Live cluster ("main", :5432): Unix socket only.
if ! grep -qE "^listen_addresses = ''" "/etc/postgresql/$PG_VERSION/main/postgresql.conf"; then
  log "Live cluster: Unix socket only"
  pg_conftool "$PG_VERSION" main set listen_addresses ''
  systemctl restart "postgresql@$PG_VERSION-main"
fi

# Dev/test cluster (:5433): separate, so tests that create and drop databases never touch the live one.
if ! pg_lsclusters -h | awk '{print $2}' | grep -qx dev; then
  log "Creating the dev/test cluster on :5433"
  pg_createcluster "$PG_VERSION" dev --port 5433 >/dev/null
  pg_conftool "$PG_VERSION" dev set listen_addresses 'localhost'
  systemctl enable --now "postgresql@$PG_VERSION-dev" >/dev/null
fi
# The box's login user may create test databases on the dev cluster.
sudo -u postgres psql -p 5433 -qtAc "select 1 from pg_roles where rolname='ubuntu'" | grep -q 1 ||
  sudo -u postgres psql -p 5433 -qc "create role ubuntu login superuser"

# ---- System users and directories ----
for env in "${ENVS[@]}"; do
  id "hwdojo-$env" >/dev/null 2>&1 || useradd --system --home-dir "$SRV/$env" --shell /usr/sbin/nologin "hwdojo-$env"
done
id "$DEPLOY_USER" >/dev/null 2>&1 || useradd --create-home --shell /bin/bash "$DEPLOY_USER"
# The deploy user hands each release to the environment's group.
for env in "${ENVS[@]}"; do
  id -nG "$DEPLOY_USER" | tr ' ' '\n' | grep -qx "hwdojo-$env" || usermod -aG "hwdojo-$env" "$DEPLOY_USER"
done
install -d -o root -g root -m 0755 "$SRV"
for env in "${ENVS[@]}"; do
  install -d -o "$DEPLOY_USER" -g "hwdojo-$env" -m 0750 "$SRV/$env" "$SRV/$env/releases"
  # Media library originals (#153): the server adds uploads, the deploy user moves and builds from
  # them; both are in the environment's group, which new files and folders keep (setgid).
  install -d -o "hwdojo-$env" -g "hwdojo-$env" -m 2770 "$SRV/$env/media"
done
install -d -o root -g root -m 0755 "$ETC"

# ---- Databases and roles ----
psql_main() { sudo -u postgres psql -p 5432 -v ON_ERROR_STOP=1 -qtA "$@"; }
for env in "${ENVS[@]}"; do
  db=$(db_of "$env")
  owner="${db}_owner"
  app="${db}_app"
  envfile="$ETC/$env.env"
  deployfile="$ETC/$env.deploy.env"
  # Passwords live only in the env files (created once, never overwritten).
  if [ ! -f "$deployfile" ]; then
    owner_pw=$(secret)
    app_pw=$(secret)
    umask 027
    cat >"$deployfile" <<ENV
# Deploy-time secrets for $env (read by $DEPLOY_USER). Created by ops/provision.sh.
MIGRATION_DATABASE_URL=postgres://$owner:$owner_pw@localhost/$db?host=/var/run/postgresql
APP_DATABASE_PASSWORD=$app_pw
ENV
    chown root:"$DEPLOY_USER" "$deployfile"
    chmod 0640 "$deployfile"
  fi
  owner_pw=$(sed -n 's#^MIGRATION_DATABASE_URL=postgres://[^:]*:\([^@]*\)@.*#\1#p' "$deployfile")
  app_pw=$(sed -n 's/^APP_DATABASE_PASSWORD=//p' "$deployfile")
  for role in "$owner:$owner_pw" "$app:$app_pw"; do
    name=${role%%:*}
    pw=${role#*:}
    if psql_main -c "select 1 from pg_roles where rolname='$name'" | grep -q 1; then
      psql_main -c "alter role $name with login password '$pw'"
    else
      psql_main -c "create role $name with login password '$pw'"
    fi
  done
  psql_main -c "select 1 from pg_database where datname='$db'" | grep -q 1 || psql_main -c "create database $db owner $owner"
  psql_main -d "$db" <<SQL
revoke all on database $db from public;
grant connect on database $db to $app;
grant usage on schema public to $app;
alter default privileges for role $owner in schema public grant select, insert, update, delete on tables to $app;
alter default privileges for role $owner in schema public grant usage, select on sequences to $app;
grant select, insert, update, delete on all tables in schema public to $app;
grant usage, select on all sequences in schema public to $app;
SQL
done

# Password (scram) auth over the socket for the hwdojo roles, ahead of Ubuntu's default peer rule.
HBA="/etc/postgresql/$PG_VERSION/main/pg_hba.conf"
if ! grep -q '^# hwdojo$' "$HBA"; then
  log "pg_hba: scram for hwdojo roles"
  lines="# hwdojo\n"
  for env in "${ENVS[@]}"; do
    db=$(db_of "$env")
    lines+="local   $db   ${db}_owner,${db}_app   scram-sha-256\n"
  done
  sed -i "0,/^local[[:space:]]\+all[[:space:]]\+all/s//${lines//\//\\/}&/" "$HBA"
  systemctl reload "postgresql@$PG_VERSION-main"
fi

# ---- Environment files (runtime) ----
for env in "${ENVS[@]}"; do
  envfile="$ETC/$env.env"
  db=$(db_of "$env")
  if [ ! -f "$envfile" ]; then
    app_pw=$(sed -n 's/^APP_DATABASE_PASSWORD=//p' "$ETC/$env.deploy.env")
    host=$([ "$env" = prod ] && echo hwdojo.com || echo staging.hwdojo.com)
    appenv=$([ "$env" = prod ] && echo production || echo staging)
    umask 027
    cat >"$envfile" <<ENV
# Runtime settings for hwdojo $env. Created by ops/provision.sh; edit by hand to add secrets.
APP_ENV=$appenv
PORT=$(port_of "$env")
HOST=127.0.0.1
BASE_URL=https://$host
DATABASE_URL=postgres://${db}_app:$app_pw@localhost/$db?host=/var/run/postgresql
AUTH_SECRET=$(secret)
TERMS_VERSION=2026-12-01
# Filled in from the owner's secrets store by ops/provision.sh when present:
TURNSTILE_SECRET=
RESEND_API_KEY=
MAIL_TRANSPORT=$([ "$env" = prod ] && echo resend || echo sink)
MAIL_STAGING_ALLOWLIST=
ENV
    [ "$env" = staging ] && echo "TEST_SINK_TOKEN=$(secret)" >>"$envfile"
    chown root:"hwdojo-$env" "$envfile"
    chmod 0640 "$envfile"
  fi
done

# ---- Production before launch: the placeholder owns :4173, so production runs on a local port ----
# The launch-day cutover (docs/ops/launch.md) moves it to :4173 and creates $ETC/prod.launched.
if [ ! -f "$ETC/prod.launched" ] && ! grep -qx "PORT=$PRELAUNCH_PORT" "$ETC/prod.env"; then
  log "Production: local port $PRELAUNCH_PORT until launch"
  sed -i "s/^PORT=.*/PORT=$PRELAUNCH_PORT/" "$ETC/prod.env"
fi

# ---- Per-environment Flag key (ADR 0003): created once, never overwritten (rotation is a deliberate act) ----
for env in "${ENVS[@]}"; do
  grep -q '^FLAG_KEY=.' "$ETC/$env.env" || fill "$ETC/$env.env" FLAG_KEY "$(secret)$(secret)"
done

# ---- Secrets from the owner's store (fill empty values only) ----
if [ -n "$SECRETS" ]; then
  log "Filling empty settings from $SECRETS"
  get() { sed -n "s/^\(export \)\?$1=//p" "$SECRETS" | tr -d '"' | tail -1; }
  for env in "${ENVS[@]}"; do
    fill "$ETC/$env.env" TURNSTILE_SECRET "$(get TURNSTILE_SECRET_KEY)"
    fill "$ETC/$env.env" RESEND_API_KEY "$(get RESEND_API_KEY)"
    fill "$ETC/$env.deploy.env" PUBLIC_TURNSTILE_SITE_KEY "$(get TURNSTILE_SITE_KEY)"
    fill "$ETC/$env.env" MAIL_STAGING_ALLOWLIST "$(get MAIL_STAGING_ALLOWLIST)"
    fill "$ETC/$env.env" RESEND_WEBHOOK_SECRET "$(get "RESEND_WEBHOOK_SECRET_$(echo "$env" | tr a-z A-Z)")"
    # Reads answers to Support replies (full access; docs/ops/runbook.md). Without it they go to support@ only.
    fill "$ETC/$env.env" RESEND_RECEIVING_API_KEY "$(get "RESEND_RECEIVING_API_KEY_$(echo "$env" | tr a-z A-Z)")"
    # Campaigns (#170): the second Resend account, one key for both environments, a webhook each.
    fill "$ETC/$env.env" MARKETING_RESEND_API_KEY "$(get MARKETING_RESEND_API_KEY)"
    fill "$ETC/$env.env" MARKETING_RESEND_WEBHOOK_SECRET "$(get "MARKETING_RESEND_WEBHOOK_SECRET_$(echo "$env" | tr a-z A-Z)")"
    fill "$ETC/$env.env" HEALTHCHECKS_PASS_REMINDERS_URL "$(get "HEALTHCHECKS_PASS_REMINDERS_URL_$(echo "$env" | tr a-z A-Z)")"
    # One Sentry project for both environments, told apart by their environment tag.
    fill "$ETC/$env.env" SENTRY_DSN "$(get SENTRY_DSN)"
  done
  [ -f "$ETC/monitoring.env" ] || install -m 0600 /dev/null "$ETC/monitoring.env"
  fill "$ETC/monitoring.env" HC_REBOOT_URL "$(get HC_REBOOT_URL)"
fi

# ---- Monitoring (#56) ----
# hwdojo's logs go to their own journal namespace, kept 30 days (the rest of the box is untouched).
install -m 0644 "$HERE/systemd/journald@hwdojo.conf" /etc/systemd/journald@hwdojo.conf
# Security updates install themselves; a reboot they need is reported, never done automatically.
dpkg -s unattended-upgrades >/dev/null 2>&1 || apt-get install -y -qq unattended-upgrades >/dev/null
install -d -m 0755 /usr/local/lib/hwdojo
install -m 0644 "$HERE/lib.sh" /usr/local/lib/hwdojo/lib.sh
install -m 0755 "$HERE/reboot-check.sh" /usr/local/lib/hwdojo/reboot-check.sh
install -m 0644 "$HERE/systemd/hwdojo-reboot-check.service" "$HERE/systemd/hwdojo-reboot-check.timer" /etc/systemd/system/

# ---- Cloudflare Tunnel ----
# cloudflared from Cloudflare's signed apt repository, upgraded daily by cloudflared-update.timer
# (which restarts the tunnel only when the version changes). The connector runs sandboxed as a
# throwaway user; its token (/etc/cloudflared-hwdojo/token, root-only) is put there by hand.
if [ ! -f /etc/apt/sources.list.d/cloudflared.list ]; then
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
  echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' >/etc/apt/sources.list.d/cloudflared.list
  apt-get update -qq
fi
dpkg -s cloudflared >/dev/null 2>&1 || apt-get install -y -qq cloudflared >/dev/null
install -m 0755 "$HERE/cloudflared-update.sh" /usr/local/lib/hwdojo/cloudflared-update.sh
install -m 0644 "$HERE/systemd/cloudflared-hwdojo.service" "$HERE/systemd/cloudflared-update.service" "$HERE/systemd/cloudflared-update.timer" /etc/systemd/system/

# ---- systemd units ----
for env in "${ENVS[@]}"; do
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo.service.in" >"/etc/systemd/system/hwdojo-$env.service"
done
sed "s/@ENV@/staging/g" "$HERE/systemd/hwdojo-cleanup.service.in" >/etc/systemd/system/hwdojo-staging-cleanup.service
sed "s/@ENV@/staging/g" "$HERE/systemd/hwdojo-cleanup.timer.in" >/etc/systemd/system/hwdojo-staging-cleanup.timer
for env in "${ENVS[@]}"; do
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo-retention.service.in" >"/etc/systemd/system/hwdojo-$env-retention.service"
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo-retention.timer.in" >"/etc/systemd/system/hwdojo-$env-retention.timer"
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo-reminders.service.in" >"/etc/systemd/system/hwdojo-$env-reminders.service"
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo-reminders.timer.in" >"/etc/systemd/system/hwdojo-$env-reminders.timer"
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo-forum-digest.service.in" >"/etc/systemd/system/hwdojo-$env-forum-digest.service"
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo-forum-digest.timer.in" >"/etc/systemd/system/hwdojo-$env-forum-digest.timer"
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo-link-check.service.in" >"/etc/systemd/system/hwdojo-$env-link-check.service"
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo-link-check.timer.in" >"/etc/systemd/system/hwdojo-$env-link-check.timer"
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo-search-console.service.in" >"/etc/systemd/system/hwdojo-$env-search-console.service"
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo-search-console.timer.in" >"/etc/systemd/system/hwdojo-$env-search-console.timer"
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo-content-release.service.in" >"/etc/systemd/system/hwdojo-$env-content-release.service"
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo-content-release.timer.in" >"/etc/systemd/system/hwdojo-$env-content-release.timer"
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo-campaigns.service.in" >"/etc/systemd/system/hwdojo-$env-campaigns.service"
  sed "s/@ENV@/$env/g" "$HERE/systemd/hwdojo-campaigns.timer.in" >"/etc/systemd/system/hwdojo-$env-campaigns.timer"
done
systemctl daemon-reload
systemctl enable hwdojo-staging.service >/dev/null  # started by the first deploy
systemctl enable --now hwdojo-staging-cleanup.timer >/dev/null
# Retention runs in every environment (a no-op until that environment has a release).
for env in "${ENVS[@]}"; do systemctl enable --now "hwdojo-$env-retention.timer" "hwdojo-$env-reminders.timer" "hwdojo-$env-forum-digest.timer" "hwdojo-$env-link-check.timer" "hwdojo-$env-search-console.timer" "hwdojo-$env-content-release.timer" "hwdojo-$env-campaigns.timer" >/dev/null; done
systemctl enable --now hwdojo-reboot-check.timer >/dev/null
# The tunnel unit may have changed: restart it only if it is running (a fresh box starts it once the token is in place).
systemctl enable --now cloudflared-update.timer >/dev/null
if [ -f /etc/cloudflared-hwdojo/token ]; then systemctl enable cloudflared-hwdojo.service >/dev/null; systemctl try-restart cloudflared-hwdojo.service; fi

# Browser dependencies for the smoke suite (run by the deploy user).
if [ ! -f /var/lib/hwdojo-playwright-deps ]; then
  log "Installing browser dependencies for the smoke suite"
  (cd "$HERE/.." && PATH="$NODE_DIR/bin:$PATH" "$NODE_DIR/bin/npx" --yes playwright@$(sed -n 's/.*"@playwright\/test": "\([^"]*\)".*/\1/p' package.json) install-deps chromium >/dev/null)
  touch /var/lib/hwdojo-playwright-deps
fi
# Production is started by its first Release, on the local port above until launch day.

# The deploy user may restart only the hwdojo units.
cat >/etc/sudoers.d/hwdojo-deploy <<SUDO
$DEPLOY_USER ALL=(root) NOPASSWD: /usr/bin/systemctl restart hwdojo-staging.service, /usr/bin/systemctl restart hwdojo-prod.service, /usr/bin/systemctl is-active hwdojo-staging.service, /usr/bin/systemctl is-active hwdojo-prod.service
SUDO
chmod 0440 /etc/sudoers.d/hwdojo-deploy
visudo -cq -f /etc/sudoers.d/hwdojo-deploy

# A running runner only picks up new group memberships after a restart.
for unit in $(systemctl list-units --type=service --no-legend 'actions.runner.*' | awk '{print $1}'); do systemctl restart "$unit"; done

log "Provisioned. Next: ops/install-runner.sh, then a deploy."
