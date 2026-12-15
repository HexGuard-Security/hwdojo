import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { policyHeader, sitePolicy } from '../src/csp.ts';
import { hostRouter } from '../src/hosts.ts';
import { createHw101App } from '../src/hw101/app.ts';
import { HW101_REDIRECTS } from '../src/hw101/redirects.ts';
import { makeHw101StaticDir } from './static-fixture.ts';

const staticDir = makeHw101StaticDir();

function sites(opts: Partial<Parameters<typeof createHw101App>[0]> = {}) {
  const hwdojo = new Hono();
  hwdojo.all('*', (c) => c.text('hwdojo stand-in'));
  const hw101 = createHw101App({ staticDir, canonicalHost: 'hw101.me', ...opts });
  return hostRouter({ hw101Host: 'hw101.me', hw101, hwdojo });
}
const get = (app: Hono, path: string, host = 'hw101.me') => app.request(`http://${host}${path}`, { headers: { host } });

describe('routing by host', () => {
  it('sends hw101.me to the hw101 site', async () => {
    const res = await get(sites(), '/');
    expect(res.status).toBe(200);
    expect(await res.text()).toContain('HW101 home');
  });

  it('matches the host case-insensitively and without a port', async () => {
    const res = await get(sites(), '/', 'HW101.me:443');
    expect(await res.text()).toContain('HW101 home');
  });

  it('redirects www.hw101.me to the apex, keeping the path', async () => {
    const res = await get(sites(), '/villages?x=1', 'www.hw101.me');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://hw101.me/villages?x=1');
  });

  it('leaves every other host on hwdojo', async () => {
    for (const host of ['hwdojo.com', 'localhost:4199', 'hw101.me.evil.example']) {
      expect(await (await get(sites(), '/', host)).text()).toBe('hwdojo stand-in');
    }
  });
});

describe('the hw101 site', () => {
  it("serves hw101's own 404 page", async () => {
    const res = await get(sites(), '/nope');
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('HW101 not found');
  });

  it('does not answer HWDOJO routes on hw101.me', async () => {
    for (const path of ['/api/auth/get-session', '/admin', '/api/learning/x', '/healthz']) {
      const res = await get(sites(), path);
      expect(res.status, path).toBe(404);
      expect(await res.text()).toContain('HW101 not found');
    }
  });

  it('sends the same security headers as HWDOJO', async () => {
    const res = await get(sites(), '/');
    expect(res.headers.get('content-security-policy')).toBe(policyHeader(sitePolicy()));
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('x-frame-options')).toBeTruthy();
    expect(res.headers.get('permissions-policy')).toContain('camera=()');
  });

  it('serves pages to revalidate and hashed assets as immutable', async () => {
    expect((await get(sites(), '/villages')).headers.get('cache-control')).toBe('no-cache');
    expect((await get(sites(), '/_astro/a.js')).headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
  });

  it('says noindex outside production', async () => {
    const app = sites({ indexable: false });
    expect((await get(app, '/')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const robots = await get(app, '/robots.txt');
    expect(await robots.text()).toBe('User-agent: *\nDisallow: /\n');
  });

  it('carries no noindex in production', async () => {
    expect((await get(sites(), '/')).headers.get('x-robots-tag')).toBeNull();
  });

  it('never redirects to another site from a path that starts with //', async () => {
    for (const path of ['//evil.example/', '//evil.example/villages/', '///evil.example//', '/\\evil.example/']) {
      const res = await get(sites({ redirects: HW101_REDIRECTS }), path);
      const location = res.headers.get('location');
      if (location) expect(location, path).toMatch(/^\/(?![/\\])/);
    }
  });

  it('removes trailing slashes like HWDOJO', async () => {
    const res = await get(sites(), '/villages/');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/villages');
  });
});

describe('old URLs from the GitHub Pages site', () => {
  it.each([
    ['/2025', '/villages/seasides-2025'],
    ['/2025/', '/villages/seasides-2025'],
    ['/2025/index.html', '/villages/seasides-2025'],
    ['/2025/team.html', '/crew'],
    ['/2025/schedule.html', '/villages/seasides-2025'],
    ['/2025/swag.html', '/villages/seasides-2025'],
    ['/2025/blog.html', '/news'],
    ['/2025/static/media/mugshots/seedon.png', '/villages/seasides-2025'],
    ['/2025/tools/hw/serial_terminal.html', '/villages/seasides-2025'],
    ['/index.html', '/'],
    ['/2025/manifest.json', '/villages/seasides-2025'],
    ['/2025/anything/deep.html', '/villages/seasides-2025'],
  ])('redirects %s to %s', async (from, to) => {
    const res = await get(sites({ redirects: HW101_REDIRECTS }), from);
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(to);
  });

  it('serves the Discord domain verification file unchanged', async () => {
    const dir = makeHw101StaticDir();
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    mkdirSync(join(dir, '.well-known'));
    writeFileSync(join(dir, '.well-known', 'discord'), 'dh=ff962fdbc5f9b9c98008573441564630968b662d');
    const res = await get(sites({ staticDir: dir }), '/.well-known/discord');
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('dh=ff962fdbc5f9b9c98008573441564630968b662d');
  });

  it('the real hw101 build carries the Discord file', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(new URL('../../hw101/public/.well-known/discord', import.meta.url), 'utf8')).toBe('dh=ff962fdbc5f9b9c98008573441564630968b662d');
  });
});

describe('hw101 settings', () => {
  const base = { DATABASE_URL: 'postgres://unused', MAIL_TRANSPORT: 'sink' };
  it('default to hw101.localhost next to the server outside production', async () => {
    const { loadConfig } = await import('../src/config.ts');
    const config = loadConfig({ ...base, APP_ENV: 'test', PORT: '4199' });
    expect(config.hw101).toMatchObject({ baseUrl: 'http://hw101.localhost:4199', host: 'hw101.localhost' });
    expect(config.hw101.staticDir).toMatch(/apps\/hw101\/dist$/);
  });
  it('take HW101_BASE_URL and HW101_STATIC_DIR, naming the host without its port', async () => {
    const { loadConfig } = await import('../src/config.ts');
    const config = loadConfig({ ...base, APP_ENV: 'test', HW101_BASE_URL: 'http://HW101.localhost:4190', HW101_STATIC_DIR: '/tmp/hw101' });
    expect(config.hw101).toEqual({ baseUrl: 'http://HW101.localhost:4190', host: 'hw101.localhost', staticDir: '/tmp/hw101', google: false });
  });
  it('take hw101.me\'s own GitHub app, and Google only when switched on (plan 2)', async () => {
    const { loadConfig } = await import('../src/config.ts');
    const config = loadConfig({ ...base, APP_ENV: 'test', HW101_GITHUB_CLIENT_ID: 'id', HW101_GITHUB_CLIENT_SECRET: 'secret', HW101_GOOGLE: 'on' });
    expect(config.hw101).toMatchObject({ github: { clientId: 'id', clientSecret: 'secret' }, google: true });
  });
});
