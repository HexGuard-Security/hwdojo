import { Hono } from 'hono';
import type { MarketingConsent } from './consent.ts';

/**
 * /api/marketing (spec #139, ticket #169): the signed Unsubscribe link, no sign-in needed.
 * POST /unsubscribe answers both the /unsubscribe page and mail clients' one-click
 * (List-Unsubscribe-Post, RFC 8058, which sends u and s in the query). A forged or altered link is refused.
 */
export function marketingRoutes(opts: { consent: MarketingConsent; origin: string }) {
  const { consent } = opts;
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    await next();
  });

  /** u and s from the query (one-click) or a JSON body (the page). */
  const who = async (c: { req: { query(k: string): string | undefined; header(k: string): string | undefined; json(): Promise<unknown> } }) => {
    let u = c.req.query('u');
    let s = c.req.query('s');
    if ((!u || !s) && c.req.header('content-type')?.startsWith('application/json')) {
      const body = (await c.req.json().catch(() => ({}))) as { u?: unknown; s?: unknown };
      u = typeof body.u === 'string' ? body.u : undefined;
      s = typeof body.s === 'string' ? body.s : undefined;
    }
    return consent.verify(u, s);
  };

  app.get('/status', async (c) => {
    const id = consent.verify(c.req.query('u'), c.req.query('s'));
    const status = id ? await consent.status(id) : null;
    return status ? c.json({ subscribed: status.subscribed }) : c.json({ code: 'BAD_LINK' }, 400);
  });

  app.post('/unsubscribe', async (c) => {
    const id = await who(c);
    if (!id) return c.json({ code: 'BAD_LINK' }, 400);
    return (await consent.unsubscribe(id)) ? c.json({ code: 'BAD_LINK' }, 400) : c.json({ subscribed: false });
  });

  // Resubscribing is a deliberate choice on our page, never a mail client's one-click.
  app.post('/resubscribe', async (c) => {
    if (c.req.header('origin') !== opts.origin) return c.json({ code: 'BAD_ORIGIN' }, 403);
    const id = await who(c);
    if (!id) return c.json({ code: 'BAD_LINK' }, 400);
    return (await consent.resubscribe(id)) ? c.json({ code: 'BAD_LINK' }, 400) : c.json({ subscribed: true });
  });

  return app;
}
