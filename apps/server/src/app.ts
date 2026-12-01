import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { type Clock, type HealthResponse, systemClock } from '@hwdojo/shared';
import { Hono, type MiddlewareHandler } from 'hono';
import type { BlankSchema } from 'hono/types';
import { secureHeaders } from 'hono/secure-headers';
import type { Database } from './db.ts';
import { cacheControlFor } from './static.ts';

/** Sign-in: Better Auth's handler plus the guard in front of "send me a code". */
export interface AuthRoutes {
  handler(request: Request): Promise<Response>;
  guard: MiddlewareHandler;
}

export interface AppDeps {
  database: Pick<Database, 'ping'>;
  /** Directory holding the static site build (Astro `dist`). */
  staticDir: string;
  clock?: Clock;
  auth?: AuthRoutes;
  /** /api/learning: Progress and Checkpoints. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  learning?: Hono<any, BlankSchema, '/'>;
  /** /api/admin: Admin-only, recent sign-in. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  admin?: Hono<any, BlankSchema, '/'>;
  /** /api/payments, /api/account/pass, /api/webhooks/:provider. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  payments?: Hono<any, BlankSchema, '/'>;
  /** /api/labs: Bench loading, Steps and Checks. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  labs?: Hono<any, BlankSchema, '/'>;
  /** False outside production: every response says noindex and robots.txt disallows everything. */
  indexable?: boolean;
  /** Outside production only: lets the e2e and smoke suites read sign-in codes. */
  testSink?: { token: string; latest(to: string, kind: string): Promise<{ subject: string; text: string } | undefined> };
}

export type AppEnv = { Variables: { clock: Clock } };

const TURNSTILE = 'https://challenges.cloudflare.com';

const contentSecurityPolicy = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'", TURNSTILE],
  styleSrc: ["'self'", "'unsafe-inline'"],
  imgSrc: ["'self'", 'data:'],
  fontSrc: ["'self'"],
  connectSrc: ["'self'"],
  frameSrc: [TURNSTILE],
  objectSrc: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'none'"],
};

export function createApp({ database, staticDir, clock = systemClock, auth, learning, labs, payments, admin, testSink, indexable = true }: AppDeps) {
  const notFoundPage = readFileSync(join(staticDir, '404.html'), 'utf8');
  const app = new Hono<AppEnv>();

  // strict-origin-when-cross-origin (the browser default): other sites get only our origin, never full URLs;
  // with no-referrer, same-origin form posts would arrive with "Origin: null" and fail the Origin check.
  app.use(secureHeaders({ contentSecurityPolicy, referrerPolicy: 'strict-origin-when-cross-origin' }));
  app.use(async (c, next) => {
    c.set('clock', clock);
    await next();
    if (!indexable) c.header('X-Robots-Tag', 'noindex, nofollow');
  });

  if (!indexable) {
    app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'));
  }

  app.get('/healthz', async (c) => {
    const databaseOk = await database.ping();
    const body: HealthResponse = databaseOk
      ? { status: 'ok', database: 'ok' }
      : { status: 'unavailable', database: 'unreachable' };
    c.header('Cache-Control', 'no-store');
    return c.json(body, databaseOk ? 200 : 503);
  });

  if (auth) {
    // Better Auth's own admin endpoints (impersonate, remove user, …) are never exposed:
    // hwdojo's admin is /api/admin, which has no impersonation and no deletion.
    app.all('/api/auth/admin/*', (c) => c.json({ code: 'NOT_FOUND' }, 404));
    app.use('/api/auth/*', async (c, next) => {
      c.header('Cache-Control', 'no-store');
      await next();
    });
    app.use('/api/auth/*', auth.guard);
    app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw));
  }

  if (learning) app.route('/api/learning', learning);
  if (labs) app.route('/api/labs', labs);
  if (admin) app.route('/api/admin', admin);
  if (payments) app.route('/api', payments);

  if (testSink) {
    app.get('/api/test/emails/latest', async (c) => {
      if (c.req.header('x-test-sink-token') !== testSink.token) return c.json({ code: 'FORBIDDEN' }, 403);
      const email = await testSink.latest(c.req.query('to') ?? '', c.req.query('kind') ?? '');
      c.header('Cache-Control', 'no-store');
      return email ? c.json({ subject: email.subject, text: email.text }) : c.json({ code: 'NOT_FOUND' }, 404);
    });
  }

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
