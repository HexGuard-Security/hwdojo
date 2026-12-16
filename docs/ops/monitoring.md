# Monitoring

The owner hears about problems before Learners do (#56).

| Signal | How | Alerts |
| --- | --- | --- |
| Production is down | External uptime monitor on `https://hwdojo.com/healthz` (expects `"database":"ok"`) | Email and phone push |
| Errors (server and browser) | Sentry, one project, `environment` = `production` or `staging` | Sentry's email alerts on new issues |
| Daily backup, monthly restore drill | Healthchecks.io ([backups.md](backups.md)) | Email and the Healthchecks app |
| Pass-expiry reminders | Healthchecks.io (`HEALTHCHECKS_PASS_REMINDERS_URL_*`) | Same |
| Weekly HW101 forum digest | Healthchecks.io, if `HEALTHCHECKS_FORUM_DIGEST_URL` is set | Same |
| A security update needs a reboot | `hwdojo-reboot-check.timer` (06:00 UTC) fails a Healthchecks check, listing the packages | Same; reboot at a quiet time with `sudo reboot` |
| Dependencies age | Renovate: one grouped PR a week (majors separately), only versions at least 14 days old | GitHub |

## What error reports contain

- **Never sent:**
  - email addresses (replaced with `[email]` everywhere);
  - the signed-in user;
  - IP addresses;
  - cookies, request and response bodies;
  - query strings, also cut off referrers.
- **Request headers:** only `User-Agent`, `Content-Type` and `Referer`.
- **No tracing, replays or breadcrumbs.** The same scrubbing (`@hwdojo/shared/scrub`) runs on the server and in the browser, before anything is sent.
- **The browser loads Sentry only after an error happens.** Every page carries about 300 bytes for it.
- **Off unless `SENTRY_DSN` is set** in the env file. The site gets the same DSN at build time, and the Content Security Policy allows only that ingest host.

## Logs

- **Every hwdojo unit logs to its own journal namespace**, `hwdojo`, kept 30 days and at most 2 GB (`/etc/systemd/journald@hwdojo.conf`). That retention is what the Privacy policy promises. The rest of the box keeps its own journald settings.
- **The app writes one JSON object per line.** An unhandled error logs `{"msg":"unhandled error","method","path","error","stack"}`, with no query string.
- **Read them:** `journalctl --namespace=hwdojo -u hwdojo-prod -f`, or `-u hwdojo-staging`, `-u hwdojo-prod-reminders`, and so on.

## Owner checklist

- [ ] **Sentry:**
  - Create an organisation in the **EU (Frankfurt)** data region and one project, platform Node.js. Then fill Sentry's row in the Privacy policy, which still says "[Confirm when the project is created]".
  - In the project settings, turn on **Prevent Storing of IP Addresses** and leave **Data Scrubber** on.
  - Add the DSN to `~/.config/hwdojo/secrets.env` as `SENTRY_DSN`.
  - Run `sudo ops/provision.sh --secrets ~/.config/hwdojo/secrets.env`, then the next deploy of each environment turns it on.
- [ ] **Uptime monitor:**
  - Create an HTTP monitor for `https://hwdojo.com/healthz` that expects the keyword `"database":"ok"`.
  - Alert by email and through the service's phone app.
  - A 1-minute interval needs a paid plan with UptimeRobot (Solo) or Better Stack. Their free plans check every 5 and 3 minutes.
  - Until launch day, monitor `https://staging.hwdojo.com/healthz` instead; it bypasses Access.
- [ ] **Healthchecks.io:**
  - Create a check `hwdojo reboot pending`, period 1 day, grace 2 hours.
  - Add its ping URL to `secrets.env` as `HC_REBOOT_URL`, then run `sudo ops/provision.sh --secrets …`.
  - The backup checks are in [backups.md](backups.md).
- [ ] **Renovate:** install the Renovate GitHub App on `HexGuard-Security/hwdojo`. `renovate.json` holds the schedule.
