import { type Clock, systemClock } from '@hwdojo/shared';
import { and, count, eq, gte, lt } from 'drizzle-orm';
import type { MiddlewareHandler } from 'hono';
import type { Db } from '../db.ts';
import { isTestAddress } from '../email/mailer.ts';
import { emailCodeRequests } from '../schema.ts';
import type { TurnstileVerifier } from './turnstile.ts';

export const SEND_CODE_PATH = '/api/auth/email-otp/send-verification-otp';

/** Per-email limits on requesting sign-in codes (the per-IP limit is Better Auth's). */
export const EMAIL_LIMITS = [
  { windowMs: 15 * 60 * 1000, max: 3 },
  { windowMs: 24 * 60 * 60 * 1000, max: 10 },
];

/**
 * In front of "send me a code": Turnstile, then the per-email limit.
 * OAuth sign-ins never pass through here.
 */
export function sendCodeGuard({
  db,
  turnstile,
  clock = systemClock,
  skipTurnstileForTestAddresses = false,
}: {
  db: Db;
  turnstile: TurnstileVerifier;
  clock?: Clock;
  /**
   * Outside production only: test-domain addresses (whose mail never leaves the
   * platform) skip Turnstile, so the staging smoke suite can sign in.
   */
  skipTurnstileForTestAddresses?: boolean;
}): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.method !== 'POST' || c.req.path !== SEND_CODE_PATH) return next();

    let email = '';
    try {
      const body = (await c.req.raw.clone().json()) as { email?: unknown };
      email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    } catch {
      // Better Auth answers malformed bodies itself.
    }

    const ip = c.req.header('cf-connecting-ip');
    const skip = skipTurnstileForTestAddresses && email !== '' && isTestAddress(email);
    if (!skip && !(await turnstile(c.req.header('x-turnstile-token'), ip))) {
      return c.json({ code: 'TURNSTILE_FAILED', message: 'Please complete the check and try again.' }, 403);
    }
    if (email) {
      const now = clock.now();
      for (const { windowMs, max } of EMAIL_LIMITS) {
        const since = new Date(now.getTime() - windowMs);
        const [row] = await db
          .select({ n: count() })
          .from(emailCodeRequests)
          .where(and(eq(emailCodeRequests.email, email), gte(emailCodeRequests.requestedAt, since)));
        if ((row?.n ?? 0) >= max) {
          c.header('Retry-After', String(Math.ceil(windowMs / 1000)));
          return c.json({ code: 'TOO_MANY_CODES', message: 'Too many codes requested for this email. Try again later.' }, 429);
        }
      }
      await db.insert(emailCodeRequests).values({ email, requestedAt: now });
      const longest = Math.max(...EMAIL_LIMITS.map((l) => l.windowMs));
      await db
        .delete(emailCodeRequests)
        .where(and(eq(emailCodeRequests.email, email), lt(emailCodeRequests.requestedAt, new Date(now.getTime() - longest))));
    }
    return next();
  };
}
