import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { AccountService } from '../src/account/service.ts';
import { communityMembers, consentHistory, sessions, users } from '../src/schema.ts';
import { hw101App, hw101Browser, NOW } from './auth-harness.ts';
import { makeHw101StaticDir } from './static-fixture.ts';
import { useTestDatabase } from './test-database.ts';

// Joining HW101, editing a profile and leaving (plan 2, task 5).
const database = useTestDatabase();
let n = 0;
const unique = () => {
  n += 1;
  return { email: `join${n}-${Date.now()}@test.hwdojo.com`, ip: `198.51.100.${(n % 200) + 20}` };
};
const turnstile = async (token: string | undefined) => token === 'ok';
const JOIN = { handle: 'Ada_L', displayName: 'Ada L', cocVersion: '2026-12-15', adult: true };

async function signedIn(opts: { staticDir?: string } = {}) {
  const ctx = await hw101App(database.current, { turnstile, ...opts });
  const { email, ip } = unique();
  const me = hw101Browser(ctx.app, ip);
  await me.signInWithCode(database.current, email);
  const [row] = await database.current.db.select().from(users).where(eq(users.email, email));
  const join = (body: unknown = { ...JOIN, handle: `ada${n}` }, token = 'ok') => me.fetch('/api/community/join', { method: 'POST', headers: { 'x-turnstile-token': token }, json: body });
  return { ...ctx, me, email, id: row!.id, join };
}

describe('who can use /api/community', () => {
  it('needs a sign-in on hw101.me', async () => {
    const { app } = await hw101App(database.current, { turnstile });
    const stranger = hw101Browser(app, '198.51.100.240');
    expect((await stranger.fetch('/api/community/me')).status).toBe(401);
    expect((await stranger.fetch('/api/community/join', { method: 'POST', headers: { 'x-turnstile-token': 'ok' }, json: JOIN })).status).toBe(401);
  });

  it('refuses writes from another site', async () => {
    const { me } = await signedIn();
    const res = await me.fetch('/api/community/join', { method: 'POST', headers: { origin: 'https://evil.example', 'x-turnstile-token': 'ok' }, json: JOIN });
    expect(res.status).toBe(403);
  });

  it('refuses a disabled Account', async () => {
    const { me, id, join } = await signedIn();
    await database.current.db.update(users).set({ banned: true }).where(eq(users.id, id));
    expect((await join()).status).toBe(403);
    expect((await me.fetch('/api/community/me')).status).toBe(403);
  });
});

describe('joining', () => {
  it('needs the Turnstile check', async () => {
    const { join } = await signedIn();
    const res = await join(undefined, 'bad');
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ code: 'TURNSTILE_FAILED' });
  });

  it('makes a Member with a lowercase handle, recording the Code of Conduct and the 18+ confirmation, and nothing of HWDOJO\'s', async () => {
    const { me, id, join } = await signedIn();
    expect(await (await me.fetch('/api/community/me')).json()).toEqual({ member: null });
    const res = await join({ ...JOIN, handle: ` Join_${n} ` });
    expect(res.status).toBe(201);
    const member = await res.json();
    expect(member).toEqual({ handle: `join_${n}`, displayName: 'Ada L', bio: '', links: [], joinedAt: NOW.toISOString(), notifyReplies: true, digest: false });
    expect(await (await me.fetch('/api/community/me')).json()).toEqual({ member });
    const [row] = await database.current.db.select().from(communityMembers).where(eq(communityMembers.userId, id));
    expect(row).toMatchObject({ cocVersion: '2026-12-15', cocAcceptedAt: NOW, adultConfirmedAt: NOW, joinedAt: NOW });
    const [user] = await database.current.db.select().from(users).where(eq(users.id, id));
    expect(user?.termsVersion).toBeNull();
    expect(user?.marketingConsent).toBe(false);
    expect(await database.current.db.select().from(consentHistory).where(eq(consentHistory.userId, id))).toEqual([]);
  });

  it('defaults the display name to the handle', async () => {
    const { join } = await signedIn();
    const res = await join({ handle: `plain${n}`, cocVersion: '2026-12-15', adult: true });
    expect(await res.json()).toMatchObject({ handle: `plain${n}`, displayName: `plain${n}` });
  });

  it('refuses a handle that is taken in any case, reserved or malformed', async () => {
    const first = await signedIn();
    expect((await first.join({ ...JOIN, handle: `taken${n}` })).status).toBe(201);
    const taken = `taken${n}`;
    const second = await signedIn();
    const res = await second.join({ ...JOIN, handle: taken.toUpperCase() });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ code: 'HANDLE_TAKEN' });
    for (const [handle, reason] of [['Admin', 'RESERVED'], ['ab', 'LENGTH'], ['ada@x.io', 'CHARS']] as const) {
      const bad = await second.join({ ...JOIN, handle });
      expect(bad.status, handle).toBe(400);
      expect(await bad.json()).toEqual({ code: 'HANDLE_INVALID', reason });
    }
  });

  it('needs the 18+ confirmation and the Code of Conduct in force', async () => {
    const { join } = await signedIn();
    const young = await join({ ...JOIN, handle: `kid${n}`, adult: false });
    expect(young.status).toBe(400);
    expect(await young.json()).toEqual({ code: 'NOT_ADULT' });
    const old = await join({ ...JOIN, handle: `old${n}`, cocVersion: '2025-01-01' });
    expect(old.status).toBe(409);
    expect(await old.json()).toEqual({ code: 'COC_CHANGED' });
  });

  it('joins once', async () => {
    const { join } = await signedIn();
    expect((await join({ ...JOIN, handle: `once${n}` })).status).toBe(201);
    const again = await join({ ...JOIN, handle: `twice${n}` });
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ code: 'ALREADY_MEMBER' });
  });

  it('is closed while the site build has no Code of Conduct version', async () => {
    const { join } = await signedIn({ staticDir: makeHw101StaticDir({ community: false }) });
    const res = await join();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ code: 'NOT_READY' });
  });
});

describe('editing a profile', () => {
  it('changes the display name, bio and links', async () => {
    const { me, join } = await signedIn();
    await join();
    const res = await me.fetch('/api/community/me', { method: 'PATCH', json: { displayName: '  Ada Lovelace ', bio: 'Glitching things.\nOne line more.', links: ['https://example.org/ada', ' https://github.com/ada '] } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ displayName: 'Ada Lovelace', bio: 'Glitching things.\nOne line more.', links: ['https://example.org/ada', 'https://github.com/ada'] });
  });

  it('refuses a long bio, too many links, and anything but https links', async () => {
    const { me, join } = await signedIn();
    await join();
    const patch = (json: unknown) => me.fetch('/api/community/me', { method: 'PATCH', json });
    for (const body of [
      { bio: 'x'.repeat(281) },
      { links: ['https://a.example', 'https://b.example', 'https://c.example', 'https://d.example', 'https://e.example'] },
      { links: ['javascript:alert(1)'] },
      { links: ['http://example.org'] },
      { links: ['https://user:pass@example.org'] },
      { links: [`https://example.org/${'x'.repeat(200)}`] },
      { displayName: '' },
      { displayName: 'x'.repeat(51) },
      { displayName: 'Ada\u0007' },
      { displayName: 'two\nlines' },
      { bio: 'zero\u0000width' },
      { handle: 'newname' },
    ]) {
      const res = await patch(body);
      expect(res.status, JSON.stringify(body).slice(0, 60)).toBe(400);
      expect(await res.json()).toMatchObject({ code: 'INVALID' });
    }
    expect((await patch({ bio: 'x'.repeat(280) })).status).toBe(200);
  });

  it('refuses invisible characters: look-alike names, and text that reads backwards', async () => {
    const { me, join } = await signedIn();
    await join();
    for (const body of [
      { displayName: 'Ada\u200B Lovelace' },
      { displayName: 'Ada\u200D Lovelace' },
      { displayName: 'Ada\u00ADL' },
      { bio: 'safe \u202Eexe.gpj' },
      { bio: 'he\uFEFFllo' },
      // Tag characters can carry hidden text: only a whole flag may have them.
      { bio: 'hi\u{E0068}\u{E0069}' },
      { bio: '\u{1F3F4}\u{E0067}\u{E0062} no end' },
    ]) expect((await me.fetch('/api/community/me', { method: 'PATCH', json: body })).status, JSON.stringify(body)).toBe(400);
  });

  it('keeps the joiners that emoji and some scripts are written with', async () => {
    const { me, join } = await signedIn();
    await join();
    // A technologist, rainbow and Scottish flags, Hindi, Persian (also before a digit, and at the end), Bengali, Kannada and Malayalam.
    for (const bio of ['\u{1F469}\u{1F3FD}\u200D\u{1F4BB} at work', '\u{1F3F3}\uFE0F\u200D\u{1F308}', '\u0915\u094D\u200D\u0937', '\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645', '\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}', '\u0633\u0627\u0644\u200C7', '\u0645\u06CC\u200C', '\u09B0\u200D\u09CD\u09AF\u09BE\u09AE', '\u0CB0\u200D\u0CCD\u0C95', '\u0D05\u0D35\u0D28\u0D4D\u200D']) {
      const res = await me.fetch('/api/community/me', { method: 'PATCH', json: { bio } });
      expect(res.status, bio).toBe(200);
      expect(await res.json()).toMatchObject({ bio });
    }
  });

  it('stores links as a browser would read them', async () => {
    const { me, join } = await signedIn();
    await join();
    const res = await me.fetch('/api/community/me', { method: 'PATCH', json: { links: ['HTTPS://Example.ORG', 'https://example.org/a b'] } });
    expect(await res.json()).toMatchObject({ links: ['https://example.org/', 'https://example.org/a%20b'] });
  });

  it('takes a link of up to 200 typed characters, however long it gets written out, and can save it again', async () => {
    const { me, join } = await signedIn();
    await join();
    const save = (link: string) => me.fetch('/api/community/me', { method: 'PATCH', json: { links: [link] } });
    const res = await save(`https://example.org/${'\u0436'.repeat(60)}`);
    expect(res.status).toBe(200);
    const [stored] = ((await res.json()) as { links: string[] }).links;
    expect(stored!.length).toBeGreaterThan(200);
    expect((await save(stored!)).status).toBe(200);
  });

  it('needs membership', async () => {
    const { me } = await signedIn();
    expect((await me.fetch('/api/community/me', { method: 'PATCH', json: { bio: 'hi' } })).status).toBe(404);
  });

  it('limits writes to 20 an hour per Account', async () => {
    const { me, join } = await signedIn();
    await join();
    for (let i = 0; i < 19; i += 1) expect((await me.fetch('/api/community/me', { method: 'PATCH', json: { bio: `v${i}` } })).status).toBe(200);
    const res = await me.fetch('/api/community/me', { method: 'PATCH', json: { bio: 'too many' } });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ code: 'TOO_MANY' });
  });
});

describe('leaving HW101', () => {
  it('needs the handle typed, then removes the Member and keeps the Account', async () => {
    const { me, id, join } = await signedIn();
    await join({ ...JOIN, handle: `leaver${n}` });
    const wrong = await me.fetch('/api/community/leave', { method: 'POST', json: { handle: 'someone' } });
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toEqual({ code: 'WRONG_HANDLE' });
    expect((await me.fetch('/api/community/leave', { method: 'POST', json: { handle: `Leaver${n}` } })).status).toBe(200);
    expect(await database.current.db.select().from(communityMembers).where(eq(communityMembers.userId, id))).toEqual([]);
    expect(await database.current.db.select().from(users).where(eq(users.id, id))).toHaveLength(1);
    expect((await database.current.db.select().from(sessions).where(eq(sessions.userId, id))).length).toBeGreaterThan(0);
    expect(await (await me.fetch('/api/community/me')).json()).toEqual({ member: null });
  });

  it('goes with the Account when the Account is deleted on hwdojo.com', async () => {
    const { id, join } = await signedIn();
    await join();
    expect(await database.current.db.select().from(communityMembers).where(eq(communityMembers.userId, id))).toHaveLength(1);
    expect(await new AccountService(database.current.db, { send: async () => ({}) }, { now: () => NOW }).delete(id)).toBeNull();
    expect(await database.current.db.select().from(communityMembers).where(eq(communityMembers.userId, id))).toEqual([]);
  });
});

