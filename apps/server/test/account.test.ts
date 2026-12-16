import { fixedClock } from '@hwdojo/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { Admin } from '../src/admin/service.ts';
import { latestEmail } from '../src/email/sink.ts';
import {
  adminActions,
  benchOpens,
  checkpointAnswers,
  communityMembers,
  contactMessages,
  forumPosts,
  forumThreads,
  emailCodeRequests,
  flagAttempts,
  itemProgress,
  passEntries,
  purchases,
  sessions,
  sharingEvents,
  stepProgress,
  users,
} from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
let n = 0;

async function setup() {
  const ctx = await authApp(database.current);
  const person = async () => {
    n += 1;
    const email = `acct-${n}-${Date.now()}@test.hwdojo.com`;
    const browser = new Browser(ctx.app, `203.0.113.${(n % 200) + 20}`);
    await browser.signInWithCode(database.current, email);
    const [row] = await database.current.db.select({ id: users.id }).from(users).where(eq(users.email, email));
    return { browser, email, id: row?.id ?? '' };
  };
  return { ...ctx, person, me: await person() };
}
const post = (b: Browser, path: string, json: unknown) => b.fetch(`/api/account${path}`, { method: 'POST', json });
const codeIn = async (to: string, kind: string) => /\b(\d{6})\b/.exec((await latestEmail(database.current.db, to, kind))?.text ?? '')?.[1] ?? '';

describe('settings', () => {
  it('shows and edits the display name and the Pass reminders switch (on by default)', async () => {
    const { me } = await setup();
    expect(await (await me.browser.fetch('/api/account/settings')).json()).toMatchObject({ email: me.email, passReminders: true });
    const res = await post(me.browser, '/settings', { name: '  Ada L.  ', passReminders: false });
    expect(await res.json()).toEqual({ name: 'Ada L.', fullName: null, email: me.email, passReminders: false });
    expect((await post(me.browser, '/settings', { name: '' })).status).toBe(400);
    expect((await post(me.browser, '/settings', { name: 'x'.repeat(81) })).status).toBe(400);
    expect((await post(me.browser, '/settings', { role: 'admin' })).status).toBe(400);
    expect((await new Browser((await setup()).app).fetch('/api/account/settings')).status).toBe(401);
  });

  it('keeps a full name for certificates, separate from the display name, and clears it when emptied', async () => {
    const { me } = await setup();
    expect(await (await post(me.browser, '/settings', { fullName: '  Augusta Ada King  ' })).json()).toMatchObject({ fullName: 'Augusta Ada King' });
    expect((await post(me.browser, '/settings', { fullName: 'x'.repeat(121) })).status).toBe(400);
    expect(await (await post(me.browser, '/settings', { fullName: '' })).json()).toMatchObject({ fullName: null });
    expect(await (await post(me.browser, '/settings', { fullName: null })).json()).toMatchObject({ fullName: null });
  });
});

describe('changing the email address', () => {
  it('verifies the new address first, then switches and tells the old one', async () => {
    const { me } = await setup();
    const next = `new-${Date.now()}@test.hwdojo.com`;
    expect(await (await post(me.browser, '/email', { email: next.toUpperCase() })).json()).toEqual({ ok: true, sentTo: next });
    // Nothing changes until the code comes back.
    expect(((await (await me.browser.fetch('/api/account/settings')).json()) as { email: string }).email).toBe(me.email);
    const code = await codeIn(next, 'email-change-code');
    expect((await post(me.browser, '/email/confirm', { code: code === '000000' ? '111111' : '000000' })).status).toBe(400);
    expect(await (await post(me.browser, '/email/confirm', { code })).json()).toEqual({ ok: true, email: next });
    expect((await latestEmail(database.current.db, me.email, 'email-changed'))?.text).toContain(`now uses ${next}`);

    // The new address signs in to the same Account; the old one no longer does.
    const again = new Browser((await setup()).app, '198.51.100.77');
    await again.signInWithCode(database.current, next);
    expect((await again.session())?.user.id).toBe(me.id);
  });

  it("refuses an address in use, the same address, and too many wrong codes; codes expire", async () => {
    const { me, person, clock } = await setup();
    const other = await person();
    expect(await (await post(me.browser, '/email', { email: other.email })).json()).toEqual({ code: 'EMAIL_TAKEN' });
    expect((await post(me.browser, '/email', { email: me.email })).status).toBe(400);
    expect((await post(me.browser, '/email/confirm', { code: '123456' })).status).toBe(409);

    const next = `retry-${Date.now()}@test.hwdojo.com`;
    await post(me.browser, '/email', { email: next });
    const code = await codeIn(next, 'email-change-code');
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await post(me.browser, '/email/confirm', { code: wrong });
    expect(await (await post(me.browser, '/email/confirm', { code })).json()).toEqual({ code: 'TOO_MANY' });

    await post(me.browser, '/email', { email: next });
    const fresh = await codeIn(next, 'email-change-code');
    clock.advance(11 * 60 * 1000);
    expect(await (await post(me.browser, '/email/confirm', { code: fresh })).json()).toEqual({ code: 'EXPIRED' });
  });
});

/** Gives an Account one of everything the platform stores. */
async function fill(me: { id: string; email: string }, other: { id: string }) {
  const db = database.current.db;
  await db.insert(itemProgress).values({ userId: me.id, kind: 'lesson', path: 'p', item: 'a', state: 'complete', completedAt: NOW, updatedAt: NOW });
  await db.insert(checkpointAnswers).values({ userId: me.id, path: 'p', lesson: 'a', questionId: 'q1', answer: { value: '115200' }, correct: true, answeredAt: NOW });
  await db.insert(stepProgress).values({ userId: me.id, lab: 'blink-serial', step: 'watch-the-led', metAt: NOW });
  await db.insert(benchOpens).values({ userId: me.id, lab: 'blink-serial', firstOpenedAt: NOW });
  await db.insert(flagAttempts).values({ userId: me.id, lab: 'blink-serial', attemptedAt: NOW, outcome: 'sharing' });
  await db.insert(sharingEvents).values([
    { submitterId: me.id, sourceId: other.id, lab: 'blink-serial', createdAt: NOW },
    { submitterId: other.id, sourceId: me.id, lab: 'uart-console', createdAt: NOW },
  ]);
  const purchaseId = `del-${me.id}`;
  await db.insert(purchases).values({ id: purchaseId, userId: me.id, plan: '3m', months: 3, currency: 'INR', amountMinor: 149900, provider: 'fake', status: 'paid', createdAt: NOW, paidAt: NOW });
  await db.insert(passEntries).values({ userId: me.id, source: 'purchase', purchaseId, months: 3, acquiredAt: NOW });
  await db.insert(contactMessages).values({ email: me.email, topic: 'labs', message: 'Help with the Bench', userId: me.id, createdAt: NOW });
  await db.insert(adminActions).values({ actorId: other.id, targetId: me.id, action: 'grant', details: { months: 1 }, reason: 'Prize', createdAt: NOW });
  return purchaseId;
}

describe('export', () => {
  it('is one JSON file with everything held about the Account, and nothing about anyone else', async () => {
    const { me, person } = await setup();
    const other = await person();
    await fill(me, other);
    const res = await me.browser.fetch('/api/account/export');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="hwdojo-account-\d{4}-\d{2}-\d{2}\.json"$/);
    const data = (await res.json()) as Record<string, unknown[] | Record<string, unknown> | string | number>;
    expect(data.account).toMatchObject({ id: me.id, email: me.email, passReminders: true, signInMethods: [expect.objectContaining({ method: 'email-code' })] });
    expect(data.progress).toEqual([expect.objectContaining({ kind: 'lesson', path: 'p', item: 'a', state: 'complete' })]);
    expect(data.checkpointAnswers).toEqual([expect.objectContaining({ question: 'q1', answer: '115200', correct: true })]);
    expect(data.labSteps).toEqual([expect.objectContaining({ lab: 'blink-serial', step: 'watch-the-led' })]);
    expect(data.benchOpens).toHaveLength(1);
    expect(data.flagSubmissions).toEqual([expect.objectContaining({ lab: 'blink-serial', outcome: 'sharing' })]);
    expect(data.sharingEvents).toEqual([{ lab: 'blink-serial', at: NOW.toISOString() }]);
    expect(data.passes).toEqual([expect.objectContaining({ source: 'purchase', months: 3 })]);
    expect(data.purchases).toEqual([expect.objectContaining({ plan: '3m', currency: 'INR', amountMinor: 149900, status: 'paid' })]);
    expect(data.contactMessages).toEqual([expect.objectContaining({ message: 'Help with the Bench' })]);
    expect(data.adminActions).toEqual([expect.objectContaining({ action: 'grant', reason: 'Prize' })]);
    expect(JSON.stringify(data)).not.toContain(other.id);
    expect(JSON.stringify(data)).not.toContain(other.email);
  });
});

describe('export of an HW101 Member (plan 2)', () => {
  it('includes the community profile, and null for an Account that never joined', async () => {
    const { me, person } = await setup();
    const other = await person();
    await database.current.db.insert(communityMembers).values({ userId: me.id, handle: `exp${n}`, displayName: 'Ada', bio: 'Bio', links: ['https://example.org'], cocVersion: '2026-12-15', cocAcceptedAt: NOW, adultConfirmedAt: NOW, joinedAt: NOW });
    const data = (await (await me.browser.fetch('/api/account/export')).json()) as { community: unknown };
    expect(data.community).toEqual({ handle: `exp${n}`, displayName: 'Ada', bio: 'Bio', links: ['https://example.org'], joinedAt: NOW.toISOString(), cocVersion: '2026-12-15', cocAcceptedAt: NOW.toISOString(), adultConfirmedAt: NOW.toISOString(), emailAboutReplies: true, weeklyDigest: false, badges: [] });
    const none = (await (await other.browser.fetch('/api/account/export')).json()) as { community: unknown };
    expect(none.community).toBeNull();
  });

  it('includes what the Member wrote on the forum, and nobody else\'s', async () => {
    const { me, person } = await setup();
    const other = await person();
    const [t] = await database.current.db.insert(forumThreads).values({ category: 'help', title: 'My UART question', slug: 'my-uart-question', authorId: me.id, createdAt: NOW, lastPostAt: NOW }).returning({ id: forumThreads.id });
    await database.current.db.insert(forumPosts).values([
      { threadId: t!.id, authorId: me.id, isOpener: true, body: 'Which pad is TX?', bodyHtml: '<p>Which pad is TX?</p>', createdAt: NOW },
      { threadId: t!.id, authorId: other.id, body: 'Someone else answered', bodyHtml: '<p>x</p>', createdAt: NOW },
    ]);
    const data = (await (await me.browser.fetch('/api/account/export')).json()) as { forumPosts: unknown[] };
    expect(data.forumPosts).toEqual([{ thread: 'My UART question', threadId: t!.id, startedThread: true, body: 'Which pad is TX?', postedAt: NOW.toISOString(), editedAt: null, deletedAt: null, hiddenAt: null }]);
    expect(JSON.stringify(data)).not.toContain('Someone else answered');
  });
});

describe('deletion', () => {
  it('needs the confirmation and a sign-in from the last 10 minutes', async () => {
    const { me, clock } = await setup();
    expect(await (await post(me.browser, '/delete', {})).json()).toEqual({ code: 'CONFIRMATION_REQUIRED' });
    clock.advance(Date.now() - NOW.getTime() + 11 * 60 * 1000);
    expect(await (await post(me.browser, '/delete', { confirm: 'DELETE' })).json()).toEqual({ code: 'RECENT_SIGN_IN_REQUIRED' });
    expect((await me.browser.fetch('/api/account/settings')).status).toBe(200);
  });

  it('hard-deletes learning data, anonymises what must be kept, and emails the old address', async () => {
    const { me, person } = await setup();
    const other = await person();
    const purchaseId = await fill(me, other);
    const db = database.current.db;
    expect(await (await post(me.browser, '/delete', { confirm: 'DELETE' })).json()).toEqual({ ok: true });

    expect(await db.select().from(users).where(eq(users.id, me.id))).toEqual([]);
    expect(await db.select().from(sessions).where(eq(sessions.userId, me.id))).toEqual([]);
    for (const [table, column] of [
      [itemProgress, itemProgress.userId],
      [checkpointAnswers, checkpointAnswers.userId],
      [stepProgress, stepProgress.userId],
      [benchOpens, benchOpens.userId],
      [flagAttempts, flagAttempts.userId],
      [passEntries, passEntries.userId],
    ] as const) {
      expect(await db.select().from(table).where(eq(column, me.id))).toEqual([]);
    }
    // Its own Sharing events go; others' Sharing events that name it as the source stay, anonymised.
    expect(await db.select().from(sharingEvents).where(eq(sharingEvents.submitterId, me.id))).toEqual([]);
    expect((await db.select().from(sharingEvents).where(eq(sharingEvents.submitterId, other.id))).map((e) => [e.lab, e.sourceId])).toEqual([['uart-console', null]]);
    // Payment records are kept without the Account.
    expect((await db.select().from(purchases).where(eq(purchases.id, purchaseId))).map((p) => [p.userId, p.amountMinor])).toEqual([[null, 149900]]);
    // Admin audit entries about it stay, anonymised.
    expect((await db.select().from(adminActions).where(eq(adminActions.actorId, other.id))).map((a) => [a.targetId, a.actorId])).toEqual([[null, other.id]]);
    expect((await db.select().from(contactMessages).where(eq(contactMessages.email, me.email))).map((m) => m.userId)).toEqual([null]);
    expect(await db.select().from(emailCodeRequests).where(eq(emailCodeRequests.email, me.email))).toEqual([]);

    expect((await latestEmail(db, me.email, 'account-deleted'))?.subject).toBe('Your hwdojo Account has been deleted');
    expect(await me.browser.session()).toBeNull();
    // Signing in again starts a new Account.
    const back = new Browser((await setup()).app, '198.51.100.88');
    await back.signInWithCode(database.current, me.email);
    expect((await back.session())?.user.id).not.toBe(me.id);
  });

  it('the last Admin cannot delete their Account', async () => {
    const { me } = await setup();
    const db = database.current.db;
    await db.update(users).set({ role: null }).where(eq(users.role, 'admin'));
    await new Admin(db, fixedClock(NOW)).bootstrapAdmin(me.email);
    expect(await (await post(me.browser, '/delete', { confirm: 'DELETE' })).json()).toEqual({ code: 'LAST_ADMIN' });
  });
});
