import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DIST, files, mainOf, page, ROUTES, visibleText } from './dist.ts';

const CREW = ["Adlin Seedon D'Souza", 'Sanju Patil', 'Mohd. Arif', 'Fazalu', 'Abhinav', 'Minhaj', 'Muhsin', 'Rageet', 'Kiran Gupta', 'Kartheek', 'Chanchal Kalnarayan'];

describe('villages', () => {
  it('lists every village newest first', () => {
    const html = mainOf(page('/villages'));
    const a = html.indexOf('href="/villages/seasides-2026"');
    const b = html.indexOf('href="/villages/seasides-2025"');
    expect(a).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(a);
  });

  it('a village page shows its conference, dates, activities and a gallery with alt text', () => {
    const html = mainOf(page('/villages/seasides-2026'));
    const text = visibleText(html);
    for (const s of ['Seasides', 'Soldering Village', 'Hardware Track', 'GeoGuessr Tournament', 'CTF Challenge', '19', '21', '2026']) expect(text).toContain(s);
    const imgs = html.match(/<img\b[^>]*>/gi) ?? [];
    expect(imgs.length).toBeGreaterThan(0);
    for (const img of imgs) expect(img).toMatch(/\balt="[^"]+"/);
  });

  it('the 2025 village keeps its villages, badges and crew', () => {
    const text = visibleText(mainOf(page('/villages/seasides-2025')));
    for (const s of ['Flipper Zero', 'HAM', 'Lock Picking', 'Drone', 'ICS', 'Soldering']) expect(text).toContain(s);
    expect(text).toContain('Fazalu Rahman');
  });
});

describe('the home page', () => {
  it('shows the latest village when none is upcoming', () => {
    const home = mainOf(page('/'));
    const feature = home.match(/<a[^>]*href="\/villages\/seasides-2026"[\s\S]*?<\/a>/)?.[0] ?? '';
    expect(feature).toContain('Latest village');
  });

  it('lists the three newest news posts', () => {
    const home = mainOf(page('/'));
    const news = home.match(/href="\/news\/[^"]+"/g) ?? [];
    expect(new Set(news).size).toBe(3);
  });
});

describe('crew, talks and news', () => {
  it('crew shows all 11 names in order, with no roles', () => {
    const text = visibleText(mainOf(page('/crew')));
    let at = -1;
    for (const name of CREW) {
      const i = text.indexOf(name);
      expect(i, name).toBeGreaterThan(at);
      at = i;
    }
    expect(text).not.toMatch(/\b(Village Lead|Technical Lead|Operations Lead|Challenge Designer|Swags Designer|Resource Manager|Event Coordinator|Top-G|Dr\. IoT|Founder|Organi[sz]er)\b/);
  });

  it('talks are listed newest first, with event and speakers', () => {
    const html = mainOf(page('/talks'));
    const dates = [...html.matchAll(/<time datetime="(\d{4}-\d{2}-\d{2})"/g)].map((m) => m[1]!);
    expect(dates.length).toBeGreaterThan(2);
    expect([...dates].sort().reverse()).toEqual(dates);
    expect(visibleText(html)).toContain("Adlin Seedon D'Souza");
  });

  it('news lists posts newest first, each with its own page', () => {
    const html = mainOf(page('/news'));
    const links = [...html.matchAll(/href="(\/news\/[^"]+)"/g)].map((m) => m[1]!);
    expect(links.length).toBeGreaterThan(3);
    for (const l of new Set(links)) expect(page(l)).toContain('<h1');
    const dates = [...html.matchAll(/<time datetime="(\d{4}-\d{2}-\d{2})"/g)].map((m) => m[1]!);
    expect([...dates].sort().reverse()).toEqual(dates);
  });
});

describe('the build', () => {
  it('every image is WebP and under 400 KB', () => {
    const images = files().filter((f) => f.startsWith('images/'));
    expect(images.length).toBeGreaterThan(10);
    for (const f of images) {
      expect(f).toMatch(/\.webp$/);
      expect(statSync(join(DIST, f)).size, f).toBeLessThan(400 * 1024);
    }
  });

  it('every page in ROUTES exists', () => {
    for (const r of ROUTES) expect(() => page(r), r).not.toThrow();
  });

  it('every internal link points at a page that exists', () => {
    for (const f of files().filter((x) => x.endsWith('.html'))) {
      const html = readFileSync(join(DIST, f), 'utf8');
      for (const [, href] of html.matchAll(/href="(\/[^"#?]*)"/g)) {
        if (/\.(css|svg|woff2|webp|pdf|png|ico)$/.test(href!) || href!.startsWith('/_astro/')) continue;
        expect(() => page(href!), `${f} → ${href}`).not.toThrow();
      }
    }
  });
});

describe('invite, code of conduct and privacy', () => {
  it('invite explains what a village needs and what HW101 brings, and has a labelled form with Turnstile', () => {
    const html = mainOf(page('/invite'));
    const text = visibleText(html);
    for (const s of ['What a village needs', 'What HW101 brings', 'power', 'tables', 'badges']) expect(text).toContain(s);
    expect(html).toContain('data-invite');
    for (const name of ['name', 'email', 'event', 'when', 'where', 'message']) {
      const id = html.match(new RegExp(`<(input|textarea)[^>]*name="${name}"[^>]*id="([^"]+)"|<(input|textarea)[^>]*id="([^"]+)"[^>]*name="${name}"`));
      expect(id, name).not.toBeNull();
      const fieldId = id![2] ?? id![4];
      expect(html, name).toContain(`for="${fieldId}"`);
    }
    expect(html).toContain('class="cf-turnstile"');
    expect(page('/invite')).toMatch(/<script[^>]*src="\/_astro\/[^"]+\.js"/);
  });

  it('the code of conduct covers villages, Discord and the forum, and says where to report', () => {
    const text = visibleText(mainOf(page('/code-of-conduct')));
    for (const s of ['villages', 'Discord', 'forum', 'hello@hw101.me']) expect(text).toContain(s);
  });

  it('privacy names HexGuard Security as controller and hello@hw101.me, and how long invites are kept', () => {
    const text = visibleText(mainOf(page('/privacy')));
    for (const s of ['HexGuard Security', 'hello@hw101.me', '12 months']) expect(text).toContain(s);
  });
});
