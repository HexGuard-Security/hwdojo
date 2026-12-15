import type { Mfa, MfaError } from '../auth/mfa.ts';
import type { RawSession } from '../auth/mfa-gate.ts';
import type { Clock } from '@hwdojo/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { CONSENT_TEXT, CONSENT_WORDING, type MarketingConsent } from '../marketing/consent.ts';
import { hasTerms } from './terms.ts';
import type { AccountError, AccountService } from './service.ts';

/** Deleting needs a sign-in from the last 10 minutes, on top of the confirmation. */
export const FRESH_SIGN_IN_MS = 10 * 60 * 1000;

type Me = { id: string; sessionCreatedAt: Date };
type Env = { Variables: { me: Me } };

const status: Record<AccountError, 400 | 401 | 404 | 409 | 429> = {
  NOT_FOUND: 404,
  SAME_EMAIL: 400,
  EMAIL_TAKEN: 409,
  TOO_MANY: 429,
  NO_CHANGE_PENDING: 409,
  EXPIRED: 409,
  WRONG_CODE: 400,
  LAST_ADMIN: 409,
};

/** How two-step sign-in's errors are answered (also on hw101.me, community/routes.ts). */
export const mfaStatus: Record<MfaError, 400 | 404 | 409 | 429> = { NOT_SET_UP: 409, ALREADY_ON: 409, NOT_ON: 409, WRONG_CODE: 400, LOCKED: 429 };
/** An authenticator or backup code in a request body. */
export const codeOf = async (c: { req: { json(): Promise<unknown> } }) => z.object({ code: z.string().trim().min(6).max(20) }).safeParse(await c.req.json().catch(() => null));

/** /api/account/{settings, email, email/confirm, export, delete, marketing}: the signed-in Learner's own Account. */
export function accountRoutes(
  service: AccountService,
  opts: {
    clock: Clock;
    origin: string;
    meOf(request: Request): Promise<Me | null>;
    /** As meOf, but also an Account that hasn't accepted HWDOJO's Terms yet (plan 2): for export and delete. */
    signedInOf?(request: Request): Promise<Me | null>;
    consent?: MarketingConsent;
    mfa?: Mfa;
    rawSessionOf?: (request: Request) => Promise<RawSession | null>;
    /** HWDOJO's Terms for Accounts made on hw101.me (plan 2): the version in effect, and accepting it. */
    terms?: { version: string; accept(userId: string, version: string): Promise<void> };
  },
) {
  const app = new Hono<Env>();
  // Downloading your data and deleting the Account never wait for HWDOJO's Terms (an Account made on
  // hw101.me may want to leave instead of accepting them): those two take any finished sign-in.
  const withoutTerms = new Set(['/export', '/delete']);
  for (const path of ['/settings', '/email', '/email/confirm', '/export', '/delete', '/marketing', '/mfa', '/mfa/setup', '/mfa/enable', '/mfa/backup-codes', '/mfa/disable']) {
    app.use(path, async (c, next) => {
      c.header('Cache-Control', 'no-store');
      if (c.req.method === 'POST' && c.req.header('origin') !== opts.origin) return c.json({ code: 'BAD_ORIGIN' }, 403);
      const me = withoutTerms.has(path) && opts.signedInOf ? await opts.signedInOf(c.req.raw) : await opts.meOf(c.req.raw);
      if (!me) return c.json({ code: 'SIGN_IN_REQUIRED' }, 401);
      c.set('me', me);
      await next();
    });
  }

  // The Terms step (plan 2): signed in (two-step done) but without HWDOJO's Terms, so not "me" yet.
  const terms = opts.terms;
  if (terms && opts.rawSessionOf) {
    const rawOf = opts.rawSessionOf;
    app.use('/terms', async (c, next) => {
      c.header('Cache-Control', 'no-store');
      if (c.req.method === 'POST' && c.req.header('origin') !== opts.origin) return c.json({ code: 'BAD_ORIGIN' }, 403);
      await next();
    });
    app.get('/terms', async (c) => {
      const raw = await rawOf(c.req.raw);
      const user = raw && !raw.session.mfaPending ? (raw.user as RawSession['user'] & { termsVersion?: string | null }) : null;
      return c.json({ version: terms.version, accepted: user ? hasTerms(user) : false });
    });
    app.post('/terms', async (c) => {
      const raw = await rawOf(c.req.raw);
      if (!raw || raw.session.mfaPending) return c.json({ code: 'SIGN_IN_REQUIRED' }, 401);
      const parsed = z.object({ version: z.string().max(40) }).strict().safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      if (hasTerms(raw.user as { termsVersion?: string | null })) return c.json({ ok: true });
      if (parsed.data.version !== terms.version) return c.json({ code: 'TERMS_CHANGED' }, 409);
      await terms.accept(raw.user.id, terms.version);
      return c.json({ ok: true });
    });
  }

  app.get('/settings', async (c) => {
    const s = await service.settings(c.get('me').id);
    return s ? c.json(s) : c.json({ code: 'NOT_FOUND' }, 404);
  });

  const settingsBody = z.object({ name: z.string().trim().min(1).max(80).optional(), fullName: z.string().trim().max(120).nullable().optional(), passReminders: z.boolean().optional() }).strict();
  app.post('/settings', async (c) => {
    const parsed = settingsBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'BAD_REQUEST', fields: [...new Set(parsed.error.issues.map((i) => String(i.path[0])))] }, 400);
    await service.updateSettings(c.get('me').id, parsed.data);
    return c.json(await service.settings(c.get('me').id));
  });

  // Product news and new Labs (#169): the switch in settings, and the one-time question.
  const consent = opts.consent;
  if (consent) {
    app.get('/marketing', async (c) => {
      const status = await consent.status(c.get('me').id);
      return status ? c.json({ ...status, wording: CONSENT_WORDING, text: CONSENT_TEXT }) : c.json({ code: 'NOT_FOUND' }, 404);
    });
    app.post('/marketing', async (c) => {
      const parsed = z.object({ subscribed: z.boolean(), method: z.enum(['settings', 'question']) }).strict().safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
      const error = await consent.set(c.get('me').id, parsed.data.subscribed, parsed.data.method);
      return error ? c.json({ code: error }, error === 'NOT_FOUND' ? 404 : 409) : c.json(await consent.status(c.get('me').id));
    });
  }

  // Two-step sign-in (an authenticator app): set up, turn on with the first code, new backup codes,
  // turn off. Each change after setup needs a current code.
  const mfa = opts.mfa;
  const rawSessionOf = opts.rawSessionOf;
  if (mfa && rawSessionOf) {
    app.get('/mfa', async (c) => c.json(await mfa.status(c.get('me').id)));
    app.post('/mfa/setup', async (c) => {
      const result = await mfa.setup(c.get('me').id);
      return typeof result === 'string' ? c.json({ code: result }, mfaStatus[result]) : c.json(result);
    });
    for (const [path, run] of [
      ['/mfa/enable', (id: string, code: string) => mfa.enable(id, code)],
      ['/mfa/backup-codes', (id: string, code: string) => mfa.regenerate(id, code)],
      [
        '/mfa/disable',
        async (id: string, code: string) => {
          const r = await mfa.disable(id, code);
          return r === 'ok' ? { ok: true } : r;
        },
      ],
    ] as const) {
      app.post(path, async (c) => {
        const parsed = await codeOf(c);
        if (!parsed.success) return c.json({ code: 'WRONG_CODE' }, 400);
        const result = await run(c.get('me').id, parsed.data.code);
        return typeof result === 'string' ? c.json({ code: result }, mfaStatus[result]) : c.json(result);
      });
    }

    // The second step of signing in: the session exists but is pending, so it isn't "me" yet.
    app.use('/mfa/challenge', async (c, next) => {
      c.header('Cache-Control', 'no-store');
      if (c.req.method === 'POST' && c.req.header('origin') !== opts.origin) return c.json({ code: 'BAD_ORIGIN' }, 403);
      await next();
    });
    app.get('/mfa/challenge', async (c) => {
      const raw = await rawSessionOf(c.req.raw);
      return c.json({ pending: Boolean(raw?.session.mfaPending) });
    });
    app.post('/mfa/challenge', async (c) => {
      const raw = await rawSessionOf(c.req.raw);
      if (!raw?.session.mfaPending) return c.json({ code: 'NOT_PENDING' }, 409);
      const parsed = await codeOf(c);
      if (!parsed.success) return c.json({ code: 'WRONG_CODE' }, 400);
      const result = await mfa.completeSignIn(raw.user.id, raw.session.id, parsed.data.code);
      return result === 'ok' ? c.json({ ok: true }) : c.json({ code: result }, mfaStatus[result]);
    });
  }

  const emailBody = z.object({ email: z.string().trim().toLowerCase().max(254).pipe(z.email()) });
  app.post('/email', async (c) => {
    const parsed = emailBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
    const error = await service.startEmailChange(c.get('me').id, parsed.data.email);
    return error ? c.json({ code: error }, status[error]) : c.json({ ok: true, sentTo: parsed.data.email });
  });

  const codeBody = z.object({ code: z.string().trim().regex(/^\d{6}$/) });
  app.post('/email/confirm', async (c) => {
    const parsed = codeBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'WRONG_CODE' }, 400);
    const result = await service.confirmEmailChange(c.get('me').id, parsed.data.code);
    return typeof result === 'string' ? c.json({ code: result }, status[result]) : c.json({ ok: true, email: result.email });
  });

  app.get('/export', async (c) => {
    const data = await service.export(c.get('me').id);
    if (!data) return c.json({ code: 'NOT_FOUND' }, 404);
    c.header('Content-Disposition', `attachment; filename="hwdojo-account-${data.exportedAt.slice(0, 10)}.json"`);
    return c.json(data);
  });

  const deleteBody = z.object({ confirm: z.literal('DELETE') });
  app.post('/delete', async (c) => {
    if (!deleteBody.safeParse(await c.req.json().catch(() => null)).success) return c.json({ code: 'CONFIRMATION_REQUIRED' }, 400);
    if (opts.clock.now().getTime() - c.get('me').sessionCreatedAt.getTime() > FRESH_SIGN_IN_MS) return c.json({ code: 'RECENT_SIGN_IN_REQUIRED' }, 401);
    const error = await service.delete(c.get('me').id);
    return error ? c.json({ code: error }, status[error]) : c.json({ ok: true });
  });

  return app;
}
