import { resolve } from 'node:path';
import { january2027Directory } from './magazine.ts';
import { mediaDirFor } from './content/media.ts';

export type AppEnv = 'production' | 'staging' | 'test' | 'development';
export type MailTransport = 'resend' | 'staging' | 'sink';

export interface Config {
  appEnv: AppEnv;
  port: number;
  host: string;
  databaseUrl: string;
  staticDir: string;
  /** Server-only output of the content build (Checkpoint answers, the Lesson list). */
  serverManifest: string;
  /** The content directory the manifest's file paths (Lab firmware) are relative to. */
  contentDir: string;
  /** Media library originals, by content hash (#153). */
  mediaDir: string;
  /** How long an editor must go quiet before Take over (#148); shortened only in tests. */
  lockQuietMs?: number;
  /** Public origin, e.g. https://hwdojo.com. */
  baseUrl: string;
  /**
   * hw101.me (ADR 0009): its public origin, its host as requests name it (lowercase, no port) and its static build.
   * Its sign-in (plan 2): its own GitHub OAuth app (one app has one callback), and Google (the same client as
   * hwdojo's) only once hw101.me's callback address is added to it.
   */
  hw101: { baseUrl: string; host: string; staticDir: string; january2027Dir?: string; github?: { clientId: string; clientSecret: string }; google: boolean };
  authSecret: string;
  google?: { clientId: string; clientSecret: string };
  github?: { clientId: string; clientSecret: string };
  mail: { transport: MailTransport; resendApiKey?: string; stagingAllowlist: string[]; resendWebhookSecret?: string; /** Full access, to read answers to Support replies. Absent: answers go to support@ only. */ receivingApiKey?: string };
  /** Campaigns (#170): the second Resend account, sending from news.hwdojo.com. Absent until the owner sets it up. */
  marketing?: { resendApiKey: string; webhookSecret?: string };
  /** Campaigns (#171): the Privacy Policy version covering marketing email (Send is off until it's in effect), and the plan's daily cap. */
  campaigns: { privacyVersion: string | null; dailyCap: number | null };
  /** Absent only in test and development, where Turnstile is skipped. */
  turnstileSecret?: string;
  /** Version (effective date) of the Terms a new Account accepts. */
  termsVersion: string;
  /** Per-environment secret Flags are derived from (ADR 0003). Never in git. */
  flagKey: string;
  /** Which provider takes each currency: off until its provider is set up. */
  payments: {
    INR: 'fake' | 'razorpay' | 'paddle' | 'off';
    USD: 'fake' | 'razorpay' | 'paddle' | 'off';
    fakeSecret?: string;
    /** Razorpay test mode and the Paddle sandbox, each present only when all its values are. payments/providers.ts never uses them in production. */
    razorpay?: { keyId: string; keySecret: string; webhookSecret: string };
    paddle?: { apiKey: string; webhookSecret: string };
    /** The names, never the values, of each one's variables that aren't set. */
    missing: { razorpay: string[]; paddle: string[] };
  };
  /** Shared secret for reading the test mail sink (never set in production). */
  testSinkToken?: string;
  /** Sentry project DSN: errors from the server and the browser are reported there (scrubbed). */
  sentryDsn?: string;
  /** Search Console (#160): a service-account key file and the property; absent until the owner sets them up. */
  searchConsole?: { credentialsFile: string; site: string };
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Missing required environment variable ${name}`);
  return value;
}

function pair(env: NodeJS.ProcessEnv, prefix: string) {
  const clientId = env[`${prefix}_CLIENT_ID`];
  const clientSecret = env[`${prefix}_CLIENT_SECRET`];
  return clientId && clientSecret ? { clientId, clientSecret } : undefined;
}

function providerSettings(env: NodeJS.ProcessEnv): Pick<Config['payments'], 'razorpay' | 'paddle' | 'missing'> {
  const { RAZORPAY_KEY_ID: keyId, RAZORPAY_KEY_SECRET: keySecret, RAZORPAY_WEBHOOK_SECRET: razorpayWebhook, PADDLE_API_KEY: apiKey, PADDLE_WEBHOOK_SECRET: paddleWebhook } = env;
  const unset = (...names: string[]) => names.filter((name) => !env[name]);
  return {
    ...(keyId && keySecret && razorpayWebhook ? { razorpay: { keyId, keySecret, webhookSecret: razorpayWebhook } } : {}),
    ...(apiKey && paddleWebhook ? { paddle: { apiKey, webhookSecret: paddleWebhook } } : {}),
    missing: {
      razorpay: unset('RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET'),
      paddle: unset('PADDLE_API_KEY', 'PADDLE_WEBHOOK_SECRET'),
    },
  };
}

function hw101Settings(env: NodeJS.ProcessEnv, appEnv: AppEnv): Config['hw101'] {
  const baseUrl = env.HW101_BASE_URL ?? (appEnv === 'production' ? 'https://hw101.me' : `http://hw101.localhost:${env.PORT ?? 4173}`);
  const github = pair(env, 'HW101_GITHUB');
  return {
    baseUrl,
    host: new URL(baseUrl).hostname.toLowerCase(),
    staticDir: resolve(env.HW101_STATIC_DIR ?? resolve(import.meta.dirname, '../../hw101/dist')),
    ...(github ? { github } : {}),
    google: env.HW101_GOOGLE === 'on',
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const appEnv = (env.APP_ENV ?? 'development') as AppEnv;
  if (!['production', 'staging', 'test', 'development'].includes(appEnv)) throw new Error(`Unknown APP_ENV ${appEnv}`);
  const deployed = appEnv === 'production' || appEnv === 'staging';
  const transport = (env.MAIL_TRANSPORT ?? (deployed ? 'resend' : 'sink')) as MailTransport;

  const google = pair(env, 'GOOGLE');
  const github = pair(env, 'GITHUB');
  const resendApiKey = env.RESEND_API_KEY;
  const resendWebhookSecret = env.RESEND_WEBHOOK_SECRET;
  const turnstileSecret = deployed ? required(env, 'TURNSTILE_SECRET') : env.TURNSTILE_SECRET;
  const testSinkToken = env.TEST_SINK_TOKEN;

  const routeFor = (cur: string): Config['payments']['INR'] => {
    const v = env[`PAYMENTS_${cur}`] ?? (appEnv === 'production' ? 'off' : 'fake');
    if (!['fake', 'razorpay', 'paddle', 'off'].includes(v)) throw new Error(`Unknown PAYMENTS_${cur}=${v}`);
    if (appEnv === 'production' && v === 'fake') throw new Error('Production never uses the fake payment provider');
    return v as Config['payments']['INR'];
  };

  if (appEnv === 'production') {
    // Production only ever sends real email, and never exposes the test sink.
    if (transport !== 'resend') throw new Error('Production must use MAIL_TRANSPORT=resend');
    if (testSinkToken) throw new Error('TEST_SINK_TOKEN must not be set in production');
  }
  if (transport !== 'sink' && !resendApiKey) throw new Error('RESEND_API_KEY is required unless MAIL_TRANSPORT=sink');

  const staticDir = resolve(env.STATIC_DIR ?? resolve(import.meta.dirname, '../../site/dist'));
  const hw101 = hw101Settings(env, appEnv);
  const january2027Dir = january2027Directory(env, [staticDir, hw101.staticDir]);
  if (january2027Dir) hw101.january2027Dir = january2027Dir;

  return {
    appEnv,
    port: Number(env.PORT ?? 4173),
    host: env.HOST ?? '127.0.0.1',
    databaseUrl: required(env, 'DATABASE_URL'),
    staticDir,
    serverManifest: resolve(env.SERVER_MANIFEST ?? resolve(import.meta.dirname, '../../../build/server-manifest.json')),
    contentDir: resolve(env.CONTENT_DIR ?? resolve(import.meta.dirname, '../../../content')),
    mediaDir: mediaDirFor(env),
    campaigns: { privacyVersion: env.MARKETING_PRIVACY_VERSION ?? null, dailyCap: Number(env.MARKETING_DAILY_CAP) > 0 ? Number(env.MARKETING_DAILY_CAP) : null },
    ...(env.MARKETING_RESEND_API_KEY ? { marketing: { resendApiKey: env.MARKETING_RESEND_API_KEY, ...(env.MARKETING_RESEND_WEBHOOK_SECRET ? { webhookSecret: env.MARKETING_RESEND_WEBHOOK_SECRET } : {}) } } : {}),
    ...(appEnv === 'test' && env.CONTENT_LOCK_QUIET_MS ? { lockQuietMs: Number(env.CONTENT_LOCK_QUIET_MS) } : {}),
    baseUrl: env.BASE_URL ?? `http://127.0.0.1:${env.PORT ?? 4173}`,
    hw101,
    authSecret: deployed ? required(env, 'AUTH_SECRET') : (env.AUTH_SECRET ?? 'development-only-secret-not-for-deploys-000'),
    ...(google ? { google } : {}),
    ...(github ? { github } : {}),
    mail: {
      transport,
      ...(resendApiKey ? { resendApiKey } : {}),
      stagingAllowlist: (env.MAIL_STAGING_ALLOWLIST ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
      ...(resendWebhookSecret ? { resendWebhookSecret } : {}),
      // Without the webhook nothing would arrive, so both are needed.
      ...(resendWebhookSecret && env.RESEND_RECEIVING_API_KEY ? { receivingApiKey: env.RESEND_RECEIVING_API_KEY } : {}),
    },
    ...(turnstileSecret ? { turnstileSecret } : {}),
    termsVersion: env.TERMS_VERSION ?? '2026-12-01',
    payments: {
      INR: routeFor('INR'),
      USD: routeFor('USD'),
      ...(appEnv !== 'production' ? { fakeSecret: env.FAKE_PAYMENTS_SECRET ?? 'development-only-fake-payments-secret' } : {}),
      ...providerSettings(env),
    },
    flagKey: deployed ? required(env, 'FLAG_KEY') : (env.FLAG_KEY ?? 'development-only-flag-key-not-for-deploys'),
    ...(testSinkToken ? { testSinkToken } : {}),
    ...(env.SENTRY_DSN ? { sentryDsn: env.SENTRY_DSN } : {}),
    ...(env.GSC_CREDENTIALS_FILE ? { searchConsole: { credentialsFile: env.GSC_CREDENTIALS_FILE, site: env.GSC_SITE ?? 'sc-domain:hwdojo.com' } } : {}),
  };
}
