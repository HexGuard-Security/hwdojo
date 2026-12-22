import type { MiddlewareHandler } from 'hono';

/** A session as Better Auth returns it, with the two-step flag. */
export type RawSession = { user: { id: string; email: string; role?: string | null; banned?: boolean | null }; session: { id: string; createdAt: Date | string; mfaPending?: boolean | null } };

/** While the code is pending, only signing in, the code step itself and signing out work. */
const OPEN_WHILE_PENDING = [/^\/api\/auth\/sign-out$/, /^\/api\/auth\/sign-in\//, /^\/api\/auth\/email-otp\//, /^\/api\/auth\/callback\//, /^\/api\/auth\/error$/];

/**
 * In front of Better Auth: a session waiting for its authenticator code isn't a sign-in yet. The
 * session lookup answers "signed out" (so every page treats the visitor as such), and every other
 * Better Auth endpoint refuses it.
 */
export function mfaGate(rawSessionOf: (request: Request) => Promise<RawSession | null>): MiddlewareHandler {
  return async (c, next) => {
    if (!/session_token=/.test(c.req.header('cookie') ?? '')) return next();
    if (OPEN_WHILE_PENDING.some((p) => p.test(c.req.path))) return next();
    const raw = await rawSessionOf(c.req.raw);
    if (!raw?.session.mfaPending) return next();
    if (c.req.path === '/api/auth/get-session') return c.json(null);
    return c.json({ code: 'MFA_REQUIRED' }, 403);
  };
}

/** Open to an Account without HWDOJO's Terms: the session lookup (the site asks from it), signing in and out. */
const OPEN_WITHOUT_TERMS = [/^\/api\/auth\/get-session$/, ...OPEN_WHILE_PENDING];

/**
 * hwdojo.com only (plan 2): an Account made on hw101.me hasn't accepted HWDOJO's Terms. Until it does
 * (POST /api/account/terms), Better Auth's endpoints other than the session lookup and signing in and
 * out refuse it, as the rest of hwdojo.com treats it as signed out.
 */
export function termsGate(rawSessionOf: (request: Request) => Promise<RawSession | null>, hasTerms: (user: RawSession['user']) => boolean): MiddlewareHandler {
  return async (c, next) => {
    if (!/session_token=/.test(c.req.header('cookie') ?? '')) return next();
    if (OPEN_WITHOUT_TERMS.some((p) => p.test(c.req.path))) return next();
    const raw = await rawSessionOf(c.req.raw);
    if (!raw || raw.session.mfaPending || hasTerms(raw.user)) return next();
    return c.json({ code: 'TERMS_REQUIRED' }, 403);
  };
}
