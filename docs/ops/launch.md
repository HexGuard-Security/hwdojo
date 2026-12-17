# Launch day: from the placeholder to production

Until launch, `hwdojo.com` is served by the placeholder (`hwdojo-placeholder`, a user service of `ubuntu` running `~/hwdojo-placeholder/server.mjs` on `127.0.0.1:4173`). Production is deployed by Release tags all along, but runs on `127.0.0.1:4175`, where only the box can reach it. The cutover moves it to `:4173`, which the tunnel already points at. Releases themselves: [runbook.md](runbook.md), Releases.

## Before launch day (owner checklist)

- [ ] **Production on its local port.** `sudo ops/provision.sh` (moves `PORT` in `/etc/hwdojo/prod.env` to 4175 until `/etc/hwdojo/prod.launched` exists).
- [ ] **A first Release.** Tag a commit that passed staging (`git tag v2026.12.15 <sha> && git push origin v2026.12.15`). The *Release production* workflow deploys it to `127.0.0.1:4175` and runs the production smoke there. Repeat for every Release until launch.
- [ ] **Production settings** in `/etc/hwdojo/prod.env` (then `sudo systemctl restart hwdojo-prod`):
  - [ ] `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`, from a GitHub OAuth app with the callback `https://hwdojo.com/api/auth/callback/github`. The sign-in page always shows the GitHub button, so it fails until these are set. Google is off for now: to offer it, set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` and add `google` to the providers in `apps/site/src/pages/sign-in.astro`.
  - [ ] `RESEND_WEBHOOK_SECRET`: a Resend webhook for `https://hwdojo.com/api/webhooks/resend` (`email.bounced`, `email.complained`).
  - [ ] `HEALTHCHECKS_PASS_REMINDERS_URL` (with #56).
  - [ ] `MARKETING_RESEND_API_KEY` and `MARKETING_RESEND_WEBHOOK_SECRET`, from the marketing Resend account (runbook, "Owner checklist: the marketing Resend account"). Without them, no Campaign is sent.
  - [ ] `PAYMENTS_INR` / `PAYMENTS_USD` stay unset (off) until a provider is approved and built (#47, #48).
- [ ] **Content and pages:** the lawyer's review of Terms, Privacy and Refunds, every legal placeholder filled (the production build warns about each), real prices in `content/pricing.yaml` with `placeholder: false`.
- [ ] **Backups** running for production before real Learners sign up, and one box-rebuild rehearsal done ([backups.md](backups.md)).

## The cutover

Pick a Release that is already running on `:4175` and passed its production smoke. Then, on the box:

```sh
# 1. Production takes :4173 from now on.
sudo sed -i 's/^PORT=.*/PORT=4173/' /etc/hwdojo/prod.env
sudo touch /etc/hwdojo/prod.launched

# 2. Stop the placeholder (a few seconds of 502 between this and step 3).
systemctl --user stop hwdojo-placeholder

# 3. Start production on :4173, and at every boot.
sudo systemctl enable hwdojo-prod
sudo systemctl restart hwdojo-prod
curl -fsS http://127.0.0.1:4173/healthz   # {"status":"ok","database":"ok"}

# 4. Production smoke through hwdojo.com, from the live release.
sudo -u hwdojo-deploy -H bash -lc 'cd /srv/hwdojo/prod/current && ops/smoke.sh prod'
```

Then, by hand: open `https://hwdojo.com`, sign in with an email code, and make yourself Admin with `ops/make-admin.sh prod <email>`.

**If anything is wrong, go back to the placeholder:**

```sh
sudo systemctl disable --now hwdojo-prod
sudo sed -i 's/^PORT=.*/PORT=4175/' /etc/hwdojo/prod.env
sudo rm /etc/hwdojo/prod.launched
systemctl --user start hwdojo-placeholder
sudo systemctl start hwdojo-prod   # back on :4175, for the next attempt
```

## After the cutover

- [ ] **Search Console:** add `hwdojo.com` as a Domain property (verify with the DNS TXT record in Cloudflare), submit `https://hwdojo.com/sitemap.xml`, and check Page indexing after a few days. Expect the Published pages to be indexed and sign-in, Account and Bench pages excluded by `noindex`.
- [ ] **`www`:** `https://www.hwdojo.com/` already answers 301 to `https://hwdojo.com/` at Cloudflare; check it still does.
- [ ] **After a month without a rollback:** remove the placeholder.
  ```sh
  systemctl --user disable --now hwdojo-placeholder
  rm ~/.config/systemd/user/hwdojo-placeholder.service && systemctl --user daemon-reload
  rm -r ~/hwdojo-placeholder
  ```
