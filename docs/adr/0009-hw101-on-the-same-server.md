# hw101.me is served by the same server, routed by host

hw101.me, the HW101 community site, runs in the hwdojo server process (ADR 0006) as a second site. A router in front of the two apps (`apps/server/src/hosts.ts`) sends `hw101.me` and `www.hw101.me` to the hw101 app, and every other host to hwdojo, exactly as before. hw101 has its own static build (`apps/hw101`, Astro, built per release like ADR 0005), its own 404 and 500 pages, its own redirects for the old GitHub Pages URLs, and its own small API (`/api/invite`). Nothing of hwdojo's (its account, admin and learning APIs, `/healthz`) answers on the hw101 host. hw101.me has its own sign-in instance on the same Accounts (from plan 2). Both sites send the same security headers and Content Security Policy (`csp.ts`).

The community's forum and accounts are coming (design: `docs/design/2026-12-15-hw101-community.md`). They need what this server already has: Better Auth with email codes and two-step sign-in, the mailer, the admin, Postgres with backups, CI and deploys. Running hw101 here reuses all of it, and one person keeps one box.

The site's source moved on 2026-12-15 to its own public repository, HexGuard-Security/hw101, which this repo pins as the submodule `apps/hw101` (as it pins the Labs). Development happens there; this repo keeps the server side and still builds and deploys both sites per release.

## Considered options

- **Discourse at forum.hw101.me, with a static main site.** Rejected by the owner: a second stack to run and patch, and separate accounts.
- **GitHub Discussions embedded in the site.** Rejected: it needs a GitHub account, and the look and the moderation are out of our hands.
- **A separate app with "Sign in with HWDOJO" (OIDC).** Rejected: a second server stack, sign-in provider code on hwdojo, and an HWDOJO account required just to post.

## Consequences

- One server carries both sites: an outage or a bad deploy takes down both. The deploy refuses a release without `apps/hw101/dist`; locally, the server serves hwdojo alone when that build is missing.
- hwdojo's behaviour, URLs and tests are unchanged by hw101. Its tests run in the `hw101` Vitest project (the built site) and the integration project (routing, redirects, invite).
- `contact_messages` gains `site` ('hwdojo' or 'hw101'). Invites go to hello@hw101.me from HW101's own sender, never to support@hwdojo.com, and share the 12-month retention.
- Profile and forum pages are rendered per request, which departs from ADR 0005: ADR 0010.
- An Account made on hw101.me has no HWDOJO Terms; hwdojo.com treats it as signed out until it accepts them (plan 2).
- An emailed sign-in code works on either site until it is used or expires: both keep codes in the same table, by address. Each email names the site that sent it, and whoever can read the inbox can sign in to both anyway.
- Operations for hw101.me: [docs/ops/hw101.md](../ops/hw101.md).
