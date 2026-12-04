import type { Clock } from '@hwdojo/shared';
import { and, desc, eq, inArray, lte, ne, or, sql } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { onContentLive, urlOf } from './moves.ts';
import { adminActions, contentItems, contentRevisions, releaseItems, releases } from '../schema.ts';

/**
 * Content Releases (ADR 0009; spec #139, ticket #143). Publish promotes an item's working
 * Revision and adds it to the pending content Release. A worker on the server runs the Release
 * once Publishes have been quiet for a moment: it rebuilds production from the running code and
 * the Published Revisions, checks it, smoke-tests it and rolls back if anything fails. Then each
 * item it carried is put back as it was, with the reason, so the live site and the database agree.
 */

/** A content Release waits this long after the last Publish joined it… */
export const QUIET_MS = 60_000;
/** …but never longer than this after it was opened. */
export const MAX_WAIT_MS = 5 * 60_000;

export type Release = typeof releases.$inferSelect;
/** Clears a Revision's Publish at… (#150): a Publish, whenever it happens, ends its schedule. */
export const NO_SCHEDULE = { publishAt: null, scheduledBy: null, scheduledNote: null, scheduledWith: null };
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
export type PublishError = 'NOT_FOUND' | 'NOTHING_TO_PUBLISH' | 'BUILDING' | 'NOT_SCHEDULED';
export type StateError = 'NOT_FOUND' | 'NOT_PUBLISHED' | 'NOT_RETIRED' | 'BUILDING';
export type RollbackError = 'NOT_FOUND' | 'NOT_LATEST' | 'NOTHING_BEFORE';

/** What actually builds and swaps releases on the server; a stand-in in tests. */
export interface Builder {
  /** Rebuilds for this content Release; resolves to an error message when anything failed (it has already rolled back). */
  build(release: Release): Promise<{ ok: true; releaseDir: string } | { ok: false; error: string }>;
  /** Puts back the release before the current one (one step). */
  rollback(release: Release): Promise<{ ok: true } | { ok: false; error: string }>;
}

export class Releases {
  private readonly db: Db;
  private readonly clock: Clock;
  constructor(db: Db, clock: Clock) {
    this.db = db;
    this.clock = clock;
  }

  /** Publishes an item's working Revision into the pending content Release (opening one if needed). */
  publish(itemId: number, actorId: string | null, note?: string): Promise<{ releaseId: number } | PublishError> {
    return this.publishMany([itemId], actorId, note);
  }

  /** Publishes several items together (a Path with its Draft Lessons): one Release, all or nothing. */
  /**
   * With `scheduledRevisionId`, it's a scheduled Publish (#150) and goes ahead only if that
   * Revision is still the first item's working one and still scheduled for now or earlier.
   */
  async publishMany(itemIds: number[], actorId: string | null, note?: string, opts: { scheduledRevisionId?: number } = {}): Promise<{ releaseId: number } | PublishError> {
    const now = this.clock.now();
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hwdojo-content-release'))`);
      const items = [];
      for (const id of itemIds) {
        const [item] = await tx.select().from(contentItems).where(eq(contentItems.id, id)).for('update');
        if (!item) return 'NOT_FOUND';
        if (opts.scheduledRevisionId !== undefined && id === itemIds[0]) {
          const [rev] = await tx.select({ publishAt: contentRevisions.publishAt }).from(contentRevisions).where(eq(contentRevisions.id, opts.scheduledRevisionId));
          if (item.workingRevisionId !== opts.scheduledRevisionId || !rev?.publishAt || rev.publishAt > now) return 'NOT_SCHEDULED';
        }
        if (!item.workingRevisionId) return 'NOTHING_TO_PUBLISH';
        if (await this.building(tx, id)) return 'BUILDING';
        items.push(item);
      }
      const releaseId = await this.pendingRelease(tx, actorId, now);
      for (const item of items) {
        await this.attach(tx, releaseId, item.id, item.publishedRevisionId, item.workingRevisionId!, item.state);
        await tx
          .update(contentRevisions)
          .set({ status: 'published', publishedAt: now, authorId: actorId ?? undefined, ...(note ? { note } : {}), contentUpdatedAt: now, ...NO_SCHEDULE })
          .where(eq(contentRevisions.id, item.workingRevisionId!));
        await tx
          .update(contentItems)
          .set({ publishedRevisionId: item.workingRevisionId, workingRevisionId: null, state: item.state === 'draft' ? 'published' : item.state, publishError: null, updatedAt: now })
          .where(eq(contentItems.id, item.id));
      }
      return { releaseId };
    });
  }

  /**
   * Retires a Published item, or restores a Retired one (Admin actions, with a reason). The site
   * changes through a content Release like a Publish; if that Release fails, the state goes back.
   */
  async changeState(itemId: number, to: 'retired' | 'published', actorId: string, reason: string): Promise<{ releaseId: number } | StateError> {
    const now = this.clock.now();
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hwdojo-content-release'))`);
      const [item] = await tx.select().from(contentItems).where(eq(contentItems.id, itemId)).for('update');
      if (!item) return 'NOT_FOUND';
      if (to === 'retired' && (item.state !== 'published' || !item.publishedRevisionId)) return 'NOT_PUBLISHED';
      if (to === 'published' && item.state !== 'retired') return 'NOT_RETIRED';
      if (await this.building(tx, itemId)) return 'BUILDING';
      const releaseId = await this.pendingRelease(tx, actorId, now);
      await this.attach(tx, releaseId, itemId, item.publishedRevisionId, item.publishedRevisionId!, item.state);
      await tx.update(contentItems).set({ state: to, publishError: null, updatedAt: now }).where(eq(contentItems.id, itemId));
      const url = urlOf(item);
      await tx.insert(adminActions).values({ actorId, targetId: null, action: to === 'retired' ? 'content-retire' : 'content-restore', details: { item: itemId, url }, reason, createdAt: now });
      return { releaseId };
    });
  }

  /**
   * Makes a Lab free or paid (#152): an Admin action with a reason. A Published Lab gets a new
   * Published Revision with only that changed, through a content Release; unpublished changes keep
   * the new setting too, so the next Publish doesn't undo it.
   */
  async changeAccess(itemId: number, access: 'free' | 'paid', actorId: string, reason: string): Promise<{ releaseId: number | null } | 'NOT_FOUND' | 'NOT_A_LAB' | 'NO_CHANGE' | 'BUILDING'> {
    const now = this.clock.now();
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hwdojo-content-release'))`);
      const [item] = await tx.select().from(contentItems).where(eq(contentItems.id, itemId)).for('update');
      if (!item) return 'NOT_FOUND';
      if (item.kind !== 'lab') return 'NOT_A_LAB';
      if (await this.building(tx, itemId)) return 'BUILDING';
      const [current] = await tx.select().from(contentRevisions).where(eq(contentRevisions.id, item.publishedRevisionId ?? item.workingRevisionId ?? -1));
      const was = (current?.fields as Record<string, unknown> | undefined)?.access ?? 'free';
      if (was === access) return 'NO_CHANGE';
      if (item.workingRevisionId) {
        const [working] = await tx.select().from(contentRevisions).where(eq(contentRevisions.id, item.workingRevisionId));
        await tx.update(contentRevisions).set({ fields: { ...(working!.fields as Record<string, unknown>), access } }).where(eq(contentRevisions.id, item.workingRevisionId));
      }
      let releaseId: number | null = null;
      if (item.publishedRevisionId) {
        const [published] = await tx.select().from(contentRevisions).where(eq(contentRevisions.id, item.publishedRevisionId));
        const p = published!;
        const [rev] = await tx
          .insert(contentRevisions)
          .values({ itemId, status: 'published', fields: { ...(p.fields as Record<string, unknown>), access }, body: p.body, checkpoint: p.checkpoint, media: p.media, authorId: actorId, note: `Made ${access}: ${reason}`, contentUpdatedAt: p.contentUpdatedAt, createdAt: now, publishedAt: now })
          .returning({ id: contentRevisions.id });
        releaseId = await this.pendingRelease(tx, actorId, now);
        await this.attach(tx, releaseId, itemId, item.publishedRevisionId, rev!.id, item.state);
        await tx.update(contentItems).set({ publishedRevisionId: rev!.id, updatedAt: now }).where(eq(contentItems.id, itemId));
      }
      await tx.insert(adminActions).values({ actorId, targetId: null, action: 'content-access', details: { item: itemId, url: urlOf(item), from: was, to: access }, reason, createdAt: now });
      return { releaseId };
    });
  }

  /** Asks for a content Release with no item of its own (the site pages' search fields, #157). */
  async request(actorId: string | null): Promise<number> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hwdojo-content-release'))`);
      return this.pendingRelease(tx, actorId, this.clock.now());
    });
  }

  private async building(tx: Tx, itemId: number) {
    const [row] = await tx
      .select({ id: releaseItems.releaseId })
      .from(releaseItems)
      .innerJoin(releases, eq(releases.id, releaseItems.releaseId))
      .where(and(eq(releaseItems.itemId, itemId), eq(releases.status, 'building')));
    return Boolean(row);
  }

  /** The pending content Release (opened now if there isn't one), marked as just joined. */
  private async pendingRelease(tx: Tx, actorId: string | null, now: Date) {
    const [pending] = await tx.select().from(releases).where(and(eq(releases.kind, 'content'), eq(releases.status, 'pending')));
    if (pending) {
      await tx.update(releases).set({ lastRequestAt: now }).where(eq(releases.id, pending.id));
      return pending.id;
    }
    const [created] = await tx.insert(releases).values({ kind: 'content', status: 'pending', requestedBy: actorId, lastRequestAt: now, createdAt: now }).returning({ id: releases.id });
    return created!.id;
  }

  /** Records what the Release moves for an item; joining twice keeps the original "from". */
  private async attach(tx: Tx, releaseId: number, itemId: number, fromRevisionId: number | null, toRevisionId: number, fromState: string) {
    const [already] = await tx.select().from(releaseItems).where(and(eq(releaseItems.releaseId, releaseId), eq(releaseItems.itemId, itemId)));
    if (already) await tx.update(releaseItems).set({ toRevisionId }).where(and(eq(releaseItems.releaseId, releaseId), eq(releaseItems.itemId, itemId)));
    else await tx.insert(releaseItems).values({ releaseId, itemId, fromRevisionId, toRevisionId, fromState });
  }

  /** The pending content Release, if it's due: quiet since the last Publish, or waited long enough. */
  async due(): Promise<Release | null> {
    const now = this.clock.now().getTime();
    const [r] = await this.db
      .select()
      .from(releases)
      .where(
        and(
          eq(releases.kind, 'content'),
          eq(releases.status, 'pending'),
          or(lte(releases.lastRequestAt, new Date(now - QUIET_MS)), lte(releases.createdAt, new Date(now - MAX_WAIT_MS))),
        ),
      );
    return r ?? null;
  }

  /** Runs whatever is due: a requested rollback first, then a due content Release. Returns what it did. */
  async runDue(builder: Builder): Promise<'rolled-back' | 'rollback-failed' | 'live' | 'failed' | 'idle'> {
    const [rollback] = await this.db.select().from(releases).where(eq(releases.status, 'rollback-requested'));
    if (rollback) return this.runRollback(rollback, builder);

    const due = await this.due();
    if (!due) return 'idle';
    // Claim it: only one worker builds a Release.
    const [claimed] = await this.db
      .update(releases)
      .set({ status: 'building', startedAt: this.clock.now() })
      .where(and(eq(releases.id, due.id), eq(releases.status, 'pending')))
      .returning();
    if (!claimed) return 'idle';

    const result = await builder.build(claimed).catch((e: unknown) => ({ ok: false as const, error: String(e) }));
    const now = this.clock.now();
    if (result.ok) {
      await this.db.transaction(async (tx) => {
        await tx.update(releases).set({ status: 'replaced' }).where(and(eq(releases.status, 'live'), ne(releases.id, claimed.id)));
        await tx.update(releases).set({ status: 'live', releaseDir: result.releaseDir, finishedAt: now }).where(eq(releases.id, claimed.id));
        // Live addresses are remembered; slug changes move Learners' Progress (#158).
        await onContentLive(tx, now);
      });
      return 'live';
    }
    await this.db.transaction(async (tx) => {
      await this.revertItems(tx, claimed.id, `Publish failed: ${result.error}`);
      await tx.update(releases).set({ status: 'failed', error: result.error, finishedAt: now }).where(eq(releases.id, claimed.id));
    });
    return 'failed';
  }

  /**
   * Puts each item a content Release carried back as it was before: the previous Published
   * Revision (or Draft again), with the newer words kept as the working Revision.
   */
  private async revertItems(tx: Tx, releaseId: number, reason: string | null) {
    const items = await tx.select().from(releaseItems).where(eq(releaseItems.releaseId, releaseId));
    for (const ri of items) {
      if (ri.fromRevisionId === ri.toRevisionId) {
        // A Retire or Restore: only the state goes back.
        await tx.update(contentItems).set({ state: ri.fromState, publishError: reason, updatedAt: this.clock.now() }).where(eq(contentItems.id, ri.itemId));
        continue;
      }
      await tx.update(contentRevisions).set({ status: 'working', publishedAt: null }).where(eq(contentRevisions.id, ri.toRevisionId));
      await tx
        .update(contentItems)
        .set({ publishedRevisionId: ri.fromRevisionId, workingRevisionId: ri.toRevisionId, state: ri.fromState, publishError: reason, updatedAt: this.clock.now() })
        .where(eq(contentItems.id, ri.itemId));
    }
  }

  /** An Admin asks to roll back the latest live Release (one step), with a reason kept as an Admin action. */
  async requestRollback(releaseId: number, actorId: string, reason: string): Promise<RollbackError | null> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('hwdojo-content-release'))`);
      const [latest] = await tx.select().from(releases).where(eq(releases.status, 'live')).orderBy(desc(releases.finishedAt), desc(releases.id)).limit(1);
      const [target] = await tx.select().from(releases).where(eq(releases.id, releaseId));
      if (!target) return 'NOT_FOUND';
      if (!latest || latest.id !== releaseId) return 'NOT_LATEST';
      const [before] = await tx.select({ id: releases.id }).from(releases).where(eq(releases.status, 'replaced')).orderBy(desc(releases.finishedAt), desc(releases.id)).limit(1);
      if (!before) return 'NOTHING_BEFORE';
      await tx.update(releases).set({ status: 'rollback-requested' }).where(eq(releases.id, releaseId));
      await tx.insert(adminActions).values({ actorId, targetId: null, action: 'release-rollback', details: { release: releaseId, kind: target.kind }, reason, createdAt: this.clock.now() });
      return null;
    });
  }

  private async runRollback(release: Release, builder: Builder): Promise<'rolled-back' | 'rollback-failed'> {
    const result = await builder.rollback(release).catch((e: unknown) => ({ ok: false as const, error: String(e) }));
    const now = this.clock.now();
    if (!result.ok) {
      await this.db.update(releases).set({ status: 'live', error: `Rollback failed: ${result.error}` }).where(eq(releases.id, release.id));
      return 'rollback-failed';
    }
    await this.db.transaction(async (tx) => {
      if (release.kind === 'content') await this.revertItems(tx, release.id, null);
      await tx.update(releases).set({ status: 'rolled-back', finishedAt: now }).where(eq(releases.id, release.id));
      const [before] = await tx.select({ id: releases.id }).from(releases).where(eq(releases.status, 'replaced')).orderBy(desc(releases.finishedAt), desc(releases.id)).limit(1);
      if (before) await tx.update(releases).set({ status: 'live' }).where(eq(releases.id, before.id));
    });
    return 'rolled-back';
  }

  /** A code Release went live (deploy.sh records it after its health check). */
  async recordCode(revision: string, releaseDir: string, actorId: string | null = null): Promise<number> {
    const now = this.clock.now();
    return this.db.transaction(async (tx) => {
      await tx.update(releases).set({ status: 'replaced' }).where(eq(releases.status, 'live'));
      const [row] = await tx.insert(releases).values({ kind: 'code', status: 'live', revision, releaseDir, requestedBy: actorId, createdAt: now, startedAt: now, finishedAt: now }).returning({ id: releases.id });
      return row!.id;
    });
  }

  /** Recent Releases with what each changed, newest first. */
  async list(limit = 50) {
    const rows = await this.db.select().from(releases).orderBy(desc(releases.createdAt), desc(releases.id)).limit(limit);
    const ids = rows.filter((r) => r.kind === 'content').map((r) => r.id);
    const carried = ids.length
      ? await this.db
          .select({ releaseId: releaseItems.releaseId, kind: contentItems.kind, pathSlug: contentItems.pathSlug, slug: contentItems.slug, fields: contentRevisions.fields })
          .from(releaseItems)
          .innerJoin(contentItems, eq(contentItems.id, releaseItems.itemId))
          .innerJoin(contentRevisions, eq(contentRevisions.id, releaseItems.toRevisionId))
          .where(inArray(releaseItems.releaseId, ids))
      : [];
    const latestLive = rows.find((r) => r.status === 'live');
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      status: r.status,
      revision: r.revision,
      error: r.error,
      createdAt: r.createdAt.toISOString(),
      finishedAt: r.finishedAt?.toISOString() ?? null,
      items: carried
        .filter((c) => c.releaseId === r.id)
        .map((c) => ({ kind: c.kind, url: c.kind === 'path' ? `/paths/${c.slug}` : `/paths/${c.pathSlug}/${c.slug}`, title: String((c.fields as { title?: unknown }).title ?? c.slug) })),
      canRollBack: r.id === latestLive?.id && rows.some((o) => o.status === 'replaced'),
    }));
  }
}
