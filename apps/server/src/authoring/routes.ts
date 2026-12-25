import type { MiddlewareHandler } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import type { ContentAdmin } from '../content/admin.ts';
import { createBody, readCapped, saveBody } from '../content/inputs.ts';
import { MAX_UPLOAD_BYTES } from '../content/media.ts';
import type { ContentLocks } from '../content/locks.ts';
import type { Releases } from '../content/releases.ts';
import { AGENT_ID, type AgentTokens } from './tokens.ts';

type Env = { Variables: { token: { id: number; name: string } } };

/**
 * /api/authoring (spec #139, ticket #154): how agents write. A bearer token (no cookies, so no
 * cross-site risk) opens these routes only, acting as the Agent Account with an Editor's content
 * permissions: create and edit Drafts, attach media, check and request Publish. Everything goes
 * through the same code and validations as the editor, and an Editor's soft lock is respected.
 * Retire, Restore, free or paid, redirects, Accounts and the rest stay with people.
 */
export function authoringRoutes(opts: { tokens: AgentTokens; content: ContentAdmin; releases: Releases; locks?: ContentLocks }) {
  const { tokens, content, releases, locks } = opts;
  const app = new Hono<Env>();

  const authenticate: MiddlewareHandler<Env> = async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    const header = c.req.header('authorization') ?? '';
    const token = /^Bearer (\S+)$/.exec(header)?.[1];
    const found = token ? await tokens.verify(token, 'authoring') : null;
    if (!found) return c.json({ code: 'AGENT_TOKEN_REQUIRED' }, 401, { 'WWW-Authenticate': 'Bearer realm="hwdojo-authoring"' });
    c.set('token', found);
    await next();
  };
  app.use('*', authenticate);

  const idOf = (raw: string) => {
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 ? n : null;
  };
  /** Writes need the item's soft lock, as an Editor's do: an agent never writes over someone editing. */
  const holding = async (id: number) => (locks ? locks.acquire(id, AGENT_ID, { active: true }) : ({ held: true } as const));
  const release = async (id: number) => {
    if (locks) await locks.release(id, AGENT_ID);
  };

  app.get('/items', async (c) => c.json({ items: (await content.list(AGENT_ID)).filter((i) => !i.readOnly) }));

  app.get('/items/:id', async (c) => {
    const id = idOf(c.req.param('id'));
    const item = id ? await content.get(id) : null;
    return item ? c.json(item) : c.json({ code: 'NOT_FOUND' }, 404);
  });

  app.post('/items', async (c) => {
    const parsed = createBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error.issues[0]?.message }, 400);
    const result = await content.createDraft(parsed.data, AGENT_ID);
    return typeof result === 'string' ? c.json({ code: result }, result === 'SLUG_TAKEN' ? 409 : 400) : c.json(result, 201);
  });

  app.post('/items/:id/save', async (c) => {
    const id = idOf(c.req.param('id'));
    const parsed = saveBody.safeParse(await c.req.json().catch(() => null));
    if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST', message: parsed.error?.issues[0]?.message }, 400);
    const lock = await holding(id);
    if (!lock.held) return c.json({ code: 'LOCKED', lock }, 409);
    try {
      const result = await content.save(id, parsed.data, AGENT_ID);
      return typeof result === 'string' ? c.json({ code: result }, result === 'NOT_FOUND' ? 404 : 409) : c.json(result);
    } finally {
      await release(id);
    }
  });

  app.post('/items/:id/media', async (c) => {
    const id = idOf(c.req.param('id'));
    if (!id) return c.json({ code: 'BAD_REQUEST' }, 400);
    const lock = await holding(id);
    if (!lock.held) return c.json({ code: 'LOCKED', lock }, 409);
    try {
      const bytes = await readCapped(c.req.raw, MAX_UPLOAD_BYTES);
      if (!bytes) return c.json({ code: 'TOO_LARGE' }, 413);
      const result = await content.addImage(id, (c.req.query('name') ?? 'image').slice(0, 200), bytes, AGENT_ID);
      if (typeof result !== 'string') return c.json(result, 201);
      return c.json({ code: result }, result === 'NOT_FOUND' ? 404 : result === 'TOO_LARGE' ? 413 : result === 'BAD_IMAGE' ? 415 : 409);
    } finally {
      await release(id);
    }
  });

  app.post('/items/:id/check', async (c) => {
    const id = idOf(c.req.param('id'));
    if (!id || !(await content.get(id))) return c.json({ code: 'NOT_FOUND' }, 404);
    return c.json(await content.check([id]));
  });

  // Publish: the same check first, as the Publish dialog runs it.
  app.post('/items/:id/publish', async (c) => {
    const id = idOf(c.req.param('id'));
    const parsed = z.object({ note: z.string().trim().max(500).optional() }).safeParse(await c.req.json().catch(() => ({})));
    if (!id || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
    if (!(await content.get(id))) return c.json({ code: 'NOT_FOUND' }, 404);
    const check = await content.check([id]);
    if (check.errors.length) return c.json({ code: 'CHECK_FAILED', errors: check.errors }, 409);
    const result = await releases.publishMany([id], AGENT_ID, parsed.data.note || undefined);
    return typeof result === 'string' ? c.json({ code: result }, result === 'NOT_FOUND' ? 404 : 409) : c.json(result, 202);
  });

  return app;
}
