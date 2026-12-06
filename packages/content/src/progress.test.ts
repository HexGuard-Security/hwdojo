import { describe, expect, it } from 'vitest';
import type { ItemSummary, PathPage } from './model.ts';
import { deriveProgress } from './progress.ts';

const item = (slug: string, optional = false): ItemSummary => ({
  kind: 'lesson',
  slug,
  title: slug,
  minutes: 5,
  status: 'published',
  optional,
  url: `/paths/p/${slug}`,
});

const path: PathPage = {
  slug: 'p',
  icon: 'chip',
  title: 'P',
  level: 'CHH',
  summary: '',
  status: 'published',
  url: '/paths/p',
  moduleCount: 2,
  itemCount: 4,
  introHtml: '',
  updatedAt: null,
  search: { title: 'P · hwdojo', description: '', hidden: false },
  modules: [
    { slug: 'one', title: 'One', items: [item('a'), item('b')] },
    { slug: 'two', title: 'Two', items: [item('c'), item('extra', true)] },
  ],
};

describe('deriveProgress', () => {
  it('starts with nothing done and Continue on the first Item', () => {
    const p = deriveProgress(path, []);
    expect(p).toMatchObject({ requiredDone: 0, requiredTotal: 3, complete: false });
    expect(p.next?.slug).toBe('a');
    expect(p.stateOf(item('a'))).toBe('not-started');
  });

  it('derives Module completion and skips ahead to the first unfinished required Item', () => {
    const p = deriveProgress(path, [
      { kind: 'lesson', slug: 'a', state: 'complete' },
      { kind: 'lesson', slug: 'b', state: 'complete' },
      { kind: 'lesson', slug: 'c', state: 'in-progress' },
    ]);
    expect(p.modules).toEqual([
      { slug: 'one', requiredDone: 2, requiredTotal: 2, complete: true },
      { slug: 'two', requiredDone: 0, requiredTotal: 1, complete: false },
    ]);
    expect(p.next?.slug).toBe('c');
  });

  it('completes the Path without its optional Items, then points Continue at them', () => {
    const p = deriveProgress(path, ['a', 'b', 'c'].map((slug) => ({ kind: 'lesson' as const, slug, state: 'complete' as const })));
    expect(p.complete).toBe(true);
    expect(p.next?.slug).toBe('extra');
  });

  it('does not gate on order: a later Item can be complete before earlier ones', () => {
    const p = deriveProgress(path, [{ kind: 'lesson', slug: 'c', state: 'complete' }]);
    expect(p.modules[1]?.complete).toBe(true);
    expect(p.next?.slug).toBe('a');
  });

  it('ignores Progress on Items no longer in the Path', () => {
    const p = deriveProgress(path, [{ kind: 'lesson', slug: 'gone', state: 'complete' }]);
    expect(p.requiredDone).toBe(0);
  });
});
