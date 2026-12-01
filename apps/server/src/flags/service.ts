import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ServerManifest } from '@hwdojo/content';
import type { Clock } from '@hwdojo/shared';
import { encodingFor, findAll, encodedPlaceholder, normaliseSubmission, patchFlag } from '@hwdojo/shared/flags';
import { and, count, eq, gte, ne, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { benchOpens, flagAttempts, itemProgress, sharingEvents } from '../schema.ts';

type Lab = ServerManifest['labs'][number];

/** Submission limits (ADR 0003): per Account per Lab, and across all Labs. */
export const LIMITS = [
  { scope: 'lab' as const, windowMs: 60_000, max: 10 },
  { scope: 'all' as const, windowMs: 60 * 60_000, max: 60 },
];

export type SubmitResult = { status: 'correct' } | { status: 'wrong' } | { status: 'limited'; retryAfterSeconds: number };

/**
 * Per-Learner Flags. A Flag is derived from the environment's key, the Account,
 * the Lab and the Lab's Flag version, and is never stored. Only the server
 * knows it; it reaches the Learner only inside their patched firmware.
 */
export class Flags {
  private db: Db;
  private key: string;
  private clock: Clock;

  constructor(db: Db, key: string, clock: Clock) {
    this.db = db;
    this.key = key;
    this.clock = clock;
  }

  /** The Learner's Flag body: <word>_<16 hex>. */
  flagBody(userId: string, lab: Lab): string {
    const mac = createHmac('sha256', this.key).update(`${userId}\n${lab.slug}\nv${lab.flag.version}`).digest('hex');
    return `${lab.flag.word}_${mac.slice(0, 16)}`;
  }

  flagFor(userId: string, lab: Lab): string {
    return `hwdojo{${this.flagBody(userId, lab)}}`;
  }

  /** The firmware image with this Learner's Flag encoded over the placeholder. */
  patchedImage(image: Uint8Array, userId: string, lab: Lab): Uint8Array {
    const encoding = encodingFor(lab.flag.encoding);
    if (!encoding) throw new Error(`Lab ${lab.slug}: unknown encoding ${lab.flag.encoding}`);
    const offsets = findAll(image, encodedPlaceholder(lab.flag.length, encoding));
    if (offsets.length !== 1) throw new Error(`Lab ${lab.slug}: Flag placeholder found ${offsets.length} times`);
    return patchFlag(image, offsets[0] ?? 0, this.flagFor(userId, lab), encoding);
  }

  async recordBenchOpen(userId: string, lab: string): Promise<void> {
    await this.db.insert(benchOpens).values({ userId, lab, firstOpenedAt: this.clock.now() }).onConflictDoNothing();
  }

  async isComplete(userId: string, lab: string): Promise<boolean> {
    const [row] = await this.db
      .select({ state: itemProgress.state })
      .from(itemProgress)
      .where(and(eq(itemProgress.userId, userId), eq(itemProgress.kind, 'lab'), eq(itemProgress.path, ''), eq(itemProgress.item, lab)));
    return row?.state === 'complete';
  }

  async submit(userId: string, lab: Lab, input: string): Promise<SubmitResult> {
    const now = this.clock.now();
    for (const limit of LIMITS) {
      const since = new Date(now.getTime() - limit.windowMs);
      const [row] = await this.db
        .select({ n: count() })
        .from(flagAttempts)
        .where(
          and(
            eq(flagAttempts.userId, userId),
            gte(flagAttempts.attemptedAt, since),
            ...(limit.scope === 'lab' ? [eq(flagAttempts.lab, lab.slug)] : []),
          ),
        );
      if ((row?.n ?? 0) >= limit.max) return { status: 'limited', retryAfterSeconds: Math.ceil(limit.windowMs / 1000) };
    }
    const given = normaliseSubmission(input);
    if (same(given, this.flagBody(userId, lab))) {
      await this.db.insert(flagAttempts).values({ userId, lab: lab.slug, attemptedAt: now, outcome: 'correct' });
      await this.complete(userId, lab.slug);
      return { status: 'correct' };
    }

    // Another Account's valid Flag? Only Accounts that opened this Lab's Bench can have one.
    const others = await this.db
      .select({ userId: benchOpens.userId })
      .from(benchOpens)
      .where(and(eq(benchOpens.lab, lab.slug), ne(benchOpens.userId, userId)));
    const source = others.find((o) => same(given, this.flagBody(o.userId, lab)));
    await this.db.insert(flagAttempts).values({ userId, lab: lab.slug, attemptedAt: now, outcome: source ? 'sharing' : 'wrong' });
    if (source) {
      await this.db.insert(sharingEvents).values({ submitterId: userId, sourceId: source.userId, lab: lab.slug, createdAt: now });
    }
    return { status: 'wrong' };
  }

  /** Completes the Lab's Item Progress. Never revoked. */
  private async complete(userId: string, lab: string): Promise<void> {
    const now = this.clock.now();
    await this.db
      .insert(itemProgress)
      .values({ userId, kind: 'lab', path: '', item: lab, state: 'complete', completedAt: now, updatedAt: now })
      .onConflictDoUpdate({
        target: [itemProgress.userId, itemProgress.kind, itemProgress.path, itemProgress.item],
        set: { state: 'complete', completedAt: sql`coalesce(${itemProgress.completedAt}, excluded.completed_at)`, updatedAt: now },
      });
  }
}

/** Constant-time comparison (lengths differ → still compares, then fails). */
function same(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  if (x.length !== y.length) {
    timingSafeEqual(y, y);
    return false;
  }
  return timingSafeEqual(x, y);
}
