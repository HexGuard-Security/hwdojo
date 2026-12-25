import { Hono } from 'hono';
import { z } from 'zod';
import { AGENT_ID, type AgentTokens } from '../authoring/tokens.ts';
import type { Support } from './service.ts';

/**
 * /api/support-desk: the founder's own desk reads new messages and sends the replies the founder
 * approved there. A bearer token made for support opens these two routes and nothing else. It can
 * only answer a message that is still New, so asking twice never emails anyone twice.
 */
export function supportDeskRoutes(opts: { tokens: AgentTokens; support: Pick<Support, 'waiting' | 'get' | 'reply' | 'lastAnswer'> }) {
  const { tokens, support } = opts;
  const sending = new Set<number>();
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    const token = /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1];
    if (!token || !(await tokens.verify(token, 'support'))) return c.json({ code: 'SUPPORT_TOKEN_REQUIRED' }, 401, { 'WWW-Authenticate': 'Bearer realm="hwdojo-support"' });
    await next();
  });

  app.get('/messages', async (c) => c.json({ messages: await support.waiting() }));

  app.post('/messages/:id/reply', async (c) => {
    const id = Number(c.req.param('id'));
    const parsed = z.object({ body: z.string().trim().min(1).max(10_000), turn: z.number().int().min(0).optional() }).safeParse(await c.req.json().catch(() => null));
    if (!Number.isSafeInteger(id) || id < 1 || !parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
    if (sending.has(id)) return c.json({ code: 'SENDING' }, 409);
    sending.add(id);
    try {
      const message = await support.get(id);
      if (!message) return c.json({ code: 'NOT_FOUND' }, 404);
      if (message.state !== 'new') return c.json({ code: 'NOT_NEW', state: message.state }, 409);
      // The reply was written for an earlier message and the sender has added to it since.
      if (parsed.data.turn !== undefined && parsed.data.turn !== ((await support.lastAnswer(id))?.id ?? 0)) return c.json({ code: 'NEW_ANSWER' }, 409);
      const result = await support.reply(id, parsed.data.body, AGENT_ID);
      if (typeof result === 'string') return c.json({ code: result }, result === 'SEND_FAILED' ? 502 : 400);
      return c.json({ ok: true, replyId: result.replyId });
    } finally {
      sending.delete(id);
    }
  });
  return app;
}
