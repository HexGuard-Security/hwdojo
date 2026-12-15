import { healthResponse } from '@hwdojo/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.ts';
import { createDatabase } from '../src/db.ts';
import { makeStaticDir } from './static-fixture.ts';
import { useTestDatabase } from './test-database.ts';

const database = useTestDatabase();
const staticDir = makeStaticDir();

describe('GET /healthz', () => {
  it('reports ok when the database answers', async () => {
    const app = createApp({ database: database.current, staticDir });
    const res = await app.request('/healthz');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(healthResponse.parse(await res.json())).toEqual({ status: 'ok', database: 'ok' });
  });

  it('reports unavailable when the database is unreachable', async () => {
    const unreachable = createDatabase('postgres://nobody@127.0.0.1:1/none');
    try {
      const app = createApp({ database: unreachable, staticDir });
      const res = await app.request('/healthz');
      expect(res.status).toBe(503);
      expect(healthResponse.parse(await res.json())).toEqual({ status: 'unavailable', database: 'unreachable' });
    } finally {
      await unreachable.close();
    }
  });
});

describe('the migrated schema', () => {
  it('has the app_meta table from the first migration', async () => {
    const { rows } = await database.current.db.execute(
      sql`select to_regclass('public.app_meta') is not null as present`,
    );
    expect(rows[0]).toEqual({ present: true });
  });
});

describe('static site', () => {
  it('serves pages with revalidation and a CSP', async () => {
    const app = createApp({ database: database.current, staticDir });
    const res = await app.request('/');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<h1>Home</h1>');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('permissions-policy')).toContain('camera=()');
    expect(res.headers.get('permissions-policy')).toContain('geolocation=()');
  });

  it('serves a page at its extensionless URL', async () => {
    const app = createApp({ database: database.current, staticDir });
    const res = await app.request('/paths');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('<h1>Paths</h1>');
    expect(res.headers.get('cache-control')).toBe('no-cache');
  });

  it('serves hashed assets as immutable', async () => {
    const app = createApp({ database: database.current, staticDir });
    const res = await app.request('/_astro/app.abc123.js');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  it('answers unknown URLs with the 404 page and a real 404 status', async () => {
    const app = createApp({ database: database.current, staticDir });
    const res = await app.request('/no/such/page');
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('Not found');
  });
});

describe('indexing outside production', () => {
  it('says noindex on every response and disallows everything in robots.txt', async () => {
    const app = createApp({ database: database.current, staticDir, indexable: false });
    const page = await app.request('/');
    expect(page.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const robots = await app.request('/robots.txt');
    expect(await robots.text()).toBe('User-agent: *\nDisallow: /\n');
    expect(robots.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('production pages carry no noindex header', async () => {
    const app = createApp({ database: database.current, staticDir });
    expect((await app.request('/')).headers.get('x-robots-tag')).toBeNull();
  });
});

describe('one URL per page', () => {
  const app = () =>
    createApp({ database: database.current, staticDir, canonicalHost: 'hwdojo.com', redirects: [{ from: '/paths/old-name', to: '/paths/new-name' }] });
  const where = async (path: string, init?: RequestInit) => {
    const res = await app().request(path, init);
    return [res.status, res.headers.get('location')];
  };

  it('sends www to the apex, keeping the path and query', async () => {
    expect(await where('http://www.hwdojo.com/labs/blink-serial?utm_source=x', { headers: { host: 'www.hwdojo.com' } })).toEqual([301, 'https://hwdojo.com/labs/blink-serial?utm_source=x']);
    expect(await where('/paths', { headers: { host: 'hwdojo.com' } })).toEqual([200, null]);
  });

  it('drops trailing slashes and lowercases content slugs', async () => {
    expect(await where('/paths/')).toEqual([301, '/paths']);
    expect(await where('/paths/Getting-Started/?x=1')).toEqual([301, '/paths/getting-started?x=1']);
    expect(await where('/LABS/Blink-Serial')).toEqual([301, '/labs/blink-serial']);
    // Hashed asset names and the API keep their case.
    expect((await where('/_astro/app.abc123.js'))[0]).toBe(200);
    expect((await app().request('/api/nothing/')).status).not.toBe(301);
  });

  it('never redirects to another site from a path that starts with //', async () => {
    for (const path of ['//evil.example/', '//evil.example/paths/', '///evil.example//', '/\\evil.example/']) {
      const res = await app().request(`http://hwdojo.com${path}`, { headers: { host: 'hwdojo.com' } });
      const location = res.headers.get('location');
      if (location) expect(location, path).toMatch(/^\/(?![/\\])/);
    }
  });

  it('answers content/redirects.yaml entries with a permanent redirect', async () => {
    expect(await where('/paths/old-name?ref=hn')).toEqual([301, '/paths/new-name?ref=hn']);
    expect(await where('/paths/old-name/')).toEqual([301, '/paths/new-name']);
    expect((await app().request('/paths/old-name', { method: 'POST' })).status).not.toBe(301);
  });
});

describe('unhandled errors', () => {
  it('answer a plain 500, are logged as one JSON line and reported without the query string', async () => {
    const { Hono } = await import('hono');
    const learning = new Hono().get('/boom', () => {
      throw new Error('kaboom');
    });
    const reported: { error: unknown; where: { method: string; path: string } }[] = [];
    const logged: string[] = [];
    const original = console.error;
    console.error = (line: string) => logged.push(line);
    try {
      const app = createApp({ database: database.current, staticDir, learning, reportError: (error, where) => reported.push({ error, where }) });
      const res = await app.request('/api/learning/boom?email=a@example.com');
      expect(res.status).toBe(500);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.text()).toBe('Something went wrong on our side. Please try again in a moment.');
    } finally {
      console.error = original;
    }
    expect(reported).toHaveLength(1);
    expect(String(reported[0]!.error)).toBe('Error: kaboom');
    expect(reported[0]!.where).toEqual({ method: 'GET', path: '/api/learning/boom' });
    const line = JSON.parse(logged[0]!) as Record<string, string>;
    expect(line).toMatchObject({ msg: 'unhandled error', method: 'GET', path: '/api/learning/boom', error: 'Error: kaboom' });
    expect(logged.join()).not.toContain('example.com');
  });

  it('answer a page request with the static error page, whose Try Again link is the same URL', async () => {
    const original = console.error;
    console.error = () => {};
    try {
      const app = createApp({ database: database.current, staticDir });
      app.get('/paths/boom', () => {
        throw new Error('kaboom');
      });
      app.get('//other.site/x', () => {
        throw new Error('kaboom');
      });
      const res = await app.request('/paths/boom?step=2&x="y"');
      expect(res.status).toBe(500);
      expect(res.headers.get('content-type')).toContain('text/html');
      expect(res.headers.get('cache-control')).toBe('no-store');
      const html = await res.text();
      expect(html).toContain('<h1>Something went wrong</h1>');
      expect(html).toContain('href="/paths/boom?step=2&amp;x=%22y%22"');
      expect(html).not.toContain('__hwdojo_retry__');
      const sneaky = await (await app.request('http://localhost//other.site/x')).text();
      expect(sneaky).toContain('href="/other.site/x"');
    } finally {
      console.error = original;
    }
  });

  it('let the browser send error reports to Sentry, and nowhere else', async () => {
    const plain = await createApp({ database: database.current, staticDir }).request('/healthz');
    expect(plain.headers.get('content-security-policy')).toContain("connect-src 'self';");
    const app = createApp({ database: database.current, staticDir, errorReportingOrigin: 'https://o1.ingest.de.sentry.io' });
    const res = await app.request('/healthz');
    expect(res.headers.get('content-security-policy')).toContain("connect-src 'self' https://o1.ingest.de.sentry.io;");
  });
});
