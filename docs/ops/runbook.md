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
| hw101.me (ADR 0009, 0010) | Served by `hwdojo-prod` too, routed by host, with its own sign-in on the same Accounts; see [hw101.md](hw101.md) |
| Nightly test-Account cleanup | `hwdojo-staging-cleanup.timer` (03:30 UTC) |
| Daily retention (contact messages > 12 months) | `hwdojo-<env>-retention.timer` (03:45 UTC; skipped until the environment has a release) |
| Pass-expiry reminders | `hwdojo-<env>-reminders.timer` (04:00 UTC = 09:30 IST); pings Healthchecks.io |
| GitHub Actions runner (deploys) | `hwdojo-deploy` user, label `hwdojo` |
| Backups (pgBackRest + env files, encrypted, to R2) | `hwdojo-backup.timer` (02:30 UTC), `hwdojo-restore-drill.timer` (1st, 05:00 UTC); see [backups.md](backups.md) |

**The admin has no Cloudflare Access in front (removed 2026-12-06):** `/admin` and `/api/admin` answer 404 to anyone without a role, so outsiders can't tell it exists. Admins should turn on two-step sign-in.

**Staging was retired on 2026-12-06** (its services are stopped and disabled; its data and Cloudflare rules are kept for now). It was `https://staging.hwdojo.com` on the `hwdojo` tunnel, behind Cloudflare Access (allowlisted emails + the `hwdojo-staging-ci` service token). `/healthz` and `/api/webhooks/*` bypass Access. Staging answers `X-Robots-Tag: noindex` and a disallow-all `robots.txt`, and sends real email only to `MAIL_STAGING_ALLOWLIST` (with a `[staging]` subject prefix); test-domain mail goes to the sink and everything else is dropped.

## Common tasks

- **Provision or repair the box:** `sudo ops/provision.sh [--secrets <env file with TURNSTILE_SECRET_KEY, TURNSTILE_SITE_KEY, RESEND_API_KEY, MAIL_STAGING_ALLOWLIST, RESEND_WEBHOOK_SECRET_STAGING, RESEND_WEBHOOK_SECRET_PROD, MARKETING_RESEND_API_KEY, MARKETING_RESEND_WEBHOOK_SECRET_STAGING, MARKETING_RESEND_WEBHOOK_SECRET_PROD, HEALTHCHECKS_PASS_REMINDERS_URL_STAGING, HEALTHCHECKS_PASS_REMINDERS_URL_PROD>]`. It never overwrites existing settings or touches `/usr/bin/node`, and never restarts other services.
- **Deploy:** merging to `main` deploys production (see Releases below). By hand: `sudo -u hwdojo-deploy -H bash -lc 'cd <checkout> && ops/release.sh'`.
- **Roll back one release:** `sudo -u hwdojo-deploy -H ops/rollback.sh staging|prod` flips `current` back to `previous` and restarts. Code only: migrations are expand-then-contract. It goes back one step; to go further, release an older tag.
- **Empty staging's data:** `sudo -u hwdojo-deploy -H ops/reset-staging.sh` (asks for confirmation).
- **Cloudflare (staging hostname, Access, tunnel rule):** `CLOUDFLARE_API_TOKEN=… ALLOW_EMAILS=… python3 ops/cloudflare_staging.py`. It adds only the staging rule to the tunnel and keeps the existing ones.
- **CI** (`.github/workflows/ci.yml`) runs on GitHub's hosted runners, never on the box: the repository is public, so pull request code must not run here. Only pull requests from this repository run (a fork can't read the private Labs). The box's only runner is the deploy runner, which takes nothing but pushes to `main`.
  - **Labs:** CI and deploy fetch the private `content/labs` submodule at its pinned commit with the `LABS_DEPLOY_KEY` Actions secret (a read-only deploy key on HexGuard-Security/hwdojo-labs; deploy keys must be allowed in the org settings) or else `LABS_TOKEN` (a fine-grained token with Contents: read on hwdojo-labs only).
  - **Repository settings that keep the box safe:** Actions → "Require approval for all external contributors", and branch protection on `main`.
- **Re-register the runner:** `sudo ops/install-runner.sh "$(gh api -X POST repos/HexGuard-Security/hwdojo/actions/runners/registration-token --jq .token)"`.
- **Logs:** `journalctl --namespace=hwdojo -u hwdojo-staging -f` (hwdojo has its own journal, kept 30 days; see [monitoring.md](monitoring.md)).
- **Local tests against the dev cluster:** `TEST_DATABASE_URL='postgres://ubuntu@localhost/postgres?host=/var/run/postgresql&port=5433'`.

## Releases

Since 2026-12-06 there is no staging: **every merge to `main` deploys to production** (`.github/workflows/deploy.yml` runs `ops/release.sh` on the runner). Run the full local suite before merging (CI runs everything but the browser suite).

1. **Publish in a PR.** If the Release Publishes something new from the content files, record the URLs in the same PR: `node packages/content/src/cli.ts --set production --record-urls`, and commit `content/published-urls.txt`. A deploy whose list is out of date is refused.
2. **Merge.** `ops/release.sh`:
   - refuses unless the commit is on `main`, passes Squawk, and its Published URLs are recorded;
   - `ops/deploy.sh prod`: builds the `production` content set from Postgres, refuses any build whose manifest says otherwise, and scans the static output for pages the content holds but this build didn't publish (Drafts, Fixtures) and the mail sink (`packages/content/src/release-scan-cli.ts`). Then migrates, flips `current` and checks `/healthz`;
   - `ops/smoke.sh prod`: the read-only production smoke (`e2e/smoke-production`): `/healthz`, robots and sitemap, every Published page (200, canonical, indexable, no links to unpublished pages), the sign-in page, the Bench API refusing a Visitor, no mail sink;
   - if the smoke fails, `ops/rollback.sh prod` puts the previous release back, and the workflow fails.
3. **By hand** (the runner is down): `sudo -u hwdojo-deploy -H bash -lc 'cd <checkout of main> && ops/release.sh'`.

The old tags (`v2026.12.02` … `v2026.12.06.2`) stay as markers of the first releases; new ones aren't needed.

Before launch day, production runs on `127.0.0.1:4175` and the smoke goes there; after the cutover it goes through `https://hwdojo.com`. A deploy never takes over a port something else holds. Before migrating production, `ops/deploy.sh` marks a named restore point (`release-<sha12>`) once backups are set up ([backups.md](backups.md)).

## Content in Postgres and content Releases

ADR 0009: Paths and Lessons (with their Checkpoints and media) live in Postgres as items with Revisions. Every deploy, and every content Release, builds the site from Postgres.

**Deploys** (`ops/deploy.sh`) now run in this order:
1. Migrate.
2. Import new items from `content/` (and sync Fixtures from their files).
3. Build content from Postgres, then the site.
4. Check, switch, check health.
5. Record the code Release.

Edits to existing items in git are **not** taken. The import lists them as a warning in the deploy log, because content is edited in the admin now. Labs' text, redirects and pricing still come from the files until their tickets move them.

**Drafts in builds:** a Draft is built only if it's a Fixture, and only on staging or in tests. Fixtures exist to exercise Draft handling there. Real Drafts are never built anywhere and are seen in the admin's preview, so an unfinished Draft can never break a Release.

**The Content list** (`/admin/content`):
- **Who can do what:** Editors and Admins start Drafts (New…), delete their own never-published Drafts, and Publish. Admins can delete any never-published Draft, and Retire or Restore with a reason. Reviewers only read.
- **Publish runs a dry-run production build first,** with the item's new words and any Draft Lessons chosen with a Path. It refuses what would break the build (missing alt text, links to unpublished pages, a Lesson in no Module, invalid fields, server-only material) and warns about search titles and descriptions.

**The editor** (`/admin/content/edit?id=…`):
- **Where words go:** every change autosaves into the item's working Revision. The live page changes only when someone Publishes, and editing pauses while the item is in a Release that hasn't gone live.
- **Round trip:** a test opens every Lesson and Path page in the editor and saves it without edits. Any byte change fails CI. Anything the editor can't represent (an unknown directive, a figure with `#id` or `.class`) shows as a read-only raw block and is saved exactly as written.
- **Images:** until the Media library arrives, images are uploaded as PNG, JPEG or WebP up to 2 MB and stored in `content_media`. The admin serves them only to staff, at `/api/admin/content/images/<sha256>`.

**Exact preview** (`/admin/content/preview?id=…`):
- **How it renders:** the site build also writes a small server bundle, `apps/site/dist-server` (Astro's Node adapter in middleware mode), next to the static `dist`. It is never served as files.
- **What it shows:** the admin API checks the viewer is staff, builds the item with its working Revision exactly as Publish would, and renders it with the site's own Lesson and Path components. Builds are cached until any content changes.
- **Headers:** responses are `no-store` and `noindex`, and only the admin may frame them.
- **If the bundle is missing,** for example in a build made without it, preview answers 503 `PREVIEW_UNAVAILABLE`. The rest of the site is unaffected.

**Checkpoints in the editor:**
- **How a Checkpoint is saved:** a Lesson's Checkpoint is edited below its text and saved with the working Revision, in the same YAML the files use. The build checks it at Publish, and right answers and explanations stay server-only, as before.
- **Question ids:** they stay the same while a question's words change. A question whose kind changes gets a new id.
- **Saved answers:** after a Publish, a Learner's saved answers are shown only where they still fit a question. Completed Lessons stay complete.

**Soft locks** (`content_locks`):
- **One writer at a time:** whoever opens an item in the editor holds it. Others get a read-only view that says who's editing.
- **Check-ins and lapses:** the editor checks in every 30 seconds. A lock nobody has checked in on for 2 minutes (a closed tab) lapses, and the next writer simply gets it.
- **Take over:** opens when the holder hasn't saved for 5 minutes. Their last save stays as the working Revision, and their next save is refused with `LOCKED`.
- **Leaving the editor** lets go at once.
- **Clearing a stuck lock** is safe: `delete from content_locks where item_id = …`.

**History** (`/admin/content/history?id=…`):
- **What's kept:** every Published Revision, forever.
- **Restore** copies an old version into a new working Revision. Unpublished changes it replaces become a Discarded draft (`status = 'discarded'`, `discarded_at`), which the daily retention job deletes after 90 days. A discarded draft a Release still refers to is kept.
- **Authors:** a deleted author shows as "Deleted Account".

**Search & sharing fields:**
- **Paths and Lessons:** `searchTitle`, `searchDescription` and `hideFromSearch` are optional fields of the Revision (frontmatter in the content files). Left out, a page uses its defaults: "<title> · hwdojo" for a Path, "<title> · <Path> · hwdojo" for a Lesson, and the summary.
- **Hide from search engines** adds `noindex` and leaves the page out of the sitemap. The page itself stays open to everyone.
- **Site pages** (landing, `/paths`, `/labs`, Pricing): the `site_pages` table, edited in Search & links. Saving joins the pending content Release. If that Release fails, the saved values stay and go out with the next one.
- **Publish warnings** use what the page will actually show: a search title over 60 characters, a description over 160 or under 50, and a search title another page already has.

**Redirects** (`redirects`, Search & links):
- **Source of truth:** Postgres. The deploy's import copies any new `content/redirects.yaml` entries once (kind `imported`); builds read the table, and the server answers them with 301s after the next Release.
- **Rules:** a redirect points straight at a live page on this site (a chain collapses onto its final address), never to itself, never outside. Admins add them with a reason and can remove only those whose old address was never live.
- **Live addresses** (`published_urls`): every content address a Release has put live. A production build refuses one that is neither live nor redirected.
- **Changing an address** (editor, "Change address…"): a Draft that was never Published just moves. Otherwise the old address (and, for a Path, each Lesson's) redirects to the new one, earlier redirects follow, `lesson:`/`path:` links in every Revision and the Path's Module list are rewritten, and a content Release is requested. Fixtures get no redirects.
- **Progress moves** (`content_moves`) when that Release goes live: Learners' Progress and Checkpoint answers move to the new address, merged with anything already there. If the Release fails, the move waits for the next one.

**The search report** (#160):
- **What it shows:** in Search & links, Search Console's top queries and pages (clicks, impressions, CTR and impression-weighted position) for the last 7, 28 or 90 days. You can also check a page's index status: "Show last check" costs nothing, and "Ask Google now" uses up to 1,900 checks a day, under Google's 2,000.
- **The import:** `hwdojo-<env>-search-console.timer` runs daily at 06:10 UTC as the environment's user and stores `search_analytics` rows.
  - **First run:** it backfills 90 days.
  - **Later runs:** it fetches every day since the last complete one. A day is complete once it's 3 days old, because Google fills recent days in late.
  - **On a quota answer:** it stops and carries on the next day. The report shows the last problem.
  - **Logs:** `journalctl --namespace=hwdojo -u hwdojo-<env>-search-console`.
- **Without a credential:** the report says what's missing and the import logs "not configured".
- **Owner setup (once):**
  1. In Search Console, add `hwdojo.com` as a **Domain** property and verify it with the DNS TXT record Google gives (add it in Cloudflare DNS).
  2. In Google Cloud, create a project, enable the **Google Search Console API**, and create a **service account** with a JSON key.
  3. In Search Console → Settings → Users and permissions, add the service account's email with **Restricted** (read) permission.
  4. Copy the key to the box as `/etc/hwdojo/gsc.json` with `sudo install -m 0640 -o root -g hwdojo-prod key.json /etc/hwdojo/gsc.json`. Staging gets its own copy if wanted, owned by group `hwdojo-staging` as `/etc/hwdojo/gsc-staging.json`.
  5. Add `GSC_CREDENTIALS_FILE=/etc/hwdojo/gsc.json` (and optionally `GSC_SITE=sc-domain:hwdojo.com`) to `/etc/hwdojo/prod.env`, then restart `hwdojo-prod`.
  6. Run `sudo systemctl start hwdojo-prod-search-console` once, or wait for the timer.

**Missing pages and broken links** (Search & links):
- **Missing pages:** each 404 for a page (not `/api`, not a prefetch) adds 1 to `daily_counters` (`metric = 'not_found'`, `key` = the path): no IP, referrer or agent. The report sums the last 30 days and leaves out paths that now have a redirect. Retention deletes counts older than 90 days.
- **Broken links:** `hwdojo-<env>-link-check.timer` runs Mondays 05:00 UTC (`apps/server/src/jobs/link-check.ts`). It asks each external link in Published pages once, one request at a time per site with a 2 s pause, 4 sites at once, a 15 s timeout, HEAD then GET when HEAD is refused, as `hwdojo-link-check/1.0 (+https://hwdojo.com)`. Failures go in `broken_links`; links that work again leave it. It never changes content.
- **Run it now:** `sudo systemctl start hwdojo-<env>-link-check.service`; logs with `journalctl --namespace=hwdojo -u hwdojo-<env>-link-check`. Optional `HEALTHCHECKS_LINK_CHECK_URL` in the env file.
- **The timer is installed by `ops/provision.sh`:** run it once after this ships, never while a deploy is running.

**Publish at…** (scheduled Publishes):
- **Where it's kept:** on the item's working Revision (`publish_at`, `scheduled_by`, `scheduled_note`, `scheduled_with`). Editing goes on meanwhile, and the words as they are at that time go live.
- **Running it:** each worker run first publishes every schedule whose time has passed, including late ones after downtime, with the same checks as the Publish button. It then joins the pending content Release as the person who scheduled it.
- **Once only:** the Publish clears the schedule. If the checks fail, the schedule is cleared and the item shows "Publish failed: <reason>". An item in a Release that's still building waits for the next run.
- **Cancelling:** Cancel schedule on the list or in the editor, or by hand: `update content_revisions set publish_at = null, scheduled_by = null, scheduled_note = null, scheduled_with = null where id = …`. Publishing now also ends the schedule.
- **Logs:** the worker's journal shows `scheduled Publish of item N: published | failed | waiting`.

**Ask for review and comments** (#151):
- **What asking does:** an Editor or Admin presses Ask for review on unpublished changes. The working Revision gets `review_asked_at`, any note becomes the first comment, and every Reviewer and Admin (not disabled, not the asker) gets a `review-asked` email.
- **Not a gate:** Publish works as usual. Publishing (or a Restore that replaces the changes) ends the request; comments stay with the item in `content_comments`.
- **An email that fails** is logged as `review_email_failed` and the request stands; the Overview still shows it ("Review asked", and "Waiting for your review" for Reviewers who haven't commented since).
- **Clearing a request by hand:** `update content_revisions set review_asked_at = null, review_asked_by = null where id = …`.

**Content Releases:**
- **What Publish does:** an Editor or Admin presses Publish (`POST /api/admin/content/items/:id/publish`). The item's working Revision becomes its Published one, and the item joins the pending content Release.
- **The worker:** `hwdojo-<env>-content-release.timer` runs every 30 s as `hwdojo-deploy`. It starts a Release once Publishes have been quiet for 60 s, or 5 minutes after the first.
- **The run:** `ops/content-release.sh` copies the running release and rebuilds content and the site from Postgres. It checks leaks and the release scan, switches over, checks health and runs the smoke tests.
- **On any failure:** the environment goes back to the release before. Every item the Release carried is put back too, with its new words kept as a draft and "Publish failed: <reason>" shown on it.
- **Overlap:** a lock means a deploy and a content Release never run at once.
- **Logs:** `journalctl --namespace=hwdojo -u hwdojo-<env>-content-release`.

**The Releases list** (`/admin/releases`):
- **Who sees it:** Admins and Editors. It shows both kinds of Release.
- **Rolling back:** only an Admin can roll back, with a reason kept as an Admin action, and only the newest live Release, one step. The worker runs `ops/rollback.sh` within a minute.
- **What a content rollback does:** rolling back a content Release also puts its items back as they were.

**Commands, if you need them by hand** (as `hwdojo-deploy`, with the env file's `MIGRATION_DATABASE_URL` as `DATABASE_URL`):
- `node apps/server/src/content/import-cli.ts --set …`: the import. It is safe to rerun.
- `node apps/server/src/content/build-cli.ts --set …`: the content build from Postgres. A production build is refused if any Draft's address or title is in it.
- `node apps/server/src/content/release-worker.ts run --env …`: what the timer runs.

**Agent authoring** (#154):
- **What agents can do:** through `/api/authoring` with a bearer token, an agent creates and edits Drafts, attaches images, runs the Publish check and requests Publish. These are the same validations as an Editor's, and it waits on an Editor's soft lock. Its work is recorded as the **Agent** Account, so history says "Agent". The token opens nothing else: no admin, no Account, no Retire, free/paid or redirects.
- **Tokens:**
  - Make one on the box with `sudo -u hwdojo-<env> env $(cat /etc/hwdojo/<env>.env | xargs) node apps/server/src/authoring/token-cli.ts create --name <bot> --reason "<why>"`.
  - It's printed once, and only its hash is kept.
  - `list` shows each token's last use; `revoke --id <n> --reason "<why>"` stops it at once.
  - Making and revoking a token are in the audit log.
- **The CLI** (only Node needed): `HWDOJO_URL=https://hwdojo.com HWDOJO_AGENT_TOKEN=hwa_… node apps/server/src/authoring/author-cli.ts push lesson.md --item <id> [--media fig.png] [--publish --note "…"]`, or `--new <path|lesson|article|term> [--path <path>]`. The file's frontmatter sets the fields; `list` shows items and ids.

**Labs in the admin** (#152):
- **Two halves:** a Lab's **Lab package** stays in git (Board, tools, firmware, Flag settings, Checks, solution, and which Steps exist, in order), while its text is a content item of kind `lab` (title, summary, minutes, what you'll learn, introduction, each Step's title, body and hints). The build puts them back together; with today's text the pages and Bench are byte-identical.
- **A new Lab** is imported as a Draft when its package ships in a code Release. Publish is refused for a Lab whose package isn't in the running code.
- **Free or paid** is an Admin action with a reason (`content-access` in the audit log), going live through a content Release like Retire.
- **Publish** says how many Learners are partway through the Lab; they keep their progress.

**Staging gets production's content** (#161):
- **What's copied:** production's Paths, Lessons, Articles, Glossary terms and Lab text (Published and Draft, with every Revision), the media they use (details and files), redirects, the addresses that have been live and the site pages' search fields.
- **Never copied:** Accounts or anything about a person. Authors, uploaders, schedulers and review requests are left empty; comments, soft locks and Releases stay behind. The copy refuses to finish if any person reference remains.
- **How:** `ops/copy-prod-content.sh` as `hwdojo-deploy`. It takes staging's release lock, replaces staging's non-Fixture content (Fixtures stay), copies the image files, and asks for a content Release so staging rebuilds within minutes. It's safe to rerun.
- **When:** only while production and staging are on the same migrations, that is after a Release and before the next staging deploy changes the schema. Otherwise it stops and says so.
- **Fixtures** live in `content/fixtures/` and are imported into staging and test databases only, never production.

**Settings: Pass prices and checkout** (#164):
- **Where:** `/admin/settings`, Admins only. Prices (per plan, INR and USD) and **Checkout open** are a settings content item. It's imported once from `content/pricing.yaml` for production, and from `content/fixtures/pricing.yaml` for staging and test, which keep checkout open for the fake providers.
- **A change** needs a reason (`settings-pricing` in the audit log). It runs the same Publish check, then goes live through a content Release, now or at a scheduled time (Publish at…). The Pricing page and the server's checkout read the same build, so they always agree. Passes already bought keep what was paid.
- **Checkout closed** hides the Buy buttons, and the server answers `UNAVAILABLE` whatever the page shows. Production starts closed (`checkoutOpen: false`) until launch.
- **Read-only there:** the seller details (`content/legal/seller.yaml`, changed through a code Release) and the server's settings (the environment's file in `/etc/hwdojo`, changed with a restart). Secrets are never shown.

**The Site notice** (#165):
- **Where:** `/admin/settings`, Admins only. Plain text up to 280 characters, with optional start and end times. Setting or clearing it is an Admin action with a reason (`settings-site-notice` / `settings-site-notice-clear`) and goes live through a content Release.
- **How it shows:** the build puts it in the server manifest. The server fills the empty `#site-notice` slot at the top of every page while it's between its times, as a `role="status"` region. So it starts and stops on time with no new Publish and no layout shift. While a notice is set, pages are sent without ETag or Last-Modified, so no browser keeps a stale copy.

**Payments** (#167):
- **Where:** `/admin/payments`, Admins only. Purchases and Grants (when, Account, source, plan or Grant length, amount, status), filtered by currency, status, source and dates. Totals are paid, refunded and net **per currency**, never added together.
- **Export CSV:** for a date range. Email addresses are included only when ticked, and values that a spreadsheet would run as a formula are defused. Each export is an Admin action with a reason (`payments-export`, with the range, whether emails were included and the row count).
- **Payments still pending:** Purchases pending for over an hour show on the Overview, linking to Payments filtered to Pending.

**Marketing consent** (#169):
- **The choice:** "Product news and new Labs" (Campaigns only), off by default. It's asked once after the first sign-in (Yes, email me or No thanks, neither pre-chosen) and changed any time in Account settings.
- **History:** `consent_history` holds every change: state, time, method (settings, question, unsubscribe-link, resubscribe-link, complaint, bounce) and wording version (`CONSENT_WORDING`). A trigger refuses edits, and rows go only with their Account. It's in the data export under `marketing`.
- **Unsubscribe link:** `/unsubscribe?u=<id>&s=<signature>`, needing no sign-in. The HMAC is keyed from `AUTH_SECRET`, so a forged or altered link is refused, and changing `AUTH_SECRET` invalidates old links. It takes effect at once and offers Resubscribe. Mail clients' one-click (`List-Unsubscribe-Post`) POSTs to `/api/marketing/unsubscribe?u=…&s=…`.
- **Scope:** sign-in codes, Receipts and Pass reminders never look at it.

**Refunds and Receipts** (#168):
- **Refund…** on a paid Purchase (Payments): full refunds only, with a reason required. It shows the 14-day window (from when it was paid) and what a refund does. It asks the payment provider through `PaymentProvider.refund`, and the provider's webhook then confirms it, which ends the Pass time.
- **Until Razorpay (#47) and Paddle (#48) implement `refund`**, it answers "Payment provider not connected yet. Nothing was refunded." and changes nothing.
- **Receipts:** INR Purchases show Receipt View and Resend once the provider implements `receipt` and `resendReceipt`, and "None yet" until then. USD Purchases link to the provider's invoice once there is one.

**The email record** (#166):
- **What's recorded:** every transactional email in `email_log`. That's the recipient Account (when the address has one), kind, subject with any code blanked out, time and result. Results are sent, delivered, bounced, complained, suppressed, dropped (staging) or failed. Never the body. Resend's webhook (`email.delivered` / `email.bounced` / `email.complained`) updates the result, and a bounce or complaint is never overwritten by a later "delivered". The daily retention job deletes records older than 90 days.
- **Where it shows:** on each Account (Emails, last 90 days), and as **Email problems** under Support: Accounts whose mail bounced or was reported as spam, or that are marked undeliverable.
- **Allow email again** clears an Account's undeliverable flag. It's an Admin action with a reason (`email-allow`). A Learner who signs in with a code clears it themselves.

**Support** (#163):
- **Where:** `/admin/support`, Admins only. Contact messages are **New**, **Replied** or **Closed**; the sidebar badge and the Overview's "New messages" card count New ones.
- **Replying:** a reply is sent from `support@mail.hwdojo.com` (Resend's verified sending domain) with Reply-To `support@hwdojo.com` and the message quoted, so the Learner's answer arrives in the support@ mailbox. The reply is kept with the message, which becomes Replied. If sending fails, nothing is kept and it says so.
- **Each message shows:** the sender's Account (matched by who was signed in, else by email address) with their Pass, Progress and recent Admin actions, plus earlier messages from the same address.
- **Spam:** select messages and choose Delete as spam…. It needs a reason, is recorded as `support-delete` (ids and count, never the text), and removes the replies too.
- **Retention:** the daily job deletes a conversation 12 months after its last activity (message, reply or state change). Messages from before the inbox started out Closed.

**Articles** (#155):
- **Where they are:** Articles are content items of kind `article` at `/articles/<slug>`, listed at `/articles` (Published only, newest first). Editors start them with New… → Article; Drafts are never listed, in the sitemap or in a production build.
- **The byline** is the public author name of whoever started the Article, set on the admin Overview ("Your author name"). It can't be an email address; with none set, the byline is "hwdojo". The date is the first Publish.
- **Files:** fixture Articles live in `content/fixtures/articles/<slug>/index.md` (with `author` and `published` written by hand).

**Glossary terms** (#156):
- **Where they are:** content items of kind `term` at `/glossary/<slug>`, listed A to Z at `/glossary` (Published only). Each has the term, other names ("also known as"), a definition (the listing line, the search description and the page's lead), an optional body and Related pages.
- **Linking:** pages link to a term as `term:<slug>`. **Used in** on a term's page is computed by the build: the Published Lessons and Articles that link to it.
- **Files:** fixture terms live in `content/fixtures/glossary/<slug>/index.md`.

**The media library** (#153):
- **Where originals are:** `/srv/hwdojo/<env>/media/<xx>/<sha256>` (`MEDIA_DIR`), made by `ops/provision.sh` (owner and group `hwdojo-<env>`, mode 2770). Their details (file name, size, uploader, default alt text, Unused since) are in the `media` table. Revisions name the images they use by hash.
- **Uploads:** PNG, JPEG, WebP, AVIF, GIF and SVG up to 10 MB. They are scaled to at most 2,400 px wide and stripped of EXIF (GPS included). SVGs lose scripts, event handlers, `foreignObject`, styles and links. Anything else is refused with a message.
- **Privacy:** until a Published Revision uses an image, it's only at the admin-only `/api/admin/content/images/<sha256>`. A production build that would contain a Draft-only image is refused ("the Draft-only image … is in a production build").
- **Cleanup:** the daily retention job marks images no Revision uses (history included) as Unused and deletes them 30 days later. Its log line has `mediaMarkedUnused`, `mediaUsedAgain` and `mediaDeleted`. Deleting an image any Revision uses is refused.
- **Backups:** `ops/backup-daily.sh` uploads new originals to R2 (`media/<env>/…`) each night; see [backups](backups.md).
- **Before #153** the bytes were in Postgres (`content_media`). Each deploy runs `node apps/server/src/content/media-cli.ts move`, which moves any left there to disk; afterwards that table is empty.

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

**Campaigns** (#170) go through a **second Resend account**, sending from `news.hwdojo.com`, so complaints about product news can never hurt the reputation of sign-in codes and Receipts.

- **Queue:** the `hwdojo-<env>-campaigns` timer runs `apps/server/src/jobs/campaigns.ts` every minute. It starts due Campaigns and sends the queue (`campaign_sends`, one row per Account per Campaign) in batches of 100.
- **No duplicates:** each row is claimed before sending and every email has the idempotency key `campaign-<id>-<account>`. If a sender dies mid-batch, its claimed rows are retried after 10 minutes with the same keys, and Resend sends each key once.
- **Stop sending:** whatever is still queued is skipped. People who unsubscribe or bounce after being queued are skipped too.
- **Every Campaign** carries `List-Unsubscribe` (one-click POST to `/api/marketing/unsubscribe?u=…&s=…`), `List-Unsubscribe-Post`, a visible Unsubscribe link, and the seller's address from `content/legal/seller.yaml`. It has no tracking pixel and its links aren't rewritten.
- **The marketing webhook** is `https://<host>/api/webhooks/resend-news`, for `email.bounced`, `email.complained` and `email.delivered`.
  - A complaint unsubscribes the Account and adds `complaint` to its consent history.
  - A hard bounce sets `users.marketing_bounced_at`. That stops Campaigns to the address until the Learner signs in with an emailed code again.
  - Neither touches the transactional "email undeliverable" mark.
- **Until it's set up:** with no `MARKETING_RESEND_API_KEY`, the job logs "not configured" and sends nothing. In test, Campaigns go to the mail sink. On staging they follow the same allowlist as other mail.

**Writing and sending** (#171), in the admin under **Campaigns**, Admins only:
- **Writing:** subject, preview line and the block editor's email-safe blocks. A button is a paragraph that's only a bold link.
- **Recipients:** everyone opted in, Has a Pass, No Pass, Started a Path, or Joined in the last N days. The count is exactly who would get it now.
- **Checking:** previews (Desktop, Phone, Dark, Plain text) and **Send test to me**, which adds "[Test]", isn't counted and works before the Privacy gate opens.
- **Sending:** Send now or Schedule, cancellable until it starts. **Stop sending** works during a send. A schedule missed by more than 6 hours waits for an Admin to confirm it.
- **Results:** sent, still to send, skipped, failed, and visits. Visits count page views from links tagged `utm_campaign=campaign-<id>`, never per person. Only hwdojo links get the tag.
- **Settings** in `/etc/hwdojo/<env>.env`, shown read-only under Settings:
  - `MARKETING_PRIVACY_VERSION`: the effective date of the Privacy Policy that covers marketing email (#172). Send and Schedule stay off until that date has come, and it's unset until the lawyer-reviewed policy is scheduled.
  - `MARKETING_DAILY_CAP`: the marketing plan's daily sending cap. When set, the screen warns before a Campaign would go over it.

**Owner checklist: the marketing Resend account** (once):
1. Create a second Resend account (or team) for marketing, separate from the transactional one.
2. Add the domain `news.hwdojo.com` there. In Cloudflare DNS, add the records Resend shows: the DKIM `TXT`, plus the `send.news` `MX` and SPF `TXT` for the return path. Wait for Resend to show the domain **Verified**.
3. Add a DMARC record for the subdomain if the root policy shouldn't apply: `_dmarc.news` `TXT` `v=DMARC1; p=quarantine; rua=mailto:dmarc@hwdojo.com`.
4. Create an API key with **sending access** for `news.hwdojo.com` only. Store it as `MARKETING_RESEND_API_KEY` in `~/.config/hwdojo/secrets.env`.
5. Create two webhooks:
   - `https://hwdojo.com/api/webhooks/resend-news` and `https://staging.hwdojo.com/api/webhooks/resend-news`;
   - events `email.bounced`, `email.complained` and `email.delivered`;
   - store their secrets as `MARKETING_RESEND_WEBHOOK_SECRET_PROD` and `MARKETING_RESEND_WEBHOOK_SECRET_STAGING`.
6. When no deploy is running, run `sudo ops/provision.sh --secrets ~/.config/hwdojo/secrets.env`, then restart each environment's service so the webhook route appears.
7. Check the plan's **daily sending cap** and set it as `MARKETING_DAILY_CAP` in each environment's settings.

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

**Where they're read:** `/admin/metrics` (a recent sign-in and the Admin role; everyone else gets a 404) shows fixed tables for 7, 30 or 90 days, each with a CSV download.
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

The weekly HW101 forum digest works the same way, on Mondays: [hw101.md](hw101.md#emails-images-and-badges-on-hw101me-plan-3b).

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

**Drafts waiting for review:** a new version that isn't ready to schedule lives in `docs/legal/` (for example `privacy-draft.md`, the Privacy Policy for marketing email, #172), never in `content/legal/`, where the newest file would at once be shown as the version in effect. Its first comment says how to schedule it.

**A material change:**
1. Add the new dated version, with an effective date at least 30 days away, and release it.
2. Dry run, which counts the recipients: `node apps/server/src/legal/send-notice.ts --page terms --effective <date> --summary "<what changes>"`, run with the environment's settings, like `ops/make-admin.sh`.
3. Send: the same command with `--send`. It emails every Account except undeliverable addresses, and refuses less than 30 days of notice.
