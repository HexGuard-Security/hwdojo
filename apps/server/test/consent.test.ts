import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { CONSENT_WORDING, MarketingConsent } from '../src/marketing/consent.ts';
import { marketingRoutes } from '../src/marketing/routes.ts';
import { consentHistory, users } from '../src/schema.ts';
import { useTestDatabase } from './test-database.ts';

// Marketing consent and Unsubscribe (spec #139, ticket #169).
const database = useTestDatabase();
const NOW = new Date('2026-12-05T09:00:00Z');
const ORIGIN = 'https://hwdojo.com';

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`delete from users where id in ('lee', 'kim')`);
  await db.insert(users).values([
    { id: 'lee', name: 'Lee', email: 'lee@test.hwdojo.com' },
    { id: 'kim', name: 'Kim', email: 'kim@test.hwdojo.com' },
  ]);
});

const setup = () => {
  const consent = new MarketingConsent(database.current.db, fixedClock(NOW), 'test-secret');
  return { consent, app: marketingRoutes({ consent, origin: ORIGIN }) };
};

describe('marketing consent', () => {
  it('is off until chosen; the question is asked once; each change is appended with method and wording', async () => {
    const { consent } = setup();
    expect(await consent.status('lee')).toEqual({ subscribed: false, asked: false });
    expect(await consent.set('lee', false, 'question')).toBeNull();
    expect(await consent.set('lee', true, 'question')).toBe('ALREADY_ASKED');
    expect(await consent.set('lee', true, 'settings')).toBeNull();
    expect(await consent.status('lee')).toEqual({ subscribed: true, asked: true });
    expect(await consent.history('lee')).toEqual([
      { granted: false, method: 'question', wording: CONSENT_WORDING, at: NOW.toISOString() },
      { granted: true, method: 'settings', wording: CONSENT_WORDING, at: NOW.toISOString() },
    ]);
  });

  it('the history can’t be edited, and goes with the Account', async () => {
    const db = database.current.db;
    const { consent } = setup();
    await consent.set('lee', true, 'settings');
    await expect(db.update(consentHistory).set({ granted: false }).where(eq(consentHistory.userId, 'lee'))).rejects.toThrow();
    await db.delete(users).where(eq(users.id, 'lee'));
    expect(await db.select().from(consentHistory).where(eq(consentHistory.userId, 'lee'))).toEqual([]);
  });
});

describe('the Unsubscribe link', () => {
  it('works without signing in, by page or one-click, and touches only Campaigns', async () => {
    const db = database.current.db;
    const { consent, app } = setup();
    await consent.set('lee', true, 'question');
    const q = consent.linkParams('lee');
    const res = await app.request(`/unsubscribe?${q}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
    expect(res.status).toBe(200);
    expect(await consent.status('lee')).toMatchObject({ subscribed: false });
    // Again: no further change.
    await app.request(`/unsubscribe?${q}`, { method: 'POST' });
    expect((await consent.history('lee')).map((h) => h.method)).toEqual(['question', 'unsubscribe-link']);
    // Pass reminders (and sign-in codes and Receipts, which don't look at consent at all) are untouched.
    expect((await db.select({ r: users.passReminders }).from(users).where(eq(users.id, 'lee')))[0]!.r).toBe(true);

    const [u, s] = q.split('&').map((p) => decodeURIComponent(p.split('=')[1]!));
    expect((await app.request('/resubscribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ u, s }) })).status).toBe(403);
    expect((await app.request('/resubscribe', { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify({ u, s }) })).status).toBe(200);
    expect(await consent.status('lee')).toMatchObject({ subscribed: true });
  });

  it('refuses forged or altered links', async () => {
    const { consent, app } = setup();
    await consent.set('kim', true, 'question');
    const leeSig = consent.linkParams('lee').split('&')[1];
    for (const q of [`u=kim&${leeSig}`, 'u=kim&s=' + 'A'.repeat(32), 'u=kim', `u=kim&s=${'x'.repeat(5)}`]) {
      expect((await app.request(`/unsubscribe?${q}`, { method: 'POST' })).status, q).toBe(400);
    }
    expect(await consent.status('kim')).toMatchObject({ subscribed: true });
    // A link signed with another server's secret is refused too.
    const other = new MarketingConsent(database.current.db, fixedClock(NOW), 'another-secret');
    expect((await app.request(`/unsubscribe?${other.linkParams('kim')}`, { method: 'POST' })).status).toBe(400);
  });
});
