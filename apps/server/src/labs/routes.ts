import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ServerManifest } from '@hwdojo/content';
import type { Clock } from '@hwdojo/shared';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Db } from '../db.ts';
import type { Flags } from '../flags/service.ts';
import type { Learning } from '../learning/service.ts';
import type { Passes } from '../passes/service.ts';
import { loadHex } from '@hwdojo/bench';
import type { Counting } from '../metrics/counting.ts';
import { z } from 'zod';
import { stepProgress } from '../schema.ts';

type Env = { Variables: { userId: string } };

/**
 * /api/labs: everything a Bench loads, behind sign-in and never cached.
 *   GET  /:lab/bench          Board + firmware
 *   GET  /:lab/steps          Step bodies, hints, and the Learner's met Steps (Bench-only material)
 *   GET  /:lab/checks.js      the Lab's Checks module
 *   POST /:lab/steps/:step/met  record a met Step (unverified, ADR 0008)
 * A Paid Lab's routes need a current Pass, and the firmware carries the Learner's own Flag (ADR 0003).
 */
export function labRoutes(
  manifest: ServerManifest,
  opts: {
    db: Db;
    clock: Clock;
    flags: Flags;
    learning: Pick<Learning, 'recordLabOpen'>;
    passes: Passes;
    contentDir: string;
    origin: string;
    userIdOf(request: Request): Promise<string | null>;
    /** Daily counters with no Account id: Bench opens, and Pass offer views when the Bench turns a Learner away. */
    counting?: Pick<Counting, 'increment'>;
  },
) {
  const app = new Hono<Env>();
  const images = new Map<string, Uint8Array>();
  /** The committed image as bytes (Intel HEX parsed into flash), cached. */
  const image = (path: string) => {
    let data = images.get(path);
    if (data === undefined) {
      const file = resolve(opts.contentDir, path);
      data = path.endsWith('.hex') ? new Uint8Array(loadHex(readFileSync(file, 'utf8')).buffer) : new Uint8Array(readFileSync(file));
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
    // A Paid Lab's firmware, Steps, hints and Checks are behind a current Pass (ADR 0003, ADR 0004).
    if (labOf(c.req.param('lab'))?.access === 'paid' && !(await opts.passes.hasPass(userId))) {
      // Only the Bench load is the offer moment; its Steps, hints and Checks requests aren't extra views.
      if (c.req.method === 'GET' && c.req.path.endsWith('/bench')) await opts.counting?.increment('pass_offer_view', `bench:${c.req.param('lab')}`);
      return c.json({ code: 'PASS_REQUIRED' }, 403);
    }
    c.set('userId', userId);
    await next();
  });

  app.get('/:lab/bench', async (c) => {
    const lab = labOf(c.req.param('lab'))!;
    const userId = c.get('userId');
    // This Learner's own Flag, patched into the firmware: it never travels on its own (ADR 0003).
    const patched = opts.flags.patchedImage(image(lab.firmware), userId, lab);
    await opts.flags.recordBenchOpen(userId, lab.slug);
    await opts.counting?.increment('bench_open', lab.slug);
    return c.json({
      lab: lab.slug,
      board: lab.board,
      complete: await opts.learning.recordLabOpen(userId, lab.slug),
      firmware: { format: 'bin' as const, data: Buffer.from(patched).toString('base64') },
    });
  });

  const flagBody = z.object({ flag: z.string().max(200) });
  app.post('/:lab/flag', async (c) => {
    const lab = labOf(c.req.param('lab'))!;
    const parsed = flagBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
    const result = await opts.flags.submit(c.get('userId'), lab, parsed.data.flag);
    if (result.status === 'limited') {
      c.header('Retry-After', String(result.retryAfterSeconds));
      return c.json({ code: 'TOO_MANY_ATTEMPTS', retryAfterSeconds: result.retryAfterSeconds }, 429);
    }
    // Someone else's Flag looks exactly like a wrong one to the submitter.
    return c.json({ correct: result.status === 'correct' });
  });

  app.get('/:lab/steps', async (c) => {
    const lab = labOf(c.req.param('lab'))!;
    const met = await opts.db
      .select({ step: stepProgress.step })
      .from(stepProgress)
      .where(and(eq(stepProgress.userId, c.get('userId')), eq(stepProgress.lab, lab.slug)));
    const known = new Set(lab.steps.map((s) => s.slug));
    return c.json({
      steps: lab.steps,
      met: met.map((m) => m.step).filter((s) => known.has(s)),
      complete: await opts.flags.isComplete(c.get('userId'), lab.slug),
    });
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
