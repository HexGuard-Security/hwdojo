import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { communityMembers, users } from '../src/schema.ts';
import { HW101_URL, hw101App, hw101Browser } from './auth-harness.ts';
import { makeHw101StaticDir } from './static-fixture.ts';
import { useTestDatabase } from './test-database.ts';

// Member profiles at /u/<handle>, rendered per request into the hw101 build's shell (plan 2, task 6; ADR 0010).
const database = useTestDatabase();
let n = 0;

async function member(profile: { handle?: string; displayName?: string; bio?: string; links?: string[] } = {}, opts: { staticDir?: string } = {}) {
  const ctx = await hw101App(database.current, opts);
  n += 1;
  const email = `profile${n}-${Date.now()}@test.hwdojo.com`;
  const me = hw101Browser(ctx.app, `198.51.100.${(n % 200) + 30}`);
  await me.signInWithCode(database.current, email);
  const handle = profile.handle ?? `maker${n}`;
  const joined = await me.fetch('/api/community/join', { method: 'POST', headers: { 'x-turnstile-token': 'ok' }, json: { handle, cocVersion: '2026-12-15', adult: true, ...(profile.displayName ? { displayName: profile.displayName } : {}) } });
  if (joined.status !== 201) throw new Error(`join failed: ${joined.status} ${await joined.text()}`);
  if (profile.bio || profile.links) await me.fetch('/api/community/me', { method: 'PATCH', json: { ...(profile.bio ? { bio: profile.bio } : {}), ...(profile.links ? { links: profile.links } : {}) } });
  const get = (path: string) => ctx.app.request(path, { headers: { host: 'hw101.localhost' } });
  return { ...ctx, me, email, handle, get };
}

describe('a Member\'s profile', () => {
  it('is a page in the site\'s shell, the same for everyone, cached briefly at the edge', async () => {
    const { get, handle } = await member({ displayName: 'Ada Lovelace', bio: 'Glitching voltage.\nSecond line.', links: ['https://example.org/ada'] });
    const res = await get(`/u/${handle}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    expect(res.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=60');
    expect(res.headers.get('set-cookie')).toBeNull();
    const html = await res.text();
    expect(html).toContain(`<title>Ada Lovelace (@${handle}) · HW101</title>`);
    expect(html).toContain(`<link rel="canonical" href="${HW101_URL}/u/${handle}">`);
    expect(html).toContain('<meta name="description" content="Glitching voltage. Second line.">');
    expect(html).toContain('<header>HW101 header</header>');
    expect(html).toContain('<h1>Ada Lovelace</h1>');
    expect(html).toContain(`@${handle}`);
    expect(html).toContain('Glitching voltage.<br>Second line.');
    expect(html).toContain('<a href="https://example.org/ada" rel="nofollow ugc noopener">example.org/ada</a>');
    expect(html).toContain('Member since December 2026');
    expect(html).not.toContain('<!--hw101:');
  });

  it('never shows the email', async () => {
    const { get, handle, email } = await member();
    expect(await (await get(`/u/${handle}`)).text()).not.toContain(email);
  });

  it('renders what Members typed as text, never as markup', async () => {
    const { get, handle } = await member({ displayName: '<script>alert(1)</script>', bio: '<img src=x onerror=alert(1)> & "quotes"' });
    const html = await (await get(`/u/${handle}`)).text();
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;quotes&quot;');
  });

  it('has one address: an uppercase handle is moved to lowercase', async () => {
    const { get, handle } = await member();
    const res = await get(`/u/${handle.toUpperCase()}`);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(`/u/${handle}`);
  });
});

describe('a handle reserved after someone took it', () => {
  it('still has its profile', async () => {
    const { get, handle } = await member({ displayName: 'Early Bird' });
    await database.current.db.update(communityMembers).set({ handle: 'official' }).where(eq(communityMembers.handle, handle));
    const res = await get('/u/official');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('Early Bird');
    expect((await get('/u/OFFICIAL')).headers.get('location')).toBe('/u/official');
  });
});

describe('profiles that aren\'t there', () => {
  it('is hw101\'s 404 page for an unknown or malformed handle', async () => {
    const { get } = await member();
    for (const path of ['/u/nobody-here', '/u/ab', '/u/a.b', '/u/%3Cscript%3E', '/u/']) {
      const res = await get(path);
      expect([404, 301], path).toContain(res.status);
      if (res.status === 404) expect(await res.text(), path).toContain('HW101 not found');
    }
    expect((await get('/u/nobody-here')).status).toBe(404);
  });

  it('is gone when the Member leaves, and hidden while the Account is disabled', async () => {
    const { get, handle, me, email } = await member();
    await database.current.db.update(users).set({ banned: true }).where(eq(users.email, email));
    expect((await get(`/u/${handle}`)).status).toBe(404);
    await database.current.db.update(users).set({ banned: false }).where(eq(users.email, email));
    expect((await get(`/u/${handle}`)).status).toBe(200);
    await me.fetch('/api/community/leave', { method: 'POST', json: { handle } });
    expect((await get(`/u/${handle}`)).status).toBe(404);
  });

  it('never serves the shell itself', async () => {
    const { get } = await member();
    for (const path of ['/_shell.html', '/_shell', '/community.json']) {
      const res = await get(path);
      expect(res.status, path).toBe(404);
      expect(await res.text()).toContain('HW101 not found');
    }
  });

  it('is a 404 when the build has no shell, and the rest of the site is unchanged', async () => {
    const { get, handle } = await member({}, { staticDir: makeHw101StaticDir({ shell: false }) });
    expect((await get(`/u/${handle}`)).status).toBe(404);
    expect((await get('/')).status).toBe(200);
  });
});
