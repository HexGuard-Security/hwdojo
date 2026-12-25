import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { secureHeaderOptions } from './csp.ts';
import { type Clock, type HealthResponse, RETRY_HREF_PLACEHOLDER, systemClock } from '@hwdojo/shared';
import { type Context, Hono, type MiddlewareHandler, type Next } from 'hono';
import type { BlankSchema } from 'hono/types';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import type { ReportError } from './monitoring.ts';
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
  /** /api/magazine: private issues for signed-in Learners. */
  magazine?: Hono;
  /** Whether this request comes from staff (any admin role): the /admin pages are a 404 to everyone else. */
  staffOf?: (request: Request) => Promise<boolean>;
  /**
   * Who may open a Lab's Bench page (#269): 'open', 'sign-in' (nobody signed in) or 'pass' (a Paid
   * Lab and no current Pass). Unknown Labs are 'open', to fall through to the 404 page.
   */
  benchAccess?: (request: Request, lab: string) => Promise<'open' | 'sign-in' | 'pass'>;
  /** /api/admin: Admin-only, recent sign-in. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  admin?: Hono<any, BlankSchema, '/'>;
  /**
   * The Site notice (#165), when one is set: the text showing right now, or null. Pages get it
   * filled in as they're sent, so it starts and stops at its times without another Release.
   */
  siteNotice?: () => string | null;
  /** /api/marketing: the signed Unsubscribe link (#169). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  marketing?: Hono<any, BlankSchema, '/'>;
  /** The authoring API for agents (#154), bearer-token only. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  authoring?: Hono<any, BlankSchema, '/'>;
  /** /api/metrics: the metrics totals, for a bearer token made for them. */
  metrics?: Hono;
  /** /api/support-desk: new messages and approved replies, for a bearer token made for them. */
  supportDesk?: Hono;
  /** /api/payments, /api/account/pass, /api/webhooks/:provider. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  payments?: Hono<any, BlankSchema, '/'>;
  /** /api/labs: Bench loading, Steps and Checks. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  labs?: Hono<any, BlankSchema, '/'>;
  /** /api/account/{settings,email,export,delete}: the Learner's own Account. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  account?: Hono<any, BlankSchema, '/'>;
  /** /api/contact: the contact form. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  contact?: Hono<any, BlankSchema, '/'>;
  /** /api/webhooks/resend: bounces and complaints (mounted only when its signing secret is set). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  resendWebhook?: Hono<any, BlankSchema, '/'>;
  /** /api/webhooks/resend-news: the marketing account's complaints and bounces (#170; only when its secret is set). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  marketingWebhook?: Hono<any, BlankSchema, '/'>;
  /** Aggregate page-view counting for HTML pages served (no identifiers). */
  counting?: { pageView(request: Request, path: string): Promise<void>; notFound?(request: Request, path: string): Promise<void> };
  /** Development and test only: /dev/emails previews every email template. */
  emailPreviews?: boolean;
  /** Production only: requests for www.<host> are sent here, keeping the path (e.g. "hwdojo.com"). */
  canonicalHost?: string;
  /** content/redirects.yaml: renamed URLs, answered with 301s. */
  redirects?: { from: string; to: string }[];
  /** False outside production: every response says noindex and robots.txt disallows everything. */
  indexable?: boolean;
  /** Sends an unhandled error to Sentry (set when SENTRY_DSN is). Errors are always logged as well. */
  reportError?: ReportError;
  /** Where browsers send their error reports, allowed in the Content Security Policy's connect-src. */
  errorReportingOrigin?: string;
  /** Outside production only: lets the e2e and smoke suites read sign-in codes. */
  testSink?: { token: string; latest(to: string, kind: string): Promise<{ subject: string; text: string; html: string } | undefined> };
}

export type AppEnv = { Variables: { clock: Clock } };

const NOTICE_SLOT = '<div id="site-notice" hidden></div>';
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

/** A page with the Site notice in its slot (#165), and no validators: what it shows depends on the time. */
async function withNotice(res: Response, text: string | null): Promise<Response> {
  const html = await res.text();
  const filled = text ? html.replace(NOTICE_SLOT, `<div id="site-notice" class="site-notice" role="status"><p>${escapeHtml(text)}</p></div>`) : html;
  const headers = new Headers(res.headers);
  for (const h of ['etag', 'last-modified', 'content-length']) headers.delete(h);
  return new Response(filled, { status: res.status, headers });
}

export function createApp({ database, staticDir, clock = systemClock, auth, learning, magazine, labs, payments, admin, staffOf, benchAccess, authoring, metrics, supportDesk, marketing, account, siteNotice, contact, resendWebhook, marketingWebhook, emailPreviews, counting, testSink, canonicalHost, redirects = [], indexable = true, reportError, errorReportingOrigin }: AppDeps) {
  const notFoundPage = readFileSync(join(staticDir, '404.html'), 'utf8');
  const errorPage = readFileSync(join(staticDir, '500.html'), 'utf8');
  const app = new Hono<AppEnv>();

  // The same headers on every site this server answers for (csp.ts).
  app.use(secureHeaders(secureHeaderOptions(errorReportingOrigin)));
  app.use(async (c, next) => {
    c.set('clock', clock);
    await next();
    if (!indexable) c.header('X-Robots-Tag', 'noindex, nofollow');
  });

  // One URL per page (ADR 0005): the apex host, no trailing slash, lowercase content slugs, and
  // renamed content redirected. All permanent (301).
  const moved = new Map(redirects.map((r) => [r.from, r.to]));
  app.use(async (c, next) => {
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next();
    const url = new URL(c.req.url);
    const host = (c.req.header('host') ?? url.host).toLowerCase();
    if (canonicalHost && host === `www.${canonicalHost}`) return c.redirect(`https://${canonicalHost}${url.pathname}${url.search}`, 301);
    if (url.pathname.startsWith('/api/')) return next();
    let path = url.pathname;
    if (path.length > 1 && path.endsWith('/')) path = path.replace(/\/+$/, '') || '/';
    if (/^\/(paths|labs)(\/|$)/i.test(path)) path = path.toLowerCase();
    path = moved.get(path) ?? path;
    // A redirect never starts with "//": browsers would read "//evil.example" as another site.
    return path === url.pathname ? next() : c.redirect(`${path.replace(/^\/{2,}/, '/')}${url.search}`, 301);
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
  if (magazine) app.route('/api/magazine', magazine);
  if (labs) app.route('/api/labs', labs);
  if (admin) app.route('/api/admin', admin);
  // The admin's pages are served only to staff; anyone else gets the ordinary 404 page.
  if (staffOf) {
    const hideAdmin = async (c: Context, next: Next) => {
      if (await staffOf(c.req.raw)) return next();
      c.header('Cache-Control', 'no-store');
      return c.html(notFoundPage, 404);
    };
    app.use('/admin', hideAdmin);
    app.use('/admin/*', hideAdmin);
  }
  // The Bench page opens only for those who can use it: signed out goes to sign-in and back, and a
  // Paid Lab without a Pass goes to Pricing. The API behind it refuses them too.
  if (benchAccess) {
    const gateBench = async (c: Context, next: Next) => {
      const lab = c.req.param('lab') ?? '';
      const access = await benchAccess(c.req.raw, lab);
      if (access === 'open') return next();
      c.header('Cache-Control', 'no-store');
      const bench = `/labs/${encodeURIComponent(lab)}/bench`;
      return c.redirect(access === 'sign-in' ? `/sign-in?next=${encodeURIComponent(bench)}` : `/pricing?lab=${encodeURIComponent(lab)}`, 302);
    };
    app.use('/labs/:lab/bench', gateBench);
    app.use('/labs/:lab/bench/', gateBench);
  }
  if (authoring) app.route('/api/authoring', authoring);
  if (metrics) app.route('/api/metrics', metrics);
  if (supportDesk) app.route('/api/support-desk', supportDesk);
  if (marketing) app.route('/api/marketing', marketing);
  if (contact) app.route('/api/contact', contact);
  // Before the payments sub-app, which also serves /api/account/pass.
  if (account) app.route('/api/account', account);
  // Before the payments sub-app, whose /webhooks/:provider would otherwise claim "resend".
  if (resendWebhook) app.route('/api/webhooks/resend', resendWebhook);
  if (marketingWebhook) app.route('/api/webhooks/resend-news', marketingWebhook);
  if (payments) app.route('/api', payments);

  if (testSink) {
    app.get('/api/test/emails/latest', async (c) => {
      if (c.req.header('x-test-sink-token') !== testSink.token) return c.json({ code: 'FORBIDDEN' }, 403);
      const email = await testSink.latest(c.req.query('to') ?? '', c.req.query('kind') ?? '');
      c.header('Cache-Control', 'no-store');
      return email ? c.json({ subject: email.subject, text: email.text, html: email.html }) : c.json({ code: 'NOT_FOUND' }, 404);
    });
  }

  if (emailPreviews) {
    app.get('/dev/emails', async (c) => {
      const { EMAIL_PREVIEWS } = await import('./email/previews.ts');
      const links = Object.keys(EMAIL_PREVIEWS)
        .map((n) => `<li>${n}: <a href="/dev/emails/${n}">HTML</a> · <a href="/dev/emails/${n}.txt">text</a></li>`)
        .join('');
      return c.html(`<!doctype html><title>Email previews</title><h1>Email previews</h1><ul>${links}</ul>`);
    });
    app.get('/dev/emails/:name', async (c) => {
      const { EMAIL_PREVIEWS } = await import('./email/previews.ts');
      const name = c.req.param('name');
      const asText = name.endsWith('.txt');
      const render = EMAIL_PREVIEWS[asText ? name.slice(0, -4) : name];
      if (!render) return c.notFound();
      const email = await render();
      return asText ? c.text(`Subject: ${email.subject}\n\n${email.text}`) : c.html(email.html);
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
    let res = result instanceof Response ? result : c.res;
    res.headers.set('Cache-Control', cacheControlFor(c.req.path));
    if (siteNotice && res.status === 200 && res.headers.get('content-type')?.startsWith('text/html')) res = await withNotice(res, siteNotice());
    if (counting && res.status === 200 && res.headers.get('content-type')?.startsWith('text/html')) {
      // Counting never breaks a page: a failure is logged and the page is served anyway.
      await counting.pageView(c.req.raw, c.req.path).catch((e: unknown) => console.error(JSON.stringify({ msg: 'page view not counted', error: String(e) })));
    }
    return res;
  });

  app.notFound(async (c) => {
    // Counted for "Most-requested missing pages" (#159); counting never breaks the page.
    await counting?.notFound?.(c.req.raw, c.req.path).catch((e: unknown) => console.error(JSON.stringify({ msg: 'missing page not counted', error: String(e) })));
    c.header('Cache-Control', 'no-cache');
    return c.html(notFoundPage, 404);
  });

  // Anything a route didn't handle: one JSON log line for journald, a report to Sentry, and a 500:
  // plain text for the API, the static error page for a page.
  // The log carries the route but never the query string, body or who was signed in.
  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    console.error(JSON.stringify({ msg: 'unhandled error', method: c.req.method, path: c.req.path, error: String(error), stack: error.stack }));
    reportError?.(error, { method: c.req.method, path: c.req.path });
    c.header('Cache-Control', 'no-store');
    // API routes keep their plain error; a page request gets the static error page in the shell.
    if (c.req.path === '/api' || c.req.path.startsWith('/api/')) return c.text('Something went wrong on our side. Please try again in a moment.', 500);
    const url = new URL(c.req.url);
    // One leading slash, so "//other.site" can never become a link to another site.
    const retry = `/${url.pathname.replace(/^\/+/, '')}${url.search}`;
    return c.html(errorPage.replaceAll(RETRY_HREF_PLACEHOLDER, escapeAttribute(retry)), 500);
  });

  return app;
}

const escapeAttribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
