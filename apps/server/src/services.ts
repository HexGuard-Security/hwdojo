import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import type { ServerManifest } from '@hwdojo/content';
import { type Clock, systemClock } from '@hwdojo/shared';
import type { AppDeps } from './app.ts';
import { createAuth, createHw101Auth } from './auth/auth.ts';
import { sendCodeGuard } from './auth/guard.ts';
import { Mfa } from './auth/mfa.ts';
import { parseRoles } from './admin/roles.ts';
import { isStaff } from '@hwdojo/shared/admin-access';
import { mfaGate, type RawSession, termsGate } from './auth/mfa-gate.ts';
import { every } from 'hono/combine';
import { cloudflareTurnstile, skipTurnstile, type TurnstileVerifier } from './auth/turnstile.ts';
import type { Config } from './config.ts';
import type { Database } from './db.ts';
import { contactRoutes } from './contact/routes.ts';
import { inviteRoutes } from './hw101/invite.ts';
import { communityRoutes } from './community/routes.ts';
import { magazineRoutes } from './magazine.ts';
import { Community, loadCommunityInfo } from './community/service.ts';
import { Forum } from './community/forum.ts';
import { ForumPages } from './community/forum-pages.ts';
import { EmailLinks } from './community/email-links.ts';
import { emailRoutes } from './community/email-routes.ts';
import { ForumImages } from './community/images.ts';
import { Notifications } from './community/notifications.ts';
import { Moderation } from './community/moderation.ts';
import type { Hono } from 'hono';
import { Contact } from './contact/service.ts';
import { resendWebhookRoutes, suppressUndeliverable } from './email/deliverability.ts';
import { recordEmails } from './email/record.ts';
import { createMailer, createMarketingMailer, type Mailer } from './email/index.ts';
import { Counting } from './metrics/counting.ts';
import { MetricsReport } from './metrics/report.ts';
import { metricsRoutes } from './metrics/routes.ts';
import { ingestOrigin, sentryReporter } from './monitoring.ts';
import { accountRoutes } from './account/routes.ts';
import { AccountService } from './account/service.ts';
import { acceptTerms, hasTerms } from './account/terms.ts';
import { noticeActive } from '@hwdojo/content';
import { adminRoutes } from './admin/routes.ts';
import { MarketingConsent } from './marketing/consent.ts';
import { marketingWebhookRoutes } from './marketing/webhook.ts';
import { campaignStack } from './marketing/campaigns.ts';
import { CampaignSender } from './marketing/sender.ts';
import { marketingRoutes } from './marketing/routes.ts';
import { supportDeskRoutes } from './support/desk-routes.ts';
import { type FetchReceived, replyAddresses, resendReceived } from './support/inbound.ts';
import { Support } from './support/service.ts';
import { EmailProblems } from './support/email-problems.ts';
import { PaymentsReport } from './payments/report.ts';
import { Refunds } from './payments/refunds.ts';
import { PricingSettingsAdmin } from './settings/pricing.ts';
import { SiteNoticeAdmin } from './settings/notice.ts';
import { authoringRoutes } from './authoring/routes.ts';
import { AgentTokens } from './authoring/tokens.ts';
import { ContentAdmin } from './content/admin.ts';
import { Schedules } from './content/schedules.ts';
import { SitePagesAdmin } from './content/site-pages.ts';
import { RedirectsAdmin } from './content/redirects.ts';
import { LinkChecker } from './content/link-check.ts';
import { SearchConsole } from './search-console/service.ts';
import { ContentReviews } from './content/reviews.ts';
import { ContentHistory } from './content/history.ts';
import { ContentLocks } from './content/locks.ts';
import { previewRenderer } from './content/preview.ts';
import { Releases } from './content/releases.ts';
import { policyHeader, sitePolicy } from './csp.ts';
import { Admin } from './admin/service.ts';
import { Flags } from './flags/service.ts';
import { Passes } from './passes/service.ts';
import { paymentProviders } from './payments/providers.ts';
import { paymentRoutes } from './payments/routes.ts';
import { Payments } from './payments/service.ts';
import { labRoutes } from './labs/routes.ts';
import { learningRoutes } from './learning/routes.ts';
import { Learning } from './learning/service.ts';

/** The deployed Release: deploy.sh writes REVISION into each release directory, which is the server's working directory. */
export function currentRelease(dir = process.cwd()): { revision: string | null; name: string | null } {
  try {
    return { revision: readFileSync(join(dir, 'REVISION'), 'utf8').trim(), name: basename(realpathSync(dir)) };
  } catch {
    return { revision: null, name: null };
  }
}

export function loadManifest(config: Config): ServerManifest {
  if (!existsSync(config.serverManifest)) {
    if (config.appEnv === 'production' || config.appEnv === 'staging') {
      throw new Error(`Server manifest not found at ${config.serverManifest}: run the content build`);
    }
    return { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} };
  }
  const manifest = JSON.parse(readFileSync(config.serverManifest, 'utf8')) as ServerManifest;
  if (config.appEnv === 'production' && manifest.contentSet !== 'production') {
    throw new Error(`Production refuses a "${manifest.contentSet}" content build`);
  }
  return manifest;
}

/** Wires the app's services from config. Tests pass their own mailer and Turnstile verifier. */
export async function createServices(
  config: Config,
  database: Database,
  overrides: { mailer?: Mailer; turnstile?: TurnstileVerifier; clock?: Clock; manifest?: ServerManifest; fetchReceived?: FetchReceived } = {},
): Promise<Omit<AppDeps, 'staticDir'> & { hw101: { invite: Hono; auth: NonNullable<AppDeps['auth']>; community: Hono; profiles: Community; forumPages: ForumPages; forumImages: ForumImages; notifications: Notifications; publicOrigin: string } }> {
  const clock = overrides.clock ?? systemClock;
  // Every email goes through the undeliverable-address check, whatever the transport.
  // Every email is recorded (#166) whatever happens to it: suppressed, dropped, failed or sent.
  const mailer = recordEmails(suppressUndeliverable(overrides.mailer ?? (await createMailer(config, database.db)), database.db), database.db, clock);
  const turnstile = overrides.turnstile ?? (config.turnstileSecret ? cloudflareTurnstile(config.turnstileSecret) : skipTurnstile);
  const manifest = overrides.manifest ?? loadManifest(config);
  // A new Account accepts the Terms in effect in this build (content/legal/terms/<date>.md).
  const auth = createAuth({ db: database.db, config: { ...config, termsVersion: manifest.termsVersion ?? config.termsVersion }, mailer, clock });

  // A session waiting for its authenticator code (two-step sign-in) isn't signed in anywhere. Nor, on
  // hwdojo.com, is an Account made on hw101.me until it accepts HWDOJO's Terms (plan 2).
  const rawSessionOf = async (request: Request) => (await auth.api.getSession({ headers: request.headers })) as RawSession | null;
  const sessionOf = async (request: Request) => {
    const session = await rawSessionOf(request);
    return session && !session.session.mfaPending && hasTerms(session.user as { termsVersion?: string | null }) ? session : null;
  };
  const termsVersion = manifest.termsVersion ?? config.termsVersion;
  const mfa = new Mfa(database.db, config.authSecret, clock);
  const accountOf = async (request: Request) => {
    const session = await sessionOf(request);
    return session ? { id: session.user.id, email: session.user.email } : null;
  };
  const userIdOf = async (request: Request) => (await accountOf(request))?.id ?? null;

  // What the hw101 build says: the Code of Conduct in force, and the villages badges are for.
  const communityInfo = loadCommunityInfo(config.hw101.staticDir);
  const villages = communityInfo?.villages ?? [];
  const passes = new Passes(database.db, clock);
  const learning = new Learning(database.db, manifest, clock, passes);
  const counting = new Counting(database.db, clock, config.baseUrl);
  const fakeSecret = config.payments.fakeSecret;
  const providers = paymentProviders(config, clock, fetch);
  const route = (v: string) => (v === 'off' ? null : v);
  const payments = new Payments({
    db: database.db,
    passes,
    mailer,
    clock,
    pricing: manifest.pricing,
    providers,
    routing: { INR: route(config.payments.INR), USD: route(config.payments.USD) },
  });

  // Marketing consent (#169): the signing key comes from the auth secret, so links survive restarts.
  const consent = new MarketingConsent(database.db, clock, config.authSecret);
  // Campaigns (#170, #171): their own transport (the marketing Resend account; the sink in test).
  const marketingTransport = overrides.mailer ?? (await createMarketingMailer(config, database.db));
  const { campaigns } = campaignStack(
    database.db,
    clock,
    {
      mailer: marketingTransport ? recordEmails(suppressUndeliverable(marketingTransport, database.db), database.db, clock) : null,
      consent,
      baseUrl: config.baseUrl,
      address: manifest.sellerAddress ?? 'hwdojo',
      ...config.campaigns,
    },
    CampaignSender,
  );
  const adminService = new Admin(database.db, clock, { passes, mailer, paidLabs: manifest.labs.filter((l) => l.access === 'paid').map((l) => l.slug) });
  // Answers to Support replies come back to their conversation only when receiving is set up.
  const replies = config.mail.receivingApiKey ? replyAddresses(config.authSecret) : null;
  const support = new Support(database.db, clock, mailer, adminService, replies);
  const deps: Omit<AppDeps, 'staticDir'> = {
    database,
    clock,
    indexable: config.appEnv === 'production',
    redirects: manifest.redirects,
    ...(config.appEnv === 'production' ? { canonicalHost: new URL(config.baseUrl).hostname } : {}),
    auth: {
      handler: (req) => auth.handler(req),
      guard: every(
        mfaGate(rawSessionOf),
        termsGate(rawSessionOf, (user) => hasTerms(user as { termsVersion?: string | null })),
        sendCodeGuard({ db: database.db, turnstile, clock, skipTurnstileForTestAddresses: config.appEnv !== 'production' }),
      ),
    },
    learning: learningRoutes(learning, { userIdOf, origin: config.baseUrl }),
    magazine: magazineRoutes(config.hw101.january2027Dir, sessionOf),
    labs: labRoutes(manifest, {
      db: database.db,
      clock,
      learning,
      passes,
      flags: new Flags(database.db, config.flagKey, clock),
      contentDir: config.contentDir,
      origin: config.baseUrl,
      userIdOf,
      counting,
    }),
    counting,
    benchAccess: async (request: Request, slug: string) => {
      const lab = manifest.labs.find((l) => l.slug === slug);
      if (!lab) return 'open';
      const userId = await userIdOf(request);
      if (!userId) return 'sign-in';
      if (lab.access === 'paid' && !(await passes.hasPass(userId))) {
        await counting.increment('pass_offer_view', `bench:${slug}`);
        return 'pass';
      }
      return 'open';
    },
    // The /admin pages are a 404 to anyone without a role (signed out included).
    staffOf: async (request: Request) => {
      const session = await sessionOf(request);
      return session ? isStaff(parseRoles((session.user as { role?: string | null }).role ?? null)) : false;
    },
    admin: adminRoutes(adminService, {
      // The Support inbox (#163).
      support,
      campaigns,
      moderation: new Moderation(database.db, clock, config.hw101.baseUrl, villages),
      emailProblems: new EmailProblems(database.db, clock),
      payments: new PaymentsReport(database.db, clock),
      refunds: new Refunds(database.db, clock, providers),
      clock,
      origin: config.baseUrl,
      report: new MetricsReport(database.db, manifest, clock),
      release: currentRelease(),
      releases: new Releases(database.db, clock),
      content: new ContentAdmin(database.db, clock, config.contentDir, manifest),
      history: new ContentHistory(database.db, clock),
      schedules: new Schedules(database.db, clock),
      sitePages: new SitePagesAdmin(database.db, clock, new Releases(database.db, clock)),
      linkCheck: new LinkChecker(database.db, clock),
      missingPages: (days) => counting.missingPages(days),
      searchConsole: new SearchConsole(database.db, clock, config.searchConsole ?? null),
      settings: {
        notice: new SiteNoticeAdmin(database.db, clock, new Releases(database.db, clock)),
        pricing: new PricingSettingsAdmin(database.db, clock, { releases: new Releases(database.db, clock), schedules: new Schedules(database.db, clock), contentDir: config.contentDir, set: config.appEnv === 'production' ? 'production' : config.appEnv === 'staging' ? 'staging' : 'test' }),
        // Shown read-only in Settings, each with where it's changed (#164). Never secrets' values.
        server: () => [
          { name: 'environment', value: config.appEnv, source: 'env' },
          { name: 'address', value: config.baseUrl, source: 'env' },
          { name: 'paymentsINR', value: config.payments.INR, source: 'env' },
          { name: 'paymentsUSD', value: config.payments.USD, source: 'env' },
          { name: 'email', value: config.mail.transport, source: 'env' },
          { name: 'searchConsole', value: config.searchConsole ? 'set' : 'unset', source: 'env' },
          { name: 'marketingEmail', value: config.marketing ? 'set' : 'unset', source: 'env' },
          { name: 'marketingPrivacy', value: config.campaigns.privacyVersion ?? 'unset', source: 'env' },
          { name: 'marketingCap', value: config.campaigns.dailyCap ? String(config.campaigns.dailyCap) : 'unset', source: 'env' },
          { name: 'errorReports', value: config.sentryDsn ? 'set' : 'unset', source: 'env' },
          { name: 'release', value: currentRelease().revision ?? 'unknown', source: 'deploy' },
        ],
      },
      reviews: new ContentReviews(database.db, clock, mailer, config.baseUrl),
      // Live addresses besides content items: the site's own pages and the Labs (#158).
      // Keep static redirect targets in sync with STATIC_URLS in packages/content/src/build.ts.
      redirects: new RedirectsAdmin(database.db, clock, new Releases(database.db, clock), ['/', '/paths', '/labs', '/articles', '/glossary', '/arsenal', '/arsenal/shuriken-mk1', '/silicon-breach', '/pricing', '/contact', ...manifest.urls.filter((u) => u.startsWith('/labs/'))]),
      locks: new ContentLocks(database.db, clock, { quietMs: config.lockQuietMs }),
      // Exact preview (#146): the site's server bundle, built next to the static pages; framed by the admin only.
      preview: previewRenderer(
        resolve(config.staticDir, '../dist-server/entry.mjs'),
        policyHeader({ ...sitePolicy(config.sentryDsn ? ingestOrigin(config.sentryDsn) : undefined), frameAncestors: ["'self'"] }),
      ),
      async viewerOf(request) {
        const session = await sessionOf(request);
        if (!session) return null;
        return { id: session.user.id, role: (session.user as { role?: string | null }).role ?? null, sessionCreatedAt: new Date(session.session.createdAt) };
      },
    }),
    // Agents author through bearer tokens (#154), as the Agent Account with an Editor's content permissions.
    // The Site notice (#165), only when the build has one: filled into pages while it's showing.
    ...(manifest.siteNotice ? { siteNotice: () => (noticeActive(manifest.siteNotice, clock.now()) ? manifest.siteNotice!.text : null) } : {}),
    authoring: authoringRoutes({
      tokens: new AgentTokens(database.db, clock),
      content: new ContentAdmin(database.db, clock, config.contentDir, manifest),
      releases: new Releases(database.db, clock),
      locks: new ContentLocks(database.db, clock, { quietMs: config.lockQuietMs }),
    }),
    metrics: metricsRoutes({ tokens: new AgentTokens(database.db, clock), report: new MetricsReport(database.db, manifest, clock), clock }),
    supportDesk: supportDeskRoutes({ tokens: new AgentTokens(database.db, clock), support: support }),
    marketing: marketingRoutes({ consent, origin: config.baseUrl }),
    account: accountRoutes(new AccountService(database.db, mailer, clock), {
      consent,
      clock,
      origin: config.baseUrl,
      mfa,
      rawSessionOf,
      terms: { version: termsVersion, accept: (userId, version) => acceptTerms(database.db, userId, version, clock.now()) },
      async meOf(request) {
        const session = await sessionOf(request);
        return session ? { id: session.user.id, sessionCreatedAt: new Date(session.session.createdAt) } : null;
      },
      async signedInOf(request) {
        const session = await rawSessionOf(request);
        return session && !session.session.mfaPending ? { id: session.user.id, sessionCreatedAt: new Date(session.session.createdAt) } : null;
      },
    }),
    contact: contactRoutes({ contact: new Contact(database.db, mailer, clock), turnstile, origin: config.baseUrl, now: () => clock.now().getTime(), accountOf }),
    ...(config.mail.resendWebhookSecret ? { resendWebhook: resendWebhookRoutes({ db: database.db, secret: config.mail.resendWebhookSecret, ...(replies && config.mail.receivingApiKey ? { answers: { addresses: replies, fetch: overrides.fetchReceived ?? resendReceived(config.mail.receivingApiKey), support } } : {}) }) } : {}),
    ...(config.marketing?.webhookSecret ? { marketingWebhook: marketingWebhookRoutes({ db: database.db, clock, consent, secret: config.marketing.webhookSecret }) } : {}),
    emailPreviews: config.appEnv === 'development' || config.appEnv === 'test',
    payments: paymentRoutes({ payments, passes, origin: config.baseUrl, accountOf, ...(fakeSecret ? { fake: { secret: fakeSecret } } : {}) }),
  };
  if (config.sentryDsn) {
    const revision = currentRelease().revision;
    deps.reportError = await sentryReporter({ dsn: config.sentryDsn, environment: config.appEnv, ...(revision ? { release: revision } : {}) });
    deps.errorReportingOrigin = ingestOrigin(config.sentryDsn);
  }
  if (config.appEnv !== 'production' && config.testSinkToken) {
    const { latestEmail } = await import('./email/sink.ts');
    deps.testSink = { token: config.testSinkToken, latest: (to, kind) => latestEmail(database.db, to, kind) };
  }
  // hw101.me (ADR 0009): "Invite HW101 to your event", checked against hw101.me's own origin, and its
  // own sign-in on the same Accounts with the same two-step sign-in, Turnstile and limits (plan 2).
  const hw101Auth = createHw101Auth({ db: database.db, config, mailer, clock });
  const hw101RawSessionOf = async (request: Request) => (await hw101Auth.api.getSession({ headers: request.headers })) as RawSession | null;
  const community = new Community(database.db, clock, communityInfo?.cocVersion ?? null, villages);
  const forumPages = new ForumPages(database.db, villages);
  const forumImages = new ForumImages(database.db, clock);
  // Emails to Members (plan 3b). The sink has no rate limit to keep to.
  const emailLinks = new EmailLinks(config.authSecret, config.hw101.baseUrl);
  const notifications = new Notifications({ db: database.db, mailer, clock, origin: config.hw101.baseUrl, links: emailLinks, ...(config.mail.transport === 'sink' ? { pauseMs: 0 } : {}) });
  const hw101 = {
    profiles: community,
    forumPages,
    forumImages,
    publicOrigin: config.hw101.baseUrl,
    notifications,
    invite: inviteRoutes({ contact: new Contact(database.db, mailer, clock), turnstile, origin: config.hw101.baseUrl, now: () => clock.now().getTime() }),
    auth: {
      handler: (req: Request) => hw101Auth.handler(req),
      guard: every(mfaGate(hw101RawSessionOf), sendCodeGuard({ db: database.db, turnstile, clock, skipTurnstileForTestAddresses: config.appEnv !== 'production' })),
    },
    community: communityRoutes({
      origin: config.hw101.baseUrl,
      ...(config.hw101.january2027Dir ? { january2027Dir: config.hw101.january2027Dir } : {}),
      providers: [...(config.hw101.google && config.google ? (['google'] as const) : []), ...(config.hw101.github ? (['github'] as const) : [])],
      mfa,
      rawSessionOf: hw101RawSessionOf,
      community,
      turnstile,
      now: () => clock.now().getTime(),
      forum: new Forum(database.db, clock),
      forumPages,
      forumImages,
      notifications,
      email: emailRoutes({ links: emailLinks, community }),
    }),
  };
  return { ...deps, hw101 };
}
