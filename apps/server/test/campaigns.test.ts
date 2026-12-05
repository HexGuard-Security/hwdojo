import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Email } from '../src/email/mailer.ts';
import { type Audience, campaignStack } from '../src/marketing/campaigns.ts';
import { MarketingConsent } from '../src/marketing/consent.ts';
import { CampaignSender } from '../src/marketing/sender.ts';
import { Counting } from '../src/metrics/counting.ts';
import { adminActions, campaignSends, campaigns, itemProgress, passEntries, users } from '../src/schema.ts';
import { useTestDatabase } from './test-database.ts';

// Campaigns in the admin (spec #139, ticket #171).
const database = useTestDatabase();
const NOW = new Date('2026-12-20T09:00:00Z');
const DAY = 86_400_000;

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`delete from campaigns`);
  await db.execute(sql`delete from users where id like 'cg-%'`);
  await db.execute(sql`delete from daily_counters where metric = 'campaign_visit'`);
  const old = new Date(NOW.getTime() - 90 * DAY);
  await db.insert(users).values([
    { id: 'cg-admin', name: 'Asha', email: 'asha@test.hwdojo.com', role: 'admin', createdAt: old },
    // Opted in: one with a Pass, one whose Pass ended, one who started the swd Path, one new.
    { id: 'cg-pass', name: 'P', email: 'pass@test.hwdojo.com', marketingConsent: true, createdAt: old },
    { id: 'cg-ended', name: 'E', email: 'ended@test.hwdojo.com', marketingConsent: true, createdAt: old },
    { id: 'cg-path', name: 'S', email: 'path@test.hwdojo.com', marketingConsent: true, createdAt: old },
    { id: 'cg-new', name: 'N', email: 'new@test.hwdojo.com', marketingConsent: true, createdAt: new Date(NOW.getTime() - 3 * DAY) },
    // Never get Campaigns: said no, bounced for Campaigns, undeliverable.
    { id: 'cg-no', name: 'No', email: 'no@test.hwdojo.com', marketingConsent: false, createdAt: old },
    { id: 'cg-bounced', name: 'B', email: 'bounced@test.hwdojo.com', marketingConsent: true, marketingBouncedAt: old, createdAt: old },
    { id: 'cg-undeliv', name: 'U', email: 'undeliv@test.hwdojo.com', marketingConsent: true, emailUndeliverable: true, createdAt: old },
  ]);
  await db.insert(passEntries).values([
    { userId: 'cg-pass', source: 'grant', months: 1, acquiredAt: new Date(NOW.getTime() - 5 * DAY) },
    { userId: 'cg-ended', source: 'grant', months: 1, acquiredAt: new Date(NOW.getTime() - 60 * DAY) },
    { userId: 'cg-no', source: 'grant', months: 1, acquiredAt: new Date(NOW.getTime() - 5 * DAY) },
  ]);
  await db.insert(itemProgress).values({ userId: 'cg-path', kind: 'lesson', path: 'swd', item: 'intro', state: 'in_progress', updatedAt: NOW });
});

function setup(opts: { privacyVersion?: string | null; dailyCap?: number | null } = {}) {
  const db = database.current.db;
  const clock = fixedClock(NOW);
  const sent: Email[] = [];
  const mailer = { send: async (e: Email) => void sent.push(e) };
  const consent = new MarketingConsent(db, clock, 'test-secret');
  const stack = campaignStack(db, clock, { mailer, consent, baseUrl: 'https://hwdojo.com', address: 'Seller, City', privacyVersion: opts.privacyVersion === undefined ? '2026-12-15' : opts.privacyVersion, dailyCap: opts.dailyCap ?? null }, CampaignSender);
  return { db, clock, sent, ...stack };
}

const draft = async (c: ReturnType<typeof setup>['campaigns'], audience?: Audience) => {
  const id = await c.create('cg-admin', 'New: the SWD Lab');
  await c.update(id, { body: 'The **SWD Lab** is live.\n\n**[Open the Lab](https://hwdojo.com/labs/swd)**\n\nAlso see [the vendor](https://example.com/st).', ...(audience ? { audience } : {}) });
  return id;
};
const mine = (ids: string[]) => ids.filter((i) => i.startsWith('cg-')).sort();

describe('Campaigns', () => {
  it('group counts are exactly who receives the Campaign', async () => {
    const { campaigns: c, sender, sent } = setup();
    const groups: [Audience, string[]][] = [
      [{ kind: 'everyone' }, ['cg-ended', 'cg-new', 'cg-pass', 'cg-path']],
      [{ kind: 'pass' }, ['cg-pass']],
      [{ kind: 'no-pass' }, ['cg-ended', 'cg-new', 'cg-path']],
      [{ kind: 'path', path: 'swd' }, ['cg-path']],
      [{ kind: 'joined', days: 7 }, ['cg-new']],
    ];
    for (const [audience, expected] of groups) {
      expect(mine(await c.recipients(audience)), audience.kind).toEqual(expected);
      const id = await draft(c, audience);
      const got = await c.get(id);
      sent.length = 0;
      expect(await c.sendNow(id, 'cg-admin')).toMatchObject({ queued: got!.count });
      await sender.run();
      expect(mine((await database.current.db.select({ u: campaignSends.userId }).from(campaignSends).where(eq(campaignSends.campaignId, id))).map((r) => r.u))).toEqual(expected);
      expect(sent.map((e) => e.to).filter((t) => t.endsWith('@test.hwdojo.com')).length).toBe(got!.count);
    }
  });

  it('a test send goes only to the Admin, says [Test], and isn’t counted', async () => {
    const { campaigns: c, sent } = setup({ privacyVersion: null });
    const id = await draft(c);
    expect(await c.test(id, { id: 'cg-admin', email: 'asha@test.hwdojo.com' })).toBeNull();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'asha@test.hwdojo.com', subject: '[Test] New: the SWD Lab', kind: 'campaign-test' });
    expect((await c.get(id))!.results).toEqual({ queued: 0, sent: 0, skipped: 0, failed: 0, visits: 0 });
    expect((await c.get(id))!.state).toBe('draft');
  });

  it('Send stays off until the Privacy Policy version covering marketing email is in effect', async () => {
    for (const privacyVersion of [null, '2027-01-15']) {
      const { campaigns: c } = setup({ privacyVersion });
      const id = await draft(c);
      expect(c.sendAllowed()).toBe(false);
      expect(await c.sendNow(id, 'cg-admin')).toBe('NOT_ALLOWED_YET');
      expect(await c.schedule(id, new Date(NOW.getTime() + DAY), 'cg-admin')).toBe('NOT_ALLOWED_YET');
    }
    expect(setup({ privacyVersion: '2026-12-20' }).campaigns.sendAllowed()).toBe(true);
  });

  it('links carry utm_campaign (hwdojo links only), no pixel; visits are counted per Campaign', async () => {
    const { campaigns: c, sender, sent, clock, db } = setup();
    const id = await draft(c);
    await c.sendNow(id, 'cg-admin');
    await sender.run();
    const mail = sent.find((e) => e.to === 'pass@test.hwdojo.com')!;
    expect(mail.html).toContain(`href="https://hwdojo.com/labs/swd?utm_source=email&amp;utm_medium=email&amp;utm_campaign=campaign-${id}"`);
    expect(mail.html).toContain('href="https://example.com/st"');
    expect(mail.text).toContain(`Open the Lab: https://hwdojo.com/labs/swd?utm_source=email&utm_medium=email&utm_campaign=campaign-${id}`);
    expect(mail.html.match(/<img/g)?.length).toBe(1);
    // Every recipient's links are the same: nothing identifies who clicked.
    const other = sent.find((e) => e.to === 'path@test.hwdojo.com')!;
    expect(other.html.match(/href="https:\/\/hwdojo\.com\/labs[^"]*"/g)).toEqual(mail.html.match(/href="https:\/\/hwdojo\.com\/labs[^"]*"/g));

    const counting = new Counting(db, clock, 'https://hwdojo.com');
    for (let i = 0; i < 3; i++) await counting.pageView(new Request(`https://hwdojo.com/labs/swd?utm_source=email&utm_medium=email&utm_campaign=campaign-${id}`, { headers: { 'user-agent': 'Mozilla/5.0' } }), '/labs/swd');
    await counting.pageView(new Request('https://hwdojo.com/labs/swd?utm_campaign=spring', { headers: { 'user-agent': 'Mozilla/5.0' } }), '/labs/swd');
    expect((await c.get(id))!.results.visits).toBe(3);
    expect((await c.list()).find((r) => r.id === id)).toMatchObject({ sent: 4, visits: 3 });
  });

  it('schedule, cancel before it starts, only drafts change; send is audited', async () => {
    const { campaigns: c, db } = setup();
    const id = await draft(c);
    expect(await c.schedule(id, new Date(NOW.getTime() - 1000), 'cg-admin')).toBe('IN_THE_PAST');
    expect(await c.schedule(id, new Date(NOW.getTime() + DAY), 'cg-admin')).toBeNull();
    expect(await c.update(id, { subject: 'Changed' })).toBe('NOT_EDITABLE');
    expect(await c.cancel(id, 'cg-admin')).toBeNull();
    expect((await c.get(id))!.state).toBe('draft');
    expect(await c.cancel(id, 'cg-admin')).toBe('NOT_SCHEDULED');
    await c.sendNow(id, 'cg-admin');
    expect(await c.remove(id)).toBe('NOT_EDITABLE');
    const actions = (await db.select({ a: adminActions.action }).from(adminActions).where(sql`${adminActions.details}->>'campaign' = ${String(id)}`)).map((r) => r.a);
    expect(actions).toEqual(['campaign-schedule', 'campaign-cancel', 'campaign-send']);
  });

  it('warns when the daily cap would be exceeded', async () => {
    const { campaigns: c } = setup({ dailyCap: 3 });
    const id = await draft(c);
    expect((await c.get(id))!.cap).toEqual({ daily: 3, sentToday: 0, over: true });
    expect((await setup({ dailyCap: 10 }).campaigns.get(id))!.cap).toMatchObject({ over: false });
    expect((await setup().campaigns.get(id))!.cap).toBeNull();
    expect(campaigns).toBeTruthy();
  });
});
