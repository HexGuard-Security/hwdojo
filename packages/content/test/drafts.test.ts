import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildContent } from '../src/build.ts';
import { filesSource } from '../src/source.ts';

// Real Drafts in content/ are never built into a site (they're reviewed in the admin's preview), so
// nothing else checks them. Build them here, so a broken link or Checkpoint fails CI, not Publish.
const contentDir = resolve(import.meta.dirname, '../../../content');
const media = mkdtempSync(join(tmpdir(), 'hwdojo-drafts-media-'));
afterAll(() => rmSync(media, { recursive: true, force: true }));

describe('the Drafts in content/', () => {
  // Building every Draft takes a while now there's a lot of content; allow for a busy machine.
  it('all build, with their links, Checkpoints and figures, as they would on Publish', { timeout: 90_000 }, async () => {
    const { content, warnings } = await buildContent({ contentDir, contentSet: 'test', media: { dir: media, urlPrefix: '/media' }, source: filesSource(contentDir, 'test') });
    expect(warnings.filter((w) => !w.file.startsWith('legal/'))).toEqual([]);
    const drafts = content.lessons.filter((l) => l.status === 'draft' && !l.pathSlug.startsWith('fixture'));
    for (const lesson of drafts) {
      expect(lesson.checkpoint?.questions.length ?? 0, `${lesson.pathSlug}/${lesson.slug} has a Checkpoint`).toBeGreaterThanOrEqual(4);
      expect(lesson.html, `${lesson.slug}: every figure has alt text`).not.toMatch(/<img\b(?![^>]*\balt="[^"]{20,}")[^>]*>/);
    }
  });
});
