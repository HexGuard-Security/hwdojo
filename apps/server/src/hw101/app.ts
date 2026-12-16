import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { type Context, Hono } from 'hono';
import type { BlankSchema } from 'hono/types';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import type { AuthRoutes } from '../app.ts';
import { secureHeaderOptions } from '../csp.ts';
import type { ReportError } from '../monitoring.ts';
import { cacheControlFor } from '../static.ts';
import { categoryBySlug } from '@hwdojo/shared/forum-categories';
import { type ForumImages, imageIdOf } from '../community/images.ts';
import { isHandle } from '../community/handle.ts';
import { profilePage } from '../community/profile-page.ts';
import type { ProfileMember } from '../community/service.ts';
import type { ForumPages, Page } from '../community/forum-pages.ts';
import { loadShell, renderPage } from './shell.ts';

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
  /** hw101.me's own sign-in (plan 2): its Better Auth instance and the guard in front of "send me a code". */
  auth?: AuthRoutes;
  /** /api/community: sign-in options, two-step sign-in, joining and profiles (plan 2). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- sub-apps carry their own Variables
  community?: Hono<any, BlankSchema, '/'>;
  /** Member profiles at /u/<handle> (plan 2, ADR 0010), rendered into the build's shell. */
  profiles?: { byHandle(handle: string): Promise<ProfileMember | null> };
  /** The forum's pages (plan 3a, ADR 0010), rendered into the build's shell. */
  forumPages?: ForumPages;
  /** hw101.me's public origin, for canonical links on rendered pages. */
  /** Images in forum posts (plan 3b), at /forum/images/<id>.webp while their post is visible. */
  forumImages?: ForumImages;
  publicOrigin?: string;
  /** Where browsers send their error reports, allowed in the Content Security Policy's connect-src. */
  errorReportingOrigin?: string;
  reportError?: ReportError;
}

/**
 * hw101.me (ADR 0009): the HW101 community site, served by the same process as hwdojo.com but as its
 * own app. It answers only its own pages and API: its own sign-in on the same Accounts (plan 2), and
 * nothing of HWDOJO's (account, admin, learning, health) on this host.
 */
export function createHw101App({ staticDir, canonicalHost, indexable = true, redirects = [], invite, auth, community, profiles, forumPages, forumImages, publicOrigin = '', errorReportingOrigin, reportError }: Hw101Deps) {
  const notFoundPage = readFileSync(join(staticDir, '404.html'), 'utf8');
  const errorPage = readFileSync(join(staticDir, '500.html'), 'utf8');
  const exact = new Map(redirects.filter((r) => !r.from.endsWith('/*')).map((r) => [r.from, r.to]));
  const trees = redirects.filter((r) => r.from.endsWith('/*')).map((r) => ({ prefix: r.from.slice(0, -1), to: r.to }));
  // Pages rendered per request (ADR 0010) need the build's shell; without it they're simply not there.
  const shell = loadShell(staticDir);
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
  if (auth) {
    // Better Auth's own admin endpoints are never exposed, as on hwdojo.com.
    app.all('/api/auth/admin/*', (c) => c.json({ code: 'NOT_FOUND' }, 404));
    app.use('/api/auth/*', async (c, next) => {
      c.header('Cache-Control', 'no-store');
      await next();
    });
    app.use('/api/auth/*', auth.guard);
    app.on(['GET', 'POST'], '/api/auth/*', (c) => auth.handler(c.req.raw));
  }
  if (community) app.route('/api/community', community);

  // The shell and the build's facts are the server's, not pages.
  for (const path of ['/_shell', '/_shell.html', '/community.json']) app.get(path, (c) => c.notFound());

  if (profiles && shell) {
    app.get('/u/:handle', async (c) => {
      const raw = c.req.param('handle');
      const handle = raw.toLowerCase();
      // Only its form counts here: a handle reserved later keeps the profile of whoever has it.
      if (!isHandle(handle)) return c.notFound();
      if (handle !== raw) return c.redirect(`/u/${handle}`, 301);
      const member = await profiles.byHandle(handle);
      if (!member) return c.notFound();
      const page = profilePage(member);
      const threads = forumPages ? forumPages.profileThreads(await forumPages.threadsBy(member.handle)) : '';
      // The same HTML for everyone; who's signed in is added on the client.
      c.header('Cache-Control', 'public, max-age=0, s-maxage=60');
      return c.html(renderPage(shell, { ...page, main: page.main.replace(/<\/article>$/, `${threads}</article>`), canonical: `${publicOrigin}/u/${member.handle}` }));
    });
  }

  if (forumPages && shell) {
    // Pages of a list: ?page= is 1 or more; anything else isn't a page.
    const pageOf = (raw: string | undefined) => (raw === undefined ? 1 : /^[1-9]\d{0,4}$/.test(raw) ? Number(raw) : null);
    const send = (c: Context, page: Page | null) => {
      if (!page) return c.notFound();
      c.header('Cache-Control', 'public, max-age=0, s-maxage=30');
      if (page.noindex) c.header('X-Robots-Tag', 'noindex, follow');
      return c.html(renderPage(shell, { title: page.title, description: page.description, canonical: `${publicOrigin}${page.path}`, main: page.main }));
    };
    if (forumImages) {
      app.get('/forum/images/:file', async (c) => {
        const id = imageIdOf(c.req.path);
        const bytes = id ? await forumImages.shown(id) : null;
        if (!bytes) return c.notFound();
        // Five minutes: how long a copy may outlive the post's being hidden or deleted.
        return c.body(new Uint8Array(bytes), 200, { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' });
      });
    }
    app.get('/forum', async (c) => send(c, await forumPages.index()));
    app.get('/forum/search', async (c) => send(c, await forumPages.search(c.req.query('q') ?? '')));
    app.get('/forum/t/:ref', async (c) => {
      const page = pageOf(c.req.query('page'));
      if (page === null) return c.notFound();
      const result = await forumPages.thread(c.req.param('ref'), page, new URL(c.req.url).search);
      if (!result || !('redirect' in result)) return send(c, result);
      // Not a 301: a title can change back, and a browser that kept both would go round in circles.
      c.header('Cache-Control', 'no-cache');
      return c.redirect(result.redirect, 302);
    });
    app.get('/forum/:category', async (c, next) => {
      // /forum/new is a static page of the build.
      const raw = c.req.param('category');
      if (raw === 'new') return next();
      const slug = raw.toLowerCase();
      if (slug !== raw && categoryBySlug(slug)) return c.redirect(`/forum/${slug}${new URL(c.req.url).search}`, 301);
      const page = pageOf(c.req.query('page'));
      return send(c, page === null ? null : await forumPages.category(raw, page));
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
