import { and, eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { AccountService } from '../src/account/service.ts';
import { loadCommunityInfo } from '../src/community/service.ts';
import { communityActions, communityBadges, users } from '../src/schema.ts';
import { Browser } from './auth-harness.ts';
import { forumSetup, GAP, post, thread } from './forum-helpers.ts';
import { makeHw101StaticDir } from './static-fixture.ts';
import { useTestDatabase } from './test-database.ts';

// Village badges (plan 3b, task 6): awarded in hwdojo.com's admin, shown on hw101.me.
const database = useTestDatabase();
const db = () => database.current.db;
let n = 0;

async function setup() {
  const ctx = await forumSetup(database.current);
  const staff = async (role: string) => {
    n += 1;
    const email = `badge-staff${n}-${Date.now()}@test.hwdojo.com`;
    const browser = new Browser(ctx.hwdojo, `203.0.113.${(n % 200) + 30}`);
    await browser.signInWithCode(database.current, email);
    await db().update(users).set({ role }).where(eq(users.email, email));
    const [row] = await db().select({ id: users.id }).from(users).where(eq(users.email, email));
    return { browser, id: row!.id };
  };
  const a = await ctx.person();
  const mod = await staff('moderator');
  const badge = (who: Browser, json: unknown, path = 'badges', handle = a.handle) => who.fetch(`/api/admin/community/members/${handle}/${path}`, { method: 'POST', json });
  const html = async (path: string) => (await ctx.app.request(path, { headers: { host: 'hw101.localhost' } })).text();
  const recorded = (action: string) => db().select().from(communityActions).where(and(eq(communityActions.action, action), eq(communityActions.targetUserId, a.id)));
  return { ...ctx, a, mod, staff, badge, html, recorded };
}
const SEASIDES = { village: 'seasides-2026', kind: 'winner', reason: 'Won the CTF' };

describe('what the hw101 build says', () => {
  it('names its villages; an older build without them still works', () => {
    expect(loadCommunityInfo(makeHw101StaticDir())).toEqual({ cocVersion: '2026-12-15', villages: [{ slug: 'seasides-2026', name: 'Seasides 2026' }, { slug: 'seasides-2025', name: 'Seasides 2025' }] });
    expect(loadCommunityInfo(makeHw101StaticDir({ villages: false }))).toEqual({ cocVersion: '2026-12-15', villages: [] });
  });
});

describe('awarding a village badge', () => {
  it('is for Moderators and Admins, with a reason, and recorded', async () => {
    const c = await setup();
    const res = await c.badge(c.mod.browser, SEASIDES);
    expect(res.status).toBe(200);
    const [row] = await db().select().from(communityBadges).where(eq(communityBadges.userId, c.a.id));
    expect(row).toMatchObject({ village: 'seasides-2026', kind: 'winner', awardedBy: c.mod.id });
    expect(await c.recorded('award-badge')).toEqual([expect.objectContaining({ actorId: c.mod.id, reason: 'Won the CTF', details: { village: 'seasides-2026', kind: 'winner' } })]);
    const again = await c.badge(c.mod.browser, SEASIDES);
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ code: 'NO_CHANGE' });
    expect(await c.recorded('award-badge')).toHaveLength(1);
    expect((await c.badge((await c.staff('editor')).browser, SEASIDES)).status).toBe(403);
    expect((await c.badge((await c.staff('admin')).browser, { ...SEASIDES, kind: 'crew' })).status).toBe(200);
  });

  it('refuses a village the site doesn\'t have, another kind, a missing reason and an unknown Member', async () => {
    const c = await setup();
    const res = await c.badge(c.mod.browser, { ...SEASIDES, village: 'defcon-1999' });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ code: 'NO_VILLAGE' });
    expect((await c.badge(c.mod.browser, { ...SEASIDES, kind: 'legend' })).status).toBe(400);
    expect((await c.badge(c.mod.browser, { ...SEASIDES, reason: '' })).status).toBe(400);
    expect((await c.badge(c.mod.browser, SEASIDES, 'badges', 'nobody-here')).status).toBe(404);
  });

  it('can be taken back, also for a village no longer on the site', async () => {
    const c = await setup();
    await c.badge(c.mod.browser, SEASIDES);
    await db().insert(communityBadges).values({ userId: c.a.id, village: 'gone-2020', kind: 'attended', awardedAt: c.clock.now() });
    for (const b of [SEASIDES, { village: 'gone-2020', kind: 'attended', reason: 'Never happened' }]) expect((await c.badge(c.mod.browser, b, 'badges/remove')).status).toBe(200);
    expect(await db().select().from(communityBadges).where(eq(communityBadges.userId, c.a.id))).toEqual([]);
    expect(await c.recorded('remove-badge')).toHaveLength(2);
    expect((await c.badge(c.mod.browser, SEASIDES, 'badges/remove')).status).toBe(409);
  });

  it('shows the Moderator the villages and a Member\'s badges', async () => {
    const c = await setup();
    await c.badge(c.mod.browser, SEASIDES);
    expect(await (await c.mod.browser.fetch('/api/admin/community/villages')).json()).toEqual({ villages: [{ slug: 'seasides-2026', name: 'Seasides 2026' }, { slug: 'seasides-2025', name: 'Seasides 2025' }] });
    expect(await (await c.mod.browser.fetch(`/api/admin/community/members/${c.a.handle}`)).json()).toMatchObject({ badges: [{ village: 'seasides-2026', name: 'Seasides 2026', kind: 'winner' }] });
  });
});

describe('where a badge shows', () => {
  it('on the profile, linked to its village, and by the Member\'s name on posts', async () => {
    const c = await setup();
    const b = await c.person();
    const t = (await (await post(c.a.browser, '/threads', thread())).json()) as { threadId: number; url: string };
    c.later(GAP);
    await post(b.browser, `/threads/${t.threadId}/posts`, { body: 'No badge here' });
    expect(await c.html(t.url)).not.toContain('class="badge');
    await c.badge(c.mod.browser, SEASIDES);
    await c.badge(c.mod.browser, { ...SEASIDES, village: 'seasides-2025', kind: 'crew' });
    const profile = await c.html(`/u/${c.a.handle}`);
    expect(profile).toContain('<li class="badge badge-winner"><a href="/villages/seasides-2026">Winner · Seasides 2026</a></li>');
    expect(profile).toContain('<li class="badge badge-crew"><a href="/villages/seasides-2025">Crew · Seasides 2025</a></li>');
    const page = await c.html(t.url);
    const [first, second] = page.split('<li class="post"').slice(1);
    expect(first).toContain('<span class="badge badge-winner">Winner · Seasides 2026</span>');
    expect(first).toContain('<span class="badge badge-crew">Crew · Seasides 2025</span>');
    expect(second).not.toContain('class="badge');
  });

  it('as plain text once its village is gone from the site, escaped', async () => {
    const c = await setup();
    await db().insert(communityBadges).values({ userId: c.a.id, village: 'old-<b>2020', kind: 'attended', awardedAt: c.clock.now() });
    const profile = await c.html(`/u/${c.a.handle}`);
    expect(profile).toContain('<li class="badge badge-attended">Attended · old-&lt;b&gt;2020</li>');
  });

  it('nowhere after the Member leaves; in their Account export until then', async () => {
    const c = await setup();
    await c.badge(c.mod.browser, SEASIDES);
    const data = await new AccountService(db(), { send: async () => ({}) }, c.clock).export(c.a.id);
    expect(data?.community?.badges).toEqual([{ village: 'seasides-2026', kind: 'winner', awardedAt: expect.any(String) }]);
    expect((await c.a.browser.fetch('/api/community/leave', { method: 'POST', json: { handle: c.a.handle } })).status).toBe(200);
    expect(await db().select().from(communityBadges).where(eq(communityBadges.userId, c.a.id))).toEqual([]);
  });
});
