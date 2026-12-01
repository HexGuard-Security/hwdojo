import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ServerManifest } from '@hwdojo/content';
import { Hono } from 'hono';

/**
 * /api/labs: everything a Bench loads, in one access-checked call (never cached).
 * Paid-access checks and per-Learner Flag patching arrive with their own tickets;
 * this serves the Lab's committed image to any signed-in Learner.
 */
export function labRoutes(manifest: ServerManifest, opts: { contentDir: string; userIdOf(request: Request): Promise<string | null> }) {
  const app = new Hono();
  const images = new Map<string, string>();
  const image = (path: string) => {
    let data = images.get(path);
    if (data === undefined) {
      data = readFileSync(resolve(opts.contentDir, path), 'utf8');
      images.set(path, data);
    }
    return data;
  };

  app.get('/:lab/bench', async (c) => {
    c.header('Cache-Control', 'no-store');
    const lab = manifest.labs.find((l) => l.slug === c.req.param('lab'));
    if (!lab) return c.json({ code: 'NOT_FOUND' }, 404);
    if (!(await opts.userIdOf(c.req.raw))) return c.json({ code: 'SIGN_IN_REQUIRED' }, 401);
    return c.json({ lab: lab.slug, board: lab.board, firmware: { format: 'hex' as const, data: image(lab.firmware) } });
  });

  return app;
}
