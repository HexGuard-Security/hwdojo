import type { Clock } from '@hwdojo/shared';
import { and, desc, eq, gte, inArray, or } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { markDeliverable } from '../email/deliverability.ts';
import { RECORD_DAYS } from '../email/record.ts';
import { adminActions, emailLog, users } from '../schema.ts';

/**
 * Email problems (spec #139, ticket #166), under Support: Accounts whose mail bounced or was
 * reported as spam. They get nothing but sign-in codes until they sign in with a code again, or an
 * Admin chooses Allow email again (an Admin action with a reason).
 */
export class EmailProblems {
  private readonly db: Db;
  private readonly clock: Clock;
  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  async list() {
    const since = new Date(this.clock.now().getTime() - RECORD_DAYS * 86_400_000);
    const problems = await this.db
      .select({ userId: emailLog.userId, kind: emailLog.kind, status: emailLog.status, at: emailLog.updatedAt })
      .from(emailLog)
      .where(and(inArray(emailLog.status, ['bounced', 'complained']), gte(emailLog.updatedAt, since)))
      .orderBy(desc(emailLog.updatedAt));
    const flaggedOrProblem = await this.db
      .select({ id: users.id, email: users.email, undeliverable: users.emailUndeliverable })
      .from(users)
      .where(or(eq(users.emailUndeliverable, true), inArray(users.id, [...new Set(problems.map((p) => p.userId).filter((x): x is string => Boolean(x)))].concat(['']))));
    return flaggedOrProblem.map((u) => {
      const latest = problems.find((p) => p.userId === u.id);
      return { userId: u.id, email: u.email, undeliverable: u.undeliverable, problem: latest ? { status: latest.status, kind: latest.kind, at: latest.at.toISOString() } : null };
    });
  }

  /** Clears the undeliverable flag: email flows again. Recorded as an Admin action. */
  async allow(userId: string, actorId: string, reason: string): Promise<'NOT_FOUND' | 'NOT_FLAGGED' | null> {
    const [u] = await this.db.select({ id: users.id, flagged: users.emailUndeliverable }).from(users).where(eq(users.id, userId));
    if (!u) return 'NOT_FOUND';
    if (!u.flagged) return 'NOT_FLAGGED';
    await markDeliverable(this.db, userId);
    await this.db.insert(adminActions).values({ actorId, targetId: userId, action: 'email-allow', details: {}, reason, createdAt: this.clock.now() });
    return null;
  }
}
