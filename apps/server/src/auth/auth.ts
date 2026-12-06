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
import { signInCodeEmail } from '../email/templates.ts';
import { accounts, sessions, userMfa, users, verifications } from '../schema.ts';

export const CODE_MINUTES = 10;
const DAY = 24 * 60 * 60;

export interface AuthDeps {
  db: Db;
  config: Config;
  mailer: Mailer;
  clock?: Clock;
}

/**
 * Better Auth: Google, GitHub and email one-time codes; no passwords. Sign-in
 * methods that share a verified email link to the same Account. Rolling
 * sessions of about 30 days. Admins disable Accounts through the admin plugin.
 */
export function createAuth({ db, config, mailer, clock = systemClock }: AuthDeps) {
  const secure = config.baseUrl.startsWith('https://');
  return betterAuth({
    appName: 'hwdojo',
    baseURL: config.baseUrl,
    basePath: '/api/auth',
    secret: config.authSecret,
    trustedOrigins: [config.baseUrl],
    telemetry: { enabled: false },
    database: drizzleAdapter(db, { provider: 'pg', usePlural: true, schema: { users, sessions, accounts, verifications } }),
    emailAndPassword: { enabled: false },
    socialProviders: {
      ...(config.google ? { google: { ...config.google, prompt: 'select_account' as const } } : {}),
      ...(config.github ? { github: config.github } : {}),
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
          // Creating an Account means accepting the Terms shown on the sign-in screen.
          before: async (user) => ({
            data: {
              ...user,
              name: user.name?.trim() || user.email.split('@')[0] || 'Learner',
              termsVersion: config.termsVersion,
              termsAcceptedAt: clock.now(),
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
      cookiePrefix: 'hwdojo',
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
          const rendered = await signInCodeEmail(otp, CODE_MINUTES);
          await mailer.send({ to: email, kind: 'sign-in-code', ...rendered });
        },
      }),
      admin({
        bannedUserMessage: 'This Account is disabled. Contact support@hwdojo.com if you think this is a mistake.',
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
