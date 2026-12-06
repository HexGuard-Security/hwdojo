import { fixedClock } from '@hwdojo/shared';
import { eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { authoringRoutes } from '../src/authoring/routes.ts';
import { AGENT_ID, AgentTokens } from '../src/authoring/tokens.ts';
import { ContentAdmin } from '../src/content/admin.ts';
import { ContentHistory } from '../src/content/history.ts';
import { ContentLocks } from '../src/content/locks.ts';
import { MAX_WAIT_MS, Releases } from '../src/content/releases.ts';
import { importContent } from '../src/content/store.ts';
import { adminActions, agentTokens, contentItems, contentRevisions, users } from '../src/schema.ts';
import { authApp } from './auth-harness.ts';
import { tree, validTree } from './content-tree.ts';
import { useTestDatabase } from './test-database.ts';

// Agent authoring API and CLI (spec #139, ticket #154).
const database = useTestDatabase();
const NOW = new Date('2026-12-05T09:00:00Z');
const NO_LABS = { contentSet: 'test', urls: [], paths: [], redirects: [], termsVersion: null, lessons: [], labs: [], pricing: { placeholder: true, checkoutOpen: false, plans: [] }, checkpoints: {} } as never;
const ok = { build: async () => ({ ok: true as const, releaseDir: '/x' }), rollback: async () => ({ ok: true as const }) };

beforeEach(async () => {
  const db = database.current.db;
  await db.execute(sql`truncate content_items, content_revisions, content_media, media, releases, release_items, redirects, published_urls, content_moves, content_locks, agent_tokens restart identity cascade`);
  await db.execute(sql`delete from users where id = 'ed-1'`);
  await db.insert(users).values({ id: 'ed-1', name: 'Eve', email: 'eve@test.hwdojo.com', role: 'editor' });
});

async function setup() {
  const db = database.current.db;
  const dir = tree(validTree());
  await importContent(db, dir, 'test', NOW);
  const clock = fixedClock(NOW);
  const tokens = new AgentTokens(db, clock);
  const releases = new Releases(db, clock);
  const content = new ContentAdmin(db, clock, dir, NO_LABS);
  const locks = new ContentLocks(db, clock);
  const app = authoringRoutes({ tokens, content, releases, locks });
  const { token, id: tokenId } = await tokens.create('content-bot', 'Drafts from the course plan', null);
  const call = (path: string, init: { method?: string; json?: unknown; body?: BodyInit; token?: string | null } = {}) =>
    app.request(path, {
      method: init.method ?? (init.json !== undefined || init.body ? 'POST' : 'GET'),
      headers: { ...(init.token === null ? {} : { authorization: `Bearer ${init.token ?? token}` }), ...(init.json !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(init.json !== undefined ? { body: JSON.stringify(init.json) } : init.body ? { body: init.body } : {}),
    });
  const goLive = async () => {
    clock.advance(MAX_WAIT_MS + 1);
    while ((await releases.runDue(ok)) !== 'idle');
  };
  return { db, clock, tokens, token, tokenId, releases, content, locks, call, goLive };
}

describe('authentication', { timeout: 60_000 }, () => {
  it('needs a live token: none, a wrong one or a revoked one gets 401; only the hash is stored', async () => {
    const { db, tokens, token, tokenId, call } = await setup();
    expect((await call('/items', { token: null })).status).toBe(401);
    expect((await call('/items', { token: 'hwa_not-a-real-token' })).status).toBe(401);
    expect((await call('/items')).status).toBe(200);
    const [row] = await db.select().from(agentTokens);
    expect(row!.tokenHash).not.toContain(token.slice(4));
    expect(row!.lastUsedAt).toEqual(NOW);
    expect(await tokens.revoke(tokenId, 'Bot retired', null)).toBe(true);
    expect((await call('/items')).status).toBe(401);
    expect((await db.select({ action: adminActions.action }).from(adminActions).where(eq(adminActions.targetId, AGENT_ID))).map((a) => a.action)).toEqual(['agent-token-create', 'agent-token-revoke']);
  });

  it('is scoped to authoring: the token opens nothing else, and the Agent Account has no role', async () => {
    const { token } = await setup();
    const { app } = await authApp(database.current);
    for (const path of ['/api/admin/me', '/api/admin/content/items', '/api/account/me']) {
      const res = await app.request(path, { headers: { authorization: `Bearer ${token}` } });
      // The admin is a 404 to anyone without a role; the Account API asks for a sign-in.
      expect(res.status, path).toBe(path.startsWith('/api/admin') ? 404 : 401);
    }
    const [agent] = await database.current.db.select().from(users).where(eq(users.id, AGENT_ID));
    expect(agent).toMatchObject({ name: 'Agent', role: null });
  });
});

describe('authoring as the Agent', { timeout: 60_000 }, () => {
  it('a Draft to Publish round trip: create, write, attach an image, check, Publish; history says "Agent"', async () => {
    const { db, clock, call, goLive } = await setup();
    const created = await call('/items', { json: { kind: 'lesson', title: 'Reading a UART banner', pathSlug: 'p' } });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: number };

    const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#2a6' } }).png().toBuffer();
    const placed = await call(`/items/${id}/media?name=banner.png`, { body: new Uint8Array(png) });
    expect(placed.status).toBe(201);
    expect(await placed.json()).toMatchObject({ file: 'banner.png' });

    // Missing alt text: the same check as the editor's Publish refuses it.
    expect((await call(`/items/${id}/save`, { json: { body: '::figure[The banner]{src="./banner.png"}\n', fields: { summary: 'What a board prints at power-on.', minutes: 6 } } })).status).toBe(200);
    const refused = await call(`/items/${id}/publish`, { json: { note: 'First go' } });
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { errors: string[] }).errors.join('\n')).toContain('needs a non-empty alt attribute');

    await call(`/items/${id}/save`, { json: { body: '::figure[The banner]{src="./banner.png" alt="A serial console showing a boot banner"}\n' } });
    // A new Lesson must be in its Path to go live: the check says so, as it would to an Editor.
    const check = (await (await call(`/items/${id}/check`, { json: {} })).json()) as { errors: string[] };
    expect(check.errors.join('\n')).toContain('not listed in any Module');
    // Publishing an existing Lesson's change works end to end.
    const [a] = await db.select().from(contentItems).where(eq(contentItems.slug, 'a'));
    expect((await call(`/items/${a!.id}/save`, { json: { body: 'Rewritten by an agent.\n' } })).status).toBe(200);
    const published = await call(`/items/${a!.id}/publish`, { json: { note: 'Clearer intro' } });
    expect(published.status).toBe(202);
    await goLive();
    const history = (await new ContentHistory(db, clock).list(a!.id))!;
    expect(history[0]).toMatchObject({ kind: 'live', by: 'Agent', note: 'Clearer intro' });
  });

  it('a Path’s Modules can be edited: a new Lesson goes live once its Path lists it; unknown Items and bad shapes are refused', async () => {
    const { db, call, goLive } = await setup();
    const created = await call('/items', { json: { kind: 'lesson', title: 'Reading a UART banner', pathSlug: 'p' } });
    const { id } = (await created.json()) as { id: number };
    await call(`/items/${id}/save`, { json: { body: 'What a board prints.\n', fields: { summary: 'What a board prints at power-on.', minutes: 6 } } });
    const [path] = await db.select().from(contentItems).where(eq(contentItems.kind, 'path'));
    const [newLesson] = await db.select().from(contentItems).where(eq(contentItems.id, id));

    expect((await call(`/items/${path!.id}/save`, { json: { fields: { modules: [] } } })).status).toBe(400);
    expect((await call(`/items/${path!.id}/save`, { json: { fields: { modules: [{ slug: 'Bad Slug', title: 'X', items: [{ lesson: 'a' }] }] } } })).status).toBe(400);

    // An Item that doesn't exist: saved, but the Publish check refuses it, as it would the file.
    await call(`/items/${path!.id}/save`, { json: { fields: { modules: [{ slug: 'basics', title: 'Basics', items: [{ lesson: 'a' }, { lesson: 'b' }, { lesson: 'ghost' }] }] } } });
    const refused = (await (await call(`/items/${path!.id}/check`, { json: {} })).json()) as { errors: string[] };
    expect(refused.errors.join('\n')).toContain('Lesson "ghost" does not exist');

    await call(`/items/${path!.id}/save`, { json: { fields: { modules: [{ slug: 'basics', title: 'Basics', items: [{ lesson: 'a' }, { lesson: 'b', optional: false }] }, { slug: 'more', title: 'More', items: [{ lesson: newLesson!.slug }] }] } } });
    expect((await call(`/items/${path!.id}/publish`, { json: { note: 'A Module for the new Lesson' } })).status).toBe(202);
    await goLive();
    expect((await call(`/items/${id}/publish`, { json: { note: 'First go' } })).status).toBe(202);
    await goLive();
    const [live] = await db.select().from(contentRevisions).where(eq(contentRevisions.id, (await db.select().from(contentItems).where(eq(contentItems.id, path!.id)))[0]!.publishedRevisionId!));
    // Stored as the files write it: "optional" only when it's true.
    expect((live!.fields as { modules: unknown }).modules).toEqual([
      { slug: 'basics', title: 'Basics', items: [{ lesson: 'a' }, { lesson: 'b' }] },
      { slug: 'more', title: 'More', items: [{ lesson: newLesson!.slug }] },
    ]);
    expect((await db.select().from(contentItems).where(eq(contentItems.id, id)))[0]!.state).toBe('published');
  });

  it('the same validations and permissions as an Editor: bad input refused, no Admin actions, an Editor’s lock respected', async () => {
    const { db, call, locks } = await setup();
    const [a] = await db.select().from(contentItems).where(eq(contentItems.slug, 'a'));
    expect((await call(`/items/${a!.id}/save`, { json: { fields: { minutes: 0 } } })).status).toBe(400);
    expect((await call('/items', { json: { kind: 'lesson', title: 'X', pathSlug: 'nope' } })).status).toBe(400);
    expect((await call('/items', { json: { kind: 'lab', title: 'X' } })).status).toBe(400);
    for (const path of ['retire', 'restore', 'access', 'slug', 'delete']) expect((await call(`/items/${a!.id}/${path}`, { json: { reason: 'Try it' } })).status, path).toBe(404);

    // An Editor has the Lesson open: the agent waits rather than writing over them.
    await locks.acquire(a!.id, 'ed-1', { active: true });
    const locked = await call(`/items/${a!.id}/save`, { json: { body: 'Agent words.\n' } });
    expect(locked.status).toBe(409);
    expect(await locked.json()).toMatchObject({ code: 'LOCKED' });
  });
});
