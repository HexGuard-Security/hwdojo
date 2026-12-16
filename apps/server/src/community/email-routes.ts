import { Hono } from 'hono';
import type { EmailLinks } from './email-links.ts';
import type { Community } from './service.ts';

/**
 * /api/community/email on hw101.me (plan 3b): turning a kind of email off from a link in it, without
 * signing in. Mounted before the community API's Origin check, since a mail client's one-click POST
 * (RFC 8058) has no Origin: the link's signature is what counts. Only a POST changes anything, so a
 * scanner opening links can't, and nothing here turns emails on.
 */
export function emailRoutes({ links, community }: { links: EmailLinks; community: Community }) {
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.get('/status', async (c) => {
    const link = links.verify(c.req.query('u'), c.req.query('k'), c.req.query('s'));
    if (!link) return c.json({ code: 'BAD_LINK' }, 400);
    const member = await community.me(link.userId);
    return c.json({ kind: link.kind, on: Boolean(member && (link.kind === 'replies' ? member.notifyReplies : member.digest)) });
  });
  app.post('/unsubscribe', async (c) => {
    const link = links.verify(c.req.query('u'), c.req.query('k'), c.req.query('s'));
    if (!link) return c.json({ code: 'BAD_LINK' }, 400);
    // Someone who left HW101 gets none already.
    await community.update(link.userId, link.kind === 'replies' ? { notifyReplies: false } : { digest: false });
    return c.json({ off: link.kind });
  });
  app.all('*', (c) => c.json({ code: 'NOT_FOUND' }, 404));
  return app;
}
