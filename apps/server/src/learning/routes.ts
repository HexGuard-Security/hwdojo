import { Hono } from 'hono';
import { z } from 'zod';
import type { Learning } from './service.ts';

type Env = { Variables: { userId: string } };

const answersBody = z.object({
  answers: z.record(z.string().max(64), z.union([z.string().max(500), z.array(z.string().max(64)).max(20)])),
});

/**
 * /api/learning: Progress and Checkpoints. Every route needs a signed-in Learner;
 * POSTs must come from our own origin.
 */
export function learningRoutes(learning: Learning, opts: { userIdOf(request: Request): Promise<string | null>; origin: string }) {
  const app = new Hono<Env>();

  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.method === 'POST' && c.req.header('origin') !== opts.origin) return c.json({ code: 'BAD_ORIGIN' }, 403);
    const userId = await opts.userIdOf(c.req.raw);
    if (!userId) return c.json({ code: 'SIGN_IN_REQUIRED' }, 401);
    c.set('userId', userId);
    await next();
  });

  app.get('/progress', async (c) => {
    const path = c.req.query('path') ?? '';
    return c.json({ items: await learning.progressForPath(c.get('userId'), path) });
  });

  app.get('/labs', async (c) => c.json({ items: await learning.labProgress(c.get('userId')) }));

  app.get('/dojo', async (c) => c.json(await learning.dojo(c.get('userId'))));

  app.get('/roadmap', async (c) => c.json(await learning.roadmap(c.get('userId'))));

  // Where this Learner left off: the Path of their most recent Lesson, or null for a new Learner.
  app.get('/recent', async (c) => c.json({ path: await learning.recentPath(c.get('userId')) }));

  app.post('/lessons/:path/:lesson/open', async (c) => {
    const { path, lesson } = c.req.param();
    if (!learning.lesson(path, lesson)) return c.json({ code: 'NOT_FOUND' }, 404);
    await learning.record(c.get('userId'), path, lesson, 'in_progress');
    return c.json({ ok: true });
  });

  app.post('/lessons/:path/:lesson/done', async (c) => {
    const { path, lesson } = c.req.param();
    const found = learning.lesson(path, lesson);
    if (!found) return c.json({ code: 'NOT_FOUND' }, 404);
    if (found.hasCheckpoint) return c.json({ code: 'CHECKPOINT_REQUIRED', message: 'Pass the Checkpoint to complete this Lesson.' }, 409);
    await learning.record(c.get('userId'), path, lesson, 'complete');
    return c.json({ state: 'complete' });
  });

  app.get('/checkpoints/:path/:lesson', async (c) => {
    const { path, lesson } = c.req.param();
    if (!learning.lesson(path, lesson)?.hasCheckpoint) return c.json({ code: 'NOT_FOUND' }, 404);
    const userId = c.get('userId');
    return c.json({ answers: await learning.savedAnswers(userId, path, lesson), complete: await learning.isComplete(userId, path, lesson) });
  });

  app.post('/checkpoints/:path/:lesson', async (c) => {
    const { path, lesson } = c.req.param();
    const parsed = answersBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'BAD_REQUEST' }, 400);
    const result = await learning.submitCheckpoint(c.get('userId'), path, lesson, parsed.data.answers);
    if (!result) return c.json({ code: 'NOT_FOUND' }, 404);
    return c.json(result);
  });

  return app;
}
