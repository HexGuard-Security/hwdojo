# hwdojo on the box: runbook

Everything here is scripted in `ops/` and idempotent. Decisions: ADR 0006, ADR 0007.

## Layout

| What | Where |
| --- | --- |
| Node for hwdojo (not the system Node, which other services use) | `/opt/node-26` |
| Live Postgres 18 cluster (Unix socket only) | `main`, :5432 |
| Dev/test Postgres cluster (tests create and drop databases here) | `dev`, `127.0.0.1:5433` |
| Databases | `hwdojo_staging`, `hwdojo_prod`, each with `_owner` (migrations) and `_app` (read/write only) roles |
| Releases | `/srv/hwdojo/<env>/releases/<time>-<sha>`, `current` → the live one |
| Runtime settings and secrets | `/etc/hwdojo/<env>.env` (root:hwdojo-<env>, 0640) |
| Deploy-time secrets (migration URL, Access service token) | `/etc/hwdojo/<env>.deploy.env` (root:hwdojo-deploy, 0640) |
| Services | `hwdojo-staging` (:4174), `hwdojo-prod` (:4173, installed, stopped until launch) |
| Nightly test-Account cleanup | `hwdojo-staging-cleanup.timer` (03:30 UTC) |
| GitHub Actions runner | `hwdojo-deploy` user, label `hwdojo` |

Staging is `https://staging.hwdojo.com` on the `hwdojo` tunnel, behind Cloudflare Access (allowlisted emails + the `hwdojo-staging-ci` service token). `/healthz` and `/api/webhooks/*` bypass Access. Staging answers `X-Robots-Tag: noindex` and a disallow-all `robots.txt`, and sends all email to the test sink until the sending domain is set up.

## Common tasks

- **Provision or repair the box:** `sudo ops/provision.sh [--secrets <env file with TURNSTILE_SECRET_KEY, TURNSTILE_SITE_KEY, RESEND_API_KEY, MAIL_STAGING_ALLOWLIST>]`. It never overwrites existing settings or touches `/usr/bin/node`, and never restarts other services.
- **Deploy:** merging to `main` runs `.github/workflows/deploy-staging.yml` on the runner, which runs `ops/deploy.sh staging` and then `ops/smoke.sh staging`. By hand: `sudo -u hwdojo-deploy -H bash -lc 'cd <checkout> && ops/deploy.sh staging'`.
- **Roll back staging:** point `current` at the previous release and restart: `sudo -u hwdojo-deploy ln -sfn <release> /srv/hwdojo/staging/current && sudo systemctl restart hwdojo-staging`. Code only: migrations are expand-then-contract.
- **Empty staging's data:** `sudo -u hwdojo-deploy -H ops/reset-staging.sh` (asks for confirmation).
- **Cloudflare (staging hostname, Access, tunnel rule):** `CLOUDFLARE_API_TOKEN=… ALLOW_EMAILS=… python3 ops/cloudflare_staging.py`. It adds only the staging rule to the tunnel and keeps the existing ones.
- **Re-register the runner:** `sudo ops/install-runner.sh "$(gh api -X POST repos/seedon198/hwdojo-v2/actions/runners/registration-token --jq .token)"`.
- **Logs:** `journalctl -u hwdojo-staging -f`.
- **Local tests against the dev cluster:** `TEST_DATABASE_URL='postgres://ubuntu@localhost/postgres?host=/var/run/postgresql&port=5433'`.
