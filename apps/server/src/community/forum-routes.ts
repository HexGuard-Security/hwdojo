import { Hono } from 'hono';
import { z } from 'zod';
import type { RawSession } from '../auth/mfa-gate.ts';
import { type Forum, type ForumError, REPORT_REASONS } from './forum.ts';
import { type ForumImages, type ImageError, MAX_IMAGE_BYTES } from './images.ts';
import type { ForumPages } from './forum-pages.ts';
import type { Notifications } from './notifications.ts';

const STATUS: Record<ForumError['code'], 400 | 403 | 404 | 409 | 429> = {
  NOT_MEMBER: 403,
  SUSPENDED: 403,
  INVALID: 400,
  NO_CATEGORY: 400,
  TOO_MANY: 429,
  TOO_FAST: 429,
  TOO_MANY_LINKS: 400,
  LOCKED: 409,
  NOT_FOUND: 404,
  NOT_YOURS: 403,
  EDIT_WINDOW_CLOSED: 409,
  HIDDEN: 409,
  ALREADY_REPORTED: 409,
  OWN_POST: 400,
  TOO_MANY_IMAGES: 400,
  NEW_MEMBER: 403,
};
const IMAGE_STATUS: Record<ImageError['code'], 400 | 429> = { BAD_IMAGE: 400, TOO_MANY_UPLOADS: 429 };
/** Images one Account may be sending at the same moment: each is held in memory while it's read. */
const UPLOADS_AT_ONCE = 4;

/** A request's body, or null once it passes the limit: its Content-Length is only what the sender says. */
async function readUpTo(request: Request, max: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts);
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    parts.push(value);
  }
}

const threadBody = z.object({ category: z.string().max(60), title: z.string().max(400), body: z.string().max(40_000) }).strict();
const replyBody = z.object({ body: z.string().max(40_000) }).strict();
const editBody = z.object({ body: z.string().max(40_000), title: z.string().max(400).optional() }).strict();
const reportBody = z.object({ reason: z.enum(REPORT_REASONS), note: z.string().max(500).optional() }).strict();
const id = (v: string) => (/^\d{1,15}$/.test(v) ? Number(v) : null);

/**
 * /api/community/forum on hw101.me (plan 3a): posting, editing, deleting and reporting, for a
 * signed-in Member (past two-step sign-in, Account not disabled). The origin check is the
 * community app's, around this one.
 */
export function forumRoutes({ forum, pages, images, notifications, rawSessionOf }: { forum: Forum; pages?: ForumPages; images?: ForumImages; notifications?: Notifications; rawSessionOf(request: Request): Promise<RawSession | null> }) {
  const app = new Hono<{ Variables: { userId: string } }>();
  // Open to anyone, before the Member check: the static home page's "Latest on the forum".
  if (pages) {
    app.get('/recent', async (c) => {
      const threads = await pages.recent();
      c.header('Cache-Control', 'public, max-age=0, s-maxage=30');
      return c.json({ threads });
    });
  }
  app.use('*', async (c, next) => {
    const raw = await rawSessionOf(c.req.raw);
    if (!raw || raw.session.mfaPending) return c.json({ code: 'SIGN_IN_REQUIRED' }, 401);
    if ((raw.user as { banned?: boolean | null }).banned) return c.json({ code: 'DISABLED' }, 403);
    c.set('userId', raw.user.id);
    await next();
  });
  const answer = <T extends object>(c: { json: (b: unknown, s?: number) => Response }, result: T | ForumError, ok: 200 | 201 = 200) =>
    'code' in result ? c.json(result, STATUS[(result as ForumError).code]) : c.json(result, ok);

  app.post('/threads', async (c) => {
    const parsed = threadBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'INVALID' }, 400);
    return answer(c, await forum.startThread(c.get('userId'), parsed.data), 201);
  });
  app.post('/threads/:id/posts', async (c) => {
    const threadId = id(c.req.param('id'));
    const parsed = replyBody.safeParse(await c.req.json().catch(() => null));
    if (threadId === null) return c.json({ code: 'NOT_FOUND' }, 404);
    if (!parsed.success) return c.json({ code: 'INVALID' }, 400);
    const result = await forum.reply(c.get('userId'), threadId, parsed.data);
    // The emails follow on their own: the person replying doesn't wait for them.
    if ('postId' in result) notifications?.replied(result.postId, result.url);
    return answer(c, result, 201);
  });
  app.patch('/posts/:id', async (c) => {
    const postId = id(c.req.param('id'));
    const parsed = editBody.safeParse(await c.req.json().catch(() => null));
    if (postId === null) return c.json({ code: 'NOT_FOUND' }, 404);
    if (!parsed.success) return c.json({ code: 'INVALID' }, 400);
    return answer(c, await forum.edit(c.get('userId'), postId, parsed.data));
  });
  app.delete('/posts/:id', async (c) => {
    const postId = id(c.req.param('id'));
    if (postId === null) return c.json({ code: 'NOT_FOUND' }, 404);
    return answer(c, await forum.remove(c.get('userId'), postId));
  });
  app.post('/posts/:id/report', async (c) => {
    const postId = id(c.req.param('id'));
    const parsed = reportBody.safeParse(await c.req.json().catch(() => null));
    if (postId === null) return c.json({ code: 'NOT_FOUND' }, 404);
    if (!parsed.success) return c.json({ code: 'INVALID' }, 400);
    return answer(c, await forum.report(c.get('userId'), postId, parsed.data), 201);
  });
  // An image to put in a post: the raw bytes. Nobody but its uploader can use it until then.
  const sending = new Map<string, number>();
  if (images) {
    app.post('/images', async (c) => {
      const userId = c.get('userId');
      const refused = await forum.mayUpload(userId);
      if (refused) return answer(c, refused);
      const now = sending.get(userId) ?? 0;
      if (now >= UPLOADS_AT_ONCE) return c.json({ code: 'TOO_FAST' }, 429);
      sending.set(userId, now + 1);
      try {
        const bytes = await readUpTo(c.req.raw, MAX_IMAGE_BYTES);
        if (!bytes) return c.json({ code: 'TOO_LARGE' }, 413);
        const result = await images.upload(userId, bytes);
        return 'code' in result ? c.json(result, IMAGE_STATUS[result.code]) : c.json(result, 201);
      } finally {
        const left = (sending.get(userId) ?? 1) - 1;
        if (left > 0) sending.set(userId, left);
        else sending.delete(userId);
      }
    });
  }
  app.get('/mine', async (c) => {
    const threadId = id(c.req.query('thread') ?? '');
    return c.json({ posts: threadId === null ? [] : await forum.mine(c.get('userId'), threadId) });
  });
  return app;
}
