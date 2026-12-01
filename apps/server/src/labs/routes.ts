import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ServerManifest } from '@hwdojo/content';
import type { Clock } from '@hwdojo/shared';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Db } from '../db.ts';
import { stepProgress } from '../schema.ts';

type Env = { Variables: { userId: string } };

/**
 * /api/labs: everything a Bench loads, behind sign-in and never cached.
 *   GET  /:lab/bench          Board + firmware
 *   GET  /:lab/steps          Step bodies, hints, and the Learner's met Steps (Bench-only material)
 *   GET  /:lab/checks.js      the Lab's Checks module
 *   POST /:lab/steps/:step/met  record a met Step (unverified, ADR 0008)
 * Paid-access checks and per-Learner Flag patching arrive with their own tickets.
 */
export function labRoutes(
  manifest: ServerManifest,
  opts: { db: Db; clock: Clock; contentDir: string; origin: string; userIdOf(request: Request): Promise<string | null> },
) {
  const app = new Hono<Env>();
  const images = new Map<string, string>();
  const image = (path: string) => {
    let data = images.get(path);
    if (data === undefined) {
      data = readFileSync(resolve(opts.contentDir, path), 'utf8');
      images.set(path, data);
    }
    return data;
  };
  const labOf = (slug: string) => manifest.labs.find((l) => l.slug === slug);

  app.use('/:lab/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (!labOf(c.req.param('lab'))) return c.json({ code: 'NOT_FOUND' }, 404);
    if (c.req.method === 'POST' && c.req.header('origin') !== opts.origin) return c.json({ code: 'BAD_ORIGIN' }, 403);
    const userId = await opts.userIdOf(c.req.raw);
    if (!userId) return c.json({ code: 'SIGN_IN_REQUIRED' }, 401);
    c.set('userId', userId);
    await next();
  });

  app.get('/:lab/bench', (c) => {
    const lab = labOf(c.req.param('lab'))!;
    return c.json({ lab: lab.slug, board: lab.board, firmware: { format: 'hex' as const, data: image(lab.firmware) } });
  });

  app.get('/:lab/steps', async (c) => {
    const lab = labOf(c.req.param('lab'))!;
    const met = await opts.db
      .select({ step: stepProgress.step })
      .from(stepProgress)
      .where(and(eq(stepProgress.userId, c.get('userId')), eq(stepProgress.lab, lab.slug)));
    const known = new Set(lab.steps.map((s) => s.slug));
    return c.json({ steps: lab.steps, met: met.map((m) => m.step).filter((s) => known.has(s)) });
  });

  app.get('/:lab/checks.js', (c) => {
    const lab = labOf(c.req.param('lab'))!;
    return c.body(lab.checksJs, 200, { 'Content-Type': 'text/javascript; charset=utf-8' });
  });

  app.post('/:lab/steps/:step/met', async (c) => {
    const lab = labOf(c.req.param('lab'))!;
    const step = c.req.param('step');
    if (!lab.steps.some((s) => s.slug === step)) return c.json({ code: 'NOT_FOUND' }, 404);
    await opts.db
      .insert(stepProgress)
      .values({ userId: c.get('userId'), lab: lab.slug, step, metAt: opts.clock.now() })
      .onConflictDoNothing();
    return c.json({ ok: true });
  });

  return app;
}
