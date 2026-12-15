import { createHmac } from 'node:crypto';
import { type Clock, systemClock } from '@hwdojo/shared';
import { betterAuth } from 'better-auth';
import { eq } from 'drizzle-orm';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createAuthMiddleware } from 'better-auth/api';
import { admin, emailOTP } from 'better-auth/plugins';
import type { Config } from '../config.ts';
import type { Db } from '../db.ts';
import { clearMarketingBounce, markDeliverable } from '../email/deliverability.ts';
import type { Mailer } from '../email/index.ts';
import { hw101SignInCodeEmail, signInCodeEmail } from '../email/templates.ts';
import { INVITE_ADDRESS, INVITE_FROM } from '../contact/service.ts';
import { accounts, sessions, userMfa, users, verifications } from '../schema.ts';

export const CODE_MINUTES = 10;
const DAY = 24 * 60 * 60;

export interface AuthDeps {
  db: Db;
  config: Config;
  mailer: Mailer;
  clock?: Clock;
}

/** What differs between the two sites' sign-in: hwdojo.com's and hw101.me's (plan 2). Everything else is shared. */
interface SiteAuth {
  appName: string;
  baseUrl: string;
  secret: string;
  cookiePrefix: string;
  google?: { clientId: string; clientSecret: string } | undefined;
  github?: { clientId: string; clientSecret: string } | undefined;
  /** hwdojo.com only: creating an Account there accepts HWDOJO's Terms shown on its sign-in screen. */
  termsVersion: string | null;
  sendCode(email: string, otp: string): Promise<void>;
  bannedUserMessage: string;
}

/**
 * Better Auth: Google, GitHub and email one-time codes; no passwords. Sign-in
 * methods that share a verified email link to the same Account. Rolling
 * sessions of about 30 days. Admins disable Accounts through the admin plugin.
 */
export function createAuth({ db, config, mailer, clock = systemClock }: AuthDeps) {
  return siteAuth({ db, clock }, {
    appName: 'hwdojo',
    baseUrl: config.baseUrl,
    secret: config.authSecret,
    cookiePrefix: 'hwdojo',
    google: config.google,
    github: config.github,
    termsVersion: config.termsVersion,
    async sendCode(email, otp) {
      const rendered = await signInCodeEmail(otp, CODE_MINUTES);
      await mailer.send({ to: email, kind: 'sign-in-code', ...rendered });
    },
    bannedUserMessage: 'This Account is disabled. Contact support@hwdojo.com if you think this is a mistake.',
  });
}

export const HW101_COOKIE_PREFIX = 'hw101';

/** hw101.me signs its session cookies with its own key, so neither site's cookie works on the other. */
export const hw101AuthSecret = (authSecret: string) => createHmac('sha256', authSecret).update('hw101-auth').digest('hex');

/**
 * hw101.me's sign-in (plan 2): the same Accounts, sessions, two-step sign-in and limits as hwdojo.com,
 * with its own cookies, HW101's code email, and no HWDOJO Terms on the Accounts it creates (they are
 * asked for them on their first sign-in at hwdojo.com).
 */
export function createHw101Auth({ db, config, mailer, clock = systemClock }: AuthDeps) {
  return siteAuth({ db, clock }, {
    appName: 'hw101',
    baseUrl: config.hw101.baseUrl,
    secret: hw101AuthSecret(config.authSecret),
    cookiePrefix: HW101_COOKIE_PREFIX,
    google: config.hw101.google ? config.google : undefined,
    github: config.hw101.github,
    termsVersion: null,
    async sendCode(email, otp) {
      const rendered = await hw101SignInCodeEmail(otp, CODE_MINUTES);
      await mailer.send({ to: email, kind: 'hw101-sign-in-code', from: INVITE_FROM, replyTo: INVITE_ADDRESS, ...rendered });
    },
    bannedUserMessage: `This account is disabled. Write to ${INVITE_ADDRESS} if you think this is a mistake.`,
  });
}

function siteAuth({ db, clock = systemClock }: Pick<AuthDeps, 'db' | 'clock'>, site: SiteAuth) {
  const secure = site.baseUrl.startsWith('https://');
  return betterAuth({
    appName: site.appName,
    baseURL: site.baseUrl,
    basePath: '/api/auth',
    secret: site.secret,
    trustedOrigins: [site.baseUrl],
    telemetry: { enabled: false },
    database: drizzleAdapter(db, { provider: 'pg', usePlural: true, schema: { users, sessions, accounts, verifications } }),
    emailAndPassword: { enabled: false },
    socialProviders: {
      ...(site.google ? { google: { ...site.google, prompt: 'select_account' as const } } : {}),
      ...(site.github ? { github: site.github } : {}),
    },
    account: {
      accountLinking: { enabled: true, trustedProviders: ['google', 'github', 'email-otp'] },
    },
    session: {
      expiresIn: 30 * DAY,
      updateAge: DAY,
      additionalFields: {
        // Two-step sign-in: set when the Account has an authenticator; cleared by the code (auth/mfa.ts).
        mfaPending: { type: 'boolean', required: false, defaultValue: false, input: false },
      },
    },
    user: {
      additionalFields: {
        termsVersion: { type: 'string', required: false, input: false },
        termsAcceptedAt: { type: 'date', required: false, input: false },
      },
    },
    hooks: {
      // Signing in with an emailed code proves the address works again: lift the undeliverable mark.
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.path === '/sign-in/email-otp' && ctx.context.newSession) {
          await markDeliverable(db, ctx.context.newSession.user.id);
          await clearMarketingBounce(db, ctx.context.newSession.user.id);
        }
      }),
    },
    databaseHooks: {
      user: {
        create: {
          // Creating an Account on hwdojo.com means accepting the Terms shown on its sign-in screen.
          // On hw101.me it doesn't: those Accounts are asked on their first sign-in at hwdojo.com.
          before: async (user) => ({
            data: {
              ...user,
              name: user.name?.trim() || user.email.split('@')[0] || 'Learner',
              ...(site.termsVersion ? { termsVersion: site.termsVersion, termsAcceptedAt: clock.now() } : {}),
            },
          }),
        },
      },
      session: {
        create: {
          // Minimal Account data: no IP address or user agent kept with sessions. Every way in (an
          // emailed code, Google, GitHub) creates a session here, so two-step sign-in can't be skipped:
          // an Account with an authenticator gets a pending session until the code is entered.
          before: async (session) => {
            const [mfa] = await db.select({ on: userMfa.enabledAt }).from(userMfa).where(eq(userMfa.userId, session.userId));
            return { data: { ...session, ipAddress: null, userAgent: null, mfaPending: Boolean(mfa?.on) } };
          },
        },
      },
    },
    rateLimit: {
      enabled: true,
      storage: 'memory',
      window: 60,
      max: 100,
      customRules: {
        // Every page load asks for the session (the top-bar badge); it reveals nothing and must not be throttled,
        // or a classroom behind one IP would appear signed out.
        '/get-session': false,
        '/email-otp/send-verification-otp': { window: 10 * 60, max: 10 },
        '/sign-in/email-otp': { window: 60, max: 10 },
      },
    },
    advanced: {
      cookiePrefix: site.cookiePrefix,
      useSecureCookies: secure,
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
    },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: CODE_MINUTES * 60,
        allowedAttempts: 5,
        storeOTP: 'hashed',
        rateLimit: { window: 10 * 60, max: 10 },
        async sendVerificationOTP({ email, otp, type }) {
          if (type !== 'sign-in') return;
          await site.sendCode(email, otp);
        },
      }),
      admin({ bannedUserMessage: site.bannedUserMessage }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
