import type { Clock } from '@hwdojo/shared';
import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '../db.ts';
import type { Releases } from '../content/releases.ts';
import { adminActions, contentItems, contentRevisions, releaseItems, releases } from '../schema.ts';

/**
 * The Site notice (spec #139, ticket #165): a short message at the top of every page, with
 * optional start and end times. Setting or clearing it is an Admin action with a reason; it goes
 * live through a content Release, then the server shows it only between its times, so it starts
 * and stops without another Publish.
 */
export interface Notice {
  text: string;
  startsAt: string | null;
  endsAt: string | null;
}
const EMPTY: Notice = { text: '', startsAt: null, endsAt: null };
export type NoticeError = 'TOO_LONG' | 'ENDS_BEFORE_START' | 'NO_CHANGE' | 'PUBLISHING';

export class SiteNoticeAdmin {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly releases: Releases;
  constructor(db: Db, clock: Clock, releases: Releases) {
    this.db = db;
    this.clock = clock;
    this.releases = releases;
  }

  private async item() {
    const [item] = await this.db.select().from(contentItems).where(and(eq(contentItems.kind, 'setting'), eq(contentItems.slug, 'site-notice')));
    return item ?? null;
  }

  async get(): Promise<{ notice: Notice; publishing: boolean }> {
    const item = await this.item();
    if (!item?.publishedRevisionId) return { notice: EMPTY, publishing: false };
    const [rev] = await this.db.select().from(contentRevisions).where(eq(contentRevisions.id, item.publishedRevisionId));
    const f = (rev?.fields ?? {}) as Partial<Notice>;
    const publishing = (await this.db.select({ id: releaseItems.releaseId }).from(releaseItems).innerJoin(releases, eq(releases.id, releaseItems.releaseId)).where(and(eq(releaseItems.itemId, item.id), inArray(releases.status, ['pending', 'building']))).limit(1)).length > 0;
    return { notice: { text: f.text ?? '', startsAt: f.startsAt ?? null, endsAt: f.endsAt ?? null }, publishing };
  }

  /** Sets the notice (an empty text clears it), through the next content Release. */
  async set(next: Notice, opts: { actorId: string; reason: string }): Promise<{ releaseId: number } | NoticeError> {
    const notice: Notice = { text: next.text.trim(), startsAt: next.text.trim() ? next.startsAt : null, endsAt: next.text.trim() ? next.endsAt : null };
    if (notice.text.length > 280) return 'TOO_LONG';
    if (notice.startsAt && notice.endsAt && !(notice.startsAt < notice.endsAt)) return 'ENDS_BEFORE_START';
    const current = await this.get();
    if (current.publishing) return 'PUBLISHING';
    if (JSON.stringify(current.notice) === JSON.stringify(notice)) return 'NO_CHANGE';
    const now = this.clock.now();
    let item = await this.item();
    if (!item) {
      const [made] = await this.db.insert(contentItems).values({ kind: 'setting', slug: 'site-notice', state: 'draft', createdBy: opts.actorId, createdAt: now, updatedAt: now }).returning();
      item = made ?? null;
    }
    const [rev] = await this.db.insert(contentRevisions).values({ itemId: item!.id, status: 'working', fields: notice, body: '', authorId: opts.actorId, createdAt: now }).returning({ id: contentRevisions.id });
    await this.db.update(contentItems).set({ workingRevisionId: rev!.id, updatedAt: now }).where(eq(contentItems.id, item!.id));
    await this.db.insert(adminActions).values({ actorId: opts.actorId, targetId: null, action: notice.text ? 'settings-site-notice' : 'settings-site-notice-clear', details: { from: current.notice, to: notice }, reason: opts.reason, createdAt: now });
    const published = await this.releases.publishMany([item!.id], opts.actorId, notice.text ? `Site notice: ${opts.reason}` : `Site notice cleared: ${opts.reason}`);
    return typeof published === 'string' ? 'PUBLISHING' : published;
  }
}
