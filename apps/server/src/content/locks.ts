import type { Clock } from '@hwdojo/shared';
import { and, eq, lt, or, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { contentLocks, users } from '../schema.ts';

/**
 * Soft locks (spec #139, ticket #148): one writer edits an item at a time; others get a read-only
 * view with "<name> is editing". No live co-editing.
 */

/** The editor checks in this often while it's open. */
export const HEARTBEAT_MS = 30_000;
/** A lock nobody has checked in on for this long has lapsed (its tab was closed): anyone may take it. */
export const LAPSE_MS = 2 * 60_000;
/** A holder who hasn't saved for this long has gone quiet: someone else may Take over. */
export const QUIET_MS = 5 * 60_000;

export type LockState =
  | { held: true }
  | {
      held: false;
      holder: { id: string; name: string };
      /** When the holder last saved (or opened the item). */
      activeAt: string;
      /** From when Take over is possible. */
      takeOverAt: string;
    };

export class ContentLocks {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly quietMs: number;
  constructor(db: Db, clock: Clock, { quietMs = QUIET_MS }: { quietMs?: number | undefined } = {}) {
    this.db = db;
    this.clock = clock;
    this.quietMs = quietMs;
  }

  /**
   * Takes the lock if it's free, lapsed or already ours, and checks in. `active` also marks
   * activity (a save). Returns whether the caller now holds it, and who does if not.
   */
  async acquire(itemId: number, userId: string, { active = false } = {}): Promise<LockState> {
    const now = this.clock.now();
    const lapsed = new Date(now.getTime() - LAPSE_MS);
    const [row] = await this.db
      .insert(contentLocks)
      .values({ itemId, holderId: userId, acquiredAt: now, seenAt: now, activeAt: now })
      .onConflictDoUpdate({
        target: contentLocks.itemId,
        set: {
          holderId: userId,
          seenAt: now,
          // A new holder starts active; the same holder stays as active as their last save, unless this is one.
          activeAt: active ? now : sql`case when ${contentLocks.holderId} = ${userId} then ${contentLocks.activeAt} else ${now} end`,
          acquiredAt: sql`case when ${contentLocks.holderId} = ${userId} then ${contentLocks.acquiredAt} else ${now} end`,
        },
        setWhere: or(eq(contentLocks.holderId, userId), lt(contentLocks.seenAt, lapsed))!,
      })
      .returning({ holderId: contentLocks.holderId });
    return row ? { held: true } : this.state(itemId, userId);
  }

  /** Take over: allowed once the holder has gone quiet (or their lock lapsed). Their last save stays as it is. */
  async takeOver(itemId: number, userId: string): Promise<LockState> {
    const now = this.clock.now();
    const [row] = await this.db
      .update(contentLocks)
      .set({ holderId: userId, acquiredAt: now, seenAt: now, activeAt: now })
      .where(and(eq(contentLocks.itemId, itemId), or(lt(contentLocks.activeAt, new Date(now.getTime() - this.quietMs)), lt(contentLocks.seenAt, new Date(now.getTime() - LAPSE_MS)))))
      .returning({ holderId: contentLocks.holderId });
    return row ? { held: true } : this.acquire(itemId, userId);
  }

  /** Lets go of the item (leaving the editor). Only the holder can. */
  async release(itemId: number, userId: string): Promise<void> {
    await this.db.delete(contentLocks).where(and(eq(contentLocks.itemId, itemId), eq(contentLocks.holderId, userId)));
  }

  /** Who holds the item, as `userId` sees it; held: true when it's free or theirs. */
  async state(itemId: number, userId: string): Promise<LockState> {
    const [row] = await this.db
      .select({ holderId: contentLocks.holderId, name: users.name, seenAt: contentLocks.seenAt, activeAt: contentLocks.activeAt })
      .from(contentLocks)
      .innerJoin(users, eq(users.id, contentLocks.holderId))
      .where(eq(contentLocks.itemId, itemId));
    const now = this.clock.now().getTime();
    if (!row || row.holderId === userId || row.seenAt.getTime() < now - LAPSE_MS) return { held: true };
    // While their editor is open, Take over opens once they've gone quiet. (If it closes, the lock lapses and reads as free.)
    const takeOverAt = row.activeAt.getTime() + this.quietMs;
    return { held: false, holder: { id: row.holderId, name: row.name || 'Someone' }, activeAt: row.activeAt.toISOString(), takeOverAt: new Date(takeOverAt).toISOString() };
  }
}
