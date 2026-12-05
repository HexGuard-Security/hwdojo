import { createHmac, randomBytes } from 'node:crypto';
import { fixedClock } from '@hwdojo/shared';
import { eq, inArray, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Email, Mailer } from '../src/email/mailer.ts';
import { MarketingConsent } from '../src/marketing/consent.ts';
import { BATCH_SIZE, CampaignSender, NEWS_FROM, STALE_CLAIM_MS } from '../src/marketing/sender.ts';
import { campaignSends, campaigns, users } from '../src/schema.ts';
import { Browser, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

// The Campaign send pipeline (spec #139, ticket #170).
const database = useTestDatabase();
const NOW = new Date('2026-12-06T09:00:00Z');
const BASE = 'https://hwdojo.com';
const ADDRESS = 'Hexguard Security (OPC) Private Limited, Bengaluru, Karnataka, India';
const PEOPLE = 230;
const id = (i: number) => `cp-${String(i).padStart(3, '0')}`;

/** A provider that, like Resend, sends each idempotency key once however often it's asked. */
function provider() {
  const delivered = new Map<string, Email>();
  let calls = 0;
  const mailer = (opts: { hangAt?: number } = {}): Mailer => ({
    async send(e) {
      calls++;
      if (!delivered.has(e.idempotencyKey ?? `${Math.random()}`)) delivered.set(e.idempotencyKey ?? `${Math.random()}`, e);
      // The process dies here: the email went, but nothing after it ran.
      if (opts.hangAt && calls === opts.hangAt) await new Promise(() => {});
      return { id: `re_${e.idempotencyKey}`, outcome: 'sent' };
    },
  });
  return { delivered, mailer, calls: () => calls };
}

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`delete from campaigns`);
  await db.execute(sql`delete from users where id like 'cp-%'`);
  await db.insert(users).values(Array.from({ length: PEOPLE }, (_, i) => ({ id: id(i), name: `P${i}`, email: `${id(i)}@test.hwdojo.com`, marketingConsent: i % 10 !== 0 })));
});

async function campaign(subject = 'New: the SWD Lab') {
  const [c] = await database.current.db.insert(campaigns).values({ subject, preview: 'A new Lab', body: 'First paragraph.\n\nSecond one.' }).returning({ id: campaigns.id });
  return c!.id;
}
const sender = (clock: ReturnType<typeof fixedClock>, mailer: Mailer) => new CampaignSender(database.current.db, clock, mailer, new MarketingConsent(database.current.db, clock, 'test-secret'), { baseUrl: BASE, address: ADDRESS });
const statuses = async (campaignId: number) =>
  Object.fromEntries((await database.current.db.select({ s: campaignSends.status, n: sql<number>`count(*)::int` }).from(campaignSends).where(eq(campaignSends.campaignId, campaignId)).groupBy(campaignSends.status)).map((r) => [r.s, r.n]));

describe('sending a Campaign', () => {
  it('goes to every opted-in Account once, in batches of 100, with the unsubscribe headers, link and address', async () => {
    const p = provider();
    const clock = fixedClock(NOW);
    const s = sender(clock, p.mailer());
    const c = await campaign();
    expect(await s.start(c)).toBe(207);
    const first = await s.sendBatch(c);
    expect(first).toEqual({ sent: BATCH_SIZE, skipped: 0, failed: 0, done: false });
    await s.run();
    expect(p.delivered.size).toBe(207);
    expect(p.calls()).toBe(207);
    expect((await database.current.db.select({ state: campaigns.state }).from(campaigns).where(eq(campaigns.id, c)))[0]!.state).toBe('sent');
    // Starting again adds nobody.
    expect(await s.start(c)).toBe('NOT_STARTABLE');

    const e = p.delivered.get(`campaign-${c}-${id(1)}`)!;
    expect(e).toMatchObject({ to: `${id(1)}@test.hwdojo.com`, from: NEWS_FROM, kind: 'campaign', subject: 'New: the SWD Lab' });
    const unsub = `${BASE}/api/marketing/unsubscribe?u=${id(1)}&s=`;
    expect(e.headers!['List-Unsubscribe']).toMatch(new RegExp(`^<${unsub.replace(/[?.]/g, '\\$&')}[A-Za-z0-9_-]{32}>$`));
    expect(e.headers!['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(e.text).toContain(`${BASE}/unsubscribe?u=${id(1)}&s=`);
    expect(e.text).toContain(ADDRESS);
    expect(e.html).toContain('>Unsubscribe</a>');
    // No tracking pixel: the only image is the logo.
    expect(e.html.match(/<img/g)?.length).toBe(1);
    // Nobody who said no.
    expect([...p.delivered.values()].some((m) => m.to === `${id(0)}@test.hwdojo.com`)).toBe(false);
  });

  it('a crash mid-send resumes without sending anyone a duplicate', async () => {
    const p = provider();
    const clock = fixedClock(NOW);
    const c = await campaign();
    await sender(clock, p.mailer()).start(c);
    // The first sender dies on its 42nd email, after the provider took it.
    void sender(clock, p.mailer({ hangAt: 42 })).sendBatch(c);
    await expect.poll(() => p.calls()).toBe(42);
    expect(await statuses(c)).toMatchObject({ sent: 41, claimed: BATCH_SIZE - 41 });

    // A run soon after leaves the dead sender's claim alone…
    const next = sender(clock, p.mailer());
    await next.run();
    expect(await statuses(c)).toMatchObject({ claimed: BATCH_SIZE - 41 });
    // …and once the claim is stale, sends it again with the same keys: the provider sends nothing twice.
    clock.advance(STALE_CLAIM_MS + 1000);
    await next.run();
    expect(await statuses(c)).toEqual({ sent: 207 });
    expect(p.delivered.size).toBe(207);
  });

  it('stopping leaves the rest unsent', async () => {
    const p = provider();
    const clock = fixedClock(NOW);
    const s = sender(clock, p.mailer());
    const c = await campaign();
    await s.start(c);
    await s.sendBatch(c);
    expect(await s.stop(c)).toEqual({ skipped: 107 });
    await s.run();
    expect(p.delivered.size).toBe(BATCH_SIZE);
    expect(await statuses(c)).toEqual({ sent: BATCH_SIZE, skipped: 107 });
    expect(await s.stop(c)).toBe('NOT_SENDING');
  });

  it('skips anyone who unsubscribed or bounced after it was queued', async () => {
    const p = provider();
    const clock = fixedClock(NOW);
    const s = sender(clock, p.mailer());
    const c = await campaign();
    await s.start(c);
    await database.current.db.update(users).set({ marketingConsent: false }).where(eq(users.id, id(1)));
    await database.current.db.update(users).set({ marketingBouncedAt: NOW }).where(eq(users.id, id(2)));
    await s.run();
    expect(p.delivered.size).toBe(205);
    expect(await statuses(c)).toEqual({ sent: 205, skipped: 2 });
  });

  it('starts a scheduled Campaign when its time comes, to its fixed group', async () => {
    const p = provider();
    const clock = fixedClock(NOW);
    const s = sender(clock, p.mailer());
    const c = await campaign();
    const grouped = new CampaignSender(database.current.db, clock, p.mailer(), new MarketingConsent(database.current.db, clock, 'test-secret'), { baseUrl: BASE, address: ADDRESS, audience: async () => [id(1), id(2), id(10)] });
    await database.current.db.update(campaigns).set({ state: 'scheduled', scheduledAt: new Date(NOW.getTime() + 60_000), audience: { kind: 'joined', days: 7 } }).where(eq(campaigns.id, c));
    expect((await grouped.run()).started).toBe(0);
    clock.advance(61_000);
    expect(await grouped.run()).toMatchObject({ started: 1, sent: 2 });
    expect(s).toBeTruthy();
  });

  it('a schedule missed by more than 6 hours waits for confirmation', async () => {
    const p = provider();
    const clock = fixedClock(NOW);
    const s = sender(clock, p.mailer());
    const c = await campaign();
    await database.current.db.update(campaigns).set({ state: 'scheduled', scheduledAt: new Date(NOW.getTime() - 7 * 3600_000) }).where(eq(campaigns.id, c));
    expect(await s.run()).toMatchObject({ started: 0, late: 1, sent: 0 });
    expect((await database.current.db.select({ state: campaigns.state }).from(campaigns).where(eq(campaigns.id, c)))[0]!.state).toBe('waiting');
    expect(await s.start(c)).toBe(207);
  });
});

describe('the marketing webhook', () => {
  const SECRET = `whsec_${randomBytes(24).toString('base64')}`;
  const signed = (body: unknown, secret = SECRET) => {
    const payload = JSON.stringify(body);
    const sid = `msg_${randomBytes(8).toString('hex')}`;
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = createHmac('sha256', Buffer.from(secret.replace(/^whsec_/, ''), 'base64')).update(`${sid}.${ts}.${payload}`).digest('base64');
    return { method: 'POST', body: payload, headers: { 'content-type': 'application/json', 'svix-id': sid, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` } };
  };
  const row = async (email: string) => (await database.current.db.select().from(users).where(sql`lower(${users.email}) = ${email}`))[0]!;

  it('a complaint unsubscribes (in the consent history), a hard bounce stops Campaigns until a sign-in code; transactional mail is untouched', async () => {
    const { app } = await authApp(database.current, { env: { MARKETING_RESEND_WEBHOOK_SECRET: SECRET, MARKETING_RESEND_API_KEY: 're_test' } });
    const a = `mk-a-${Date.now()}@test.hwdojo.com`;
    const b = `mk-b-${Date.now()}@test.hwdojo.com`;
    for (const e of [a, b]) await new Browser(app).signInWithCode(database.current, e);
    await database.current.db.update(users).set({ marketingConsent: true }).where(inArray(users.email, [a, b]));

    expect((await app.request('/api/webhooks/resend-news', signed({ type: 'email.complained', data: { to: [a] } }, `whsec_${randomBytes(24).toString('base64')}`))).status).toBe(400);
    expect((await app.request('/api/webhooks/resend-news', signed({ type: 'email.complained', data: { to: [a.toUpperCase()] } }))).status).toBe(200);
    expect((await app.request('/api/webhooks/resend-news', signed({ type: 'email.bounced', data: { to: [b], bounce: { type: 'Permanent' } } }))).status).toBe(200);

    const ra = await row(a);
    const rb = await row(b);
    expect(ra.marketingConsent).toBe(false);
    expect(ra.emailUndeliverable).toBe(false);
    const consent = new MarketingConsent(database.current.db, fixedClock(NOW), 'x');
    expect((await consent.history(ra.id)).map((h) => [h.granted, h.method])).toEqual([[false, 'complaint']]);
    expect(rb.marketingConsent).toBe(true);
    expect(rb.marketingBouncedAt).not.toBeNull();
    expect(rb.emailUndeliverable).toBe(false);

    await new Browser(app).signInWithCode(database.current, b);
    expect((await row(b)).marketingBouncedAt).toBeNull();
  });
});
