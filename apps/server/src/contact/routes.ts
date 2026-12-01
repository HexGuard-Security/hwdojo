import { CONTACT_MESSAGE_MAX, CONTACT_TOPICS } from '@hwdojo/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { TurnstileVerifier } from '../auth/turnstile.ts';
import type { Contact } from './service.ts';

const body = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  topic: z.enum(CONTACT_TOPICS),
  message: z.string().trim().min(10).max(CONTACT_MESSAGE_MAX),
});

/** Per client IP (Cloudflare's CF-Connecting-IP): a few messages per hour, kept in memory. */
export const PER_IP_PER_HOUR = 5;

/** POST /api/contact: open to Visitors. Turnstile, then per-IP and per-address limits. */
export function contactRoutes(opts: {
  contact: Contact;
  turnstile: TurnstileVerifier;
  origin: string;
  now(): number;
  accountOf(request: Request): Promise<{ id: string; email: string } | null>;
}) {
  const hits = new Map<string, number[]>();
  const app = new Hono();
  app.post('/', async (c) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.header('origin') !== opts.origin) return c.json({ code: 'BAD_ORIGIN' }, 403);
    const ip = c.req.header('cf-connecting-ip');
    if (!(await opts.turnstile(c.req.header('x-turnstile-token'), ip))) return c.json({ code: 'TURNSTILE_FAILED' }, 403);

    const now = opts.now();
    const key = ip ?? 'unknown';
    const recent = (hits.get(key) ?? []).filter((t) => now - t < 60 * 60 * 1000);
    if (recent.length >= PER_IP_PER_HOUR) {
      c.header('Retry-After', '3600');
      return c.json({ code: 'TOO_MANY' }, 429);
    }

    const parsed = body.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'BAD_REQUEST', fields: [...new Set(parsed.error.issues.map((i) => String(i.path[0])))] }, 400);

    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.every((t) => now - t >= 60 * 60 * 1000)) hits.delete(k);

    const result = await opts.contact.submit({ ...parsed.data, account: await opts.accountOf(c.req.raw) });
    if (result === 'TOO_MANY') {
      c.header('Retry-After', '3600');
      return c.json({ code: 'TOO_MANY' }, 429);
    }
    return c.json({ ok: true });
  });
  return app;
}
