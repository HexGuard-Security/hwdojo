import { CONTACT_MESSAGE_MAX } from '@hwdojo/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { TurnstileVerifier } from '../auth/turnstile.ts';
import type { Contact } from '../contact/service.ts';

export { INVITE_ADDRESS, INVITE_FROM } from '../contact/service.ts';

const body = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  event: z.string().trim().min(2).max(200),
  when: z.string().trim().max(200).optional(),
  where: z.string().trim().max(200).optional(),
  message: z.string().trim().min(10).max(CONTACT_MESSAGE_MAX),
});

/** Per client IP (Cloudflare's CF-Connecting-IP), kept in memory: as the contact form. */
export const PER_IP_PER_HOUR = 5;

/** POST /api/invite on hw101.me: open to anyone. Origin, Turnstile, per-IP and per-address limits. */
export function inviteRoutes(opts: { contact: Contact; turnstile: TurnstileVerifier; origin: string; now(): number }) {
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
    if (!parsed.success) return c.json({ code: 'INVALID', fields: [...new Set(parsed.error.issues.map((i) => String(i.path[0])))] }, 400);

    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 10_000) for (const [k, v] of hits) if (v.every((t) => now - t >= 60 * 60 * 1000)) hits.delete(k);

    const { when, where, ...rest } = parsed.data;
    const result = await opts.contact.submitInvite({ ...rest, ...(when ? { when } : {}), ...(where ? { where } : {}) });
    if (result === 'TOO_MANY') {
      c.header('Retry-After', '3600');
      return c.json({ code: 'TOO_MANY' }, 429);
    }
    return c.json({ ok: true });
  });
  return app;
}
