import type { ServerManifest } from '@hwdojo/content';
import { fixedClock } from '@hwdojo/shared';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { Email, Mailer } from '../src/email/mailer.ts';
import { sendLegalNotice } from '../src/legal/notice.ts';
import { users } from '../src/schema.ts';
import { Browser, NOW, authApp } from './auth-harness.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
const manifest = (termsVersion: string | null): ServerManifest => ({
  contentSet: 'test',
  urls: [],
  paths: [],
  redirects: [],
  termsVersion,
  lessons: [],
  labs: [],
  pricing: { placeholder: true, checkoutOpen: false, plans: [] },
  checkpoints: {},
});

describe('the Terms version a new Account accepts', () => {
  it("is the effective date of the build's current Terms", async () => {
    const { app } = await authApp(database.current, { manifest: manifest('2027-01-15') });
    const email = `terms-${Date.now()}@test.hwdojo.com`;
    await new Browser(app, '198.51.100.140').signInWithCode(database.current, email);
    const [row] = await database.current.db.select({ v: users.termsVersion }).from(users).where(eq(users.email, email));
    expect(row?.v).toBe('2027-01-15');
  });
});

describe('the 30-day notice of a material change', () => {
  const base = { policy: 'Terms of Service', summary: 'Passes can now be bought in EUR.', url: 'https://hwdojo.com/legal/terms/2027-01-15' };
  const capture = () => {
    const sent: Email[] = [];
    const mailer: Mailer = { send: async (e) => void sent.push(e) };
    return { sent, mailer };
  };

  it('refuses less than 30 days of notice, or no summary', async () => {
    const { mailer } = capture();
    const db = database.current.db;
    const clock = fixedClock(NOW);
    expect(await sendLegalNotice({ db, mailer, clock, ...base, effective: '2026-12-20', send: true })).toEqual({
      error: "the change takes effect in 18 days: material changes need 30 days' notice",
    });
    expect(await sendLegalNotice({ db, mailer, clock, ...base, summary: ' ', effective: '2027-01-15', send: true })).toEqual({ error: 'a summary of what changes is required' });
  });

  it('counts recipients on a dry run, then emails every Account except undeliverable addresses', async () => {
    const { app } = await authApp(database.current);
    const emails = [1, 2, 3].map((i) => `notice-${i}-${Date.now()}@test.hwdojo.com`);
    for (const [i, e] of emails.entries()) await new Browser(app, `198.51.100.${150 + i}`).signInWithCode(database.current, e);
    await database.current.db.update(users).set({ emailUndeliverable: true }).where(eq(users.email, emails[2] ?? ''));
    const db = database.current.db;
    const clock = fixedClock(NOW);

    const dry = capture();
    const counted = await sendLegalNotice({ db, mailer: dry.mailer, clock, ...base, effective: '2027-01-15', send: false });
    expect(dry.sent).toEqual([]);
    const real = capture();
    const result = await sendLegalNotice({ db, mailer: real.mailer, clock, ...base, effective: '2027-01-15', send: true });
    expect(result).toEqual(counted && 'recipients' in counted ? { recipients: counted.recipients, sent: counted.recipients, failed: 0 } : {});
    const to = real.sent.map((e) => e.to);
    expect(to).toEqual(expect.arrayContaining([emails[0], emails[1]]));
    expect(to).not.toContain(emails[2]);
    const mail = real.sent.find((e) => e.to === emails[0]);
    expect(mail).toMatchObject({ kind: 'legal-change', subject: "We're updating the hwdojo Terms of Service" });
    expect(mail?.text).toContain('On 15 Jan 2027, a new version of our Terms of Service takes effect.');
    expect(mail?.text).toContain('https://hwdojo.com/legal/terms/2027-01-15');
  });
});
