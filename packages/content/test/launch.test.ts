import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildContent } from '../src/build.ts';

/** The real launch content, built as production builds it. */
const media = mkdtempSync(join(tmpdir(), 'hwdojo-launch-media-'));
afterAll(() => rmSync(media, { recursive: true, force: true }));
const built = buildContent({ contentDir: resolve(import.meta.dirname, '../../../content'), contentSet: 'production', media: { dir: media, urlPrefix: '/media' } });

describe('the Getting started Path', () => {
  it('is Published at CHH: eight Lessons, soldering optional, ending in the Free blink-serial Lab', async () => {
    const { content } = await built;
    expect(content.catalogue.find((c) => c.level === 'CHH')?.paths.map((p) => p.slug)).toContain('getting-started');
    const path = content.paths.find((p) => p.slug === 'getting-started');
    expect(path?.status).toBe('published');
    const items = path?.modules.flatMap((m) => m.items) ?? [];
    expect(items.filter((i) => i.kind === 'lesson')).toHaveLength(8);
    expect(items.filter((i) => i.optional).map((i) => i.slug)).toEqual(['soldering-basics']);
    const last = items.at(-1);
    expect(last).toMatchObject({ kind: 'lab', slug: 'blink-serial', access: 'free' });
  });

  it('has Checkpoints on legal-and-ethics and measuring-with-a-multimeter only; every other Lesson completes by mark-done', async () => {
    const { content, manifest } = await built;
    const lessons = content.lessons.filter((l) => l.pathSlug === 'getting-started');
    expect(lessons.filter((l) => l.checkpoint).map((l) => l.slug).sort()).toEqual(['legal-and-ethics', 'measuring-with-a-multimeter']);
    for (const key of Object.keys(manifest.checkpoints).filter((k) => k.startsWith('getting-started/'))) {
      expect(manifest.checkpoints[key]?.questions.length).toBeGreaterThanOrEqual(4);
    }
  });

  it('gives every figure alt text and serves it from the media folder', async () => {
    const { content } = await built;
    const html = content.lessons.filter((l) => l.pathSlug === 'getting-started').map((l) => l.html).join('\n');
    const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
    expect(imgs.length).toBeGreaterThanOrEqual(9);
    for (const img of imgs) {
      expect(img).toMatch(/\balt="[^"]{20,}"/);
      expect(img).toMatch(/\bsrc="\/media\//);
    }
  });
});

describe('the Wired interfaces Path', () => {
  it('is Published at CHH after Getting started: a UART Module and an SWD Module, each a Lesson then its Labs (Draft Modules left out)', async () => {
    const { content } = await built;
    expect(content.catalogue.find((c) => c.level === 'CHH')?.paths.map((p) => p.slug)).toEqual(['getting-started', 'wired-interfaces']);
    const path = content.paths.find((p) => p.slug === 'wired-interfaces');
    expect(path?.status).toBe('published');
    const modules = path?.modules.map((m) => m.items.map((i) => (i.kind === 'lab' ? `${i.slug} (${i.access})` : i.slug)));
    expect(modules).toEqual([
      ['uart-consoles', 'uart-console (free)'],
      ['jtag-and-swd', 'swd-dump (paid)', 'swd-patch (paid)'],
    ]);
    for (const lab of ['uart-console', 'swd-dump', 'swd-patch']) expect(content.labs.find((l) => l.slug === lab)?.status).toBe('published');
  });

  it('ends both Lessons in a Checkpoint and gives each figure alt text', async () => {
    const { content } = await built;
    const lessons = content.lessons.filter((l) => l.pathSlug === 'wired-interfaces');
    expect(lessons.map((l) => [l.slug, l.checkpoint?.questions.length ?? 0]).sort()).toEqual([
      ['jtag-and-swd', 5],
      ['uart-consoles', 5],
    ]);
    for (const l of lessons) expect(l.html).toMatch(/<img\b[^>]*\balt="[^"]{20,}"[^>]*>/);
  });
});
