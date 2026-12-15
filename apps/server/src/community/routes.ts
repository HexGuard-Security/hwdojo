import { Hono } from 'hono';
import { codeOf, mfaStatus } from '../account/routes.ts';
import type { Mfa } from '../auth/mfa.ts';
import type { RawSession } from '../auth/mfa-gate.ts';

export interface CommunityRouteDeps {
  /** hw101.me's origin: every write must come from it. */
  origin: string;
  /** Which sign-in providers hw101.me offers (its own GitHub app; Google once its callback is added). */
  providers: ('google' | 'github')[];
  mfa: Mfa;
  /** hw101.me's session as Better Auth returns it, pending two-step sign-in included. */
  rawSessionOf(request: Request): Promise<RawSession | null>;
}

/** /api/community on hw101.me (plan 2): sign-in options and the second step of signing in. */
export function communityRoutes({ origin, providers, mfa, rawSessionOf }: CommunityRouteDeps) {
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('origin') !== origin) return c.json({ code: 'BAD_ORIGIN' }, 403);
    await next();
  });

  app.get('/sign-in-options', (c) => c.json({ providers }));

  // The second step of signing in: the session exists but is pending until the authenticator code.
  app.get('/two-step', async (c) => {
    const raw = await rawSessionOf(c.req.raw);
    return c.json({ pending: Boolean(raw?.session.mfaPending) });
  });
  app.post('/two-step', async (c) => {
    const raw = await rawSessionOf(c.req.raw);
    if (!raw?.session.mfaPending) return c.json({ code: 'NOT_PENDING' }, 409);
    const parsed = await codeOf(c);
    if (!parsed.success) return c.json({ code: 'WRONG_CODE' }, 400);
    const result = await mfa.completeSignIn(raw.user.id, raw.session.id, parsed.data.code);
    return result === 'ok' ? c.json({ ok: true }) : c.json({ code: result }, mfaStatus[result]);
  });
  return app;
}
