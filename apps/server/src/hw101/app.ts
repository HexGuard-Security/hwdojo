import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import type { BlankSchema } from 'hono/types';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { secureHeaderOptions } from '../csp.ts';
import type { ReportError } from '../monitoring.ts';
import { cacheControlFor } from '../static.ts';

export interface Hw101Deps {
  /** Directory holding the hw101 static build (apps/hw101/dist). */
  staticDir: string;
  /** Production only: requests for www.<host> are sent here, keeping the path ("hw101.me"). */
  canonicalHost?: string;
  /** False outside production: every response says noindex and robots.txt disallows everything. */
  indexable?: boolean;
  /** Old URLs from the GitHub Pages site, answered with 301s. A `from` ending in "/*" matches a whole tree. */
  redirects?: { from: string; to: string }[];
  /** /api/invite: "Invite HW101 to your event". */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  invite?: Hono<any, BlankSchema, '/'>;
  /** Where browsers send their error reports, allowed in the Content Security Policy's connect-src. */
  errorReportingOrigin?: string;
  reportError?: ReportError;
}

/**
 * hw101.me (ADR 0009): the HW101 community site, served by the same process as hwdojo.com but as its
 * own app. It answers only its own pages and API: nothing of HWDOJO's (sign-in, admin, learning,
 * health) is reachable on this host.
 */
export function createHw101App({ staticDir, canonicalHost, indexable = true, redirects = [], invite, errorReportingOrigin, reportError }: Hw101Deps) {
  const notFoundPage = readFileSync(join(staticDir, '404.html'), 'utf8');
  const errorPage = readFileSync(join(staticDir, '500.html'), 'utf8');
  const exact = new Map(redirects.filter((r) => !r.from.endsWith('/*')).map((r) => [r.from, r.to]));
  const trees = redirects.filter((r) => r.from.endsWith('/*')).map((r) => ({ prefix: r.from.slice(0, -1), to: r.to }));
  const app = new Hono();

  app.use(secureHeaders(secureHeaderOptions(errorReportingOrigin)));
  app.use(async (c, next) => {
    await next();
    if (!indexable) c.header('X-Robots-Tag', 'noindex, nofollow');
  });

  // One URL per page, as on hwdojo.com: the apex host, no trailing slash, old URLs moved. All 301.
  app.use(async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next();
    const url = new URL(c.req.url);
    const host = (c.req.header('host') ?? url.host).toLowerCase().replace(/:\d+$/, '');
    if (canonicalHost && host === `www.${canonicalHost}`) return c.redirect(`https://${canonicalHost}${url.pathname}${url.search}`, 301);
    if (url.pathname.startsWith('/api/')) return next();
    const moved = exact.get(url.pathname) ?? trees.find((t) => url.pathname.startsWith(t.prefix))?.to;
    if (moved) return c.redirect(moved, 301);
    if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
      const path = url.pathname.replace(/\/+$/, '') || '/';
      // A redirect never starts with "//": browsers would read "//evil.example" as another site.
      return c.redirect(`${(exact.get(path) ?? path).replace(/^\/{2,}/, '/')}${url.search}`, 301);
    }
    return next();
  });

  if (!indexable) app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'));
  if (invite) app.route('/api/invite', invite);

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
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    console.error(JSON.stringify({ msg: 'unhandled error', site: 'hw101', method: c.req.method, path: c.req.path, error: String(error), stack: error.stack }));
    reportError?.(error, { method: c.req.method, path: c.req.path });
    if (c.req.path.startsWith('/api/')) return c.text('Internal Server Error', 500);
    c.header('Cache-Control', 'no-store');
    return c.html(errorPage, 500);
  });
  return app;
}
