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
| Services | `hwdojo-staging` (:4174), `hwdojo-prod` (127.0.0.1:4175 until launch day, then :4173; see [launch.md](launch.md)) |
| Nightly test-Account cleanup | `hwdojo-staging-cleanup.timer` (03:30 UTC) |
| Daily retention (contact messages > 12 months) | `hwdojo-<env>-retention.timer` (03:45 UTC; skipped until the environment has a release) |
| Pass-expiry reminders | `hwdojo-<env>-reminders.timer` (04:00 UTC = 09:30 IST); pings Healthchecks.io |
| GitHub Actions runner | `hwdojo-deploy` user, label `hwdojo` |
| Backups (pgBackRest + env files, encrypted, to R2) | `hwdojo-backup.timer` (02:30 UTC), `hwdojo-restore-drill.timer` (1st, 05:00 UTC); see [backups.md](backups.md) |

Staging is `https://staging.hwdojo.com` on the `hwdojo` tunnel, behind Cloudflare Access (allowlisted emails + the `hwdojo-staging-ci` service token). `/healthz` and `/api/webhooks/*` bypass Access. Staging answers `X-Robots-Tag: noindex` and a disallow-all `robots.txt`, and sends real email only to `MAIL_STAGING_ALLOWLIST` (with a `[staging]` subject prefix); test-domain mail goes to the sink and everything else is dropped.

## Common tasks

- **Provision or repair the box:** `sudo ops/provision.sh [--secrets <env file with TURNSTILE_SECRET_KEY, TURNSTILE_SITE_KEY, RESEND_API_KEY, MAIL_STAGING_ALLOWLIST, RESEND_WEBHOOK_SECRET_STAGING, RESEND_WEBHOOK_SECRET_PROD, HEALTHCHECKS_PASS_REMINDERS_URL_STAGING, HEALTHCHECKS_PASS_REMINDERS_URL_PROD>]`. It never overwrites existing settings or touches `/usr/bin/node`, and never restarts other services.
- **Deploy:** merging to `main` runs `.github/workflows/deploy-staging.yml` on the runner, which runs `ops/deploy.sh staging` and then `ops/smoke.sh staging`. By hand: `sudo -u hwdojo-deploy -H bash -lc 'cd <checkout> && ops/deploy.sh staging'`.
- **Roll back one release:** `sudo -u hwdojo-deploy -H ops/rollback.sh staging|prod` flips `current` back to `previous` and restarts. Code only: migrations are expand-then-contract. It goes back one step; to go further, release an older tag.
- **Empty staging's data:** `sudo -u hwdojo-deploy -H ops/reset-staging.sh` (asks for confirmation).
- **Cloudflare (staging hostname, Access, tunnel rule):** `CLOUDFLARE_API_TOKEN=… ALLOW_EMAILS=… python3 ops/cloudflare_staging.py`. It adds only the staging rule to the tunnel and keeps the existing ones.
- **Re-register the runner:** `sudo ops/install-runner.sh "$(gh api -X POST repos/seedon198/hwdojo-v2/actions/runners/registration-token --jq .token)"`.
- **Logs:** `journalctl --namespace=hwdojo -u hwdojo-staging -f` (hwdojo has its own journal, kept 30 days; see [monitoring.md](monitoring.md)).
- **Local tests against the dev cluster:** `TEST_DATABASE_URL='postgres://ubuntu@localhost/postgres?host=/var/run/postgresql&port=5433'`.

## Releases

Production changes only when a Release tag is pushed (ADR 0007). Tags are `v<year>.<month>.<day>`, with `.2`, `.3` for more on the same day.

1. **Publish in a PR.** If the Release Publishes something new, record the URLs in the same or a follow-up PR: `node packages/content/src/cli.ts --set production --record-urls`, and commit `content/published-urls.txt`. A Release whose list is out of date is refused.
2. **Merge and wait for staging.** The staging deploy runs the smoke suite and the Web Vitals budget, then `ops/mark-verified.sh` records the commit in `/srv/hwdojo/staging/verified/<sha>`. Only a commit with that marker can be released.
3. **Tag it:** `git tag v2026.12.15 <sha> && git push origin v2026.12.15`. The *Release production* workflow runs `ops/release.sh` on the runner:
   - refuses unless the commit is on `main`, is verified on staging, passes Squawk, and its Published URLs are recorded;
   - `ops/deploy.sh prod`: builds the `production` content set, refuses any build whose manifest says otherwise, and scans the static output for Draft or Fixture pages and the mail sink (`packages/content/src/release-scan-cli.ts`). Then migrates, flips `current` and checks `/healthz`;
   - `ops/smoke.sh prod`: the read-only production smoke (`e2e/smoke-production`): `/healthz`, robots and sitemap, every Published page (200, canonical, indexable, no links to unpublished pages), the sign-in page, the Bench API refusing a Visitor, no mail sink;
   - if the smoke fails, `ops/rollback.sh prod` puts the previous release back, and the workflow fails.
4. **By hand** (the runner is down): `sudo -u hwdojo-deploy -H bash -lc 'cd <checkout at the tag> && ops/release.sh'`.

Before launch day, production runs on `127.0.0.1:4175` and the smoke goes there; after the cutover it goes through `https://hwdojo.com`. A deploy never takes over a port something else holds. Before migrating production, `ops/deploy.sh` marks a named restore point (`release-<sha12>`) once backups are set up ([backups.md](backups.md)).

## Content in Postgres (transition)

ADR 0009 moves authored content into Postgres. As of ticket #142, Paths and Lessons (with their Checkpoints and media) can live there as items with Revisions, but **deploys still build from the content files** until [Content Releases](https://github.com/seedon198/hwdojo-v2/issues/143) switches them. Until then, keep editing content in git.

- **One-time import:** `DATABASE_URL=… node apps/server/src/content/import-cli.ts --set production|staging|test`. Fixtures come along for staging and test only. Items already there are left alone, so it's safe to rerun.
- **Build from Postgres:** `DATABASE_URL=… node apps/server/src/content/build-cli.ts --set …`. It writes the same outputs as `packages/content/src/cli.ts`. A production build is refused if any Draft item's address or title is in it.
- **Media bytes** are stored in Postgres by content hash for now (covered by the database backups). The media library ticket (#153) moves originals to the disk store.

## Email

**Outbound** is Resend, from `hwdojo <no-reply@mail.hwdojo.com>`, with Reply-To `support@hwdojo.com`. Open and click tracking stay off.

DNS records for the sending subdomain, as Resend's domain page lists them:

| Record | Name | Value |
| --- | --- | --- |
| DKIM | `resend._domainkey.mail.hwdojo.com` TXT | `p=…` (from Resend) |
| SPF (Return-Path) | `send.mail.hwdojo.com` TXT | `v=spf1 include:… ~all` (from Resend) |
| Bounce MX | `send.mail.hwdojo.com` MX | `feedback-smtp.….amazonses.com` or Resend's equivalent |
| DMARC | `_dmarc.hwdojo.com` TXT | `v=DMARC1; p=none; rua=mailto:dmarc@hwdojo.com` to start; `p=quarantine` once a few weeks of reports are clean |

- Check DNS: `dig +short TXT resend._domainkey.mail.hwdojo.com`, `dig +short TXT send.mail.hwdojo.com`, `dig +short TXT _dmarc.hwdojo.com`.
- DMARC sits on the organisational domain (`hwdojo.com`) so it also covers anything spoofing the root. With relaxed alignment, `mail.hwdojo.com`'s DKIM aligns with it.

**Inbound** uses Cloudflare Email Routing on `hwdojo.com`. It forwards `support@`, `privacy@`, `security@` (and `dmarc@` for reports) to the owner's verified inbox. No mailbox is hosted on the box.

- Turning Email Routing on means Cloudflare sets the root MX records to `route{1,2,3}.mx.cloudflare.net` and adds its SPF include. Any other root MX has to go first.
- Each destination inbox must be verified once, by the owner, from Cloudflare's email.

**Bounces and complaints:** a Resend webhook for each environment points at `https://<host>/api/webhooks/resend`, with the events `email.bounced` and `email.complained`.

- Its signing secret (`whsec_…`) goes in `RESEND_WEBHOOK_SECRET` in `/etc/hwdojo/<env>.env`. The route exists only when that is set.
- On staging, `/api/webhooks/*` already bypasses Access.
- A hard bounce or complaint marks the Account "email undeliverable", which the admin Account page shows. Only sign-in codes are sent to it until the Learner signs in with a code again.

**Template previews:** in the dev server (`pnpm dev`), open `/dev/emails`. They are also on in test, and never on staging or production. Every template has to be listed in `apps/server/src/email/previews.ts`, and the snapshot tests check each one's subject, text and HTML.

**Contact form:** `/contact` stores each message and forwards it to `support@` with Reply-To set to the sender. Messages are deleted after 12 months by the retention timer. On staging the forward is dropped unless `support@hwdojo.com` is on the allowlist.


## Metrics

All metrics are aggregates kept in each environment's own database. There is no script, no third party and no identifier.

**Page views:** each HTML page the server sends adds one to a daily row in `page_views_daily`. A row records the day, path, referring host, `utm_source`, `CF-IPCountry` and device class (phone, tablet or desktop).
- Not counted: bots, prefetches and prerenders, assets, and 404s.
- Never stored: the IP address and the full user agent.

**Other daily counters** live in `daily_counters`, with no Account id:
- `bench_open`: one per successful Bench load, by Lab;
- `pass_offer_view`: the pricing page, or `bench:<lab>` when the Bench turns away a signed-in Learner without a Pass.

**Where they're read:** `/admin/metrics` (behind Access, a recent sign-in and the Admin role) shows fixed tables for 7, 30 or 90 days, each with a CSV download.
- Every Account-based table leaves out `@test.hwdojo.com` Accounts.
- `/admin/content` shows the deployed Release (`REVISION` in the release directory) and each Path and Lab with Learner counts.

**Edge caching:** Cloudflare must not cache HTML, or views won't reach the server.
- HTML is sent with `Cache-Control: no-cache` and shows `cf-cache-status: DYNAMIC`. `/_astro/*` assets are immutable and may be cached.
- Check with `curl -sI https://hwdojo.com/ | grep -i cf-cache-status`. Don't add a "Cache Everything" rule for HTML.

**Smoke:** staging's smoke run visits `/?utm_source=check-…` and, as a test Admin, finds that view in the campaigns table.

## Pass-expiry reminders

`hwdojo-<env>-reminders.timer` runs `apps/server/src/jobs/pass-reminders.ts` daily at 04:00 UTC.

**What it sends:** for each Account with Pass time, it works out the end date and:
- sends "ends in N days" once the end date is 7 or fewer UTC days away (normally on day 7; a missed day catches up);
- sends "ends today" on the end date.

**Who it skips:** Accounts with Pass reminders off, or with an undeliverable address.

**Once per end date:** `pass_reminders_sent` records each send. Running the job twice sends nothing twice.
- More Pass time means a new end date, which gets its own reminders.
- A send that fails releases its record, so the next run retries.

**Monitoring:** each environment's Healthchecks.io check URL goes in `HEALTHCHECKS_PASS_REMINDERS_URL` in `/etc/hwdojo/<env>.env`.
- The job pings `/start`, then the check URL on success or `/fail` on failure (with a JSON summary).
- Set the check's schedule to daily with a grace of a few hours.
- Without the setting, the job logs that it isn't pinging.

**Run it by hand:** `sudo systemctl start hwdojo-staging-reminders.service`, then `journalctl --namespace=hwdojo -u hwdojo-staging-reminders -n 5`.


## SEO and URLs

**One URL per page:**
- the apex `hwdojo.com`: production sends `www` there with a 301 and keeps the path;
- no trailing slash;
- lowercase `/paths` and `/labs` slugs.

Canonical tags are always absolute on `https://hwdojo.com`.

**Renamed content:** add `- from: /old` / `to: /new` to `content/redirects.yaml`. The server answers with 301s.
- The build refuses a source that still exists, a target that doesn't, duplicates and chains.

**Keeping URLs alive:** `content/published-urls.txt` holds the last Release's Published URLs.
- The production content build fails if one of them disappears without being Retired (a Retired page keeps its URL) or redirected.
- At each production Release, record the new list: `node packages/content/src/cli.ts --set production --record-urls`, then commit it.

**Sitemap and robots:** `/sitemap.xml` lists the fixed public pages plus Published Paths, Lessons and Labs, never Drafts or Retired pages. `lastmod` is the content folder's last git commit, so CI and the deploy check out full history.
- Production's `robots.txt` blocks only `/admin` and `/api/`, and points at the sitemap. Staging's server answers `Disallow: /` instead.
- Search Console: submit `https://hwdojo.com/sitemap.xml` once at launch.

**OG images and structured data:**
- Each Path, Lesson and Lab gets a 1200×630 PNG at `/og/<page URL>.png`, built from `apps/site/src/lib/og.ts`.
- Structured data:
  - `Organization` and `WebSite` on the landing page;
  - `BreadcrumbList` everywhere;
  - `Course` per Path;
  - `LearningResource` for Lessons and Labs.

**Core Web Vitals budget:** after each staging deploy, `ops/web-vitals.sh staging` runs Lighthouse's mobile profile (median of 3) on the public page types. The budget is LCP < 2.5 s, CLS < 0.1, and TBT < 200 ms (the lab stand-in for INP).
- A page over budget fails the deploy run, and a failed run isn't promoted.
- Results go to the run's `web-vitals` artifact.
- By hand against any URL: `node ops/web-vitals.ts <base URL>`.

## Legal pages

**Files:** each of the Terms, Privacy and Refund policies is a set of dated files in `content/legal/<page>/<YYYY-MM-DD>.md`, where the file name is the effective date. The newest file is in effect at `/legal/<page>`, and every version stays readable at `/legal/<page>/<date>` (noindex).
- `/accessibility` comes from `content/legal/accessibility.md`.
- `/.well-known/security.txt` is in `apps/site/public`. Renew its `Expires` date before it passes.
- `content/legal/seller.yaml` names the seller once. The texts use `{{seller.<field>}}`. The production build warns while any `[placeholder]` remains, and those must be gone before the launch Release.

**Terms version:** a new Account records the effective date of the newest Terms file in its build.

**A material change:**
1. Add the new dated version, with an effective date at least 30 days away, and release it.
2. Dry run, which counts the recipients: `node apps/server/src/legal/send-notice.ts --page terms --effective <date> --summary "<what changes>"`, run with the environment's settings, like `ops/make-admin.sh`.
3. Send: the same command with `--send`. It emails every Account except undeliverable addresses, and refuses less than 30 days of notice.
