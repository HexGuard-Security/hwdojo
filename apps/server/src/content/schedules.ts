import type { Clock } from '@hwdojo/shared';
import { and, asc, eq, inArray, isNotNull, lte } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { contentItems, contentRevisions } from '../schema.ts';
import { NO_SCHEDULE, type Releases } from './releases.ts';

/**
 * Publish at… (spec #139, ticket #150). An Editor schedules a Publish for a date and time; it's
 * kept on the item's working Revision, so the words that go live are the latest ones at that time,
 * and it can be cancelled until it runs. The content-release worker runs schedules that are due
 * (late ones too, after the server was down) exactly as pressing Publish would: the same checks,
 * then the pending content Release. Each runs once: the Publish itself clears the schedule, and a
 * Publish that can't go ahead clears it with the reason shown as "Publish failed".
 */

/** How far ahead a Publish can be scheduled. */
export const MAX_AHEAD_MS = 366 * 24 * 60 * 60_000;

export type ScheduleError = 'NOT_FOUND' | 'NOTHING_TO_PUBLISH' | 'NOT_IN_FUTURE' | 'TOO_FAR';

/** The Publish checks (errors block), as ContentAdmin's publishCheck. */
export type Check = (itemIds: number[]) => Promise<{ errors: string[] }>;

export interface ScheduleRun {
  itemId: number;
  result: 'published' | 'failed' | 'waiting';
}

export class Schedules {
  private readonly db: Db;
  private readonly clock: Clock;
  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  /** Schedules the item's working Revision to publish at `at` (replacing any earlier schedule). */
  async schedule(itemId: number, at: Date, actorId: string, opts: { note?: string | undefined; with?: number[] | undefined }): Promise<{ publishAt: string } | ScheduleError> {
    const now = this.clock.now().getTime();
    if (!(at.getTime() > now)) return 'NOT_IN_FUTURE';
    if (at.getTime() - now > MAX_AHEAD_MS) return 'TOO_FAR';
    return this.db.transaction(async (tx) => {
      const [item] = await tx.select().from(contentItems).where(eq(contentItems.id, itemId)).for('update');
      if (!item) return 'NOT_FOUND';
      if (!item.workingRevisionId) return 'NOTHING_TO_PUBLISH';
      const others = (opts.with ?? []).filter((x) => x !== itemId);
      await tx
        .update(contentRevisions)
        .set({ publishAt: at, scheduledBy: actorId, scheduledNote: opts.note ?? null, scheduledWith: others.length ? others : null })
        .where(eq(contentRevisions.id, item.workingRevisionId));
      await tx.update(contentItems).set({ publishError: null }).where(eq(contentItems.id, itemId));
      return { publishAt: at.toISOString() };
    });
  }

  /** Cancels the item's scheduled Publish; its changes stay unpublished. */
  async cancel(itemId: number): Promise<'NOT_FOUND' | 'NOT_SCHEDULED' | null> {
    const [item] = await this.db.select().from(contentItems).where(eq(contentItems.id, itemId));
    if (!item) return 'NOT_FOUND';
    if (!item.workingRevisionId) return 'NOT_SCHEDULED';
    const cleared = await this.db
      .update(contentRevisions)
      .set(NO_SCHEDULE)
      .where(and(eq(contentRevisions.id, item.workingRevisionId), isNotNull(contentRevisions.publishAt)))
      .returning({ id: contentRevisions.id });
    return cleared.length ? null : 'NOT_SCHEDULED';
  }

  /** Scheduled Publishes whose time has come, earliest first. */
  async due() {
    return this.db
      .select({ itemId: contentItems.id, revisionId: contentRevisions.id, publishAt: contentRevisions.publishAt, by: contentRevisions.scheduledBy, note: contentRevisions.scheduledNote, with: contentRevisions.scheduledWith })
      .from(contentItems)
      .innerJoin(contentRevisions, eq(contentRevisions.id, contentItems.workingRevisionId))
      .where(and(isNotNull(contentRevisions.publishAt), lte(contentRevisions.publishAt, this.clock.now())))
      .orderBy(asc(contentRevisions.publishAt), asc(contentItems.id));
  }

  /**
   * Runs every due schedule as a Publish. One whose item is in a Release still building waits for
   * the next run; anything else that stops it clears the schedule and shows as "Publish failed".
   */
  async runDue(releases: Releases, check: Check): Promise<ScheduleRun[]> {
    const runs: ScheduleRun[] = [];
    for (const s of await this.due()) {
      const companions = await this.stillDrafts(s.with ?? []);
      const ids = [s.itemId, ...companions];
      const { errors } = await check(ids);
      if (errors.length) {
        await this.fail(s.itemId, s.revisionId, errors.join('; '));
        runs.push({ itemId: s.itemId, result: 'failed' });
        continue;
      }
      const result = await releases.publishMany(ids, s.by, s.note ?? undefined, { scheduledRevisionId: s.revisionId });
      if (result === 'BUILDING') runs.push({ itemId: s.itemId, result: 'waiting' });
      else if (result === 'NOT_SCHEDULED') continue; // cancelled or changed while it was being checked
      else if (typeof result === 'string') {
        await this.fail(s.itemId, s.revisionId, result === 'NOTHING_TO_PUBLISH' ? 'there were no changes to publish' : 'the item no longer exists');
        runs.push({ itemId: s.itemId, result: 'failed' });
      } else runs.push({ itemId: s.itemId, result: 'published' });
    }
    return runs;
  }

  /** The Draft Lessons ticked to go with a Path that are still Drafts with words to publish. */
  private async stillDrafts(ids: number[]) {
    if (ids.length === 0) return [];
    const rows = await this.db
      .select({ id: contentItems.id })
      .from(contentItems)
      .where(and(inArray(contentItems.id, ids), eq(contentItems.state, 'draft'), isNotNull(contentItems.workingRevisionId)));
    return rows.map((r) => r.id);
  }

  /** Clears the schedule (only if it's still the one that ran) and says why it didn't publish. */
  private async fail(itemId: number, revisionId: number, why: string) {
    await this.db.transaction(async (tx) => {
      const cleared = await tx
        .update(contentRevisions)
        .set(NO_SCHEDULE)
        .where(and(eq(contentRevisions.id, revisionId), isNotNull(contentRevisions.publishAt)))
        .returning({ id: contentRevisions.id });
      if (cleared.length) await tx.update(contentItems).set({ publishError: `Publish failed: ${why}`, updatedAt: this.clock.now() }).where(eq(contentItems.id, itemId));
    });
  }
}
