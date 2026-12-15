import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BANNED, DIST, files, isWriteUp, page, ROUTES, visibleText } from './dist.ts';

const pages = () => [...ROUTES.map((r) => [r, page(r)] as const), ['/404', page('/404')] as const];
const htmlFiles = () => files().filter((f) => f.endsWith('.html'));

describe('the frame on every page', () => {
  it('is dark only, on Void', () => {
    for (const [path, html] of pages()) {
      expect(html, path).toContain('<meta name="color-scheme" content="dark"');
      expect(html, path).toContain('<meta name="theme-color" content="#000000"');
    }
    const css = files().filter((f) => f.endsWith('.css')).map((f) => readFileSync(join(DIST, f), 'utf8')).join('\n');
    expect(css).toMatch(/--hg-void:\s*#000(000)?\b/i);
    expect(css).toMatch(/body\{[^}]*background:var\(--hg-void\)/);
  });

  it('has one h1, a title ending "· HW101", a description and a canonical on hw101.me', () => {
    for (const path of ROUTES) {
      const html = page(path);
      expect(html.match(/<h1\b/g), path).toHaveLength(1);
      expect(html, path).toMatch(/<title>[^<]+· HW101<\/title>/);
      expect(html, path).toMatch(/<meta name="description" content="[^"]{20,}"/);
      expect(html, path).toContain(`<link rel="canonical" href="https://hw101.me${path === '/' ? '/' : path}"`);
    }
  });

  it('keeps the 404 page out of search, with no canonical', () => {
    const html = page('/404');
    expect(html).toContain('<meta name="robots" content="noindex"');
    expect(html).not.toContain('rel="canonical"');
  });

  it('links the community, never the dead GitHub org or the old Gmail', () => {
    const home = page('/');
    for (const href of ['https://discord.gg/uA3yCAJTCn', 'https://x.com/h101_me', 'https://www.instagram.com/h101.me/', 'mailto:hello@hw101.me']) {
      expect(home).toContain(`href="${href}"`);
    }
    for (const f of htmlFiles()) {
      const html = readFileSync(join(DIST, f), 'utf8');
      expect(html, f).not.toContain('github.com/h101-me');
      expect(html, f).not.toMatch(/@gmail\.com/i);
    }
  });

  it('loads nothing from another origin, except Turnstile on the invite form', () => {
    for (const f of htmlFiles()) {
      const html = readFileSync(join(DIST, f), 'utf8');
      const outside = html.match(/<(script|img|link|source|iframe)\b[^>]*\b(src|href|srcset)="(https?:)?\/\/[^"]*"/gi)?.filter((t) => !/rel="(canonical|alternate)"/.test(t)) ?? [];
      const allowed = f === 'invite/index.html' ? ['https://challenges.cloudflare.com/turnstile/v0/api.js'] : [];
      expect(outside.filter((t) => !allowed.some((a) => t.includes(`"${a}"`))), f).toEqual([]);
    }
  });

  it('has no inline scripts', () => {
    for (const f of htmlFiles()) {
      const html = readFileSync(join(DIST, f), 'utf8');
      for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) expect(tag, f).toMatch(/\bsrc="/);
    }
  });

  it('never uses the banned words in site copy', () => {
    for (const f of htmlFiles()) {
      const html = readFileSync(join(DIST, f), 'utf8');
      if (isWriteUp(html)) continue;
      const text = visibleText(html).toLowerCase();
      for (const word of BANNED) expect(text, `${f}: ${word}`).not.toMatch(new RegExp(`\\b${word}\\b`));
    }
  });

  it('never names a home country in site copy', () => {
    for (const f of htmlFiles()) {
      const html = readFileSync(join(DIST, f), 'utf8');
      if (!isWriteUp(html)) expect(visibleText(html), f).not.toMatch(/\bIndian?\b/);
    }
  });
});

describe('the home page', () => {
  it('tells newcomers what HW101 is and where to go', () => {
    const html = page('/');
    expect(html).toMatch(/<h1\b[^>]*>\s*The hardware hacking community\s*<\/h1>/i);
    expect(html).toContain('href="/villages"');
    expect(html).toContain('href="/invite"');
    expect(html).toContain('Started at Seasides');
  });
});
