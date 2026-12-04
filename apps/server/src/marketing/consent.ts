import { createHmac, timingSafeEqual } from 'node:crypto';
import type { Clock } from '@hwdojo/shared';
import { asc, eq } from 'drizzle-orm';
import type { Db } from '../db.ts';
import { consentHistory, users } from '../schema.ts';

/**
 * Marketing consent (spec #139, ticket #169). Learners choose whether to get Campaigns (product
 * news and new Labs): off by default, asked once after the first sign-in, changeable in Account
 * settings, and withdrawn by a signed one-click Unsubscribe link that needs no sign-in. Every change
 * is appended to the consent history. Campaigns only: sign-in codes, Receipts and Pass reminders
 * never look at this.
 */
/** The wording a Learner agrees to, by version; a new wording gets a new date. */
export const CONSENT_WORDING = '2026-12-05';
export const CONSENT_TEXT = 'Product news and new Labs: email me about new Labs, Paths and hwdojo news, a few times a month at most. Unsubscribe any time.';
export type ConsentMethod = 'settings' | 'question' | 'unsubscribe-link' | 'resubscribe-link' | 'complaint' | 'bounce';

export class MarketingConsent {
  private readonly db: Db;
  private readonly clock: Clock;
  private readonly key: string;
  constructor(db: Db, clock: Clock, secret: string) {
    this.db = db;
    this.clock = clock;
    this.key = createHmac('sha256', secret).update('hwdojo-unsubscribe-v1').digest('hex');
  }

  /** Subscribed now, and whether the one-time question has been answered (any history at all). */
  async status(userId: string): Promise<{ subscribed: boolean; asked: boolean } | null> {
    const [u] = await this.db.select({ consent: users.marketingConsent }).from(users).where(eq(users.id, userId));
    if (!u) return null;
    const [any] = await this.db.select({ id: consentHistory.id }).from(consentHistory).where(eq(consentHistory.userId, userId)).limit(1);
    return { subscribed: u.consent, asked: Boolean(any) };
  }

  /** Records a choice. The question is answered once: asking it again is refused. */
  async set(userId: string, granted: boolean, method: ConsentMethod): Promise<'NOT_FOUND' | 'ALREADY_ASKED' | null> {
    const status = await this.status(userId);
    if (!status) return 'NOT_FOUND';
    if (method === 'question' && status.asked) return 'ALREADY_ASKED';
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ marketingConsent: granted, updatedAt: now }).where(eq(users.id, userId));
      await tx.insert(consentHistory).values({ userId, granted, method, wording: CONSENT_WORDING, createdAt: now });
    });
    return null;
  }

  async history(userId: string) {
    const rows = await this.db.select().from(consentHistory).where(eq(consentHistory.userId, userId)).orderBy(asc(consentHistory.createdAt), asc(consentHistory.id));
    return rows.map((r) => ({ granted: r.granted, method: r.method, wording: r.wording, at: r.createdAt.toISOString() }));
  }

  // ---- the signed Unsubscribe link ----
  private signature(userId: string) {
    return createHmac('sha256', this.key).update(`unsubscribe:${userId}`).digest('base64url').slice(0, 32);
  }

  /** The link's query: who, and a signature only the server can make. */
  linkParams(userId: string) {
    return `u=${encodeURIComponent(userId)}&s=${this.signature(userId)}`;
  }

  /** The Account a link is for, if its signature is right. */
  verify(userId: string | undefined, signature: string | undefined): string | null {
    if (!userId || !signature || signature.length !== 32) return null;
    const expected = Buffer.from(this.signature(userId));
    const given = Buffer.from(signature);
    return expected.length === given.length && timingSafeEqual(expected, given) ? userId : null;
  }

  /** One click from an email: takes effect at once. Repeating it changes nothing more. */
  async unsubscribe(userId: string): Promise<'NOT_FOUND' | null> {
    const status = await this.status(userId);
    if (!status) return 'NOT_FOUND';
    if (!status.subscribed) return null;
    await this.set(userId, false, 'unsubscribe-link');
    return null;
  }

  async resubscribe(userId: string): Promise<'NOT_FOUND' | null> {
    const status = await this.status(userId);
    if (!status) return 'NOT_FOUND';
    if (status.subscribed) return null;
    await this.set(userId, true, 'resubscribe-link');
    return null;
  }
}
