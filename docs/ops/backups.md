# Backups and restores

Production data must survive a dead box (ADR 0007). Recovery target: **4 hours** from "the box is gone" to `hwdojo.com` serving again, losing at most **5 minutes** of data.

## What is backed up

| What | How | Where | Kept |
| --- | --- | --- | --- |
| The live Postgres cluster (`main`: production and staging) | pgBackRest: continuous WAL archiving (at least every 5 minutes) plus a full backup daily at 02:30 UTC, AES-256 encrypted | R2 bucket `hwdojo-backups`, `/pgbackrest` | 30 days: any moment in the last 30 days can be restored |
| Media library originals (`/srv/hwdojo/<env>/media`, #153) | Each new file uploaded once, nightly with the full backup (originals are named by content hash and never change) | Same bucket, `media/<env>/<xx>/<sha256>` | Kept; an image deleted from the library stays in the bucket |
| `/etc/hwdojo/*.env`: every secret, the Flag keys, and `backup.env` with the backup passphrase | `tar`, encrypted with `age` to the owner's public key | Same bucket, `env/hwdojo-env-<day of month>.tar.age` | 31 daily slots, overwritten month by month |

- **Staging rides along.** A physical backup can't leave a database out of a cluster, and staging shares production's cluster. It's small, and restores leave it out with `--db-exclude=hwdojo_staging`.
- **The keys:**
  - The pgBackRest passphrase is in `/etc/hwdojo/backup.env`, created once by `ops/backups.sh`, and copied into every env-file backup.
  - The age private key is **only with the owner, never on the box**.
  - With the R2 credentials and that key, everything can be recovered.
- **Before each production migration**, `ops/deploy.sh` runs `hwdojo-restore-point release-<sha>`, which marks a named restore point and archives it at once.

Scripts: `ops/backups.sh` (setup), `ops/backup-daily.sh` (hwdojo-backup.timer), `ops/restore-drill.sh` (hwdojo-restore-drill.timer), `ops/restore-point.sh`. Logs: `/var/log/pgbackrest`, `journalctl -u hwdojo-backup -u hwdojo-restore-drill`.

## Owner steps (once)

- [ ] **R2:**
  - Turn on R2 in the Cloudflare dashboard. It needs a payment method; the free tier is 10 GB.
  - Create the bucket `hwdojo-backups` with location hint **Asia-Pacific**. Then fill the R2 row of the Privacy policy's processor table, which still says "[Confirm when the bucket is created]".
  - Create an **R2 API token** with *Object Read & Write* on that bucket only.
  - Add these to `~/.config/hwdojo/secrets.env`:
    - `R2_ACCOUNT_ID`: the Cloudflare account ID;
    - `R2_ACCESS_KEY_ID`;
    - `R2_SECRET_ACCESS_KEY`.
- [ ] **age key**, on your own computer: `age-keygen -o hwdojo-backup.key`.
  - Store the file in your password manager, not on the box.
  - Add the `age1…` public key it prints to `secrets.env` as `AGE_RECIPIENT`.
- [ ] **Healthchecks.io:** create two checks and add their ping URLs to `secrets.env`.
  - `hwdojo backup`: period 1 day, grace 2 hours. Add as `HC_BACKUP_URL`.
  - `hwdojo restore drill`: cron `0 5 1 * *` UTC, grace 3 hours. Add as `HC_DRILL_URL`.
  - Alerts go by email and to the Healthchecks phone app.
- [ ] Then on the box: `sudo ops/backups.sh --secrets ~/.config/hwdojo/secrets.env --restart-postgres`. The restart turns on archiving, a few seconds without a database for staging and production. Then run the first backup with `sudo systemctl start hwdojo-backup`, and the first drill with `sudo systemctl start hwdojo-restore-drill`.

## Monthly restore drill

On the 1st of each month at 05:00 UTC, `ops/restore-drill.sh`:
- restores the newest full backup and all archived WAL into a scratch instance (`/var/lib/postgresql/hwdojo-drill`, port 5434, Unix socket only, never archiving);
- waits for recovery to finish;
- checks that `hwdojo_prod` has the same migrations and tables as live;
- reports the row counts to Healthchecks, then deletes the scratch instance.

A failure pings `/fail` with the reason.

## Undo a bad production migration

Restore the whole cluster to the restore point taken just before it. Staging rewinds too.

```sh
sudo systemctl stop hwdojo-prod hwdojo-staging
sudo systemctl stop postgresql@18-main
sudo -u postgres pgbackrest --stanza=hwdojo --delta --type=name --target=release-<sha12> --target-action=promote restore
sudo systemctl start postgresql@18-main
sudo -u hwdojo-deploy -H ops/rollback.sh prod   # the code that matches that schema
sudo systemctl start hwdojo-staging
```

## Rebuild the box (and the rehearsal before launch)

Rehearse this once before launch, on a fresh machine, and time it against the 4-hour target.

1. **Get the env files back**, on your computer:
   - download the newest `env/hwdojo-env-<DD>.tar.age` from R2;
   - decrypt it with `age -d -i hwdojo-backup.key -o env.tar hwdojo-env-<DD>.tar.age`;
   - copy the files to the new box's `/etc/hwdojo/`. Ownership is fixed by step 2.
2. **Provision:**
   - clone the repo;
   - run `sudo ops/provision.sh --secrets ~/.config/hwdojo/secrets.env`. It keeps the restored env files, which hold the same Flag keys and passwords as before;
   - run `sudo chown root:hwdojo-prod /etc/hwdojo/prod.env && sudo chown root:hwdojo-staging /etc/hwdojo/staging.env && sudo chown root:hwdojo-deploy /etc/hwdojo/*.deploy.env && sudo chown root:root /etc/hwdojo/backup.env`.
3. **Restore the database:**
   ```sh
   sudo ops/backups.sh --config-only
   sudo systemctl stop postgresql@18-main
   sudo -u postgres pgbackrest --stanza=hwdojo --delta --db-exclude=hwdojo_staging restore
   sudo systemctl start postgresql@18-main
   sudo -u postgres psql -c "drop database hwdojo_staging" && sudo ops/provision.sh   # a fresh, empty staging database
   sudo ops/backups.sh --restart-postgres                                         # archiving, timers and the hook again
   ```
4. **Media originals:** copy `media/prod/` from the bucket into `/srv/hwdojo/prod/media/`, keeping the `<xx>/<sha256>` layout (for example `rclone copy r2:hwdojo-backups/media/prod /srv/hwdojo/prod/media`), then `sudo chown -R hwdojo-prod:hwdojo-prod /srv/hwdojo/prod/media && sudo find /srv/hwdojo/prod/media -type d -exec chmod 2770 {} +`. The content build stops with "content media … is missing" if any is left out.
5. **Code:**
   - install the runner with `ops/install-runner.sh`;
   - run the staging deploy: `gh workflow run deploy-staging.yml`;
   - deploy production from a checkout of the newest Release tag: `sudo -u hwdojo-deploy -H bash -lc 'cd <checkout> && ops/deploy.sh prod && ops/smoke.sh prod'`. A rebuilt box has no staging markers, so `ops/release.sh` would refuse; `deploy.sh` alone still does every build check.
6. **Network:** the Cloudflare tunnel `hwdojo` needs its credentials on the new box (`cloudflared-hwdojo.service`). Then check `https://hwdojo.com/healthz`.
