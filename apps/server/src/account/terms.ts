import { and, eq, isNull } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { users } from '../schema.ts';

/**
 * HWDOJO's Terms for an Account made on hw101.me (plan 2): it has none until it accepts them on
 * hwdojo.com, and until then hwdojo.com treats it as signed out (services.ts). Accepting stamps the
 * version in effect and the time, once; an Account that already has Terms is left as it is.
 */
export async function acceptTerms(db: Db, userId: string, version: string, now: Date): Promise<void> {
  await db
    .update(users)
    .set({ termsVersion: version, termsAcceptedAt: now })
    .where(and(eq(users.id, userId), isNull(users.termsVersion)));
}

/** Whether a session's Account has accepted HWDOJO's Terms (every Account made on hwdojo.com has). */
export const hasTerms = (user: { termsVersion?: string | null }) => typeof user.termsVersion === 'string' && user.termsVersion !== '';
