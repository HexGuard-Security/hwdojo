import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Clock } from '@hwdojo/shared';
import { and, eq, isNull, or } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { communityMembers, users } from '../schema.ts';
import { removeWritings } from './forum.ts';
import { checkHandle } from './handle.ts';

/** A Member as they see themselves, and as everyone sees their profile. Never the email. */
export interface Member {
  handle: string;
  displayName: string;
  bio: string;
  links: string[];
  joinedAt: string;
}

/** What the Member alone sees and sets: which emails they get (plan 3b). */
export interface OwnMember extends Member {
  notifyReplies: boolean;
  digest: boolean;
}

export type JoinError = { code: 'HANDLE_INVALID'; reason: 'LENGTH' | 'CHARS' | 'RESERVED' } | { code: 'HANDLE_TAKEN' | 'COC_CHANGED' | 'NOT_ADULT' | 'ALREADY_MEMBER' | 'NOT_READY' };

/**
 * What the hw101 build says about itself (dist/community.json, from the hw101 repository): the
 * Code of Conduct in force, as its date. Null when the build doesn't have it yet: joining is closed.
 */
export function loadCommunityInfo(staticDir: string): { cocVersion: string } | null {
  const file = join(staticDir, 'community.json');
  if (!existsSync(file)) return null;
  try {
    const info = JSON.parse(readFileSync(file, 'utf8')) as { cocVersion?: unknown };
    return typeof info.cocVersion === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(info.cocVersion) ? { cocVersion: info.cocVersion } : null;
  } catch {
    return null;
  }
}

const toMember = (row: typeof communityMembers.$inferSelect): Member => ({
  handle: row.handle,
  displayName: row.displayName,
  bio: row.bio,
  links: row.links,
  joinedAt: row.joinedAt.toISOString(),
});

const toOwn = (row: typeof communityMembers.$inferSelect): OwnMember => ({ ...toMember(row), notifyReplies: row.notifyReplies, digest: row.digest });

/**
 * HW101's Members (hw101.me, plan 2). Joining needs a handle, the Code of Conduct in force and the
 * 18+ confirmation, and touches nothing of HWDOJO's (Terms, marketing). Leaving deletes the Member,
 * removes what they wrote on the forum, and keeps the Account.
 */
export class Community {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly cocVersion: string | null;
  constructor(db: Db, clock: Clock, cocVersion: string | null) {
    this.db = db;
    this.clock = clock;
    this.cocVersion = cocVersion;
  }

  async me(userId: string): Promise<OwnMember | null> {
    const [row] = await this.db.select().from(communityMembers).where(eq(communityMembers.userId, userId));
    return row ? toOwn(row) : null;
  }

  async join(userId: string, input: { handle: string; displayName?: string | undefined; cocVersion: string; adult: boolean }): Promise<OwnMember | JoinError> {
    if (!this.cocVersion) return { code: 'NOT_READY' };
    const checked = checkHandle(input.handle);
    if (!checked.ok) return { code: 'HANDLE_INVALID', reason: checked.reason };
    if (!input.adult) return { code: 'NOT_ADULT' };
    if (input.cocVersion !== this.cocVersion) return { code: 'COC_CHANGED' };
    if (await this.me(userId)) return { code: 'ALREADY_MEMBER' };
    const now = this.clock.now();
    try {
      const [row] = await this.db
        .insert(communityMembers)
        .values({ userId, handle: checked.handle, displayName: input.displayName || checked.handle, cocVersion: this.cocVersion, cocAcceptedAt: now, adultConfirmedAt: now, joinedAt: now })
        .returning();
      return toOwn(row!);
    } catch (error) {
      // The handle (or this Account, joining twice at once) is already there.
      if ((error as { cause?: { code?: string }; code?: string }).cause?.code === '23505' || (error as { code?: string }).code === '23505') {
        return (await this.me(userId)) ? { code: 'ALREADY_MEMBER' } : { code: 'HANDLE_TAKEN' };
      }
      throw error;
    }
  }

  async update(userId: string, changes: { displayName?: string | undefined; bio?: string | undefined; links?: string[] | undefined; notifyReplies?: boolean | undefined; digest?: boolean | undefined }): Promise<OwnMember | null> {
    const set = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
    if (Object.keys(set).length === 0) return this.me(userId);
    const [row] = await this.db.update(communityMembers).set(set).where(eq(communityMembers.userId, userId)).returning();
    return row ? toOwn(row) : null;
  }

  /** Leaves HW101: the handle must be typed to confirm. */
  async leave(userId: string, handle: string): Promise<'OK' | 'NOT_MEMBER' | 'WRONG_HANDLE'> {
    const member = await this.me(userId);
    if (!member) return 'NOT_MEMBER';
    if (handle.trim().toLowerCase() !== member.handle) return 'WRONG_HANDLE';
    await this.db.transaction(async (tx) => {
      await removeWritings(tx, userId);
      await tx.delete(communityMembers).where(eq(communityMembers.userId, userId));
    });
    return 'OK';
  }

  /** A public profile: null for an unknown handle, and for a disabled Account. */
  async byHandle(handle: string): Promise<Member | null> {
    const [row] = await this.db
      .select({ member: communityMembers })
      .from(communityMembers)
      .innerJoin(users, eq(users.id, communityMembers.userId))
      .where(and(eq(communityMembers.handle, handle.toLowerCase()), or(isNull(users.banned), eq(users.banned, false))));
    return row ? toMember(row.member) : null;
  }
}
