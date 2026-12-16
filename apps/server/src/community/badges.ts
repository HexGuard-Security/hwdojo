import { asc, inArray } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { escapeHtml } from '../hw101/shell.ts';
import { communityBadges } from '../schema.ts';

/** A village HW101 ran, as the hw101 build names it: its page is /villages/<slug>. */
export interface Village {
  slug: string;
  name: string;
}
/** What a village badge is for, the rarest first. */
export const BADGE_KINDS = ['winner', 'crew', 'attended'] as const;
export type BadgeKind = (typeof BADGE_KINDS)[number];
const LABELS: Record<BadgeKind, string> = { winner: 'Winner', crew: 'Crew', attended: 'Attended' };
/** Badges next to a name on a post; the profile shows them all. */
const ON_POSTS = 3;

export interface ShownBadge {
  village: string;
  name: string;
  kind: BadgeKind;
  /** False once the site no longer has the village: its badge stays, without a link. */
  known: boolean;
}

/** Members' badges, named after the villages in the site's build: the rarest kind first, then the newest. */
export async function badgesOf(db: Pick<Db, 'select'>, villages: Village[], userIds: string[]): Promise<Map<string, ShownBadge[]>> {
  const found = new Map<string, ShownBadge[]>();
  if (userIds.length === 0) return found;
  const rows = await db.select().from(communityBadges).where(inArray(communityBadges.userId, userIds)).orderBy(asc(communityBadges.village));
  rows.sort((a, b) => BADGE_KINDS.indexOf(a.kind) - BADGE_KINDS.indexOf(b.kind) || b.awardedAt.getTime() - a.awardedAt.getTime());
  for (const r of rows) {
    const village = villages.find((v) => v.slug === r.village);
    found.set(r.userId, [...(found.get(r.userId) ?? []), { village: r.village, name: village?.name ?? r.village, kind: r.kind, known: Boolean(village) }]);
  }
  return found;
}

const label = (b: ShownBadge) => escapeHtml(`${LABELS[b.kind]} · ${b.name}`);

export const profileBadges = (badges: ShownBadge[]) =>
  badges.length
    ? `<ul class="badges" aria-label="Village badges">${badges.map((b) => `<li class="badge badge-${b.kind}">${b.known ? `<a href="/villages/${escapeHtml(b.village)}">${label(b)}</a>` : label(b)}</li>`).join('')}</ul>`
    : '';

export const postBadges = (badges: ShownBadge[]) => badges.slice(0, ON_POSTS).map((b) => ` <span class="badge badge-${b.kind}">${label(b)}</span>`).join('');
