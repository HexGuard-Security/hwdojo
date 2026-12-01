import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { type Clock, type HealthResponse, systemClock } from '@hwdojo/shared';
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import type { Database } from './db.ts';
import { cacheControlFor } from './static.ts';

export interface AppDeps {
  database: Pick<Database, 'ping'>;
  /** Directory holding the static site build (Astro `dist`). */
  staticDir: string;
  clock?: Clock;
}

export type AppEnv = { Variables: { clock: Clock } };

const contentSecurityPolicy = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'"],
  styleSrc: ["'self'", "'unsafe-inline'"],
  imgSrc: ["'self'", 'data:'],
  fontSrc: ["'self'"],
  connectSrc: ["'self'"],
  objectSrc: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'none'"],
};

export function createApp({ database, staticDir, clock = systemClock }: AppDeps) {
  const notFoundPage = readFileSync(join(staticDir, '404.html'), 'utf8');
  const app = new Hono<AppEnv>();

  app.use(secureHeaders({ contentSecurityPolicy }));
  app.use(async (c, next) => {
    c.set('clock', clock);
    await next();
  });

  app.get('/healthz', async (c) => {
    const databaseOk = await database.ping();
    const body: HealthResponse = databaseOk
      ? { status: 'ok', database: 'ok' }
      : { status: 'unavailable', database: 'unreachable' };
    c.header('Cache-Control', 'no-store');
    return c.json(body, databaseOk ? 200 : 503);
  });

  const staticFiles = serveStatic({ root: staticDir });
  app.use('*', async (c, next) => {
    let found = true;
    const result = await staticFiles(c, async () => {
      found = false;
      await next();
    });
    if (!found) return;
    const res = result instanceof Response ? result : c.res;
    res.headers.set('Cache-Control', cacheControlFor(c.req.path));
    return res;
  });

  app.notFound((c) => {
    c.header('Cache-Control', 'no-cache');
    return c.html(notFoundPage, 404);
  });

  return app;
}
