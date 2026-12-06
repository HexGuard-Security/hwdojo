import type { ServerManifest } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { and, desc, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { Admin } from '../src/admin/service.ts';
import { latestEmail } from '../src/email/sink.ts';
import { adminActions, flagAttempts, itemProgress, passEntries, purchases, sharingEvents, users } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
const paid = { slug: 'fixture-paid-lab', status: 'published', access: 'paid', board: 'arduino-uno', firmware: 'x.hex', flag: { word: 'paid', length: 30, encoding: 'xor8:0x5A', version: 1 }, steps: [], checksJs: '' };
const free = { ...paid, slug: 'blink-serial', access: 'free' };
const manifest = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], checkpoints: {}, labs: [paid, free], pricing: { placeholder: true, checkoutOpen: false, plans: [] } } as unknown as ServerManifest;
let n = 0;

async function setup() {
  const ctx = await authApp(database.current, { manifest });
  const person = async () => {
    n += 1;
    const email = `grants-${n}-${Date.now()}@test.hwdojo.com`;
    const browser = new Browser(ctx.app, `203.0.113.${100 + (n % 100)}`);
    await browser.signInWithCode(database.current, email);
    const [row] = await database.current.db.select({ id: users.id }).from(users).where(eq(users.email, email));
    return { browser, email, id: row?.id ?? '' };
  };
  const admin = await person();
  await new Admin(database.current.db, fixedClock(NOW)).bootstrapAdmin(admin.email);
  await admin.browser.signInWithCode(database.current, admin.email);
  return { ...ctx, admin, learner: await person() };
}
const post = (b: Browser, path: string, json: unknown) => b.fetch(`/api/admin${path}`, { method: 'POST', json });
type AccountView = {
  pass: { endsAt: string | null; active: boolean; entries: { id: number; kind: string; cancelled: string | null; revocable: boolean; paidLabsCompletedBeforeRefund?: { lab: string }[] }[] };
  flags: { lab: string; outcome: string }[];
  sharing: { submitter: string; source: string; lab: string }[];
  audit: { action: string; reason: string }[];
};
const view = async (b: Browser, id: string) => (await (await b.fetch(`/api/admin/accounts/${id}`)).json()) as AccountView;

describe('Grants', () => {
  it('an Admin grants Pass time with a reason: the Pass opens, the audit log has it, and the Learner is emailed the end date', async () => {
    const { admin, learner } = await setup();
    expect((await post(admin.browser, `/accounts/${learner.id}/grants`, { months: 1, days: 14, reason: 'Conference prize' })).status).toBe(200);

    const pass = (await (await learner.browser.fetch('/api/account/pass')).json()) as { active: boolean; endsAt: string };
    expect(pass.active).toBe(true);
    expect(pass.endsAt).toBe('2027-01-15T10:00:00.000Z');

    const v = await view(admin.browser, learner.id);
    expect(v.pass.entries).toEqual([expect.objectContaining({ kind: 'grant', revocable: true, cancelled: null })]);
    expect(v.audit[0]).toMatchObject({ action: 'grant', reason: 'Conference prize' });
    const mail = await latestEmail(database.current.db, learner.email, 'pass-granted');
    expect(mail?.text).toContain('Your Pass now runs until 15 Jan 2027');
  });

  it('needs a reason and at least a day, within limits', async () => {
    const { admin, learner } = await setup();
    for (const body of [{ months: 0, days: 0, reason: 'nothing' }, { months: 1, days: 0, reason: '' }, { months: 25, days: 0, reason: 'too long' }, { months: 1.5, days: 0, reason: 'fraction' }]) {
      expect((await post(admin.browser, `/accounts/${learner.id}/grants`, body)).status, JSON.stringify(body)).toBe(400);
    }
    expect((await post(admin.browser, '/accounts/nope/grants', { months: 1, days: 0, reason: 'ghost' })).status).toBe(404);
    expect((await post(learner.browser, `/accounts/${learner.id}/grants`, { months: 12, days: 0, reason: 'self-service' })).status).toBe(404);
  });

  it('only Grant time can be revoked; revoking ends the Pass and emails the Learner', async () => {
    const { admin, learner } = await setup();
    const db = database.current.db;
    await db.insert(purchases).values({ id: `p-${Date.now()}`, userId: learner.id, plan: '3m', months: 3, currency: 'INR', amountMinor: 149900, provider: 'fake', status: 'paid', createdAt: NOW, paidAt: NOW });
    const [purchase] = await db.select().from(purchases).where(eq(purchases.userId, learner.id));
    await db.insert(passEntries).values({ userId: learner.id, source: 'purchase', purchaseId: purchase?.id, months: 3, acquiredAt: new Date(NOW.getTime() - 1000) });
    await post(admin.browser, `/accounts/${learner.id}/grants`, { months: 0, days: 30, reason: 'Outage credit' });

    const entries = (await view(admin.browser, learner.id)).pass.entries;
    const grant = entries.find((e) => e.kind === 'grant');
    const bought = entries.find((e) => e.kind === 'purchase');
    expect(bought?.revocable).toBe(false);
    const refused = await post(admin.browser, `/accounts/${learner.id}/grants/${bought?.id}/revoke`, { reason: 'try it' });
    expect([refused.status, await refused.json()]).toEqual([409, { code: 'NOT_REVOCABLE' }]);

    expect((await post(admin.browser, `/accounts/${learner.id}/grants/${grant?.id}/revoke`, { reason: 'Granted by mistake' })).status).toBe(200);
    const after = await view(admin.browser, learner.id);
    expect(after.pass.entries.find((e) => e.id === grant?.id)).toMatchObject({ cancelled: 'revoked', revocable: false });
    expect(after.pass.endsAt).toBe('2027-03-01T09:59:59.000Z');
    expect(after.audit[0]).toMatchObject({ action: 'revoke', reason: 'Granted by mistake' });
    expect((await latestEmail(database.current.db, learner.email, 'pass-revoked'))?.text).toContain('Your Pass now runs until 1 Mar 2027');
    expect((await post(admin.browser, `/accounts/${learner.id}/grants/${grant?.id}/revoke`, { reason: 'again' })).status).toBe(409);
    // Another Account's entry id is not found on this one.
    expect((await post(admin.browser, `/accounts/${admin.id}/grants/${grant?.id}/revoke`, { reason: 'wrong account' })).status).toBe(404);
  });

  it('revoking the only Grant leaves no Pass, and the email says so', async () => {
    const { admin, learner } = await setup();
    await post(admin.browser, `/accounts/${learner.id}/grants`, { months: 1, days: 0, reason: 'Trial' });
    const grant = (await view(admin.browser, learner.id)).pass.entries[0];
    await post(admin.browser, `/accounts/${learner.id}/grants/${grant?.id}/revoke`, { reason: 'Trial ended early' });
    expect(((await (await learner.browser.fetch('/api/account/pass')).json()) as { active: boolean }).active).toBe(false);
    expect((await latestEmail(database.current.db, learner.email, 'pass-revoked'))?.text).toContain('You no longer have an active Pass');
  });
});

describe('learning history', () => {
  it('next to a Refund, lists the Paid Labs completed between the Purchase and the Refund', async () => {
    const { admin, learner } = await setup();
    const db = database.current.db;
    const t = (day: number) => new Date(Date.UTC(2026, 9, day));
    const id = `refunded-${Date.now()}`;
    await db.insert(purchases).values({ id, userId: learner.id, plan: '3m', months: 3, currency: 'USD', amountMinor: 2900, provider: 'fake', status: 'refunded', createdAt: t(1), paidAt: t(1), refundedAt: t(10) });
    await db.insert(passEntries).values({ userId: learner.id, source: 'purchase', purchaseId: id, months: 3, acquiredAt: t(1), cancelledAt: t(10), cancelReason: 'refund' });
    await db.insert(itemProgress).values([
      { userId: learner.id, kind: 'lab', path: '', item: 'fixture-paid-lab', state: 'complete', completedAt: t(5), updatedAt: t(5) },
      { userId: learner.id, kind: 'lab', path: '', item: 'blink-serial', state: 'complete', completedAt: t(6), updatedAt: t(6) },
    ]);
    const refunded = (await view(admin.browser, learner.id)).pass.entries.find((e) => e.cancelled === 'refund');
    expect(refunded?.paidLabsCompletedBeforeRefund?.map((l) => l.lab)).toEqual(['fixture-paid-lab']);
  });

  it('shows Flag submissions with outcomes and Sharing events, on the Account and on the Admin home', async () => {
    const { admin, learner } = await setup();
    const db = database.current.db;
    await db.insert(flagAttempts).values([
      { userId: learner.id, lab: 'blink-serial', attemptedAt: new Date(NOW.getTime() - 3000), outcome: 'wrong' },
      { userId: learner.id, lab: 'blink-serial', attemptedAt: new Date(NOW.getTime() - 2000), outcome: 'sharing' },
      { userId: learner.id, lab: 'blink-serial', attemptedAt: new Date(NOW.getTime() - 1000), outcome: 'correct' },
    ]);
    await db.insert(sharingEvents).values({ submitterId: learner.id, sourceId: admin.id, lab: 'blink-serial', createdAt: NOW });

    const v = await view(admin.browser, learner.id);
    expect(v.flags.map((f) => f.outcome)).toEqual(['correct', 'sharing', 'wrong']);
    expect(v.sharing).toEqual([expect.objectContaining({ submitter: learner.email, source: admin.email, lab: 'blink-serial' })]);
    // The source Account sees it too.
    expect((await view(admin.browser, admin.id)).sharing).toHaveLength(1);
    const home = (await (await admin.browser.fetch('/api/admin/sharing')).json()) as { events: { submitter: string }[] };
    expect(home.events.map((e) => e.submitter)).toContain(learner.email);
    expect((await learner.browser.fetch('/api/admin/sharing')).status).toBe(404);
  });

  it('Grants and revocations are append-only in the audit log', async () => {
    const { admin, learner } = await setup();
    await post(admin.browser, `/accounts/${learner.id}/grants`, { months: 1, days: 0, reason: 'Logged' });
    const [row] = await database.current.db.select().from(adminActions).where(and(eq(adminActions.targetId, learner.id), eq(adminActions.action, 'grant'))).orderBy(desc(adminActions.id));
    expect(row?.details).toMatchObject({ months: 1, days: 0, endsAt: '2027-01-01T10:00:00.000Z' });
  });
});
